import { Router, type Request, type Response, type NextFunction } from "express";
import { randomUUID } from "node:crypto";
import Busboy from "busboy";
import { getAdminAuth, getAdminDatabase } from "../lib/firebase-admin";
import { isStaffEmail, membershipAllows, normalizeMembership, safeKey } from "../lib/client-portal";
import {
  ALWAYS_ON_CAMPAIGN_ID, appendTrackerEvent, assertWorkflowReadyForFinalContent, audit, automation, automationSettings,
  BANNER_PLACEMENT_SPECS, computeWorkflowStage, detectCreativeUploadFormat, editable, fail, hasStudioDepartmentAccess, https, ids,
  INFLUENCER_PLAN_KINDS, invalidate, isStoredRepoFile, makeTrackerEvent, MAX_CAROUSEL_SLIDES, MAX_CREATIVE_UPLOAD_BYTES,
  normalizeCampaignName, parseCampaignDefaults, parseFlightDate, permissions, project, projectAsset, projectCampaign, projectRepoEntry,
  projectWorkflow, projectWorkflowEntry, resolveWorkflowColor, resolveWorkflowType, sanitizeCreativeFileName, strict, StudioError,
  SUPPORTED_ASSET_KINDS, text, timezone, validateCreativeMagic, values, WORKFLOW_COLOR_PALETTE, WORKFLOW_INPUT_CATEGORIES,
  type ActorInfo, type CreativeFormatSpec, type RecordData, type TrackerEvent,
} from "../lib/creative-studio";
import {
  CALENDAR_IMPORT_SCHEMA, generateCalendarTemplateCsv, generateCalendarTemplateXlsx,
  parseSpreadsheetBuffer, suggestColumnMapping, validateCalendarImportRows,
} from "../lib/creative-studio-calendar-import";
import { deliveryEnabled, queueStudioEmail, renderStudioEmail, studioDeliveries } from "../lib/creative-studio-email";
import {
  normalizeStructuredReview,
  normalizeTaxonomyOverrides,
  RESOLUTION_STATUSES,
  REVIEW_ACTIONS,
  type ResolutionStatus,
  type StructuredReviewRound,
} from "../lib/creative-studio-feedback";
import {
  adjustStorageCounters, checkStorageHealth, classifyStorageError, commitUploadReservation, computeArchivedExpiryAt,
  DAY_MS, DELIVERABLE_OBJECT_PREFIX, getRepositoryBucket, getStorageOverview, getStorageSettings, purgeSingleTrashedPdf, reconcileStorage,
  releaseUploadReservation, REPO_OBJECT_PREFIX, reserveUploadCapacity, saveStorageSettings, WORKFLOW_OBJECT_PREFIX,
} from "../lib/creative-studio-storage";

const router = Router();
const db = () => getAdminDatabase();
const read = async (path: string) => (await db().ref(path).once("value")).val();
const clientChatName = (displayName: unknown) => {
  const name = typeof displayName === "string" ? displayName.trim().slice(0, 100) : "";
  return name && !name.includes("@") ? name : "Client";
};
async function resolveActor(req: Request): Promise<ActorInfo> {
  const c = ctx(req);
  if (!c.external) {
    return {
      actorId: c.uid,
      actorName: String(c.user?.name || c.email || "Agency Staff").trim().slice(0, 120),
      actorSide: "agency",
    };
  }
  let name = "Client";
  try {
    const rawMember = await read(`clientPortalUsers/${c.uid}`);
    const full = [rawMember?.firstName, rawMember?.lastName].filter(Boolean).join(" ").trim();
    if (full) name = clientChatName(full);
    else if (rawMember?.name) name = clientChatName(rawMember.name);
    else {
      const authUser = await getAdminAuth().getUser(c.uid);
      name = clientChatName(authUser.displayName);
    }
  } catch {
    try {
      const authUser = await getAdminAuth().getUser(c.uid);
      name = clientChatName(authUser.displayName);
    } catch { /* fallback to Client */ }
  }
  return { actorId: c.uid, actorName: name, actorSide: "client" };
}
type Context = { uid: string; email: string; external: boolean; user: RecordData; clients: RecordData[]; configs: RecordData; users: RecordData[] };
const ctx = (req: Request): Context => (req as any).studio;
const route = (fn: (req: Request, res: Response) => Promise<any>) => (req: Request, res: Response, next: NextFunction) => { Promise.resolve(fn(req, res)).catch(next); };
router.use((_req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
router.use((req, _res, next) => { (async () => {
  const token = req.headers.authorization;
  if (!token?.startsWith("Bearer ")) fail(401, "Sign in to continue.");
  let identity;
  try { identity = await getAdminAuth().verifyIdToken(token!.slice(7), true); } catch { fail(401, "Your session has expired."); }
  if (!identity!.email || !safeKey(identity!.uid)) fail(403, "Access denied.");
  const [rawMembership, rawUsers, rawClients, rawConfigs] = await Promise.all([
    read(`clientPortalUsers/${identity!.uid}`),
    isStaffEmail(identity!.email) ? read("users") : Promise.resolve(null),
    read("clients"),
    read("creativeStudio/configs"),
  ]);
  const membership = normalizeMembership(rawMembership);
  const external = !isStaffEmail(identity!.email) || !!membership;
  if (external && (identity!.email_verified !== true || !membershipAllows(membership, identity!.email!))) fail(403, "Verified active client membership required.");
  const users = external ? [] : values(rawUsers);
  const user = external ? {} : users.find(u => String(u.email).toLowerCase() === identity!.email!.toLowerCase() && u.disabled !== true && u.active !== false && !u.archived);
  if (!external && !user) fail(403, "Active staff account required.");
  const clients = values(rawClients).filter(c => safeKey(c.id) && !c.id.startsWith("__") && !c.deleted && !c.archived);
  (req as any).studio = { uid: identity!.uid, email: identity!.email!, external, user, clients, users, configs: rawConfigs ?? {} };
  next();
})().catch(next); });

async function scope(req: Request, manage = false) {
  const c = ctx(req), clientId = String(req.params.clientId);
  if (!safeKey(clientId)) fail(400, "Invalid client.");
  const [rawClients, rawConfig, rawPortalUser, rawUsers] = await Promise.all([
    read("clients"),
    read(`creativeStudio/configs/${clientId}`),
    read(`clientPortalUsers/${c.uid}`),
    c.external ? Promise.resolve(null) : read("users"),
  ]);
  const client = values(rawClients).find(x => x.id === clientId && !x.deleted && !x.archived);
  if (!client) fail(403, "Client unavailable.");
  const config = rawConfig ?? {};
  if (c.external) {
    if (manage || !config.enabled || !membershipAllows(normalizeMembership(rawPortalUser), c.email, clientId)) fail(403, "Client unavailable.");
  } else {
    // Recheck live staff status/project membership, not just the middleware snapshot.
    const liveUser = values(rawUsers).find(u => String(u.email).toLowerCase() === c.email.toLowerCase() && u.disabled !== true && u.active !== false && !u.archived);
    if (!liveUser || rawPortalUser) fail(403, "Staff access is no longer available.");
    c.user = liveUser!;
    const permission = permissions(c.user, client!, config);
    if (manage ? !permission.manager : !permission.editor || !config.enabled) fail(403, "Creative Studio access denied.");
  }
  return { client: client!, config, clientId };
}
async function itemFor(req: Request) {
  const { clientId } = await scope(req);
  if (!safeKey(req.params.id)) fail(400, "Invalid deliverable.");
  const item = await read(`creativeStudio/items/${clientId}/${req.params.id}`);
  if (!item || (ctx(req).external && (!item.shared || item.archived))) fail(404, "Deliverable not available.");
  return item as RecordData;
}
function staff(req: Request) { if (ctx(req).external) fail(403, "Staff action required."); }
async function staffScope(req: Request, requireManager = false, allowDisabledForManager = false) {
  staff(req);
  const c = ctx(req), clientId = String(req.params.clientId);
  if (!safeKey(clientId)) fail(400, "Invalid client.");
  const [rawClients, rawConfig, rawUsers, rawPortalUser] = await Promise.all([
    read("clients"),
    read(`creativeStudio/configs/${clientId}`),
    read("users"),
    read(`clientPortalUsers/${c.uid}`),
  ]);
  const client = values(rawClients).find(x => x.id === clientId && !x.deleted && !x.archived);
  if (!client) fail(403, "Client unavailable.");
  const config = rawConfig ?? {};
  const liveUser = values(rawUsers).find(u => String(u.email).toLowerCase() === c.email.toLowerCase() && u.disabled !== true && u.active !== false && !u.archived);
  if (!liveUser || rawPortalUser) fail(403, "Staff access is no longer available.");
  c.user = liveUser!;
  const permission = permissions(c.user, client!, config);
  if (requireManager) {
    if (!permission.manager) fail(403, "Creative Studio settings-manager access required.");
  } else {
    const okManager = allowDisabledForManager && permission.manager;
    const okEditor = permission.editor && config.enabled === true;
    if (!okManager && !okEditor) fail(403, "Creative Studio access denied.");
  }
  return { client: client!, config, clientId, permission };
}
async function validateCampaignRef(
  clientId: string,
  campaignId: unknown,
  currentCampaignId: string | null = null,
  required = false
): Promise<string | null> {
  if (campaignId === null || campaignId === undefined || campaignId === "") {
    if (required) fail(400, "Choose a campaign or Always-on / Brand-wide for this asset.", "CAMPAIGN_REQUIRED");
    return null;
  }
  if (campaignId === ALWAYS_ON_CAMPAIGN_ID) return ALWAYS_ON_CAMPAIGN_ID;
  if (typeof campaignId !== "string" || !safeKey(campaignId)) fail(400, "Invalid campaign.");
  const cid = campaignId as string;
  const campaign = await read(`creativeStudio/campaigns/${clientId}/${cid}`);
  if (!campaign) fail(400, "Selected campaign does not belong to this client.");
  if (campaign.archived === true && cid !== currentCampaignId) {
    fail(409, "Archived campaigns cannot be newly assigned. Choose an active campaign or restore it first.");
  }
  return cid;
}
function sortCampaigns(list: RecordData[]): RecordData[] {
  return list.map(projectCampaign).sort((a, b) => {
    if (a.archived !== b.archived) return a.archived ? 1 : -1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  });
}
async function checkOwner(req: Request, ownerId: string) {
  const { client, config } = await scope(req);
  const user = values(await read("users")).find(u => String(u.id) === ownerId && u.disabled !== true && u.active !== false && !u.archived);
  if (!user || !permissions(user, client, config).editor) fail(400, "Select an authorized active creative owner.");
}
async function checkApprover(clientId: string, uid: string) {
  if (!safeKey(uid)) fail(400, "Invalid approver.");
  const membership = normalizeMembership(await read(`clientPortalUsers/${uid}`));
  if (!membership || isStaffEmail(membership.email) || !membershipAllows(membership, membership.email, clientId)) fail(403, "Approver membership unavailable.");
  const authUser = await getAdminAuth().getUser(uid);
  if (!authUser.emailVerified || authUser.disabled || authUser.email?.toLowerCase() !== membership!.email.toLowerCase()) fail(403, "A verified active approver is required.");
}
async function mutate(req: Request, transform: (item: RecordData) => void, action: string) {
  await itemFor(req);
  if (!Number.isInteger(req.body.revision) || req.body.revision < 1) fail(400, "Current revision required.");
  await scope(req);
  const c = ctx(req), now = Date.now();
  const ref = db().ref(`creativeStudio/items/${req.params.clientId}/${req.params.id}`);
  // A one-shot read detaches its listener, allowing the RTDB cache to be
  // discarded. Keep this exact item cached until the transaction finishes:
  // otherwise a cold initial null aborts even when the item exists remotely.
  const retainValue = () => {};
  ref.on("value", retainValue, () => {});
  try {
    await ref.once("value");
    await scope(req);
    const result = await ref.transaction(raw => {
      if (!raw || raw.revision !== req.body.revision) return;
      if (c.external && (!raw.shared || raw.archived)) return;
      const item = structuredClone(raw);
      transform(item);
      item.revision++;
      item.updatedAt = now;
      const approvalChanged = JSON.stringify(raw.approvals ?? {}) !== JSON.stringify(item.approvals ?? {});
      audit(item, c.uid, action, now, approvalChanged ? { approvalBefore: raw.approvals ?? {}, approvalAfter: item.approvals ?? {} } : undefined);
      return item;
    }, undefined, false);
    if (!result.committed) fail(409, "This deliverable changed. Reload before trying again.");
    return result.snapshot.val() as RecordData;
  } finally {
    ref.off("value", retainValue);
  }
}

router.get("/bootstrap", route(async (req, res) => {
  const c = ctx(req), manageableClientIds: string[] = [], editableClientIds: string[] = [];
  const membership = c.external ? normalizeMembership(await read(`clientPortalUsers/${c.uid}`)) : null;
  const clients = c.clients.filter(client => {
    const config = c.configs[client.id] ?? {};
    if (c.external) return config.enabled === true && membershipAllows(membership, c.email, client.id);
    const p = permissions(c.user, client, config);
    if (p.manager) manageableClientIds.push(client.id);
    if (p.editor && config.enabled) editableClientIds.push(client.id);
    return p.manager || (p.editor && config.enabled);
  }).map(({ id, name }) => ({ id, name }));
  const authorized = new Set(clients.map(c => c.id));
  const [rawDefaults, rawPortalUsers, rawTax, campaignEntries] = await Promise.all([
    c.external ? Promise.resolve(null) : read("creativeStudio/defaults"),
    c.external ? Promise.resolve(null) : read("clientPortalUsers"),
    read("creativeStudio/feedbackTaxonomy"),
    c.external
      ? Promise.resolve(null)
      : Promise.all(clients.map(async client => [client.id, sortCampaigns(values(await read(`creativeStudio/campaigns/${client.id}`)))] as const)),
  ]);
  const defaults = c.external ? null : automationSettings(rawDefaults);
  const configs = Object.fromEntries(clients.map(client => {
    const config = c.configs[client.id] ?? {};
    const portalTaskTrackerEnabled = config.portalTaskTrackerEnabled !== false;
    return [client.id, c.external ? { enabled: true, portalTaskTrackerEnabled, timezone: config.timezone ?? "Asia/Kolkata" } : { ...config, enabled: config.enabled === true, portalTaskTrackerEnabled, ownerIds: ids(config.ownerIds), editorIds: ids(config.editorIds), timezone: config.timezone ?? "Asia/Kolkata", automation: automationSettings(defaults, config.automation) }];
  }));
  const owners = c.external ? [] : c.users.filter(u => u.disabled !== true && u.active !== false && !u.archived).map(u => ({ id: String(u.id), name: u.name ?? "Staff", clientIds: c.clients.filter(cl => authorized.has(cl.id) && permissions(u, cl, c.configs[cl.id] ?? {}).editor).map(cl => cl.id) })).filter(u => u.clientIds.length);
  const staffCandidates = c.external ? [] : c.users.filter(u => u.disabled !== true && u.active !== false && !u.archived).map(u => ({ id: String(u.id), name: u.name ?? "Staff", clientIds: c.clients.filter(cl => manageableClientIds.includes(cl.id) && (ids(u.assignedProjects).includes(cl.name) || permissions(u, cl, c.configs[cl.id] ?? {}).manager)).map(cl => cl.id) })).filter(u => u.clientIds.length);
  const candidateApprovers: Array<{ uid: string; email: string; clientIds: string[] }> = [];
  if (!c.external) {
    for (const [uid, raw] of Object.entries(rawPortalUsers ?? {})) {
      const m = normalizeMembership(raw), clientIds = m?.clientIds.filter(id => authorized.has(id)) ?? [];
      if (!m || !membershipAllows(m, m.email) || !clientIds.length || isStaffEmail(m.email)) continue;
      candidateApprovers.push({ uid, email: m.email, clientIds });
    }
  }
  const approverResults = await Promise.all(candidateApprovers.map(async ({ uid, email, clientIds }) => {
    try {
      const u = await getAdminAuth().getUser(uid);
      if (u.emailVerified && !u.disabled && u.email?.toLowerCase() === email.toLowerCase()) {
        return { uid, name: u.displayName ?? email, clientIds } as RecordData;
      }
    } catch { /* unavailable auth accounts are not eligible */ }
    return null;
  }));
  const approvers: RecordData[] = approverResults.filter((a): a is RecordData => a !== null);
  const campaigns: Record<string, RecordData[]> | undefined = campaignEntries ? Object.fromEntries(campaignEntries) : undefined;
  const feedbackTaxonomy = {
    global: rawTax?.global || null,
    clients: Object.fromEntries(
      clients.filter(cl => rawTax?.clients?.[cl.id]).map(cl => [cl.id, rawTax.clients[cl.id]])
    ),
  };
  res.json({ clients, configs, owners, staffCandidates, approvers, defaults, feedbackTaxonomy, bannerSpecs: BANNER_PLACEMENT_SPECS, workflowColorPalette: WORKFLOW_COLOR_PALETTE, ...(campaigns !== undefined ? { campaigns } : {}), capabilities: { isClient: c.external, canAccessStudio: !c.external && hasStudioDepartmentAccess(c.user), canManageSettings: manageableClientIds.length > 0, canManageDefaults: !c.external && ["Admin", "Super Admin"].includes(c.user.role), canEdit: editableClientIds.length > 0, manageableClientIds, editableClientIds } });
}));
router.put("/defaults", route(async (req, res) => {
  staff(req);
  if (!["Admin", "Super Admin"].includes(ctx(req).user.role)) fail(403, "Administrator required.");
  const defaults = automation(req.body);
  await db().ref("creativeStudio/defaults").set(defaults);
  res.json({ defaults: automationSettings(defaults) });
}));
router.put("/taxonomy", route(async (req, res) => {
  staff(req);
  const c = ctx(req);
  const clientId = req.body?.clientId ? String(req.body.clientId).trim() : null;
  if (clientId) {
    if (!safeKey(clientId)) fail(400, "Invalid client.");
    const client = c.clients.find(cl => cl.id === clientId);
    if (!client) fail(404, "Client not found.");
    const p = permissions(c.user, client!, c.configs[clientId] ?? {});
    if (!p.manager) fail(403, "Client manager or administrator required.");
  } else if (!["Admin", "Super Admin"].includes(c.user.role)) {
    fail(403, "Administrator required to update global taxonomy.");
  }
  const normalized = normalizeTaxonomyOverrides(req.body, c.uid);
  const path = clientId ? `creativeStudio/feedbackTaxonomy/clients/${clientId}` : "creativeStudio/feedbackTaxonomy/global";
  await db().ref(path).set(normalized);
  res.json({ scope: clientId || "global", taxonomy: normalized });
}));
router.put("/clients/:clientId/config", route(async (req, res) => {
  const { clientId, client, config: previous } = await scope(req, true);
  strict(req.body, ["enabled", "portalTaskTrackerEnabled", "ownerIds", "editorIds", "timezone", "automation"]);
  if (typeof req.body.enabled !== "boolean") fail(400, "Enabled must be a boolean.");
  if (req.body.portalTaskTrackerEnabled !== undefined && typeof req.body.portalTaskTrackerEnabled !== "boolean") fail(400, "portalTaskTrackerEnabled must be a boolean.");
  for (const key of ["ownerIds", "editorIds"]) {
    if (!Array.isArray(req.body[key]) || req.body[key].length > 100 || req.body[key].some((id: any) => !safeKey(id) || !ctx(req).users.some(u => String(u.id) === id && u.disabled !== true && u.active !== false && !u.archived))) fail(400, "Select active staff only.");
  }
  if ([...req.body.editorIds, ...req.body.ownerIds].some((id: string) => {
    const u = ctx(req).users.find(u => String(u.id) === id)!;
    return !ids(u.assignedProjects).includes(client.name) && !permissions(u, client, {}).manager;
  })) fail(400, "Creative owners/editors need existing project membership or master-client ownership.");
  const portalTaskTrackerEnabled = req.body.enabled ? (req.body.portalTaskTrackerEnabled !== false) : true;
  const config = { enabled: req.body.enabled, portalTaskTrackerEnabled, ownerIds: [...new Set(req.body.ownerIds)], editorIds: [...new Set(req.body.editorIds)], timezone: timezone(req.body.timezone), automation: automation(req.body.automation), enabledAt: req.body.enabled && !previous.enabled ? Date.now() : previous.enabledAt ?? 0, updatedAt: Date.now(), updatedBy: ctx(req).uid };
  await db().ref(`creativeStudio/configs/${clientId}`).set(config);
  res.json({ config: { ...config, automation: automationSettings(await read("creativeStudio/defaults"), config.automation) } });
}));
router.get("/clients/:clientId/deliverables", route(async (req, res) => {
  const { clientId } = await scope(req);
  const externalView = ctx(req).external || req.query.preview === "client";
  const deliverables = values(await read(`creativeStudio/items/${clientId}`)).filter(i => !externalView || (i.shared && !i.archived)).map(i => project(i, externalView));
  await scope(req);
  res.json({ deliverables });
}));
router.post("/clients/:clientId/deliverables", route(async (req, res) => {
  staff(req); const { clientId } = await scope(req);
  const data = editable(req.body, true); await checkOwner(req, data.ownerId);
  if (data.campaignId !== null && data.campaignId !== undefined) {
    data.campaignId = await validateCampaignRef(clientId, data.campaignId, null);
  }
  const now = Date.now(), id = randomUUID();
  const item = { ...data, id, clientId, revision: 1, stage: "internal_draft", shared: false, archived: false, scheduled: null, assets: {}, approvals: {}, createdAt: now, updatedAt: now };
  audit(item, ctx(req).uid, "created", now);
  await db().ref(`creativeStudio/items/${clientId}/${id}`).set(item);
  res.status(201).json({ deliverable: project(item, false) });
}));
router.get("/clients/:clientId/deliverables/:id", route(async (req, res) => { const item = await itemFor(req); await scope(req); res.json({ deliverable: project(item, ctx(req).external) }); }));
router.patch("/clients/:clientId/deliverables/:id", route(async (req, res) => {
  staff(req); const data = editable(req.body);
  if (data.ownerId) await checkOwner(req, data.ownerId);
  if ("campaignId" in data) {
    const existing = await itemFor(req);
    data.campaignId = await validateCampaignRef(String(req.params.clientId), data.campaignId, existing.campaignId ?? null);
  }
  const item = await mutate(req, i => {
    if (i.archived) fail(409, "Restore before editing.");
    const material = [
      "title", "type", "brief", "caption", "description", "hashtags",
      "platforms", "placements", "previewSpecId", "profileHandle", "profileName",
      "adHeadline", "adCta", "destinationUrl", "displayUrl",
    ].some(k => k in data && JSON.stringify(i[k]) !== JSON.stringify(data[k]));
    Object.assign(i, data);
    if (material) invalidate(i);
    if (["plannedAt", "timezone"].some(k => k in data)) i.scheduled = null;
  }, "edited");
  res.json({ deliverable: project(item, false) });
}));
const parseOptionalInt = (v: unknown, min: number, max: number, label: string): number | undefined => {
  if (v === undefined || v === null || v === "") return undefined;
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isInteger(n) || n < min || n > max) fail(400, `${label} must be an integer between ${min} and ${max}.`);
  return n;
};

async function streamCreativeUpload(
  req: Request,
  opts: {
    clientId: string;
    entryId: string;
    buildObjectPath: (format: CreativeFormatSpec) => string;
    uid: string;
  }
) {
  const ct = String(req.headers["content-type"] ?? "").toLowerCase();
  if (!ct.includes("multipart/form-data")) fail(400, "Upload creative files using multipart/form-data.");

  const health = await checkStorageHealth();
  if (health.status !== "healthy") {
    fail(
      503,
      health.reason ?? "Private creative storage is currently unavailable. Saved HTTPS links remain available.",
      health.providerErrorCode === "PROVIDER_QUOTA_EXCEEDED" ? "PROVIDER_QUOTA_EXCEEDED" : "STORAGE_UNAVAILABLE"
    );
  }

  const { bucket } = getRepositoryBucket();
  const contentLength = Number(req.headers["content-length"] ?? 0);
  const reserveEstimate = contentLength > 0 ? Math.min(contentLength, MAX_CREATIVE_UPLOAD_BYTES) : MAX_CREATIVE_UPLOAD_BYTES;
  let objectPath = "";
  let uploadedToStorage = false;

  const { reservationId } = await reserveUploadCapacity({
    clientId: opts.clientId,
    entryId: opts.entryId,
    objectPath: "",
    bytes: reserveEstimate,
    uid: opts.uid,
  });

  try {
    const parsed = await new Promise<{
      fields: Record<string, string>;
      fileName: string;
      sizeBytes: number;
      format: CreativeFormatSpec;
      objectPath: string;
    }>((resolve, reject) => {
      const formFields: Record<string, string> = {};
      let fileSeen = false;
      let fileName = "";
      let detectedFormat: CreativeFormatSpec | null = null;
      let bytesWritten = 0;
      let writeStreamDone: Promise<void> | null = null;
      let aborted = false;

      const abortWith = (err: Error) => {
        if (aborted) return;
        aborted = true;
        reject(err);
      };

      const bb = Busboy({
        headers: req.headers,
        limits: { files: 1, fileSize: MAX_CREATIVE_UPLOAD_BYTES, fields: 20, fieldSize: 8192 },
      });

      bb.on("field", (name, val) => {
        formFields[name] = val;
      });

      bb.on("file", (_fieldName, fileStream, info) => {
        if (fileSeen) {
          fileStream.resume();
          return;
        }
        fileSeen = true;
        const rawName = info.filename || "";
        const mime = String(info.mimeType || "").toLowerCase();
        const format = detectCreativeUploadFormat(rawName, mime);
        if (!format) {
          fileStream.resume();
          abortWith(new StudioError(400, "Unsupported file type. Upload PNG, JPG, MP4, WebM, PDF, Excel (.xlsx, .xls, .csv), Word (.docx, .doc), or PowerPoint (.pptx, .ppt) files."));
          return;
        }
        detectedFormat = format;
        fileName = sanitizeCreativeFileName(rawName, format.ext);
        objectPath = opts.buildObjectPath(format);

        let headerBuf = Buffer.alloc(0);
        let signatureChecked = false;
        let gcsWrite: NodeJS.WritableStream | null = null;
        let gcsDoneResolve: (() => void) | null = null;
        let gcsDoneReject: ((e: Error) => void) | null = null;

        writeStreamDone = new Promise<void>((resDone, rejDone) => {
          gcsDoneResolve = resDone;
          gcsDoneReject = rejDone;
        });
        writeStreamDone.catch(() => {});

        const startGcsStream = () => {
          const gcsFile = bucket.file(objectPath);
          uploadedToStorage = true;
          gcsWrite = gcsFile.createWriteStream({
            resumable: false,
            contentType: format.mimeType,
            metadata: {
              contentType: format.mimeType,
              metadata: { clientId: opts.clientId, entryId: opts.entryId, uploadedBy: opts.uid },
            },
          });
          gcsWrite.on("error", (err: any) => {
            const classified = classifyStorageError(err);
            gcsDoneReject?.(classified);
            abortWith(classified);
          });
          gcsWrite.on("finish", () => {
            gcsDoneResolve?.();
          });
        };

        fileStream.on("data", (chunk: Buffer) => {
          if (aborted) return;
          bytesWritten += chunk.length;
          if (bytesWritten > format.maxBytes) {
            if (gcsWrite && "destroy" in gcsWrite) (gcsWrite as any).destroy();
            fileStream.resume();
            const limitMb = Math.round(format.maxBytes / (1024 * 1024));
            abortWith(new StudioError(413, `File exceeds the ${limitMb} MB size limit for ${format.ext.toUpperCase()} files.`));
            return;
          }
          if (!signatureChecked) {
            headerBuf = Buffer.concat([headerBuf, chunk]);
            if (headerBuf.length >= format.minHeaderBytes) {
              signatureChecked = true;
              if (!validateCreativeMagic(headerBuf, format)) {
                fileStream.resume();
                abortWith(new StudioError(400, `Invalid ${format.ext.toUpperCase()} file signature. The uploaded file does not match its declared format.`));
                return;
              }
              startGcsStream();
              gcsWrite!.write(headerBuf);
              headerBuf = Buffer.alloc(0);
            }
          } else if (gcsWrite) {
            gcsWrite.write(chunk);
          }
        });

        fileStream.on("limit", () => {
          if (gcsWrite && "destroy" in gcsWrite) (gcsWrite as any).destroy();
          const limitMb = Math.round((detectedFormat?.maxBytes ?? MAX_CREATIVE_UPLOAD_BYTES) / (1024 * 1024));
          abortWith(new StudioError(413, `File exceeds the ${limitMb} MB file size limit.`));
        });

        fileStream.on("error", (err: Error) => {
          if (gcsWrite && "destroy" in gcsWrite) (gcsWrite as any).destroy();
          abortWith(new StudioError(400, `Upload interrupted: ${err.message}`));
        });

        fileStream.on("end", () => {
          if (aborted) return;
          if (bytesWritten === 0) {
            abortWith(new StudioError(400, "Uploaded file is empty."));
            return;
          }
          if (!signatureChecked) {
            abortWith(new StudioError(400, `Invalid ${format.ext.toUpperCase()} file signature. File is too short to be valid.`));
            return;
          }
          gcsWrite?.end();
        });
      });

      bb.on("error", (err: Error) => abortWith(new StudioError(400, `Upload error: ${err.message}`)));
      req.on("aborted", () => abortWith(new StudioError(499, "Upload was cancelled before completion.")));

      bb.on("finish", async () => {
        if (aborted) return;
        if (!fileSeen || !detectedFormat) {
          abortWith(new StudioError(400, "A creative file is required."));
          return;
        }
        try {
          if (writeStreamDone) await writeStreamDone;
          resolve({ fields: formFields, fileName, sizeBytes: bytesWritten, format: detectedFormat, objectPath });
        } catch (err: any) {
          abortWith(err instanceof Error ? err : new Error(String(err)));
        }
      });

      req.pipe(bb);
    });

    return {
      ...parsed,
      reservationId,
      cleanup: async () => {
        if (uploadedToStorage && objectPath) {
          try { await bucket.file(objectPath).delete({ ignoreNotFound: true }); } catch { /* reconcile will clean up */ }
        }
        await releaseUploadReservation(reservationId);
      },
    };
  } catch (err) {
    if (uploadedToStorage && objectPath) {
      try { await bucket.file(objectPath).delete({ ignoreNotFound: true }); } catch { /* reconcile will clean up */ }
    }
    await releaseUploadReservation(reservationId);
    throw err;
  }
}

router.post("/clients/:clientId/deliverables/:id/assets", route(async (req, res) => {
  staff(req); strict(req.body, ["revision", "assetId", "phase", "kind", "label", "url", "previewUrl", "slideOrder", "altText", "slideNote", "width", "height"]);
  const b = req.body;
  if (!["reference", "final"].includes(b.phase) || !SUPPORTED_ASSET_KINDS.includes(b.kind) || (b.assetId !== undefined && !safeKey(b.assetId))) fail(400, "Invalid asset.");
  const label = text(b.label, 200, true), url = https(b.url), id = b.assetId ?? randomUUID(), now = Date.now();
  const previewUrl = b.previewUrl !== undefined ? (b.previewUrl === null || b.previewUrl === "" ? null : https(b.previewUrl)) : undefined;
  const slideOrder = parseOptionalInt(b.slideOrder, 1, MAX_CAROUSEL_SLIDES, "Slide order");
  const width = parseOptionalInt(b.width, 1, 20000, "Width");
  const height = parseOptionalInt(b.height, 1, 20000, "Height");
  const altText = b.altText !== undefined ? text(b.altText, 1000, false) : undefined;
  const slideNote = b.slideNote !== undefined ? text(b.slideNote, 2000, false) : undefined;
  const actor = await resolveActor(req);
  const item = await mutate(req, i => {
    if (i.archived) fail(409, "Restore before editing.");
    i.assets ??= {};
    const previous = i.assets[id];
    if (b.assetId && (!previous || previous.phase !== b.phase)) fail(400, "Asset does not exist in this phase.");
    if (!previous && b.kind === "slide") {
      const existingSlides = values(i.assets).filter(a => a.phase === b.phase && a.kind === "slide").length;
      if (existingSlides >= MAX_CAROUSEL_SLIDES) fail(400, `A carousel can have at most ${MAX_CAROUSEL_SLIDES} slides per phase.`);
    }
    const history = previous?.history ?? {};
    if (previous) { const { history: _history, ...version } = previous; history[String(previous.revision)] = version; }
    i.assets[id] = {
      id, phase: b.phase, kind: b.kind, source: "link", label, url,
      ...(previewUrl !== undefined ? (previewUrl ? { previewUrl } : {}) : previous?.previewUrl ? { previewUrl: previous.previewUrl } : {}),
      ...(slideOrder !== undefined ? { slideOrder } : previous?.slideOrder !== undefined ? { slideOrder: previous.slideOrder } : {}),
      ...(altText !== undefined ? { altText } : previous?.altText ? { altText: previous.altText } : {}),
      ...(slideNote !== undefined ? { slideNote } : previous?.slideNote ? { slideNote: previous.slideNote } : {}),
      ...(width !== undefined ? { width } : previous?.width !== undefined ? { width: previous.width } : {}),
      ...(height !== undefined ? { height } : previous?.height !== undefined ? { height: previous.height } : {}),
      revision: (previous?.revision ?? 0) + 1,
      uploadedAt: now, uploadedAtIso: new Date(now).toISOString(),
      uploadedBy: actor.actorId, uploadedByName: actor.actorName, uploadedBySide: actor.actorSide,
      updatedAt: now, updatedBy: ctx(req).uid, history,
    };
    appendTrackerEvent(i, makeTrackerEvent({
      at: now, actor, category: "upload", action: "asset_linked",
      targetType: "asset", targetId: id, targetLabel: label, phase: b.phase,
    }));
    invalidate(i, b.phase);
  }, "asset_revision");
  res.json({ deliverable: project(item, false) });
}));

router.post("/clients/:clientId/deliverables/:id/assets/upload", route(async (req, res) => {
  const { clientId } = await staffScope(req, false, false);
  const deliverableId = String(req.params.id);
  if (!safeKey(deliverableId)) fail(400, "Invalid deliverable.");
  const uid = ctx(req).uid;
  const uploadId = randomUUID();

  const uploaded = await streamCreativeUpload(req, {
    clientId,
    entryId: uploadId,
    buildObjectPath: (format) => `${DELIVERABLE_OBJECT_PREFIX}${clientId}/${deliverableId}/${uploadId}.${format.ext}`,
    uid,
  });

  let committed = false;
  try {
    const f = uploaded.fields;
    const rev = Number(f.revision);
    if (!Number.isInteger(rev) || rev < 1) fail(400, "Current revision required.");
    const phase = String(f.phase || "");
    if (!["reference", "final"].includes(phase)) fail(400, "Invalid asset phase.");
    const kind = String(f.kind || (uploaded.format.mediaKind === "video" ? "video" : uploaded.format.mediaKind === "pdf" ? "document" : "main"));
    if (!SUPPORTED_ASSET_KINDS.includes(kind as any)) fail(400, "Invalid asset kind.");
    const assetId = f.assetId?.trim() ? f.assetId.trim() : uploadId;
    if (!safeKey(assetId)) fail(400, "Invalid asset id.");
    const label = text(f.label || uploaded.fileName.replace(/\.[^.]+$/, ""), 200, true);
    const slideOrder = parseOptionalInt(f.slideOrder, 1, MAX_CAROUSEL_SLIDES, "Slide order");
    const width = parseOptionalInt(f.width, 1, 20000, "Width");
    const height = parseOptionalInt(f.height, 1, 20000, "Height");
    const altText = f.altText !== undefined ? text(f.altText, 1000, false) : undefined;
    const slideNote = f.slideNote !== undefined ? text(f.slideNote, 2000, false) : undefined;

    // Live re-authorization before mutating deliverable
    await staffScope(req, false, false);
    const actor = await resolveActor(req);

    req.body = { revision: rev };
    const now = Date.now();
    const item = await mutate(req, i => {
      if (i.archived) fail(409, "Restore before editing.");
      i.assets ??= {};
      const previous = i.assets[assetId];
      if (f.assetId?.trim() && (!previous || previous.phase !== phase)) fail(400, "Asset does not exist in this phase.");
      if (!previous && kind === "slide") {
        const existingSlides = values(i.assets).filter(a => a.phase === phase && a.kind === "slide").length;
        if (existingSlides >= MAX_CAROUSEL_SLIDES) fail(400, `A carousel can have at most ${MAX_CAROUSEL_SLIDES} slides per phase.`);
      }
      const nextSlideOrder = slideOrder !== undefined
        ? slideOrder
        : previous?.slideOrder !== undefined
          ? previous.slideOrder
          : kind === "slide"
            ? values(i.assets).filter(a => a.phase === phase && a.kind === "slide").length + 1
            : undefined;
      const history = previous?.history ?? {};
      if (previous) { const { history: _history, ...version } = previous; history[String(previous.revision)] = version; }
      i.assets[assetId] = {
        id: assetId,
        phase,
        kind,
        source: "upload",
        label,
        url: null,
        fileName: uploaded.fileName,
        mimeType: uploaded.format.mimeType,
        mediaKind: uploaded.format.mediaKind,
        sizeBytes: uploaded.sizeBytes,
        objectPath: uploaded.objectPath,
        ...(nextSlideOrder !== undefined ? { slideOrder: nextSlideOrder } : {}),
        ...(altText !== undefined ? { altText } : previous?.altText ? { altText: previous.altText } : {}),
        ...(slideNote !== undefined ? { slideNote } : previous?.slideNote ? { slideNote: previous.slideNote } : {}),
        ...(width !== undefined ? { width } : {}),
        ...(height !== undefined ? { height } : {}),
        revision: (previous?.revision ?? 0) + 1,
        uploadedAt: now,
        uploadedAtIso: new Date(now).toISOString(),
        uploadedBy: actor.actorId,
        uploadedByName: actor.actorName,
        uploadedBySide: actor.actorSide,
        updatedAt: now,
        updatedBy: uid,
        history,
      };
      appendTrackerEvent(i, makeTrackerEvent({
        at: now, actor, category: "upload", action: "asset_uploaded",
        targetType: "asset", targetId: assetId, targetLabel: label, phase,
        details: { fileName: uploaded.fileName, mimeType: uploaded.format.mimeType, sizeBytes: uploaded.sizeBytes },
      }));
      invalidate(i, phase as "reference" | "final");
    }, "asset_upload");

    await commitUploadReservation(uploaded.reservationId, uploaded.sizeBytes);
    committed = true;
    res.status(201).json({ deliverable: project(item, false), asset: projectAsset(item.assets[assetId], false) });
  } catch (err) {
    if (!committed) await uploaded.cleanup();
    throw err;
  }
}));

router.patch("/clients/:clientId/deliverables/:id/assets/reorder", route(async (req, res) => {
  staff(req);
  strict(req.body, ["revision", "phase", "slides"]);
  const b = req.body;
  if (!["reference", "final"].includes(b.phase)) fail(400, "Invalid phase.");
  if (!Array.isArray(b.slides) || b.slides.length === 0 || b.slides.length > MAX_CAROUSEL_SLIDES) {
    fail(400, `Provide between 1 and ${MAX_CAROUSEL_SLIDES} slides.`);
  }
  const updates = b.slides.map((s: any, idx: number) => {
    strict(s, ["assetId", "slideOrder", "altText", "slideNote", "label"]);
    if (!safeKey(s.assetId)) fail(400, "Invalid assetId.");
    const slideOrder = parseOptionalInt(s.slideOrder ?? idx + 1, 1, MAX_CAROUSEL_SLIDES, "Slide order")!;
    return {
      assetId: String(s.assetId),
      slideOrder,
      altText: s.altText !== undefined ? text(s.altText, 1000, false) : undefined,
      slideNote: s.slideNote !== undefined ? text(s.slideNote, 2000, false) : undefined,
      label: s.label !== undefined ? text(s.label, 200, true) : undefined,
    };
  });
  const now = Date.now(), uid = ctx(req).uid;
  const item = await mutate(req, i => {
    if (i.archived) fail(409, "Restore before editing.");
    i.assets ??= {};
    let materialChange = false;
    for (const u of updates) {
      const existing = i.assets[u.assetId];
      if (!existing || existing.phase !== b.phase) fail(400, "Asset does not exist in this phase.");
      if (existing.slideOrder !== u.slideOrder || (u.altText !== undefined && existing.altText !== u.altText) || (u.label !== undefined && existing.label !== u.label)) {
        materialChange = true;
      }
      existing.slideOrder = u.slideOrder;
      if (u.altText !== undefined) existing.altText = u.altText;
      if (u.slideNote !== undefined) existing.slideNote = u.slideNote;
      if (u.label !== undefined) existing.label = u.label;
      existing.updatedAt = now;
      existing.updatedBy = uid;
    }
    if (materialChange) invalidate(i, b.phase);
  }, "asset_reordered");
  res.json({ deliverable: project(item, false) });
}));

router.get("/clients/:clientId/deliverables/:id/assets/:assetId/content", route(async (req, res) => {
  const c = ctx(req);
  const item = await itemFor(req);
  const clientId = String(req.params.clientId);
  const assetId = String(req.params.assetId);
  if (!safeKey(assetId)) fail(400, "Invalid asset.");

  let target: RecordData | null = null;
  if (c.external) {
    if (!item.shared || item.archived) fail(404, "Asset not found.");
    // External clients may access uploaded assets in a submitted approval snapshot,
    // or mapped calendar reference assets on a shared BAU calendar item before a reference snapshot exists.
    for (const approval of Object.values(item.approvals ?? {})) {
      const found = values((approval as RecordData)?.snapshot?.assets).find(a => a.id === assetId);
      if (found && found.objectPath) {
        target = found;
        break;
      }
    }
    const hasRefSnapshot = Boolean(item.approvals?.reference?.snapshot?.assets && Object.keys(item.approvals.reference.snapshot.assets).length > 0);
    if (!target && item.inCalendar === true && !hasRefSnapshot) {
      const calRef = item.assets?.[assetId];
      if (calRef && calRef.phase === "reference" && calRef.objectPath) {
        target = calRef;
      }
    }
  } else {
    const active = item.assets?.[assetId];
    if (active && active.objectPath) {
      target = active;
    } else {
      for (const approval of Object.values(item.approvals ?? {})) {
        const found = values((approval as RecordData)?.snapshot?.assets).find(a => a.id === assetId);
        if (found && found.objectPath) {
          target = found;
          break;
        }
      }
    }
  }

  if (!target || !target.objectPath) return fail(404, "Uploaded creative file not found.");
  const resolvedTarget = target;
  const expectedPrefix = `${DELIVERABLE_OBJECT_PREFIX}${clientId}/`;
  if (!String(resolvedTarget.objectPath).startsWith(expectedPrefix)) fail(403, "Access denied.");

  const { bucket } = getRepositoryBucket();
  const file = bucket.file(resolvedTarget.objectPath);
  let exists = false;
  try {
    [exists] = await file.exists();
  } catch (err: any) {
    throw classifyStorageError(err);
  }
  if (!exists) fail(404, "Stored creative file could not be found in private storage.");

  // Live re-check right before streaming bytes
  await scope(req);

  const mimeType = String(resolvedTarget.mimeType || "application/octet-stream");
  const safeName = sanitizeCreativeFileName(resolvedTarget.fileName || resolvedTarget.label || "creative", mimeType.split("/")[1] || "bin");
  const disposition = req.query.download === "1" ? "attachment" : "inline";
  res.setHeader("Content-Type", mimeType);
  res.setHeader("Content-Disposition", `${disposition}; filename="${safeName.replace(/"/g, "")}"`);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Accept-Ranges", "bytes");

  const totalSize = typeof resolvedTarget.sizeBytes === "number" && resolvedTarget.sizeBytes > 0 ? resolvedTarget.sizeBytes : null;
  const rangeHeader = req.headers.range;
  if (rangeHeader && totalSize && /^bytes=\d*-\d*$/.test(rangeHeader)) {
    const [startStr, endStr] = rangeHeader.replace(/^bytes=/, "").split("-");
    const start = startStr ? Number(startStr) : 0;
    const end = endStr ? Math.min(Number(endStr), totalSize - 1) : totalSize - 1;
    if (start >= 0 && end >= start && start < totalSize) {
      res.status(206);
      res.setHeader("Content-Range", `bytes ${start}-${end}/${totalSize}`);
      res.setHeader("Content-Length", String(end - start + 1));
      await new Promise<void>((resolve, reject) => {
        const stream = file.createReadStream({ start, end });
        stream.on("error", (err: any) => reject(classifyStorageError(err)));
        res.on("finish", resolve);
        stream.pipe(res);
      });
      return;
    }
  }

  if (totalSize) res.setHeader("Content-Length", String(totalSize));
  await new Promise<void>((resolve, reject) => {
    const stream = file.createReadStream();
    stream.on("error", (err: any) => reject(classifyStorageError(err)));
    res.on("finish", resolve);
    stream.pipe(res);
  });
}));
router.post("/clients/:clientId/deliverables/:id/actions", route(async (req, res) => {
  strict(req.body, ["revision", "action", "phase", "approverUid", "decision", "feedback", "link", "structuredReview", "idempotencyKey"]);
  const b = req.body, c = ctx(req);
  if (!["share", "unshare", "archive", "restore", "duplicate", "request_approval", "decide", "schedule", "unschedule", "remind"].includes(b.action)) fail(400, "Unknown action.");
  if (b.action !== "decide") staff(req);
  if (["request_approval", "decide"].includes(b.action) && !["reference", "final"].includes(b.phase)) fail(400, "Invalid approval phase.");
  if (b.action === "request_approval") await checkApprover(String(req.params.clientId), b.approverUid);
  if (b.action === "decide" && (!c.external || !REVIEW_ACTIONS.includes(b.decision))) fail(403, "Assigned client approver required.");
  const feedback = b.feedback === undefined ? "" : text(b.feedback, 5000);
  if (b.action === "decide" && b.decision === "changes_requested" && !feedback && !b.structuredReview) fail(400, "Feedback is required.");
  let reviewerName = "Client";
  if (b.action === "decide") {
    try { reviewerName = clientChatName((await getAdminAuth().getUser(c.uid)).displayName); }
    catch { /* keep fallback */ }
  }
  let savedReviewRound: StructuredReviewRound | null = null;
  let savedReviewSummary = "";
  const link = b.link ? https(b.link) : null;
  const actor = await resolveActor(req);
  let linkedWorkflow: RecordData | null = null;
  if (b.action === "request_approval" && b.phase === "final") {
    const preCheck = await itemFor(req);
    if (preCheck.campaignId && preCheck.campaignId !== ALWAYS_ON_CAMPAIGN_ID) {
      linkedWorkflow = await read(`creativeStudio/campaigns/${preCheck.clientId}/${preCheck.campaignId}`);
      if (linkedWorkflow) assertWorkflowReadyForFinalContent(linkedWorkflow);
    }
  }
  if (b.action === "duplicate") {
    const original = await itemFor(req);
    if (original.revision !== b.revision) fail(409, "Reload the current revision.");
    let duplicatedCampaignId: string | null = null;
    if (original.campaignId === ALWAYS_ON_CAMPAIGN_ID) {
      duplicatedCampaignId = ALWAYS_ON_CAMPAIGN_ID;
    } else if (original.campaignId) {
      const camp = await read(`creativeStudio/campaigns/${original.clientId}/${original.campaignId}`);
      if (camp && camp.archived !== true) duplicatedCampaignId = original.campaignId;
    }
    const id = randomUUID(), now = Date.now();
    const copy: RecordData = {
      ...Object.fromEntries([
        "title", "type", "ownerId", "brief", "caption", "description", "hashtags",
        "platforms", "placements", "previewSpecId", "profileHandle", "profileName",
        "adHeadline", "adCta", "destinationUrl", "displayUrl",
        "productionDueDate", "productionDueTime", "plannedAt", "timezone",
      ].map(k => [k, original[k] ?? null])),
      campaignId: duplicatedCampaignId, id, clientId: original.clientId, title: `${original.title} (copy)`, revision: 1, stage: "internal_draft", shared: false, archived: false, scheduled: null, approvals: {}, assets: {}, createdAt: now, updatedAt: now,
    };
    for (const asset of values(original.assets)) { const aid = randomUUID(); copy.assets[aid] = { ...asset, id: aid, history: {}, revision: 1, updatedAt: now, updatedBy: c.uid }; }
    audit(copy, c.uid, "duplicated", now);
    await db().ref(`creativeStudio/items/${original.clientId}/${id}`).set(copy);
    res.status(201).json({ deliverable: project(copy, false) }); return;
  }
  const item = await mutate(req, i => {
    if (i.archived && b.action !== "restore") fail(409, "Restore before changing this deliverable.");
    if (b.action === "share") {
      i.shared = true;
      appendTrackerEvent(i, makeTrackerEvent({
        at: Date.now(), actor, category: "share", action: "shared_with_client",
        targetType: "deliverable", targetId: i.id, targetLabel: String(i.title || "Deliverable"),
      }));
    }
    if (b.action === "unshare") {
      i.shared = false; invalidate(i);
      appendTrackerEvent(i, makeTrackerEvent({
        at: Date.now(), actor, category: "share", action: "unshared_from_client",
        targetType: "deliverable", targetId: i.id, targetLabel: String(i.title || "Deliverable"),
      }));
    }
    if (b.action === "archive") {
      i.archived = true; i.scheduled = null; i.reminderEpoch = Date.now();
      appendTrackerEvent(i, makeTrackerEvent({
        at: Date.now(), actor, category: "workflow", action: "archived",
        targetType: "deliverable", targetId: i.id, targetLabel: String(i.title || "Deliverable"),
      }));
    }
    if (b.action === "restore") {
      i.archived = false; i.reminderEpoch = Date.now();
      appendTrackerEvent(i, makeTrackerEvent({
        at: Date.now(), actor, category: "workflow", action: "restored",
        targetType: "deliverable", targetId: i.id, targetLabel: String(i.title || "Deliverable"),
      }));
    }
    if (b.action === "request_approval") {
      if (b.phase === "final") {
        if (linkedWorkflow) {
          assertWorkflowReadyForFinalContent(linkedWorkflow);
        } else if (i.approvals?.reference?.status !== "approved") {
          fail(409, "Reference approval is required first.");
        }
      }
      const assets = values(i.assets).filter(a => a.phase === b.phase);
      if (!assets.length) fail(400, "Add an asset for this approval phase.");
      if (b.phase === "reference") invalidate(i);
      const reqNow = Date.now();
      i.shared = true; i.scheduled = null; i.approvals ??= {};
      i.approvals[b.phase] = {
        revision: i.revision + 1,
        approverUid: b.approverUid,
        status: "pending",
        requestedAt: reqNow,
        requestedAtIso: new Date(reqNow).toISOString(),
        requestedBy: actor.actorId,
        requestedByName: actor.actorName,
        requestedBySide: actor.actorSide,
        snapshot: {
          caption: i.caption ?? "",
          description: i.description ?? "",
          hashtags: Array.isArray(i.hashtags) ? i.hashtags : [],
          platforms: Array.isArray(i.platforms) ? i.platforms : [],
          placements: Array.isArray(i.placements) ? i.placements : [],
          previewSpecId: i.previewSpecId ?? null,
          profileHandle: i.profileHandle ?? null,
          profileName: i.profileName ?? null,
          adHeadline: i.adHeadline ?? null,
          adCta: i.adCta ?? null,
          destinationUrl: i.destinationUrl ?? null,
          displayUrl: i.displayUrl ?? null,
          // Preserve submitted media metadata & internal objectPath for streaming; NEVER include internal slideNote.
          assets: assets.map(a => ({
            id: a.id,
            revision: a.revision,
            label: a.label,
            url: a.url ?? null,
            ...(a.previewUrl ? { previewUrl: a.previewUrl } : {}),
            kind: a.kind,
            source: a.source === "upload" ? "upload" : "link",
            ...(a.fileName ? { fileName: a.fileName } : {}),
            ...(a.mimeType ? { mimeType: a.mimeType } : {}),
            ...(a.mediaKind ? { mediaKind: a.mediaKind } : {}),
            ...(typeof a.sizeBytes === "number" ? { sizeBytes: a.sizeBytes } : {}),
            ...(a.objectPath ? { objectPath: a.objectPath } : {}),
            ...(typeof a.slideOrder === "number" ? { slideOrder: a.slideOrder } : {}),
            ...(a.altText ? { altText: a.altText } : {}),
            ...(typeof a.width === "number" ? { width: a.width } : {}),
            ...(typeof a.height === "number" ? { height: a.height } : {}),
            ...(typeof a.uploadedAt === "number" ? { uploadedAt: a.uploadedAt } : {}),
            ...(a.uploadedAtIso ? { uploadedAtIso: a.uploadedAtIso } : {}),
            ...(a.uploadedByName ? { uploadedByName: a.uploadedByName } : {}),
            ...(a.uploadedBySide ? { uploadedBySide: a.uploadedBySide } : {}),
          })),
        },
      };
      i.stage = b.phase === "reference" ? "awaiting_reference" : "awaiting_final";
      appendTrackerEvent(i, makeTrackerEvent({
        at: reqNow, actor, category: "approval", action: "approval_requested",
        targetType: "deliverable", targetId: i.id, targetLabel: String(i.title || "Deliverable"), phase: b.phase,
        details: { approverUid: b.approverUid },
      }));
    }
    if (b.action === "decide") {
      const a = i.approvals?.[b.phase];
      if (!a || a.status !== "pending" || a.approverUid !== c.uid || i.stage !== `awaiting_${b.phase}`) fail(403, "No pending approval assigned to you.");
      const now = Date.now();
      const useStructured = Boolean(b.structuredReview) || b.decision === "approved_with_minor_changes" || b.decision === "rework_requested";
      if (useStructured) {
        const parsed = normalizeStructuredReview({
          rawReview: b.structuredReview,
          decision: b.decision,
          feedbackText: feedback,
          phase: b.phase,
          revision: i.revision,
          uid: c.uid,
          reviewerName,
          now,
        });
        if (!parsed.ok) { fail(400, parsed.error); return; }
        const { round, summaryText } = parsed;
        i.feedbackRounds ??= {};
        i.feedbackRounds[round.id] = round;
        savedReviewRound = round;
        savedReviewSummary = summaryText;
        const approvesStage = round.reviewAction === "approved" || (round.reviewAction === "approved_with_minor_changes" && !round.requiresReReview);
        Object.assign(a, {
          status: approvesStage ? "approved" : "changes_requested",
          reviewAction: round.reviewAction,
          minorChanges: round.reviewAction === "approved_with_minor_changes",
          requiresReReview: round.requiresReReview,
          rework: round.reviewAction === "rework_requested",
          reviewRoundId: round.id,
          feedback: summaryText,
          decidedAt: now,
          decidedAtIso: new Date(now).toISOString(),
          decidedBy: actor.actorId,
          decidedByName: actor.actorName,
          decidedBySide: actor.actorSide,
          actor: c.uid,
        });
        i.stage = approvesStage ? (b.phase === "reference" ? "in_production" : "final_approved") : `${b.phase}_changes`;
        appendTrackerEvent(i, makeTrackerEvent({
          at: now, actor, category: "approval", action: approvesStage ? "approved" : "changes_requested",
          targetType: "deliverable", targetId: i.id, targetLabel: String(i.title || "Deliverable"), phase: b.phase,
          details: { reviewAction: round.reviewAction, feedback: summaryText },
        }));
      } else {
        Object.assign(a, {
          status: b.decision, reviewAction: b.decision, feedback,
          decidedAt: now, decidedAtIso: new Date(now).toISOString(),
          decidedBy: actor.actorId, decidedByName: actor.actorName, decidedBySide: actor.actorSide,
          actor: c.uid,
        });
        i.stage = b.decision === "changes_requested" ? `${b.phase}_changes` : b.phase === "reference" ? "in_production" : "final_approved";
        appendTrackerEvent(i, makeTrackerEvent({
          at: now, actor, category: "approval", action: b.decision === "approved" ? "approved" : "changes_requested",
          targetType: "deliverable", targetId: i.id, targetLabel: String(i.title || "Deliverable"), phase: b.phase,
          ...(feedback ? { details: { feedback } } : {}),
        }));
      }
    }
    if (b.action === "schedule") {
      if (i.stage !== "final_approved" || i.approvals?.final?.status !== "approved" || !i.plannedAt || !i.platforms?.length) fail(409, "Current final approval, posting time and platforms required.");
      const schedNow = Date.now();
      i.scheduled = { at: schedNow, atIso: new Date(schedNow).toISOString(), actor: c.uid, actorName: actor.actorName, actorSide: actor.actorSide, link };
      appendTrackerEvent(i, makeTrackerEvent({
        at: schedNow, actor, category: "schedule", action: "scheduled",
        targetType: "deliverable", targetId: i.id, targetLabel: String(i.title || "Deliverable"),
        ...(link ? { details: { link } } : {}),
      }));
    }
    if (b.action === "unschedule") {
      i.scheduled = null;
      appendTrackerEvent(i, makeTrackerEvent({
        at: Date.now(), actor, category: "schedule", action: "unscheduled",
        targetType: "deliverable", targetId: i.id, targetLabel: String(i.title || "Deliverable"),
      }));
    }
    if (b.action === "remind" && !["awaiting_reference", "awaiting_final"].includes(i.stage)) fail(409, "No pending approval.");
  }, b.action);
  let emailError: string | undefined;
  if (b.action === "decide" && savedReviewRound && savedReviewSummary) {
    try {
      const roundObj: StructuredReviewRound = savedReviewRound;
      const msgKey = b.idempotencyKey && safeKey(b.idempotencyKey) ? `review_${c.uid}_${b.idempotencyKey}` : `review_${roundObj.id}`;
      const chatEntry = {
        id: msgKey,
        text: savedReviewSummary,
        author: roundObj.submittedByName,
        authorUid: c.uid,
        at: roundObj.submittedAt,
        systemReview: true,
        reviewRoundId: roundObj.id,
        reviewAction: roundObj.reviewAction,
      };
      await db().ref(`creativeStudio/clientMessages/${item.clientId}/${item.id}/${msgKey}`).transaction(cur => cur ?? chatEntry);
    } catch { /* Non-fatal: structured review & approval decision are already persisted. */ }
  }
  if (["request_approval", "remind", "decide"].includes(b.action)) {
    try { await queueStudioEmail(item, b.action === "decide" ? "decision" : b.action === "request_approval" ? "request" : "reminder"); }
    catch { emailError = "The deliverable was saved, but its notification could not be queued."; }
  }
  res.json({ deliverable: project(item, c.external), ...(emailError ? { emailError } : {}) });
}));
router.patch("/clients/:clientId/deliverables/:id/feedback/:roundId/items/:itemId", route(async (req, res) => {
  staff(req);
  strict(req.body, ["revision", "resolutionStatus", "implementationNote", "assigneeUid"]);
  const b = req.body, c = ctx(req);
  const roundId = String(req.params.roundId), feedbackItemId = String(req.params.itemId);
  if (b.resolutionStatus !== undefined && !RESOLUTION_STATUSES.includes(b.resolutionStatus as ResolutionStatus)) {
    fail(400, "Invalid resolution status.");
  }
  const note = b.implementationNote === undefined ? undefined : text(b.implementationNote, 1500);
  const assigneeUid = b.assigneeUid === undefined ? undefined : (b.assigneeUid ? String(b.assigneeUid).trim().slice(0, 100) : null);
  const item = await mutate(req, i => {
    const round = i.feedbackRounds?.[roundId];
    if (!round) fail(404, "Feedback round not found.");
    const list: RecordData[] = Array.isArray(round.items) ? round.items : values(round.items);
    const target = list.find(entry => entry.id === feedbackItemId);
    if (!target) { fail(404, "Feedback item not found."); return; }
    const nextStatus = (b.resolutionStatus ?? target.resolutionStatus ?? "open") as ResolutionStatus;
    const nextNote = note !== undefined ? note : String(target.implementationNote ?? "");
    if (nextStatus === "not_implemented" && !nextNote.trim()) {
      fail(400, "A reason is required when marking feedback as Not Implemented.");
    }
    target.resolutionStatus = nextStatus;
    target.implementationNote = nextNote;
    if (assigneeUid !== undefined) target.assigneeUid = assigneeUid;
    target.updatedAt = Date.now();
    target.updatedBy = c.uid;
    round.items = list;
  }, "feedback_item_updated");
  res.json({ deliverable: project(item, false) });
}));
router.get("/clients/:clientId/deliverables/:id/activity", route(async (req, res) => { staff(req); const item = await itemFor(req); res.json({ activity: values(item.activity).sort((a, b) => a.at - b.at) }); }));
router.get("/clients/:clientId/deliverables/:id/tracker", route(async (req, res) => {
  const item = await itemFor(req);
  await scope(req);
  const tracker = values(item.tracker).sort((a, b) => Number(a.at ?? 0) - Number(b.at ?? 0));
  res.json({ tracker });
}));
router.get("/clients/:clientId/deliverables/:id/messages/:thread", route(async (req, res) => {
  const item = await itemFor(req), thread = String(req.params.thread);
  if (!["internal", "client"].includes(thread) || (ctx(req).external && thread !== "client")) fail(403, "Thread access denied.");
  const messages = values(await read(`creativeStudio/${thread}Messages/${item.clientId}/${item.id}`));
  // Resolve legacy role labels only; keep saved names and message history intact.
  const names = new Map<string, string>();
  if (thread === "client") {
    await Promise.all([...new Set(messages.filter(m => m.author === "Client" && safeKey(m.authorUid)).map(m => String(m.authorUid)))].map(async uid => {
      try {
        const user = await getAdminAuth().getUser(uid);
        names.set(uid, clientChatName(user.displayName));
      } catch { /* Deleted or unavailable profiles retain the safe role fallback. */ }
    }));
  }
  await itemFor(req);
  res.json({ messages: messages.map(m => m.author === "Client" && names.has(m.authorUid) ? { ...m, author: names.get(m.authorUid) } : m).sort((a, b) => a.at - b.at) });
}));
router.post("/clients/:clientId/deliverables/:id/messages/:thread", route(async (req, res) => {
  const item = await itemFor(req), thread = String(req.params.thread), c = ctx(req);
  if (!["internal", "client"].includes(thread) || (c.external && thread !== "client")) fail(403, "Thread access denied.");
  strict(req.body, ["idempotencyKey", "text"]);
  if (!safeKey(req.body.idempotencyKey)) fail(400, "A stable retry key is required.");
  const author = c.external ? clientChatName((await getAdminAuth().getUser(c.uid)).displayName) : c.user.name ?? "Staff";
  const message = { id: `${c.uid}_${req.body.idempotencyKey}`, text: text(req.body.text, 5000, true), author, authorUid: c.uid, at: Date.now() };
  const ref = db().ref(`creativeStudio/${thread}Messages/${item.clientId}/${item.id}/${message.id}`);
  await itemFor(req);
  const result = await ref.transaction(current => current ?? message);
  const saved = result.snapshot.val();
  if (saved.text !== message.text) fail(409, "Retry key already used for another message.");
  res.json({ message: saved });
}));
router.get("/clients/:clientId/deliveries", route(async (req, res) => {
  const { clientId } = await scope(req, true);
  const result = await studioDeliveries(clientId);
  await scope(req, true);
  res.json(result);
}));
router.post("/clients/:clientId/preview", route(async (req, res) => {
  const { client, config } = await scope(req, true);
  strict(req.body, ["phase"]);
  const phase = req.body.phase;
  if (!["reference", "final"].includes(phase)) fail(400, "Select reference or final approval phase.");
  const settings = automationSettings(await read("creativeStudio/defaults"), config.automation);
  const now = Date.now();
  const example = { id: "preview-example", title: "Example campaign post", type: "Post", timezone: settings.timezone, plannedAt: new Date(now + 7 * 86400000).toISOString(), productionDueDate: new Date(now + 5 * 86400000).toISOString().slice(0, 10), productionDueTime: "17:00" };
  const { subject, body } = renderStudioEmail(example, client, settings, phase, "reminder", { firstName: "Alex", lastName: "Morgan", name: "Alex Morgan" });
  res.json({ subject, body, deliveryEnabled: deliveryEnabled() && config.enabled === true && settings.enabled && settings[phase as "reference" | "final"].enabled });
}));
// ── Campaigns (staff-only) ─────────────────────────────────────────────────

router.get("/clients/:clientId/campaigns", route(async (req, res) => {
  const { clientId } = await staffScope(req, false, true);
  const campaigns = sortCampaigns(values(await read(`creativeStudio/campaigns/${clientId}`)));
  res.json({ campaigns });
}));

router.post("/clients/:clientId/campaigns", route(async (req, res) => {
  const { clientId } = await staffScope(req, false, true);
  strict(req.body, ["name", "defaults", "workflowType", "color", "startDate", "endDate"]);
  const name = text(req.body.name, 120, true);
  const defaults = parseCampaignDefaults(req.body.defaults);
  const workflowType = resolveWorkflowType(req.body.workflowType, "campaign");
  const startDate = parseFlightDate(req.body.startDate, "Start date");
  const endDate = parseFlightDate(req.body.endDate, "End date");
  if (startDate && endDate && startDate > endDate) {
    fail(400, "Flight end date must be on or after the start date.");
  }
  const normalizedName = normalizeCampaignName(name);
  const existing = values(await read(`creativeStudio/campaigns/${clientId}`));
  const dup = existing.find(c => normalizeCampaignName(String(c.name ?? "")) === normalizedName);
  if (dup) {
    fail(
      409,
      dup.archived
        ? `An archived campaign named "${dup.name}" already exists for this client. Restore it from Control Centre instead.`
        : `A campaign named "${dup.name}" already exists for this client.`,
      "DUPLICATE_CAMPAIGN"
    );
  }
  const color = resolveWorkflowColor(req.body.color, existing);
  const now = Date.now(), id = randomUUID(), uid = ctx(req).uid;
  const record: RecordData = {
    id, clientId, name, normalizedName, workflowType, color,
    startDate, endDate,
    stage: computeWorkflowStage({ workflowType }),
    calendarShared: false,
    archived: false, archivedAt: null, defaults,
    approvals: {}, mergedIntoCalendar: null,
    inputs: {}, decks: {}, influencerPlans: {}, tracker: {},
    revision: 1, createdAt: now, createdBy: uid, updatedAt: now, updatedBy: uid,
  };
  await db().ref(`creativeStudio/campaigns/${clientId}/${id}`).set(record);
  res.status(201).json({ campaign: projectCampaign(record) });
}));

router.patch("/clients/:clientId/campaigns/:campaignId", route(async (req, res) => {
  const { clientId } = await staffScope(req, true, true);
  const campaignId = String(req.params.campaignId);
  if (!safeKey(campaignId)) fail(400, "Invalid campaign.");
  strict(req.body, ["revision", "name", "archived", "defaults", "workflowType", "color", "startDate", "endDate"]);
  if (!Number.isInteger(req.body.revision) || req.body.revision < 1) fail(400, "Current revision required.");
  const nextName = req.body.name !== undefined ? text(req.body.name, 120, true) : undefined;
  if (req.body.archived !== undefined && typeof req.body.archived !== "boolean") fail(400, "archived must be a boolean.");
  const nextDefaults = req.body.defaults !== undefined ? parseCampaignDefaults(req.body.defaults) : undefined;
  const nextWorkflowType = req.body.workflowType !== undefined ? resolveWorkflowType(req.body.workflowType) : undefined;
  const nextColor = req.body.color !== undefined ? resolveWorkflowColor(req.body.color) : undefined;
  const nextStartDate = req.body.startDate !== undefined ? parseFlightDate(req.body.startDate, "Start date") : undefined;
  const nextEndDate = req.body.endDate !== undefined ? parseFlightDate(req.body.endDate, "End date") : undefined;
  if (
    nextName === undefined && req.body.archived === undefined && nextDefaults === undefined &&
    nextWorkflowType === undefined && nextColor === undefined && nextStartDate === undefined && nextEndDate === undefined
  ) {
    fail(400, "Provide a name, archived state, workflow type, colour, flight dates, or defaults to update.");
  }

  if (nextName !== undefined) {
    const normalized = normalizeCampaignName(nextName);
    const existing = values(await read(`creativeStudio/campaigns/${clientId}`));
    const dup = existing.find(c => c.id !== campaignId && normalizeCampaignName(String(c.name ?? "")) === normalized);
    if (dup) {
      fail(409, `A campaign named "${dup.name}" already exists for this client.`, "DUPLICATE_CAMPAIGN");
    }
  }

  const ref = db().ref(`creativeStudio/campaigns/${clientId}/${campaignId}`);
  const now = Date.now(), uid = ctx(req).uid;
  let notFound = false;
  const retain = () => {};
  ref.on("value", retain, () => {});
  try {
    const snap = await ref.once("value");
    if (!snap.val()) fail(404, "Campaign not found.");
    const result = await ref.transaction(raw => {
      if (!raw) { notFound = true; return; }
      if (raw.revision !== req.body.revision) return;
      const updated: RecordData = { ...raw, revision: raw.revision + 1, updatedAt: now, updatedBy: uid };
      if (nextName !== undefined) {
        updated.name = nextName;
        updated.normalizedName = normalizeCampaignName(nextName);
      }
      if (req.body.archived !== undefined) {
        updated.archived = req.body.archived;
        updated.archivedAt = req.body.archived ? (raw.archived ? raw.archivedAt ?? now : now) : null;
      }
      if (nextDefaults !== undefined) {
        updated.defaults = nextDefaults;
      }
      if (nextWorkflowType !== undefined) {
        updated.workflowType = nextWorkflowType;
      }
      if (nextColor !== undefined) {
        updated.color = nextColor;
      }
      if (nextStartDate !== undefined) {
        updated.startDate = nextStartDate;
      }
      if (nextEndDate !== undefined) {
        updated.endDate = nextEndDate;
      }
      if (updated.startDate && updated.endDate && updated.startDate > updated.endDate) {
        fail(400, "Flight end date must be on or after the start date.");
      }
      updated.stage = computeWorkflowStage(updated);
      return updated;
    }, undefined, false);
    if (notFound) fail(404, "Campaign not found.");
    if (!result.committed) fail(409, "This campaign changed. Reload before trying again.", "REVISION_CONFLICT");
    res.json({ campaign: projectCampaign(result.snapshot.val()) });
  } finally {
    ref.off("value", retain);
  }
}));

router.post("/clients/:clientId/campaigns/:campaignId/bulk-action", route(async (req, res) => {
  const { clientId } = await staffScope(req, false, false);
  const campaignId = String(req.params.campaignId);
  const isAlwaysOn = campaignId === ALWAYS_ON_CAMPAIGN_ID;
  if (!isAlwaysOn && !safeKey(campaignId)) fail(400, "Invalid campaign.");
  strict(req.body, ["action", "overwrite", "phase", "approverUid"]);
  const action = String(req.body.action || "");
  if (!["share", "unshare", "archive", "restore", "apply_defaults", "request_approval"].includes(action)) {
    fail(400, "Unsupported bulk action.");
  }
  const overwrite = req.body.overwrite === true;
  if (action === "request_approval") {
    if (!["reference", "final"].includes(req.body.phase)) fail(400, "Invalid approval phase.");
    await checkApprover(clientId, req.body.approverUid);
  }

  let campaign: RecordData | null = null;
  if (!isAlwaysOn) {
    campaign = await read(`creativeStudio/campaigns/${clientId}/${campaignId}`);
    if (!campaign) fail(404, "Campaign not found.");
  }
  if (action === "apply_defaults") {
    if (!campaign) fail(400, "Shared defaults are only available on named campaigns.");
  }
  if (action === "request_approval" && req.body.phase === "final" && campaign) {
    assertWorkflowReadyForFinalContent(campaign);
  }

  const allItems = values(await read(`creativeStudio/items/${clientId}`))
    .filter(item => item.campaignId === campaignId);

  const now = Date.now();
  const uid = ctx(req).uid;
  const updated: RecordData[] = [];
  const skipped: { id: string; title: string; reason: string }[] = [];
  const defaults = campaign ? projectCampaign(campaign).defaults : null;

  for (const item of allItems) {
    if (action !== "restore" && item.archived) {
      skipped.push({ id: item.id, title: item.title || "Untitled", reason: "Archived" });
      continue;
    }
    if (action === "restore" && !item.archived) {
      skipped.push({ id: item.id, title: item.title || "Untitled", reason: "Not archived" });
      continue;
    }
    if (action === "share" && item.shared) {
      skipped.push({ id: item.id, title: item.title || "Untitled", reason: "Already shared" });
      continue;
    }
    if (action === "unshare" && !item.shared) {
      skipped.push({ id: item.id, title: item.title || "Untitled", reason: "Not shared" });
      continue;
    }
    if (action === "request_approval") {
      if (req.body.phase === "final" && !campaign && item.approvals?.reference?.status !== "approved") {
        skipped.push({ id: item.id, title: item.title || "Untitled", reason: "Needs reference approval first" });
        continue;
      }
      const phaseAssets = values(item.assets).filter(a => a.phase === req.body.phase);
      if (!phaseAssets.length) {
        skipped.push({ id: item.id, title: item.title || "Untitled", reason: `No ${req.body.phase} assets yet` });
        continue;
      }
    }

    const ref = db().ref(`creativeStudio/items/${clientId}/${item.id}`);
    const retain = () => {};
    ref.on("value", retain, () => {});
    try {
      await ref.once("value");
      let skipReason: string | null = null;
      const result = await ref.transaction(raw => {
        if (!raw) { skipReason = "Not found"; return; }
        if (action !== "restore" && raw.archived) { skipReason = "Archived"; return; }
        const next: RecordData = { ...raw };
        if (action === "share") {
          if (next.shared) { skipReason = "Already shared"; return; }
          next.shared = true;
        } else if (action === "unshare") {
          if (!next.shared) { skipReason = "Not shared"; return; }
          next.shared = false;
          invalidate(next);
        } else if (action === "archive") {
          next.archived = true;
          next.scheduled = null;
          next.reminderEpoch = now;
        } else if (action === "restore") {
          if (!next.archived) { skipReason = "Not archived"; return; }
          next.archived = false;
          next.reminderEpoch = now;
        } else if (action === "apply_defaults" && defaults) {
          let changed = false;
          let hashtagsChanged = false;
          if (defaults.platforms.length && (overwrite || !Array.isArray(next.platforms) || next.platforms.length === 0)) {
            if (JSON.stringify(next.platforms || []) !== JSON.stringify(defaults.platforms)) {
              next.platforms = [...defaults.platforms];
              changed = true;
            }
          }
          if (defaults.hashtags.length && (overwrite || !Array.isArray(next.hashtags) || next.hashtags.length === 0)) {
            if (JSON.stringify(next.hashtags || []) !== JSON.stringify(defaults.hashtags)) {
              next.hashtags = [...defaults.hashtags];
              changed = true;
              hashtagsChanged = true;
            }
          }
          if (defaults.previewSpecId && (overwrite || !next.previewSpecId)) {
            if (next.previewSpecId !== defaults.previewSpecId) {
              next.previewSpecId = defaults.previewSpecId;
              changed = true;
            }
          }
          if (defaults.profileHandle && (overwrite || !next.profileHandle)) {
            if (next.profileHandle !== defaults.profileHandle) {
              next.profileHandle = defaults.profileHandle;
              changed = true;
            }
          }
          if (defaults.profileName && (overwrite || !next.profileName)) {
            if (next.profileName !== defaults.profileName) {
              next.profileName = defaults.profileName;
              changed = true;
            }
          }
          if (!changed) { skipReason = "Already matches defaults"; return; }
          if (hashtagsChanged && next.approvals?.final?.status === "approved") {
            invalidate(next, "final");
          }
        } else if (action === "request_approval") {
          const phase = req.body.phase as "reference" | "final";
          if (phase === "final" && !campaign && next.approvals?.reference?.status !== "approved") {
            skipReason = "Needs reference approval first"; return;
          }
          const phaseAssets = values(next.assets).filter(a => a.phase === phase);
          if (!phaseAssets.length) {
            skipReason = `No ${phase} assets yet`; return;
          }
          if (phase === "reference") invalidate(next);
          next.shared = true;
          next.scheduled = null;
          next.approvals ??= {};
          next.approvals[phase] = {
            revision: (next.revision ?? 1) + 1,
            approverUid: req.body.approverUid,
            status: "pending",
            requestedAt: now,
            requestedBy: uid,
            snapshot: {
              title: next.title, type: next.type, caption: next.caption ?? "", description: next.description ?? "",
              hashtags: Array.isArray(next.hashtags) ? next.hashtags : [],
              platforms: next.platforms ?? [], plannedAt: next.plannedAt ?? null, timezone: next.timezone ?? "Asia/Kolkata",
              assets: Object.fromEntries(phaseAssets.map(a => [a.id, a])),
            },
          };
          next.stage = phase === "reference" ? "reference_review" : "final_review";
          next.reminderEpoch = now;
        }
        next.revision = (next.revision ?? 1) + 1;
        next.updatedAt = now;
        audit(next, uid, `campaign_bulk_${action}`, now, { campaignId });
        return next;
      }, undefined, false);

      if (result.committed && result.snapshot.val()) {
        updated.push(project(result.snapshot.val(), false));
      } else {
        skipped.push({ id: item.id, title: item.title || "Untitled", reason: skipReason || "Conflict" });
      }
    } finally {
      ref.off("value", retain);
    }
  }

  res.json({ action, campaignId, updatedCount: updated.length, skippedCount: skipped.length, updated, skipped });
}));

// ── BAU & Campaign Workflows (staff + authorized external clients) ─────────

async function loadWorkflow(clientId: string, workflowId: string, external: boolean): Promise<RecordData> {
  if (!safeKey(workflowId)) fail(400, "Invalid workflow.");
  const wf = await read(`creativeStudio/campaigns/${clientId}/${workflowId}`);
  if (!wf || (external && wf.archived === true)) fail(404, "Workflow not found.");
  return wf as RecordData;
}

async function mutateWorkflow(
  clientId: string,
  workflowId: string,
  expectedRevision: number | null,
  transform: (wf: RecordData, now: number) => void,
  uid: string
): Promise<RecordData> {
  const ref = db().ref(`creativeStudio/campaigns/${clientId}/${workflowId}`);
  const now = Date.now();
  let notFound = false;
  const retain = () => {};
  ref.on("value", retain, () => {});
  try {
    await ref.once("value");
    const result = await ref.transaction(raw => {
      if (!raw) { notFound = true; return; }
      if (expectedRevision !== null && raw.revision !== expectedRevision) return;
      const next = structuredClone(raw);
      transform(next, now);
      next.stage = computeWorkflowStage(next);
      next.revision = Number(raw.revision ?? 1) + 1;
      next.updatedAt = now;
      next.updatedBy = uid;
      return next;
    }, undefined, false);
    if (notFound) fail(404, "Workflow not found.");
    if (!result.committed) fail(409, "This workflow changed. Reload before trying again.", "REVISION_CONFLICT");
    return result.snapshot.val() as RecordData;
  } finally {
    ref.off("value", retain);
  }
}

router.get("/clients/:clientId/workflows", route(async (req, res) => {
  const { clientId } = await scope(req);
  const externalView = ctx(req).external || req.query.preview === "client";
  const all = values(await read(`creativeStudio/campaigns/${clientId}`))
    .filter(w => !externalView || w.archived !== true)
    .map(w => projectWorkflow(w, externalView))
    .sort((a, b) => {
      if (a.archived !== b.archived) return a.archived ? 1 : -1;
      return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
    });
  await scope(req);
  res.json({ workflows: all, colorPalette: WORKFLOW_COLOR_PALETTE, bannerSpecs: BANNER_PLACEMENT_SPECS });
}));

router.get("/clients/:clientId/workflows/:workflowId", route(async (req, res) => {
  const { clientId } = await scope(req);
  const externalView = ctx(req).external || req.query.preview === "client";
  const wf = await loadWorkflow(clientId, String(req.params.workflowId), externalView);
  const deliverables = values(await read(`creativeStudio/items/${clientId}`))
    .filter(i => i.campaignId === wf.id && (!externalView || (i.shared && !i.archived)))
    .map(i => project(i, externalView));
  await scope(req);
  res.json({ workflow: projectWorkflow(wf, externalView), deliverables });
}));

// Delete a specific BAU or Campaign track (scoped ONLY to this track — never client-level data)
// Body: { deleteAssets?: boolean }. When deleteAssets is false, uploaded files are preserved in Control Center Repository with an expiry date.
router.delete("/clients/:clientId/workflows/:workflowId", route(async (req, res) => {
  const { clientId } = await staffScope(req, false, false);
  const workflowId = String(req.params.workflowId);
  if (!safeKey(workflowId)) fail(400, "Invalid track.");
  const body = req.body && typeof req.body === "object" ? req.body : {};
  strict(body, ["deleteAssets"]);
  if (body.deleteAssets !== undefined && typeof body.deleteAssets !== "boolean") {
    fail(400, "deleteAssets must be a boolean.");
  }
  const deleteAssets = body.deleteAssets === true;

  const wf = await loadWorkflow(clientId, workflowId, false);
  const allItems = values(await read(`creativeStudio/items/${clientId}`));
  const trackItems = allItems.filter(i => i && String(i.campaignId ?? "") === workflowId);

  const collectedUploads: Array<{
    title: string;
    fileName: string;
    mimeType: string;
    mediaKind: string;
    sizeBytes: number;
    objectPath: string;
    uploadedAt: number;
    originSection: string;
  }> = [];

  for (const [sec, label] of [["inputs", "input"], ["decks", "deck"], ["influencerPlans", "influencer_plan"]] as const) {
    for (const entry of values(wf[sec])) {
      if (entry && entry.source === "upload" && entry.objectPath) {
        collectedUploads.push({
          title: String(entry.title || entry.fileName || label),
          fileName: String(entry.fileName || ""),
          mimeType: String(entry.mimeType || "application/octet-stream"),
          mediaKind: String(entry.mediaKind || "file"),
          sizeBytes: Number(entry.sizeBytes ?? 0),
          objectPath: String(entry.objectPath),
          uploadedAt: Number(entry.uploadedAt ?? entry.createdAt ?? Date.now()),
          originSection: label,
        });
      }
    }
  }
  for (const item of trackItems) {
    for (const asset of values(item.assets)) {
      if (asset && asset.source === "upload" && asset.objectPath) {
        collectedUploads.push({
          title: `${item.title || "Post"} — ${asset.label || asset.fileName || "Asset"}`,
          fileName: String(asset.fileName || ""),
          mimeType: String(asset.mimeType || "application/octet-stream"),
          mediaKind: String(asset.mediaKind || "file"),
          sizeBytes: Number(asset.sizeBytes ?? 0),
          objectPath: String(asset.objectPath),
          uploadedAt: Number(asset.uploadedAt ?? item.createdAt ?? Date.now()),
          originSection: "deliverable_asset",
        });
      }
    }
  }

  const now = Date.now();
  const settings = await getStorageSettings();
  const updates: Record<string, unknown> = {
    [`creativeStudio/campaigns/${clientId}/${workflowId}`]: null,
  };
  for (const item of trackItems) {
    updates[`creativeStudio/items/${clientId}/${item.id}`] = null;
  }

  let deletedBytes = 0;
  if (deleteAssets) {
    if (collectedUploads.length > 0) {
      try {
        const { bucket } = getRepositoryBucket();
        for (const u of collectedUploads) {
          try {
            await bucket.file(u.objectPath).delete({ ignoreNotFound: true });
          } catch {
            // Storage may be unconfigured in dev/test; continue removing RTDB records
          }
          deletedBytes += u.sizeBytes;
        }
      } catch {
        // Bucket unconfigured in local/test env — still remove track records
      }
      if (deletedBytes > 0) {
        await adjustStorageCounters(-deletedBytes, 0).catch(() => {});
      }
    }
  } else {
    const expiryAt = computeArchivedExpiryAt(now, settings);
    for (const u of collectedUploads) {
      const repoId = randomUUID();
      updates[`creativeStudio/repository/${clientId}/${repoId}`] = {
        id: repoId,
        clientId,
        kind: u.mimeType === "application/pdf" ? "pdf" : "file",
        source: "upload",
        title: u.title,
        fileName: u.fileName,
        mimeType: u.mimeType,
        mediaKind: u.mediaKind,
        sizeBytes: u.sizeBytes,
        objectPath: u.objectPath,
        campaignId: null,
        originType: "deleted_track",
        originTrackName: String(wf.name || "Deleted track"),
        originTrackType: wf.workflowType === "bau" ? "bau" : "campaign",
        originSection: u.originSection,
        status: "active",
        retained: false,
        expiresAt: expiryAt,
        createdAt: u.uploadedAt || now,
        updatedAt: now,
        revision: 1,
        deletedAt: null,
      };
    }
  }

  await db().ref().update(updates);
  res.json({
    deleted: true,
    workflowId,
    workflowName: String(wf.name || ""),
    deletedDeliverables: trackItems.length,
    deletedAssets: deleteAssets ? collectedUploads.length : 0,
    preservedAssets: deleteAssets ? 0 : collectedUploads.length,
  });
}));

router.get("/clients/:clientId/workflows/:workflowId/tracker", route(async (req, res) => {
  const { clientId } = await scope(req);
  const externalView = ctx(req).external || req.query.preview === "client";
  const wf = await loadWorkflow(clientId, String(req.params.workflowId), externalView);
  const eventsById = new Map<string, TrackerEvent>();
  for (const ev of values(wf.tracker)) {
    eventsById.set(String(ev.id), ev as TrackerEvent);
  }
  const items = values(await read(`creativeStudio/items/${clientId}`))
    .filter(i => i.campaignId === wf.id && (!externalView || (i.shared && !i.archived)));
  for (const item of items) {
    for (const ev of values(item.tracker)) {
      if (!eventsById.has(String(ev.id))) {
        eventsById.set(String(ev.id), ev as TrackerEvent);
      }
    }
  }
  await scope(req);
  const tracker = [...eventsById.values()].sort((a, b) => Number(a.at ?? 0) - Number(b.at ?? 0));
  res.json({ tracker });
}));

// Client-wide Change Log — aggregates ALL approvals, rejections, uploads, client shares, and workflow events
router.get("/clients/:clientId/changelog", route(async (req, res) => {
  const { clientId } = await scope(req);
  const externalView = ctx(req).external || req.query.preview === "client";
  const [rawWorkflows, rawItems, rawArchived] = await Promise.all([
    read(`creativeStudio/campaigns/${clientId}`),
    read(`creativeStudio/items/${clientId}`),
    read(`creativeStudio/changelogArchived/${clientId}`),
  ]);
  const archivedMap = (rawArchived && typeof rawArchived === "object" ? rawArchived : {}) as Record<string, RecordData>;
  const allWorkflows = values(rawWorkflows)
    .filter(w => !externalView || !w.archived);
  const allItems = values(rawItems)
    .filter(i => !externalView || (i.shared && !i.archived));
  const wfNameById = new Map(allWorkflows.map(w => [String(w.id), String(w.name || "Track")]));

  const eventsById = new Map<string, RecordData>();
  const addEvent = (ev: RecordData, contextLabel?: string) => {
    if (!ev || typeof ev !== "object" || !ev.id) return;
    const id = String(ev.id);
    if (!eventsById.has(id)) {
      const arch = archivedMap[id];
      eventsById.set(id, {
        ...ev,
        archived: Boolean(arch),
        archivedAt: arch?.archivedAt ?? null,
        ...(contextLabel && !ev.contextLabel ? { contextLabel } : {}),
      });
    }
  };

  for (const wf of allWorkflows) {
    const label = `${wf.workflowType === "bau" ? "BAU" : "Campaign"}: ${wf.name || "Track"}`;
    for (const ev of values(wf.tracker)) addEvent(ev, label);
  }
  for (const item of allItems) {
    const wfName = item.campaignId ? wfNameById.get(String(item.campaignId)) : null;
    const label = wfName ? `${wfName} · ${item.title || "Post"}` : String(item.title || "Post");
    for (const ev of values(item.tracker)) addEvent(ev, label);
  }
  await scope(req);
  const events = [...eventsById.values()].sort((a, b) => Number(b.at ?? 0) - Number(a.at ?? 0));
  res.json({ events });
}));

router.post("/clients/:clientId/changelog/archive", route(async (req, res) => {
  const { clientId } = await staffScope(req, false, false);
  const body = req.body && typeof req.body === "object" ? req.body : {};
  strict(body, ["eventIds", "archived"]);
  const rawIds = Array.isArray(body.eventIds) ? body.eventIds : [];
  const ids = rawIds.map(String).filter((id: string) => safeKey(id));
  if (ids.length === 0) fail(400, "Select at least one change log entry.");
  if (ids.length > 500) fail(400, "Too many entries in one request.");
  const archived = body.archived !== false;
  const now = Date.now();
  const actor = ctx(req).email || ctx(req).uid || "Staff";
  const updates: Record<string, unknown> = {};
  for (const id of ids) {
    updates[`creativeStudio/changelogArchived/${clientId}/${id}`] = archived
      ? { archivedAt: now, archivedBy: actor }
      : null;
  }
  await db().ref().update(updates);
  res.json({ updated: ids.length, archived });
}));

// Ensure a client has a default BAU workflow (allows both agency staff and assigned external clients to share client inputs immediately)
router.post("/clients/:clientId/workflows/ensure-bau", route(async (req, res) => {
  const { clientId } = await scope(req);
  const c = ctx(req);
  const existing = values(await read(`creativeStudio/campaigns/${clientId}`));
  const bau = existing.find(w => w && !w.archived && resolveWorkflowType(w.workflowType, "campaign") === "bau");
  if (bau) {
    res.json({ workflow: projectWorkflow(bau, c.external) });
    return;
  }
  const now = Date.now();
  const id = randomUUID();
  const name = "Monthly BAU";
  const record: RecordData = {
    id,
    clientId,
    name,
    normalizedName: normalizeCampaignName(name),
    workflowType: "bau",
    color: resolveWorkflowColor("#4F46E5", existing),
    stage: computeWorkflowStage({ workflowType: "bau" }),
    calendarShared: false,
    archived: false,
    archivedAt: null,
    defaults: {},
    approvals: {},
    mergedIntoCalendar: null,
    inputs: {},
    decks: {},
    influencerPlans: {},
    tracker: {},
    revision: 1,
    createdAt: now,
    createdBy: c.uid,
    updatedAt: now,
    updatedBy: c.uid,
  };
  await db().ref(`creativeStudio/campaigns/${clientId}/${id}`).set(record);
  res.status(201).json({ workflow: projectWorkflow(record, c.external) });
}));

// Workflow Inputs — BOTH agency staff AND assigned external clients
router.post("/clients/:clientId/workflows/:workflowId/inputs/links", route(async (req, res) => {
  const { clientId } = await scope(req);
  const c = ctx(req);
  const workflowId = String(req.params.workflowId);
  await loadWorkflow(clientId, workflowId, c.external);
  strict(req.body, ["title", "url", "category", "description"]);
  const title = text(req.body.title, 200, true);
  const url = https(req.body.url);
  const category = req.body.category !== undefined && req.body.category !== "" ? String(req.body.category) : "other";
  if (!(WORKFLOW_INPUT_CATEGORIES as readonly string[]).includes(category)) fail(400, "Invalid workflow input category.");
  const description = req.body.description === undefined ? "" : text(req.body.description, 2000, false);
  const actor = await resolveActor(req);
  const id = randomUUID();

  const wf = await mutateWorkflow(clientId, workflowId, null, (w, now) => {
    if (w.archived) fail(409, "Restore this workflow before attaching inputs.");
    w.inputs ??= {};
    w.inputs[id] = {
      id, source: "link", title, description, category, url,
      uploadedAt: now, uploadedAtIso: new Date(now).toISOString(),
      uploadedBy: actor.actorId, uploadedByName: actor.actorName, uploadedBySide: actor.actorSide,
      updatedAt: now,
    };
    appendTrackerEvent(w, makeTrackerEvent({
      at: now, actor, category: "upload", action: "input_linked",
      targetType: "input", targetId: id, targetLabel: title,
      details: { inputCategory: category },
    }));
  }, c.uid);

  res.status(201).json({ workflow: projectWorkflow(wf, c.external), input: projectWorkflowEntry(wf.inputs[id], c.external) });
}));

router.post("/clients/:clientId/workflows/:workflowId/inputs/upload", route(async (req, res) => {
  const { clientId } = await scope(req);
  const c = ctx(req);
  const workflowId = String(req.params.workflowId);
  const existingWf = await loadWorkflow(clientId, workflowId, c.external);
  if (existingWf.archived) fail(409, "Restore this workflow before uploading inputs.");
  const entryId = randomUUID();

  const uploaded = await streamCreativeUpload(req, {
    clientId,
    entryId,
    buildObjectPath: (format) => `${WORKFLOW_OBJECT_PREFIX}${clientId}/${workflowId}/inputs/${entryId}.${format.ext}`,
    uid: c.uid,
  });

  let committed = false;
  try {
    const title = text(uploaded.fields.title || uploaded.fileName.replace(/\.[^.]+$/i, ""), 200, true);
    const category = uploaded.fields.category?.trim() || "other";
    if (!(WORKFLOW_INPUT_CATEGORIES as readonly string[]).includes(category)) fail(400, "Invalid workflow input category.");
    const description = uploaded.fields.description ? text(uploaded.fields.description, 2000, false) : "";

    await scope(req);
    const actor = await resolveActor(req);

    const wf = await mutateWorkflow(clientId, workflowId, null, (w, now) => {
      if (w.archived) fail(409, "Restore this workflow before uploading inputs.");
      w.inputs ??= {};
      w.inputs[entryId] = {
        id: entryId, source: "upload", title, description, category, url: null,
        fileName: uploaded.fileName, mimeType: uploaded.format.mimeType, mediaKind: uploaded.format.mediaKind,
        sizeBytes: uploaded.sizeBytes, objectPath: uploaded.objectPath,
        uploadedAt: now, uploadedAtIso: new Date(now).toISOString(),
        uploadedBy: actor.actorId, uploadedByName: actor.actorName, uploadedBySide: actor.actorSide,
        updatedAt: now,
      };
      appendTrackerEvent(w, makeTrackerEvent({
        at: now, actor, category: "upload", action: "input_uploaded",
        targetType: "input", targetId: entryId, targetLabel: title,
        details: { inputCategory: category, fileName: uploaded.fileName, mimeType: uploaded.format.mimeType, sizeBytes: uploaded.sizeBytes },
      }));
    }, c.uid);

    await commitUploadReservation(uploaded.reservationId, uploaded.sizeBytes);
    committed = true;
    res.status(201).json({ workflow: projectWorkflow(wf, c.external), input: projectWorkflowEntry(wf.inputs[entryId], c.external) });
  } catch (err) {
    if (!committed) await uploaded.cleanup();
    throw err;
  }
}));

// Workflow Decks (BAU Deck & Campaign Deck) — Staff upload/link/share
router.post("/clients/:clientId/workflows/:workflowId/decks/links", route(async (req, res) => {
  const { clientId } = await staffScope(req, false, false);
  const workflowId = String(req.params.workflowId);
  await loadWorkflow(clientId, workflowId, false);
  strict(req.body, ["title", "url", "description", "shared"]);
  const title = text(req.body.title, 200, true);
  const url = https(req.body.url);
  const description = req.body.description === undefined ? "" : text(req.body.description, 2000, false);
  const shared = req.body.shared === true;
  const actor = await resolveActor(req);
  const id = randomUUID();

  const wf = await mutateWorkflow(clientId, workflowId, null, (w, now) => {
    if (w.archived) fail(409, "Restore this workflow before attaching decks.");
    w.decks ??= {};
    w.decks[id] = {
      id, source: "link", title, description, url, shared,
      uploadedAt: now, uploadedAtIso: new Date(now).toISOString(),
      uploadedBy: actor.actorId, uploadedByName: actor.actorName, uploadedBySide: actor.actorSide,
      updatedAt: now,
    };
    appendTrackerEvent(w, makeTrackerEvent({
      at: now, actor, category: "upload", action: "deck_linked",
      targetType: "deck", targetId: id, targetLabel: title,
      details: { shared },
    }));
  }, ctx(req).uid);

  res.status(201).json({ workflow: projectWorkflow(wf, false), deck: projectWorkflowEntry(wf.decks[id], false) });
}));

router.post("/clients/:clientId/workflows/:workflowId/decks/upload", route(async (req, res) => {
  const { clientId } = await staffScope(req, false, false);
  const workflowId = String(req.params.workflowId);
  const existingWf = await loadWorkflow(clientId, workflowId, false);
  if (existingWf.archived) fail(409, "Restore this workflow before uploading decks.");
  const entryId = randomUUID();
  const uid = ctx(req).uid;

  const uploaded = await streamCreativeUpload(req, {
    clientId,
    entryId,
    buildObjectPath: (format) => `${WORKFLOW_OBJECT_PREFIX}${clientId}/${workflowId}/decks/${entryId}.${format.ext}`,
    uid,
  });

  let committed = false;
  try {
    const title = text(uploaded.fields.title || uploaded.fileName.replace(/\.[^.]+$/i, ""), 200, true);
    const description = uploaded.fields.description ? text(uploaded.fields.description, 2000, false) : "";
    const shared = uploaded.fields.shared === "true" || uploaded.fields.shared === "1";

    await staffScope(req, false, false);
    const actor = await resolveActor(req);

    const wf = await mutateWorkflow(clientId, workflowId, null, (w, now) => {
      if (w.archived) fail(409, "Restore this workflow before uploading decks.");
      w.decks ??= {};
      w.decks[entryId] = {
        id: entryId, source: "upload", title, description, url: null, shared,
        fileName: uploaded.fileName, mimeType: uploaded.format.mimeType, mediaKind: uploaded.format.mediaKind,
        sizeBytes: uploaded.sizeBytes, objectPath: uploaded.objectPath,
        uploadedAt: now, uploadedAtIso: new Date(now).toISOString(),
        uploadedBy: actor.actorId, uploadedByName: actor.actorName, uploadedBySide: actor.actorSide,
        updatedAt: now,
      };
      appendTrackerEvent(w, makeTrackerEvent({
        at: now, actor, category: "upload", action: "deck_uploaded",
        targetType: "deck", targetId: entryId, targetLabel: title,
        details: { shared, fileName: uploaded.fileName, mimeType: uploaded.format.mimeType, sizeBytes: uploaded.sizeBytes },
      }));
    }, uid);

    await commitUploadReservation(uploaded.reservationId, uploaded.sizeBytes);
    committed = true;
    res.status(201).json({ workflow: projectWorkflow(wf, false), deck: projectWorkflowEntry(wf.decks[entryId], false) });
  } catch (err) {
    if (!committed) await uploaded.cleanup();
    throw err;
  }
}));

router.patch("/clients/:clientId/workflows/:workflowId/decks/:deckId", route(async (req, res) => {
  const { clientId } = await staffScope(req, false, false);
  const workflowId = String(req.params.workflowId), deckId = String(req.params.deckId);
  if (!safeKey(deckId)) fail(400, "Invalid deck.");
  strict(req.body, ["shared", "title", "description"]);
  if (req.body.shared !== undefined && typeof req.body.shared !== "boolean") fail(400, "shared must be a boolean.");
  const nextTitle = req.body.title !== undefined ? text(req.body.title, 200, true) : undefined;
  const nextDesc = req.body.description !== undefined ? text(req.body.description, 2000, false) : undefined;
  const actor = await resolveActor(req);

  const wf = await mutateWorkflow(clientId, workflowId, null, (w, now) => {
    const deck = w.decks?.[deckId];
    if (!deck) fail(404, "Deck not found.");
    if (req.body.shared !== undefined) deck.shared = req.body.shared;
    if (nextTitle !== undefined) deck.title = nextTitle;
    if (nextDesc !== undefined) deck.description = nextDesc;
    deck.updatedAt = now;
    if (req.body.shared !== undefined) {
      appendTrackerEvent(w, makeTrackerEvent({
        at: now, actor, category: "workflow", action: req.body.shared ? "deck_shared" : "deck_unshared",
        targetType: "deck", targetId: deckId, targetLabel: String(deck.title || "Deck"),
      }));
    }
  }, ctx(req).uid);

  res.json({ workflow: projectWorkflow(wf, false), deck: projectWorkflowEntry(wf.decks[deckId], false) });
}));

// Campaign Influencer Plans (Excel sheets & decks) — Staff upload/link/share on Campaign workflows
router.post("/clients/:clientId/workflows/:workflowId/influencer-plans/links", route(async (req, res) => {
  const { clientId } = await staffScope(req, false, false);
  const workflowId = String(req.params.workflowId);
  const existingWf = await loadWorkflow(clientId, workflowId, false);
  if (existingWf.workflowType === "bau") fail(400, "Influencer plans are only supported on Campaign workflows.");
  strict(req.body, ["title", "url", "planKind", "description", "shared"]);
  const title = text(req.body.title, 200, true);
  const url = https(req.body.url);
  const planKind = req.body.planKind !== undefined && req.body.planKind !== "" ? String(req.body.planKind) : "sheet";
  if (!(INFLUENCER_PLAN_KINDS as readonly string[]).includes(planKind)) fail(400, "Invalid influencer plan kind.");
  const description = req.body.description === undefined ? "" : text(req.body.description, 2000, false);
  const shared = req.body.shared === true;
  const actor = await resolveActor(req);
  const id = randomUUID();

  const wf = await mutateWorkflow(clientId, workflowId, null, (w, now) => {
    if (w.archived) fail(409, "Restore this workflow before attaching influencer plans.");
    if (w.workflowType === "bau") fail(400, "Influencer plans are only supported on Campaign workflows.");
    w.influencerPlans ??= {};
    w.influencerPlans[id] = {
      id, source: "link", title, description, planKind, url, shared,
      uploadedAt: now, uploadedAtIso: new Date(now).toISOString(),
      uploadedBy: actor.actorId, uploadedByName: actor.actorName, uploadedBySide: actor.actorSide,
      updatedAt: now,
    };
    appendTrackerEvent(w, makeTrackerEvent({
      at: now, actor, category: "upload", action: "influencer_plan_linked",
      targetType: "influencer_plan", targetId: id, targetLabel: title,
      details: { planKind, shared },
    }));
  }, ctx(req).uid);

  res.status(201).json({ workflow: projectWorkflow(wf, false), influencerPlan: projectWorkflowEntry(wf.influencerPlans[id], false) });
}));

router.post("/clients/:clientId/workflows/:workflowId/influencer-plans/upload", route(async (req, res) => {
  const { clientId } = await staffScope(req, false, false);
  const workflowId = String(req.params.workflowId);
  const existingWf = await loadWorkflow(clientId, workflowId, false);
  if (existingWf.archived) fail(409, "Restore this workflow before uploading influencer plans.");
  if (existingWf.workflowType === "bau") fail(400, "Influencer plans are only supported on Campaign workflows.");
  const entryId = randomUUID();
  const uid = ctx(req).uid;

  const uploaded = await streamCreativeUpload(req, {
    clientId,
    entryId,
    buildObjectPath: (format) => `${WORKFLOW_OBJECT_PREFIX}${clientId}/${workflowId}/influencer-plans/${entryId}.${format.ext}`,
    uid,
  });

  let committed = false;
  try {
    const title = text(uploaded.fields.title || uploaded.fileName.replace(/\.[^.]+$/i, ""), 200, true);
    const defaultKind = uploaded.format.mediaKind === "presentation" || uploaded.format.mediaKind === "pdf" ? "deck" : "sheet";
    const planKind = uploaded.fields.planKind?.trim() || defaultKind;
    if (!(INFLUENCER_PLAN_KINDS as readonly string[]).includes(planKind)) fail(400, "Invalid influencer plan kind.");
    const description = uploaded.fields.description ? text(uploaded.fields.description, 2000, false) : "";
    const shared = uploaded.fields.shared === "true" || uploaded.fields.shared === "1";

    await staffScope(req, false, false);
    const actor = await resolveActor(req);

    const wf = await mutateWorkflow(clientId, workflowId, null, (w, now) => {
      if (w.archived) fail(409, "Restore this workflow before uploading influencer plans.");
      if (w.workflowType === "bau") fail(400, "Influencer plans are only supported on Campaign workflows.");
      w.influencerPlans ??= {};
      w.influencerPlans[entryId] = {
        id: entryId, source: "upload", title, description, planKind, url: null, shared,
        fileName: uploaded.fileName, mimeType: uploaded.format.mimeType, mediaKind: uploaded.format.mediaKind,
        sizeBytes: uploaded.sizeBytes, objectPath: uploaded.objectPath,
        uploadedAt: now, uploadedAtIso: new Date(now).toISOString(),
        uploadedBy: actor.actorId, uploadedByName: actor.actorName, uploadedBySide: actor.actorSide,
        updatedAt: now,
      };
      appendTrackerEvent(w, makeTrackerEvent({
        at: now, actor, category: "upload", action: "influencer_plan_uploaded",
        targetType: "influencer_plan", targetId: entryId, targetLabel: title,
        details: { planKind, shared, fileName: uploaded.fileName, mimeType: uploaded.format.mimeType, sizeBytes: uploaded.sizeBytes },
      }));
    }, uid);

    await commitUploadReservation(uploaded.reservationId, uploaded.sizeBytes);
    committed = true;
    res.status(201).json({ workflow: projectWorkflow(wf, false), influencerPlan: projectWorkflowEntry(wf.influencerPlans[entryId], false) });
  } catch (err) {
    if (!committed) await uploaded.cleanup();
    throw err;
  }
}));

router.patch("/clients/:clientId/workflows/:workflowId/influencer-plans/:planId", route(async (req, res) => {
  const { clientId } = await staffScope(req, false, false);
  const workflowId = String(req.params.workflowId), planId = String(req.params.planId);
  if (!safeKey(planId)) fail(400, "Invalid influencer plan.");
  strict(req.body, ["shared", "title", "description"]);
  if (req.body.shared !== undefined && typeof req.body.shared !== "boolean") fail(400, "shared must be a boolean.");
  const nextTitle = req.body.title !== undefined ? text(req.body.title, 200, true) : undefined;
  const nextDesc = req.body.description !== undefined ? text(req.body.description, 2000, false) : undefined;
  const actor = await resolveActor(req);

  const wf = await mutateWorkflow(clientId, workflowId, null, (w, now) => {
    const plan = w.influencerPlans?.[planId];
    if (!plan) fail(404, "Influencer plan not found.");
    if (req.body.shared !== undefined) plan.shared = req.body.shared;
    if (nextTitle !== undefined) plan.title = nextTitle;
    if (nextDesc !== undefined) plan.description = nextDesc;
    plan.updatedAt = now;
    if (req.body.shared !== undefined) {
      appendTrackerEvent(w, makeTrackerEvent({
        at: now, actor, category: "workflow", action: req.body.shared ? "influencer_plan_shared" : "influencer_plan_unshared",
        targetType: "influencer_plan", targetId: planId, targetLabel: String(plan.title || "Influencer Plan"),
      }));
    }
  }, ctx(req).uid);

  res.json({ workflow: projectWorkflow(wf, false), influencerPlan: projectWorkflowEntry(wf.influencerPlans[planId], false) });
}));

// Private download stream for workflow files (inputs, decks, influencerPlans)
router.get("/clients/:clientId/workflows/:workflowId/files/:section/:fileId/download", route(async (req, res) => {
  const { clientId } = await scope(req);
  const c = ctx(req);
  const workflowId = String(req.params.workflowId);
  const section = String(req.params.section);
  const fileId = String(req.params.fileId);
  if (!["inputs", "decks", "influencerPlans"].includes(section) || !safeKey(fileId)) fail(400, "Invalid workflow file.");
  const wf = await loadWorkflow(clientId, workflowId, c.external);
  const entry = wf[section]?.[fileId];
  if (!entry || entry.source !== "upload" || !entry.objectPath) fail(404, "Workflow file not found.");
  if (c.external && section !== "inputs" && entry.shared !== true) fail(404, "Workflow file not found.");
  const expectedPrefix = `${WORKFLOW_OBJECT_PREFIX}${clientId}/${workflowId}/`;
  if (!String(entry.objectPath).startsWith(expectedPrefix)) fail(403, "Access denied.");

  const { bucket } = getRepositoryBucket();
  const file = bucket.file(entry.objectPath);
  let exists = false;
  try { [exists] = await file.exists(); } catch (err: any) { throw classifyStorageError(err); }
  if (!exists) fail(404, "Stored workflow file could not be found in private storage.");

  await scope(req);

  const mimeType = String(entry.mimeType || "application/octet-stream");
  const ext = String(entry.objectPath).split(".").pop() || "bin";
  const safeFile = sanitizeCreativeFileName(entry.fileName || `${entry.title}.${ext}`, ext);
  const disposition = req.query.inline === "1" ? "inline" : "attachment";
  res.setHeader("Content-Type", mimeType);
  res.setHeader("Content-Disposition", `${disposition}; filename="${safeFile.replace(/"/g, "")}"`);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "private, no-store");
  if (typeof entry.sizeBytes === "number" && entry.sizeBytes > 0) {
    res.setHeader("Content-Length", String(entry.sizeBytes));
  }

  await new Promise<void>((resolve, reject) => {
    const stream = file.createReadStream();
    stream.on("error", (err: any) => reject(classifyStorageError(err)));
    res.on("finish", resolve);
    stream.pipe(res);
  });
}));

function hasDeliverableAssetOrIdea(item: RecordData): boolean {
  if (!item || typeof item !== "object") return false;
  if (values(item.assets).length > 0) return true;
  if (String(item.assetLink ?? "").trim()) return true;
  if (String(item.caption ?? "").trim()) return true;
  if (String(item.description ?? "").trim()) return true;
  if (String(item.brief ?? "").trim()) return true;
  return false;
}

// Workflow Actions: share_calendar, submit_calendar, submit_deck, approve_deck_offline, decide, merge_to_calendar
router.post("/clients/:clientId/workflows/:workflowId/actions", route(async (req, res) => {
  const { clientId } = await scope(req);
  const c = ctx(req);
  const workflowId = String(req.params.workflowId);
  strict(req.body, [
    "revision", "action", "target", "approverUid", "decision", "feedback",
    "targetBauWorkflowId", "deliverableIds", "submitForApproval",
    "emailLink", "emailNote", "emailFileId", "emailFileName",
  ]);
  const b = req.body;
  if (!Number.isInteger(b.revision) || b.revision < 1) fail(400, "Current revision required.");
  if (!["share_calendar", "submit_calendar", "submit_deck", "approve_deck_offline", "decide", "merge_to_calendar"].includes(b.action)) {
    fail(400, "Unknown workflow action.");
  }
  if (b.action !== "decide") staff(req);
  if (b.action === "decide") {
    if (!c.external) fail(403, "Assigned client approver required.");
    if (!["calendar", "deck"].includes(b.target)) fail(400, "Approval target must be 'calendar' or 'deck'.");
    if (!["approved", "changes_requested"].includes(b.decision)) fail(400, "Decision must be 'approved' or 'changes_requested'.");
  }
  const feedback = b.feedback === undefined ? "" : text(b.feedback, 5000);
  const emailNote = b.emailNote === undefined ? "" : text(b.emailNote, 2000);
  const emailLink = b.emailLink !== undefined && String(b.emailLink).trim() ? https(b.emailLink) : null;
  const emailFileId = b.emailFileId !== undefined && String(b.emailFileId).trim() ? String(b.emailFileId).trim() : null;
  const emailFileName = b.emailFileName !== undefined && String(b.emailFileName).trim() ? text(b.emailFileName, 200) : null;
  if (b.action === "approve_deck_offline") {
    if (emailFileId && !safeKey(emailFileId)) fail(400, "Invalid email attachment.");
    if (!emailLink && !emailFileId) fail(400, "Attach an approval email link (HTTPS) or upload the approval email file.");
  }
  if (b.action === "decide" && b.decision === "changes_requested" && !feedback) {
    fail(400, "Feedback is required when requesting changes.");
  }
  if (["submit_calendar", "submit_deck"].includes(b.action) || (b.action === "merge_to_calendar" && b.submitForApproval === true)) {
    await checkApprover(clientId, b.approverUid);
  }

  const currentWf = await loadWorkflow(clientId, workflowId, c.external);
  if (currentWf.archived) fail(409, "Restore this workflow before taking actions.");
  const actor = await resolveActor(req);

  // Pre-load workflow deliverables if needed for calendar submit or merge
  const clientItems = ["share_calendar", "submit_calendar", "merge_to_calendar"].includes(b.action)
    ? values(await read(`creativeStudio/items/${clientId}`)).filter(i => i.campaignId === workflowId && !i.archived)
    : [];

  let targetBauWorkflowId: string | null = null;
  if (b.action === "merge_to_calendar") {
    if (currentWf.workflowType === "bau") {
      fail(400, "Only Campaign workflows can be merged into the content calendar.");
    }
    if (currentWf.approvals?.deck?.status !== "approved") {
      fail(409, "Campaign workflows require campaign deck approval before merging deliverables into the content calendar.", "WORKFLOW_STAGE_GATE");
    }
    if (b.targetBauWorkflowId !== undefined && b.targetBauWorkflowId !== null && b.targetBauWorkflowId !== "") {
      if (typeof b.targetBauWorkflowId !== "string" || !safeKey(b.targetBauWorkflowId)) fail(400, "Invalid target BAU workflow.");
      const targetBau = await read(`creativeStudio/campaigns/${clientId}/${b.targetBauWorkflowId}`);
      if (!targetBau || targetBau.archived === true || targetBau.workflowType !== "bau") {
        fail(400, "Target BAU workflow must be an active BAU workflow for this client.");
      }
      targetBauWorkflowId = b.targetBauWorkflowId;
    }
  }

  let deliverablesToMerge: RecordData[] = [];
  if (b.action === "merge_to_calendar") {
    if (Array.isArray(b.deliverableIds) && b.deliverableIds.length > 0) {
      const requested = new Set(b.deliverableIds.map(String));
      deliverablesToMerge = clientItems.filter(i => requested.has(i.id));
      if (deliverablesToMerge.length !== requested.size) {
        fail(400, "All selected deliverables must belong to this campaign and be active.");
      }
    } else {
      deliverablesToMerge = clientItems;
    }
    if (!deliverablesToMerge.length) {
      fail(400, "Create at least one campaign deliverable before merging into the content calendar.");
    }
  }

  const wf = await mutateWorkflow(clientId, workflowId, b.revision, (w, now) => {
    if (w.archived) fail(409, "Restore this workflow before taking actions.");
    const wfType = w.workflowType === "bau" ? "bau" : "campaign";
    w.approvals ??= {};

    if (b.action === "share_calendar") {
      if (wfType === "bau") {
        if (clientItems.length === 0) {
          fail(409, "Attach a content calendar (import Excel or add at least one post) before sending to the client.", "WORKFLOW_STAGE_GATE");
        }
        if (!clientItems.some(hasDeliverableAssetOrIdea)) {
          fail(409, "Attach at least one asset (file or link) or asset idea (caption/brief) to a calendar post before sending to the client.", "WORKFLOW_STAGE_GATE");
        }
      }
      w.calendarShared = true;
      appendTrackerEvent(w, makeTrackerEvent({
        at: now, actor, category: "workflow", action: "calendar_shared",
        targetType: "calendar", targetId: w.id, targetLabel: `${w.name} — Content Calendar`,
      }));
    }

    if (b.action === "submit_calendar") {
      if (wfType === "bau") {
        if (clientItems.length === 0) {
          fail(409, "Attach a content calendar (import Excel or add at least one post) before sending to the client.", "WORKFLOW_STAGE_GATE");
        }
        if (!clientItems.some(hasDeliverableAssetOrIdea)) {
          fail(409, "Attach at least one asset (file or link) or asset idea (caption/brief) to a calendar post before sending to the client.", "WORKFLOW_STAGE_GATE");
        }
      }
      if (wfType === "campaign") {
        if (w.approvals.deck?.status !== "approved") {
          fail(409, "Campaign workflows require campaign deck approval before submitting the content calendar.", "WORKFLOW_STAGE_GATE");
        }
        if (!w.mergedIntoCalendar) {
          fail(409, "Merge campaign deliverables into the content calendar before submitting the calendar for approval.", "WORKFLOW_STAGE_GATE");
        }
      }
      w.calendarShared = true;
      w.approvals.calendar = {
        status: "pending",
        revision: Number(w.revision ?? 1) + 1,
        approverUid: b.approverUid,
        requestedAt: now,
        requestedAtIso: new Date(now).toISOString(),
        requestedBy: actor.actorId,
        requestedByName: actor.actorName,
        requestedBySide: actor.actorSide,
        feedback: "",
      };
      appendTrackerEvent(w, makeTrackerEvent({
        at: now, actor, category: "approval", action: "calendar_submitted",
        targetType: "calendar", targetId: w.id, targetLabel: `${w.name} — Content Calendar`,
        details: { approverUid: b.approverUid },
      }));
    }

    if (b.action === "submit_deck") {
      const decksList = values(w.decks);
      if (!decksList.length) {
        fail(400, "Upload or link a deck before submitting for approval.");
      }
      // Automatically share attached decks so the client approver can review them.
      for (const d of decksList) {
        if (w.decks?.[d.id]) w.decks[d.id].shared = true;
      }
      w.approvals.deck = {
        status: "pending",
        revision: Number(w.revision ?? 1) + 1,
        approverUid: b.approverUid,
        requestedAt: now,
        requestedAtIso: new Date(now).toISOString(),
        requestedBy: actor.actorId,
        requestedByName: actor.actorName,
        requestedBySide: actor.actorSide,
        feedback: "",
      };
      appendTrackerEvent(w, makeTrackerEvent({
        at: now, actor, category: "approval", action: "deck_submitted",
        targetType: "deck", targetId: w.id, targetLabel: `${w.name} — Deck`,
        details: { approverUid: b.approverUid, deckCount: decksList.length },
      }));
    }

    if (b.action === "approve_deck_offline") {
      if (wfType !== "campaign") {
        fail(400, "Offline deck approval is only available on Campaign workflows.");
      }
      const decksList = values(w.decks);
      if (!decksList.length) {
        fail(400, "Upload or link a campaign deck before approving.");
      }
      if (emailFileId && !w.inputs?.[emailFileId]) {
        fail(400, "Attached email file was not found on this campaign.");
      }
      for (const d of decksList) {
        if (w.decks?.[d.id]) w.decks[d.id].shared = true;
      }
      const attachedFile = emailFileId ? w.inputs?.[emailFileId] : null;
      w.approvals.deck = {
        status: "approved",
        approvalSource: "offline_email",
        revision: Number(w.revision ?? 1) + 1,
        approverUid: null,
        requestedAt: w.approvals.deck?.requestedAt ?? now,
        requestedAtIso: w.approvals.deck?.requestedAtIso ?? new Date(now).toISOString(),
        requestedBy: w.approvals.deck?.requestedBy ?? actor.actorId,
        requestedByName: w.approvals.deck?.requestedByName ?? actor.actorName,
        requestedBySide: w.approvals.deck?.requestedBySide ?? actor.actorSide,
        decidedAt: now,
        decidedAtIso: new Date(now).toISOString(),
        decidedBy: actor.actorId,
        decidedByName: actor.actorName,
        decidedBySide: actor.actorSide,
        feedback: emailNote,
        emailLink,
        emailFileId: attachedFile ? emailFileId : null,
        emailFileName: attachedFile ? (attachedFile.fileName || emailFileName || attachedFile.title) : null,
      };
      appendTrackerEvent(w, makeTrackerEvent({
        at: now, actor, category: "approval", action: "deck_approved_offline",
        targetType: "deck", targetId: w.id, targetLabel: `${w.name} — Deck (Offline Email Approval)`,
        details: { approvalSource: "offline_email", emailLink, emailFileName: w.approvals.deck.emailFileName, note: emailNote },
      }));
    }

    if (b.action === "decide") {
      const target = b.target as "calendar" | "deck";
      const approval = w.approvals[target];
      if (!approval || approval.status !== "pending" || approval.approverUid !== c.uid) {
        fail(403, "No pending approval assigned to you.");
      }
      approval.status = b.decision;
      approval.feedback = feedback;
      approval.decidedAt = now;
      approval.decidedAtIso = new Date(now).toISOString();
      approval.decidedBy = actor.actorId;
      approval.decidedByName = actor.actorName;
      approval.decidedBySide = actor.actorSide;
      appendTrackerEvent(w, makeTrackerEvent({
        at: now, actor, category: "approval",
        action: `${target}_${b.decision}`,
        targetType: target, targetId: w.id,
        targetLabel: `${w.name} — ${target === "calendar" ? "Content Calendar" : "Deck"}`,
        ...(feedback ? { details: { feedback } } : {}),
      }));
    }

    if (b.action === "merge_to_calendar") {
      if (wfType !== "campaign") fail(400, "Only Campaign workflows can be merged into the content calendar.");
      if (w.approvals.deck?.status !== "approved") {
        fail(409, "Campaign workflows require campaign deck approval before merging deliverables into the content calendar.", "WORKFLOW_STAGE_GATE");
      }
      const mergedIds = deliverablesToMerge.map(d => d.id);
      w.calendarShared = true;
      w.mergedIntoCalendar = {
        at: now,
        atIso: new Date(now).toISOString(),
        actorId: actor.actorId,
        actorName: actor.actorName,
        actorSide: actor.actorSide,
        mergedDeliverableIds: mergedIds,
        mergedCount: mergedIds.length,
        targetBauWorkflowId,
      };
      appendTrackerEvent(w, makeTrackerEvent({
        at: now, actor, category: "workflow", action: "merged_into_calendar",
        targetType: "calendar", targetId: w.id, targetLabel: `${w.name} — Content Calendar`,
        details: { mergedCount: mergedIds.length, mergedDeliverableIds: mergedIds, targetBauWorkflowId },
      }));

      if (b.submitForApproval === true) {
        w.approvals.calendar = {
          status: "pending",
          revision: Number(w.revision ?? 1) + 1,
          approverUid: b.approverUid,
          requestedAt: now,
          requestedAtIso: new Date(now).toISOString(),
          requestedBy: actor.actorId,
          requestedByName: actor.actorName,
          requestedBySide: actor.actorSide,
          feedback: "",
        };
        appendTrackerEvent(w, makeTrackerEvent({
          at: now, actor, category: "approval", action: "calendar_submitted",
          targetType: "calendar", targetId: w.id, targetLabel: `${w.name} — Content Calendar`,
          details: { approverUid: b.approverUid, submittedWithMerge: true },
        }));
      }
    }
  }, c.uid);

  // Mark merged deliverables in RTDB when merge_to_calendar succeeded
  if (b.action === "merge_to_calendar" && deliverablesToMerge.length > 0) {
    const mergeNow = wf.mergedIntoCalendar?.at ?? Date.now();
    const mergeIso = wf.mergedIntoCalendar?.atIso ?? new Date(mergeNow).toISOString();
    await Promise.all(deliverablesToMerge.map(async d => {
      const ref = db().ref(`creativeStudio/items/${clientId}/${d.id}`);
      const retain = () => {};
      ref.on("value", retain, () => {});
      try {
        await ref.once("value");
        await ref.transaction(raw => {
          if (!raw || raw.archived) return;
          const next = structuredClone(raw);
          next.inCalendar = true;
          next.shared = true;
          next.mergedIntoCalendarAt = mergeNow;
          next.mergedIntoCalendarAtIso = mergeIso;
          next.mergedIntoCalendarBy = actor.actorId;
          next.mergedIntoCalendarByName = actor.actorName;
          next.mergedIntoCalendarBySide = actor.actorSide;
          next.revision = Number(raw.revision ?? 1) + 1;
          next.updatedAt = mergeNow;
          audit(next, actor.actorId, "merged_into_calendar", mergeNow, { workflowId });
          appendTrackerEvent(next, makeTrackerEvent({
            at: mergeNow, actor, category: "workflow", action: "merged_into_calendar",
            targetType: "deliverable", targetId: next.id, targetLabel: String(next.title || "Deliverable"),
            details: { workflowId, targetBauWorkflowId },
          }));
          return next;
        }, undefined, false);
      } finally {
        ref.off("value", retain);
      }
    }));
  }

  // Share workflow calendar deliverables with the client on share_calendar / submit_calendar
  if ((b.action === "share_calendar" || b.action === "submit_calendar") && clientItems.length > 0) {
    const shareNow = Date.now();
    const toShare = clientItems.filter(d => !d.archived && d.campaignId === workflowId && (!d.shared || !d.inCalendar));
    await Promise.all(toShare.map(async d => {
      const ref = db().ref(`creativeStudio/items/${clientId}/${d.id}`);
      const retain = () => {};
      ref.on("value", retain, () => {});
      try {
        await ref.once("value");
        await ref.transaction(raw => {
          if (!raw || raw.archived) return;
          const next = structuredClone(raw);
          next.inCalendar = true;
          next.shared = true;
          next.revision = Number(raw.revision ?? 1) + 1;
          next.updatedAt = shareNow;
          audit(next, actor.actorId, "calendar_shared", shareNow, { workflowId });
          return next;
        }, undefined, false);
      } finally {
        ref.off("value", retain);
      }
    }));
  }

  res.json({ workflow: projectWorkflow(wf, c.external) });
}));

// ── Schema-Based Calendar Import (staff-only) ──────────────────────────────

function bufferSpreadsheetUpload(req: Request): Promise<{
  fields: Record<string, string>;
  fileName: string;
  formatKey: "xlsx" | "csv";
  buffer: Buffer;
}> {
  const ct = String(req.headers["content-type"] ?? "").toLowerCase();
  if (!ct.includes("multipart/form-data")) fail(400, "Upload a CSV or XLSX spreadsheet using multipart/form-data.");
  const MAX_IMPORT_BYTES = 10 * 1024 * 1024;
  return new Promise((resolve, reject) => {
    const formFields: Record<string, string> = {};
    let fileSeen = false;
    let fileName = "";
    let formatKey: "xlsx" | "csv" | null = null;
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let aborted = false;

    const abortWith = (err: Error) => {
      if (aborted) return;
      aborted = true;
      reject(err);
    };

    const bb = Busboy({
      headers: req.headers,
      limits: { files: 1, fileSize: MAX_IMPORT_BYTES, fields: 20, fieldSize: 32768 },
    });

    bb.on("field", (name, val) => { formFields[name] = val; });

    bb.on("file", (_fieldName, fileStream, info) => {
      if (fileSeen) { fileStream.resume(); return; }
      fileSeen = true;
      const rawName = info.filename || "";
      const mime = String(info.mimeType || "").toLowerCase();
      const format = detectCreativeUploadFormat(rawName, mime);
      if (!format || (format.formatKey !== "xlsx" && format.formatKey !== "csv")) {
        fileStream.resume();
        abortWith(new StudioError(400, "Calendar import supports .xlsx and .csv spreadsheets."));
        return;
      }
      formatKey = format.formatKey;
      fileName = sanitizeCreativeFileName(rawName, format.ext);

      fileStream.on("data", (chunk: Buffer) => {
        if (aborted) return;
        totalBytes += chunk.length;
        if (totalBytes > MAX_IMPORT_BYTES) {
          fileStream.resume();
          abortWith(new StudioError(413, "Spreadsheet exceeds the 10 MB import size limit."));
          return;
        }
        chunks.push(chunk);
      });
      fileStream.on("limit", () => abortWith(new StudioError(413, "Spreadsheet exceeds the 10 MB import size limit.")));
      fileStream.on("error", (err: Error) => abortWith(new StudioError(400, `Upload error: ${err.message}`)));
    });

    bb.on("error", (err: Error) => abortWith(new StudioError(400, `Upload error: ${err.message}`)));
    bb.on("finish", () => {
      if (aborted) return;
      if (!fileSeen || !formatKey) {
        abortWith(new StudioError(400, "A .xlsx or .csv spreadsheet file is required."));
        return;
      }
      const buffer = Buffer.concat(chunks);
      if (buffer.length === 0) {
        abortWith(new StudioError(400, "Uploaded spreadsheet is empty."));
        return;
      }
      const spec = formatKey === "xlsx" ? detectCreativeUploadFormat("a.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")! : detectCreativeUploadFormat("a.csv", "text/csv")!;
      if (!validateCreativeMagic(buffer, spec)) {
        abortWith(new StudioError(400, `Invalid ${formatKey.toUpperCase()} file signature.`));
        return;
      }
      resolve({ fields: formFields, fileName, formatKey, buffer });
    });

    req.pipe(bb);
  });
}

async function resolveClientEditorsMap(client: RecordData, config: RecordData): Promise<{
  byEmail: Map<string, string>;
  byId: Set<string>;
}> {
  const allUsers = values(await read("users"));
  const byEmail = new Map<string, string>();
  const byId = new Set<string>();
  for (const u of allUsers) {
    if (u.disabled === true || u.active === false || u.archived) continue;
    if (!permissions(u, client, config).editor) continue;
    const id = String(u.id);
    byId.add(id);
    if (typeof u.email === "string" && u.email) byEmail.set(u.email.toLowerCase(), id);
  }
  return { byEmail, byId };
}

router.get("/clients/:clientId/calendar-import/template", route(async (req, res) => {
  await staffScope(req, false, true);
  const format = String(req.query.format || "xlsx").toLowerCase();
  if (format === "json") {
    res.json({ schema: CALENDAR_IMPORT_SCHEMA });
    return;
  }
  if (format === "csv") {
    const csv = generateCalendarTemplateCsv();
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="creative-studio-calendar-template.csv"');
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.send(csv);
    return;
  }
  if (format === "xlsx") {
    const buf = await generateCalendarTemplateXlsx();
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", 'attachment; filename="creative-studio-calendar-template.xlsx"');
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.send(buf);
    return;
  }
  fail(400, "Unsupported template format. Use 'xlsx', 'csv', or 'json'.");
}));

router.post("/clients/:clientId/calendar-import/preview", route(async (req, res) => {
  const { clientId, client, config } = await staffScope(req, false, false);
  const uploaded = await bufferSpreadsheetUpload(req);

  let overrideMapping: RecordData | null = null;
  if (uploaded.fields.columnMapping?.trim()) {
    try { overrideMapping = JSON.parse(uploaded.fields.columnMapping); }
    catch { fail(400, "columnMapping must be valid JSON."); }
  }
  if (uploaded.fields.workflowId?.trim()) {
    await validateCampaignRef(clientId, uploaded.fields.workflowId.trim(), null);
  }

  const editors = await resolveClientEditorsMap(client, config);
  const defaultOwnerId = uploaded.fields.defaultOwnerId?.trim() || String(ctx(req).user.id);
  if (!editors.byId.has(defaultOwnerId)) fail(400, "Select an authorized active creative owner as defaultOwnerId.");
  const defaultTimezone = uploaded.fields.defaultTimezone?.trim()
    ? timezone(uploaded.fields.defaultTimezone.trim())
    : String(config.timezone || "Asia/Kolkata");

  const { headers, rows } = await parseSpreadsheetBuffer(uploaded.buffer, uploaded.formatKey);
  if (!headers.length) fail(400, "Uploaded spreadsheet has no header row.");
  const { suggestedMapping, appliedMapping } = suggestColumnMapping(headers, overrideMapping);
  const validated = validateCalendarImportRows(rows, appliedMapping, {
    defaultTimezone,
    defaultOwnerId,
    authorizedEditorsByEmail: editors.byEmail,
  });

  const validCount = validated.filter(r => r.valid).length;
  res.json({
    fileName: uploaded.fileName,
    headers,
    suggestedMapping,
    appliedMapping,
    schema: CALENDAR_IMPORT_SCHEMA,
    totalRows: validated.length,
    validCount,
    invalidCount: validated.length - validCount,
    rows: validated,
  });
}));

router.post("/clients/:clientId/calendar-import/commit", route(async (req, res) => {
  const { clientId, client, config } = await staffScope(req, false, false);
  const actor = await resolveActor(req);
  const editors = await resolveClientEditorsMap(client, config);
  const ct = String(req.headers["content-type"] ?? "").toLowerCase();

  let workflowId: string | null = null;
  let validatedRows: Array<{ rowNumber: number; valid: boolean; errors: string[]; parsed: RecordData | null }> = [];
  let skipInvalid = true;

  if (ct.includes("multipart/form-data")) {
    const uploaded = await bufferSpreadsheetUpload(req);
    skipInvalid = uploaded.fields.skipInvalid !== "false";
    let overrideMapping: RecordData | null = null;
    if (uploaded.fields.columnMapping?.trim()) {
      try { overrideMapping = JSON.parse(uploaded.fields.columnMapping); }
      catch { fail(400, "columnMapping must be valid JSON."); }
    }
    if (uploaded.fields.workflowId?.trim()) {
      workflowId = await validateCampaignRef(clientId, uploaded.fields.workflowId.trim(), null);
    }
    const defaultOwnerId = uploaded.fields.defaultOwnerId?.trim() || String(ctx(req).user.id);
    if (!editors.byId.has(defaultOwnerId)) fail(400, "Select an authorized active creative owner as defaultOwnerId.");
    const defaultTimezone = uploaded.fields.defaultTimezone?.trim()
      ? timezone(uploaded.fields.defaultTimezone.trim())
      : String(config.timezone || "Asia/Kolkata");

    const { headers, rows } = await parseSpreadsheetBuffer(uploaded.buffer, uploaded.formatKey);
    if (!headers.length) fail(400, "Uploaded spreadsheet has no header row.");
    const { appliedMapping } = suggestColumnMapping(headers, overrideMapping);
    validatedRows = validateCalendarImportRows(rows, appliedMapping, {
      defaultTimezone,
      defaultOwnerId,
      authorizedEditorsByEmail: editors.byEmail,
    });
  } else {
    strict(req.body, ["workflowId", "defaultOwnerId", "rows", "skipInvalid"]);
    skipInvalid = req.body.skipInvalid !== false;
    if (req.body.workflowId !== undefined && req.body.workflowId !== null && req.body.workflowId !== "") {
      workflowId = await validateCampaignRef(clientId, req.body.workflowId, null);
    }
    if (!Array.isArray(req.body.rows) || req.body.rows.length === 0 || req.body.rows.length > 500) {
      fail(400, "Provide between 1 and 500 calendar rows to import.");
    }
    const defaultOwnerId = req.body.defaultOwnerId ? String(req.body.defaultOwnerId) : String(ctx(req).user.id);
    if (!editors.byId.has(defaultOwnerId)) fail(400, "Select an authorized active creative owner.");

    validatedRows = req.body.rows.map((row: any, idx: number) => {
      try {
        const candidate = { ...row, ownerId: row.ownerId || defaultOwnerId, brief: row.brief ?? "" };
        const cleaned = editable(candidate, true);
        if (!editors.byId.has(cleaned.ownerId)) fail(400, "Owner is not an authorized active editor for this client.");
        return { rowNumber: idx + 2, valid: true, errors: [], parsed: cleaned };
      } catch (err: any) {
        return { rowNumber: idx + 2, valid: false, errors: [err?.message || "Invalid row."], parsed: null };
      }
    });
  }

  const invalidRows = validatedRows.filter(r => !r.valid);
  const validRows = validatedRows.filter(r => r.valid && r.parsed);
  if (!skipInvalid && invalidRows.length > 0) {
    fail(400, `Import aborted: ${invalidRows.length} row(s) failed validation.`);
  }
  if (!validRows.length) {
    fail(400, "No valid calendar rows to import.");
  }

  await staffScope(req, false, false);
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const created: RecordData[] = [];

  for (const row of validRows) {
    const id = randomUUID();
    const initialAssets: RecordData = {};
    if (row.parsed!.assetLink) {
      const aid = randomUUID();
      initialAssets[aid] = {
        id: aid,
        phase: "reference",
        kind: "creative",
        source: "link",
        label: "Calendar asset link",
        url: row.parsed!.assetLink,
        revision: 1,
        uploadedAt: now,
        uploadedAtIso: nowIso,
        uploadedBy: actor.actorId,
        uploadedByName: actor.actorName,
        uploadedBySide: actor.actorSide,
        updatedAt: now,
        updatedBy: actor.actorId,
        history: {},
      };
    }
    const item: RecordData = {
      ...row.parsed!,
      campaignId: workflowId,
      inCalendar: true,
      importedAt: now,
      importedAtIso: nowIso,
      importedBy: actor.actorId,
      importedByName: actor.actorName,
      importedBySide: actor.actorSide,
      id,
      clientId,
      revision: 1,
      stage: "internal_draft",
      shared: false,
      archived: false,
      scheduled: null,
      assets: initialAssets,
      approvals: {},
      tracker: {},
      createdAt: now,
      updatedAt: now,
    };
    audit(item, actor.actorId, "calendar_imported", now, { rowNumber: row.rowNumber, workflowId });
    appendTrackerEvent(item, makeTrackerEvent({
      at: now, actor, category: "upload", action: "calendar_imported",
      targetType: "deliverable", targetId: id, targetLabel: String(item.title),
      details: { rowNumber: row.rowNumber, workflowId },
    }));
    await db().ref(`creativeStudio/items/${clientId}/${id}`).set(item);
    created.push(project(item, false));
  }

  if (workflowId && workflowId !== ALWAYS_ON_CAMPAIGN_ID) {
    await mutateWorkflow(clientId, workflowId, null, (w, ts) => {
      appendTrackerEvent(w, makeTrackerEvent({
        at: ts, actor, category: "upload", action: "calendar_imported",
        targetType: "calendar", targetId: w.id, targetLabel: `${w.name} — Content Calendar`,
        details: { importedCount: created.length, skippedCount: invalidRows.length },
      }));
    }, actor.actorId);
  }

  res.status(201).json({
    workflowId,
    importedCount: created.length,
    skippedCount: invalidRows.length,
    deliverables: created,
    errors: invalidRows.map(r => ({ rowNumber: r.rowNumber, errors: r.errors })),
  });
}));

// ── Repository (staff-only) ────────────────────────────────────────────────

router.get("/clients/:clientId/repository", route(async (req, res) => {
  const { clientId, permission } = await staffScope(req, false, true);
  const includeTrashed = req.query.includeTrashed === "1" && (permission.editor || permission.manager);
  const campaignFilter = typeof req.query.campaignId === "string" ? req.query.campaignId.trim() : "";
  const queryText = typeof req.query.q === "string" ? req.query.q.trim().toLowerCase() : "";
  const [rawEntries, rawCampaigns, storageSettings] = await Promise.all([
    read(`creativeStudio/repository/${clientId}`),
    read(`creativeStudio/campaigns/${clientId}`),
    getStorageSettings(),
  ]);
  const campaignsMap = new Map(values(rawCampaigns).map(c => [c.id, c]));
  const entries = values(rawEntries)
    .filter(e => includeTrashed || e.status !== "trashed")
    .filter(e => {
      if (!campaignFilter || campaignFilter === "all") return true;
      if (campaignFilter === "unassigned") return !e.campaignId;
      return e.campaignId === campaignFilter;
    })
    .filter(e => {
      if (!queryText) return true;
      return `${e.title || ""} ${e.description || ""} ${e.fileName || ""}`.toLowerCase().includes(queryText);
    })
    .map(raw => {
      const entry = projectRepoEntry(raw);
      const campaign = entry.campaignId ? campaignsMap.get(entry.campaignId) ?? null : null;
      const expiresAt =
        isStoredRepoFile(raw) && entry.status !== "trashed" && campaign?.archived === true
          ? computeArchivedExpiryAt(campaign.archivedAt, storageSettings)
          : null;
      const autoExpireActive =
        expiresAt !== null && storageSettings.autoExpireArchivedEnabled === true && entry.retained !== true;
      return { ...entry, expiresAt, autoExpireActive } as RecordData;
    })
    .sort((a, b) => Number(b.updatedAt ?? 0) - Number(a.updatedAt ?? 0));
  res.json({ entries });
}));

router.post("/clients/:clientId/repository/links", route(async (req, res) => {
  const { clientId } = await staffScope(req, false, false);
  strict(req.body, ["title", "url", "description", "campaignId"]);
  const title = text(req.body.title, 200, true);
  const url = https(req.body.url);
  const description = req.body.description === undefined ? "" : text(req.body.description, 2000, false);
  const campaignId = await validateCampaignRef(clientId, req.body.campaignId ?? null, null, true);
  const now = Date.now(), id = randomUUID(), uid = ctx(req).uid;
  const entry = {
    id, clientId, kind: "link", title, description, campaignId, url,
    fileName: null, mimeType: null, sizeBytes: null, objectPath: null,
    status: "active", trashedAt: null, trashedBy: null, scheduledPurgeAt: null, retained: false,
    revision: 1, createdAt: now, createdBy: uid, updatedAt: now, updatedBy: uid,
  };
  await db().ref(`creativeStudio/repository/${clientId}/${id}`).set(entry);
  res.status(201).json({ entry: projectRepoEntry(entry) });
}));

router.post("/clients/:clientId/repository/files", route(async (req, res) => {
  const { clientId } = await staffScope(req, false, false);
  const uid = ctx(req).uid;
  const entryId = randomUUID();

  const uploaded = await streamCreativeUpload(req, {
    clientId,
    entryId,
    buildObjectPath: (format) => `${REPO_OBJECT_PREFIX}${clientId}/${entryId}.${format.ext}`,
    uid,
  });

  let committed = false;
  try {
    // Check optional idempotency key for bounded retry safety
    const idempotencyKey = uploaded.fields.idempotencyKey?.trim() || "";
    if (idempotencyKey && !safeKey(idempotencyKey)) fail(400, "Invalid retry key.");
    if (idempotencyKey) {
      const existingEntries = values(await read(`creativeStudio/repository/${clientId}`));
      const existing = existingEntries.find(e => e.idempotencyKey === `${uid}_${idempotencyKey}`);
      if (existing) {
        await uploaded.cleanup();
        committed = true;
        res.status(200).json({ entry: projectRepoEntry(existing) });
        return;
      }
    }

    const title = text(uploaded.fields.title || uploaded.fileName.replace(/\.[^.]+$/i, ""), 200, true);
    const description = uploaded.fields.description ? text(uploaded.fields.description, 2000, false) : "";
    const width = parseOptionalInt(uploaded.fields.width, 1, 20000, "Width");
    const height = parseOptionalInt(uploaded.fields.height, 1, 20000, "Height");
    const campaignId = await validateCampaignRef(clientId, uploaded.fields.campaignId || null, null, true);

    // Live re-authorization before committing metadata
    await staffScope(req, false, false);

    const now = Date.now();
    const entry = {
      id: entryId, clientId, kind: uploaded.format.mediaKind, title, description, campaignId, url: null,
      fileName: uploaded.fileName, mimeType: uploaded.format.mimeType, sizeBytes: uploaded.sizeBytes,
      objectPath: uploaded.objectPath,
      ...(width !== undefined ? { width } : {}),
      ...(height !== undefined ? { height } : {}),
      ...(idempotencyKey ? { idempotencyKey: `${uid}_${idempotencyKey}` } : {}),
      status: "active", trashedAt: null, trashedBy: null, scheduledPurgeAt: null, retained: false,
      revision: 1, createdAt: now, createdBy: uid, updatedAt: now, updatedBy: uid,
    };

    await db().ref(`creativeStudio/repository/${clientId}/${entryId}`).set(entry);
    await commitUploadReservation(uploaded.reservationId, uploaded.sizeBytes);
    committed = true;
    res.status(201).json({ entry: projectRepoEntry(entry) });
  } catch (err) {
    if (!committed) await uploaded.cleanup();
    throw err;
  }
}));

router.patch("/clients/:clientId/repository/:id", route(async (req, res) => {
  const { clientId, permission } = await staffScope(req, false, true);
  const id = String(req.params.id);
  if (!safeKey(id)) fail(400, "Invalid repository entry.");
  strict(req.body, ["revision", "title", "description", "campaignId", "url", "retained"]);
  if (!Number.isInteger(req.body.revision) || req.body.revision < 1) fail(400, "Current revision required.");

  const ref = db().ref(`creativeStudio/repository/${clientId}/${id}`);
  const current = (await ref.once("value")).val();
  if (!current) fail(404, "Repository entry not found.");
  if (current.status === "trashed" && req.body.retained === undefined) {
    fail(409, "Restore this file from trash before editing its metadata.");
  }
  if (req.body.retained !== undefined) {
    if (!permission.manager) fail(403, "Settings-manager access required to change retention holds.");
    if (typeof req.body.retained !== "boolean") fail(400, "retained must be a boolean.");
  }

  const nextTitle = req.body.title !== undefined ? text(req.body.title, 200, true) : undefined;
  const nextDescription = req.body.description !== undefined ? text(req.body.description, 2000, false) : undefined;
  let nextUrl: string | undefined;
  if (req.body.url !== undefined) {
    if (current.kind !== "link") fail(400, "URL can only be edited on saved link entries.");
    nextUrl = https(req.body.url);
  }
  let nextCampaignId: string | null | undefined;
  if ("campaignId" in req.body) {
    nextCampaignId = await validateCampaignRef(clientId, req.body.campaignId, current.campaignId ?? null, true);
  }

  const now = Date.now(), uid = ctx(req).uid;
  const settings = req.body.retained !== undefined ? await getStorageSettings() : null;
  const retain = () => {};
  ref.on("value", retain, () => {});
  try {
    await ref.once("value");
    const result = await ref.transaction(raw => {
      if (!raw || raw.revision !== req.body.revision) return;
      const updated: RecordData = { ...raw, revision: raw.revision + 1, updatedAt: now, updatedBy: uid };
      if (nextTitle !== undefined) updated.title = nextTitle;
      if (nextDescription !== undefined) updated.description = nextDescription;
      if (nextUrl !== undefined) updated.url = nextUrl;
      if (nextCampaignId !== undefined) updated.campaignId = nextCampaignId;
      if (req.body.retained !== undefined) {
        updated.retained = req.body.retained;
        if (updated.status === "trashed") {
          if (req.body.retained) {
            updated.scheduledPurgeAt = null;
          } else if (settings?.autoPurgeEnabled) {
            const minFloor = now + 7 * DAY_MS;
            updated.scheduledPurgeAt = Math.max((updated.trashedAt ?? now) + settings.trashRetentionDays * DAY_MS, minFloor);
          }
        }
      }
      return updated;
    }, undefined, false);
    if (!result.committed) fail(409, "This repository entry changed. Reload before trying again.", "REVISION_CONFLICT");
    res.json({ entry: projectRepoEntry(result.snapshot.val()) });
  } finally {
    ref.off("value", retain);
  }
}));

router.get("/clients/:clientId/repository/:id/download", route(async (req, res) => {
  const { clientId } = await staffScope(req, false, true);
  const id = String(req.params.id);
  if (!safeKey(id)) fail(400, "Invalid repository entry.");
  const entry = await read(`creativeStudio/repository/${clientId}/${id}`);
  if (!entry || !isStoredRepoFile(entry)) fail(404, "Stored creative file not found.");
  // Defense-in-depth: ensure objectPath strictly belongs to this client's prefix
  const allowedRepoPrefixes = [
    `${REPO_OBJECT_PREFIX}${clientId}/`,
    `${WORKFLOW_OBJECT_PREFIX}${clientId}/`,
    `${DELIVERABLE_OBJECT_PREFIX}${clientId}/`,
  ];
  if (!allowedRepoPrefixes.some(p => String(entry.objectPath).startsWith(p))) {
    fail(403, "Access denied.");
  }

  const { bucket } = getRepositoryBucket();
  const file = bucket.file(entry.objectPath);
  let exists = false;
  try {
    [exists] = await file.exists();
  } catch (err: any) {
    throw classifyStorageError(err);
  }
  if (!exists) fail(404, "Stored creative file could not be found in private storage.");

  // Live re-check right before streaming bytes
  await staffScope(req, false, true);

  const mimeType = String(entry.mimeType || (entry.kind === "pdf" ? "application/pdf" : "application/octet-stream"));
  const ext = String(entry.objectPath).split(".").pop() || "bin";
  const safeFile = sanitizeCreativeFileName(entry.fileName || `${entry.title}.${ext}`, ext);
  const disposition = req.query.inline === "1" ? "inline" : "attachment";
  res.setHeader("Content-Type", mimeType);
  res.setHeader("Content-Disposition", `${disposition}; filename="${safeFile.replace(/"/g, "")}"`);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "no-store");
  if (typeof entry.sizeBytes === "number" && entry.sizeBytes > 0) {
    res.setHeader("Content-Length", String(entry.sizeBytes));
  }

  await new Promise<void>((resolve, reject) => {
    const stream = file.createReadStream();
    stream.on("error", (err: any) => reject(classifyStorageError(err)));
    res.on("finish", resolve);
    stream.pipe(res);
  });
}));

router.delete("/clients/:clientId/repository/:id", route(async (req, res) => {
  const { clientId } = await staffScope(req, false, true);
  const id = String(req.params.id);
  if (!safeKey(id)) fail(400, "Invalid repository entry.");
  const revRaw = req.query.revision !== undefined ? Number(req.query.revision) : Number(req.body?.revision);
  if (!Number.isInteger(revRaw) || revRaw < 1) fail(400, "Current revision required.");

  const ref = db().ref(`creativeStudio/repository/${clientId}/${id}`);
  const existing = (await ref.once("value")).val();
  if (!existing) fail(404, "Repository entry not found.");
  if (existing.revision !== revRaw) fail(409, "This repository entry changed. Reload before trying again.", "REVISION_CONFLICT");

  if (existing.kind === "link") {
    await ref.set(null);
    res.json({ removed: true, trashed: false });
    return;
  }

  if (existing.status === "trashed") {
    res.json({ removed: true, trashed: true, entry: projectRepoEntry(existing) });
    return;
  }

  const settings = await getStorageSettings();
  const now = Date.now(), uid = ctx(req).uid;
  const scheduledPurgeAt =
    settings.autoPurgeEnabled && !existing.retained
      ? now + Math.max(settings.trashRetentionDays, 7) * DAY_MS
      : null;

  const retain = () => {};
  ref.on("value", retain, () => {});
  try {
    await ref.once("value");
    const result = await ref.transaction(raw => {
      if (!raw || raw.revision !== revRaw || raw.status === "trashed") return;
      return {
        ...raw,
        status: "trashed",
        trashedAt: now,
        trashedBy: uid,
        scheduledPurgeAt,
        revision: raw.revision + 1,
        updatedAt: now,
        updatedBy: uid,
      };
    }, undefined, false);
    if (!result.committed) fail(409, "This repository entry changed. Reload before trying again.", "REVISION_CONFLICT");
    const sz = Number(existing.sizeBytes ?? 0);
    if (sz > 0) await adjustStorageCounters(-sz, sz);
    res.json({ removed: true, trashed: true, entry: projectRepoEntry(result.snapshot.val()) });
  } finally {
    ref.off("value", retain);
  }
}));

router.post("/clients/:clientId/repository/:id/restore", route(async (req, res) => {
  const { clientId } = await staffScope(req, false, true);
  const id = String(req.params.id);
  if (!safeKey(id)) fail(400, "Invalid repository entry.");
  strict(req.body, ["revision"]);
  if (!Number.isInteger(req.body.revision) || req.body.revision < 1) fail(400, "Current revision required.");

  const ref = db().ref(`creativeStudio/repository/${clientId}/${id}`);
  const existing = (await ref.once("value")).val();
  if (!existing) fail(404, "Repository entry not found.");
  if (existing.status !== "trashed") fail(409, "Entry is not in trash.");

  const now = Date.now(), uid = ctx(req).uid;
  const retain = () => {};
  ref.on("value", retain, () => {});
  try {
    await ref.once("value");
    const result = await ref.transaction(raw => {
      if (!raw || raw.revision !== req.body.revision || raw.status !== "trashed") return;
      return {
        ...raw,
        status: "active",
        trashedAt: null,
        trashedBy: null,
        scheduledPurgeAt: null,
        revision: raw.revision + 1,
        updatedAt: now,
        updatedBy: uid,
      };
    }, undefined, false);
    if (!result.committed) fail(409, "This repository entry changed. Reload before trying again.", "REVISION_CONFLICT");
    const sz = Number(existing.sizeBytes ?? 0);
    if (sz > 0) await adjustStorageCounters(sz, -sz);
    res.json({ entry: projectRepoEntry(result.snapshot.val()) });
  } finally {
    ref.off("value", retain);
  }
}));

router.post("/clients/:clientId/repository/:id/purge", route(async (req, res) => {
  const { clientId } = await staffScope(req, true, true);
  const id = String(req.params.id);
  if (!safeKey(id)) fail(400, "Invalid repository entry.");
  strict(req.body, ["revision", "confirmed"]);
  if (req.body.confirmed !== true) fail(400, "Explicit confirmation is required to permanently purge a file.");
  if (!Number.isInteger(req.body.revision) || req.body.revision < 1) fail(400, "Current revision required.");
  await purgeSingleTrashedPdf(clientId, id, req.body.revision);
  res.json({ purged: true });
}));

// ── Storage controls & retention (desktop Control Centre, settings managers) ─

async function loadManageableForStorage(req: Request) {
  staff(req);
  const c = ctx(req);
  const liveUser = values(await read("users")).find(u => String(u.email).toLowerCase() === c.email.toLowerCase() && u.disabled !== true && u.active !== false && !u.archived);
  if (!liveUser || await read(`clientPortalUsers/${c.uid}`)) fail(403, "Staff access is no longer available.");
  c.user = liveUser!;
  const manageableClients = c.clients.filter(cl => permissions(c.user, cl, c.configs[cl.id] ?? {}).manager).map(({ id, name }) => ({ id, name }));
  if (!manageableClients.length) fail(403, "Creative Studio settings-manager access required.");
  const campaignsByClient: Record<string, RecordData[]> = Object.fromEntries(
    await Promise.all(manageableClients.map(async cl => [cl.id, sortCampaigns(values(await read(`creativeStudio/campaigns/${cl.id}`)))]))
  );
  return { manageableClients, campaignsByClient, isAdmin: ["Admin", "Super Admin"].includes(c.user.role) };
}

router.get("/storage/overview", route(async (req, res) => {
  const { manageableClients, campaignsByClient } = await loadManageableForStorage(req);
  const overview = await getStorageOverview(manageableClients, campaignsByClient);
  res.json(overview);
}));

router.put("/storage/settings", route(async (req, res) => {
  const { isAdmin } = await loadManageableForStorage(req);
  if (!isAdmin) fail(403, "Administrator access required to change global storage settings.");
  strict(req.body, [
    "capacityCapBytes", "targetThresholdPct", "autoPurgeEnabled", "trashRetentionDays",
    "archiveReviewMonths", "autoExpireArchivedEnabled", "confirmAutoExpire", "confirmAutoPurge",
  ]);
  const settings = await saveStorageSettings(req.body, ctx(req).uid);
  res.json({ settings });
}));

router.post("/storage/reconcile", route(async (req, res) => {
  const { manageableClients, campaignsByClient, isAdmin } = await loadManageableForStorage(req);
  if (!isAdmin) fail(403, "Administrator access required to reconcile storage.");
  await reconcileStorage();
  const overview = await getStorageOverview(manageableClients, campaignsByClient);
  res.json(overview);
}));

router.post("/storage/cleanup", route(async (req, res) => {
  const { manageableClients } = await loadManageableForStorage(req);
  strict(req.body, ["action", "items", "confirmed"]);
  const action = String(req.body.action);
  if (!["trash", "restore", "purge", "retain", "unretain"].includes(action)) fail(400, "Invalid cleanup action.");
  if (["trash", "purge"].includes(action) && req.body.confirmed !== true) {
    fail(400, "Explicit confirmation is required before bulk cleanup.");
  }
  if (!Array.isArray(req.body.items) || req.body.items.length === 0 || req.body.items.length > 100) {
    fail(400, "Provide between 1 and 100 items.");
  }
  const manageableSet = new Set(manageableClients.map(c => c.id));
  const settings = await getStorageSettings();
  const now = Date.now(), uid = ctx(req).uid;
  const succeeded: string[] = [];
  const failed: Array<{ id: string; clientId: string; error: string }> = [];

  for (const target of req.body.items) {
    const clientId = String(target?.clientId ?? "");
    const id = String(target?.id ?? "");
    const rev = Number(target?.revision);
    if (!safeKey(clientId) || !safeKey(id) || !manageableSet.has(clientId)) {
      failed.push({ id, clientId, error: "Client not manageable." });
      continue;
    }
    try {
      if (action === "purge") {
        await purgeSingleTrashedPdf(clientId, id, rev);
        succeeded.push(id);
        continue;
      }
      const ref = db().ref(`creativeStudio/repository/${clientId}/${id}`);
      const existing = (await ref.once("value")).val();
      if (!existing || !isStoredRepoFile(existing)) throw new StudioError(404, "File not found.");
      if (existing.revision !== rev) throw new StudioError(409, "Revision conflict.");

      if (action === "trash") {
        if (existing.status === "trashed") { succeeded.push(id); continue; }
        const scheduledPurgeAt = settings.autoPurgeEnabled && !existing.retained
          ? now + Math.max(settings.trashRetentionDays, 7) * DAY_MS : null;
        await ref.update({ status: "trashed", trashedAt: now, trashedBy: uid, scheduledPurgeAt, revision: rev + 1, updatedAt: now, updatedBy: uid });
        const sz = Number(existing.sizeBytes ?? 0);
        if (sz > 0) await adjustStorageCounters(-sz, sz);
      } else if (action === "restore") {
        if (existing.status !== "trashed") { succeeded.push(id); continue; }
        await ref.update({ status: "active", trashedAt: null, trashedBy: null, scheduledPurgeAt: null, revision: rev + 1, updatedAt: now, updatedBy: uid });
        const sz = Number(existing.sizeBytes ?? 0);
        if (sz > 0) await adjustStorageCounters(sz, -sz);
      } else if (action === "retain" || action === "unretain") {
        const retained = action === "retain";
        let scheduledPurgeAt = existing.scheduledPurgeAt ?? null;
        if (existing.status === "trashed") {
          scheduledPurgeAt = retained
            ? null
            : settings.autoPurgeEnabled
              ? Math.max((existing.trashedAt ?? now) + settings.trashRetentionDays * DAY_MS, now + 7 * DAY_MS)
              : null;
        }
        await ref.update({ retained, scheduledPurgeAt, revision: rev + 1, updatedAt: now, updatedBy: uid });
      }
      succeeded.push(id);
    } catch (err: any) {
      failed.push({ id, clientId, error: err instanceof StudioError ? err.message : "Operation failed." });
    }
  }
  res.json({ succeeded, failed });
}));

router.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (error instanceof StudioError) {
    res.status(error.status).json({ error: error.message, ...(error.code ? { code: error.code } : {}) });
    return;
  }
  res.status(500).json({ error: "Creative Studio is unavailable. Try again later." });
});
export default router;
