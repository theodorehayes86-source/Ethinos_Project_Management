import { Router, type Request, type Response, type NextFunction } from "express";
import { randomUUID } from "node:crypto";
import Busboy from "busboy";
import { getAdminAuth, getAdminDatabase } from "../lib/firebase-admin";
import { isStaffEmail, membershipAllows, normalizeMembership, safeKey } from "../lib/client-portal";
import {
  audit, automation, automationSettings, editable, fail, hasStudioDepartmentAccess, https, ids, invalidate,
  MAX_PDF_BYTES, normalizeCampaignName, PDF_MAGIC, permissions, project, projectCampaign, projectRepoEntry,
  sanitizePdfFileName, strict, StudioError, text, timezone, values, type RecordData,
} from "../lib/creative-studio";
import { deliveryEnabled, queueStudioEmail, renderStudioEmail, studioDeliveries } from "../lib/creative-studio-email";
import {
  adjustStorageCounters, checkStorageHealth, classifyStorageError, commitUploadReservation, computeArchivedExpiryAt,
  DAY_MS, getRepositoryBucket, getStorageOverview, getStorageSettings, purgeSingleTrashedPdf, reconcileStorage,
  releaseUploadReservation, REPO_OBJECT_PREFIX, reserveUploadCapacity, saveStorageSettings,
} from "../lib/creative-studio-storage";

const router = Router();
const db = () => getAdminDatabase();
const read = async (path: string) => (await db().ref(path).once("value")).val();
const clientChatName = (displayName: unknown) => {
  const name = typeof displayName === "string" ? displayName.trim().slice(0, 100) : "";
  return name && !name.includes("@") ? name : "Client";
};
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
  const membership = normalizeMembership(await read(`clientPortalUsers/${identity!.uid}`));
  const external = !isStaffEmail(identity!.email) || !!membership;
  if (external && (identity!.email_verified !== true || !membershipAllows(membership, identity!.email!))) fail(403, "Verified active client membership required.");
  const users = external ? [] : values(await read("users"));
  const user = external ? {} : users.find(u => String(u.email).toLowerCase() === identity!.email!.toLowerCase() && u.disabled !== true && u.active !== false && !u.archived);
  if (!external && !user) fail(403, "Active staff account required.");
  const clients = values(await read("clients")).filter(c => safeKey(c.id) && !c.id.startsWith("__") && !c.deleted && !c.archived);
  (req as any).studio = { uid: identity!.uid, email: identity!.email!, external, user, clients, users, configs: await read("creativeStudio/configs") ?? {} };
  next();
})().catch(next); });

async function scope(req: Request, manage = false) {
  const c = ctx(req), clientId = String(req.params.clientId);
  if (!safeKey(clientId)) fail(400, "Invalid client.");
  const client = values(await read("clients")).find(x => x.id === clientId && !x.deleted && !x.archived);
  if (!client) fail(403, "Client unavailable.");
  const config = await read(`creativeStudio/configs/${clientId}`) ?? {};
  if (c.external) {
    if (manage || !config.enabled || !membershipAllows(normalizeMembership(await read(`clientPortalUsers/${c.uid}`)), c.email, clientId)) fail(403, "Client unavailable.");
  } else {
    // Recheck live staff status/project membership, not just the middleware snapshot.
    const liveUser = values(await read("users")).find(u => String(u.email).toLowerCase() === c.email.toLowerCase() && u.disabled !== true && u.active !== false && !u.archived);
    if (!liveUser || await read(`clientPortalUsers/${c.uid}`)) fail(403, "Staff access is no longer available.");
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
  const client = values(await read("clients")).find(x => x.id === clientId && !x.deleted && !x.archived);
  if (!client) fail(403, "Client unavailable.");
  const config = await read(`creativeStudio/configs/${clientId}`) ?? {};
  const liveUser = values(await read("users")).find(u => String(u.email).toLowerCase() === c.email.toLowerCase() && u.disabled !== true && u.active !== false && !u.archived);
  if (!liveUser || await read(`clientPortalUsers/${c.uid}`)) fail(403, "Staff access is no longer available.");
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
async function validateCampaignRef(clientId: string, campaignId: unknown, currentCampaignId: string | null = null): Promise<string | null> {
  if (campaignId === null || campaignId === undefined || campaignId === "") return null;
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
  const defaults = c.external ? null : automationSettings(await read("creativeStudio/defaults"));
  const configs = Object.fromEntries(clients.map(client => {
    const config = c.configs[client.id] ?? {};
    return [client.id, c.external ? { enabled: true, timezone: config.timezone ?? "Asia/Kolkata" } : { ...config, enabled: config.enabled === true, ownerIds: ids(config.ownerIds), editorIds: ids(config.editorIds), timezone: config.timezone ?? "Asia/Kolkata", automation: automationSettings(defaults, config.automation) }];
  }));
  const owners = c.external ? [] : c.users.filter(u => u.disabled !== true && u.active !== false && !u.archived).map(u => ({ id: String(u.id), name: u.name ?? "Staff", clientIds: c.clients.filter(cl => authorized.has(cl.id) && permissions(u, cl, c.configs[cl.id] ?? {}).editor).map(cl => cl.id) })).filter(u => u.clientIds.length);
  const staffCandidates = c.external ? [] : c.users.filter(u => u.disabled !== true && u.active !== false && !u.archived).map(u => ({ id: String(u.id), name: u.name ?? "Staff", clientIds: c.clients.filter(cl => manageableClientIds.includes(cl.id) && (ids(u.assignedProjects).includes(cl.name) || permissions(u, cl, c.configs[cl.id] ?? {}).manager)).map(cl => cl.id) })).filter(u => u.clientIds.length);
  const approvers: RecordData[] = [];
  if (!c.external) for (const [uid, raw] of Object.entries(await read("clientPortalUsers") ?? {})) {
    const m = normalizeMembership(raw), clientIds = m?.clientIds.filter(id => authorized.has(id)) ?? [];
    if (!m || !membershipAllows(m, m.email) || !clientIds.length || isStaffEmail(m.email)) continue;
    try { const u = await getAdminAuth().getUser(uid); if (u.emailVerified && !u.disabled && u.email?.toLowerCase() === m.email.toLowerCase()) approvers.push({ uid, name: u.displayName ?? m.email, clientIds }); } catch { /* unavailable auth accounts are not eligible */ }
  }
  const campaigns: Record<string, RecordData[]> | undefined = c.external ? undefined : Object.fromEntries(
    await Promise.all(clients.map(async client => [client.id, sortCampaigns(values(await read(`creativeStudio/campaigns/${client.id}`)))]))
  );
  res.json({ clients, configs, owners, staffCandidates, approvers, defaults, ...(campaigns !== undefined ? { campaigns } : {}), capabilities: { isClient: c.external, canAccessStudio: !c.external && hasStudioDepartmentAccess(c.user), canManageSettings: manageableClientIds.length > 0, canManageDefaults: !c.external && ["Admin", "Super Admin"].includes(c.user.role), canEdit: editableClientIds.length > 0, manageableClientIds, editableClientIds } });
}));
router.put("/defaults", route(async (req, res) => {
  staff(req);
  if (!["Admin", "Super Admin"].includes(ctx(req).user.role)) fail(403, "Administrator required.");
  const defaults = automation(req.body);
  await db().ref("creativeStudio/defaults").set(defaults);
  res.json({ defaults: automationSettings(defaults) });
}));
router.put("/clients/:clientId/config", route(async (req, res) => {
  const { clientId, client, config: previous } = await scope(req, true);
  strict(req.body, ["enabled", "ownerIds", "editorIds", "timezone", "automation"]);
  if (typeof req.body.enabled !== "boolean") fail(400, "Enabled must be a boolean.");
  for (const key of ["ownerIds", "editorIds"]) {
    if (!Array.isArray(req.body[key]) || req.body[key].length > 100 || req.body[key].some((id: any) => !safeKey(id) || !ctx(req).users.some(u => String(u.id) === id && u.disabled !== true && u.active !== false && !u.archived))) fail(400, "Select active staff only.");
  }
  if ([...req.body.editorIds, ...req.body.ownerIds].some((id: string) => {
    const u = ctx(req).users.find(u => String(u.id) === id)!;
    return !ids(u.assignedProjects).includes(client.name) && !permissions(u, client, {}).manager;
  })) fail(400, "Creative owners/editors need existing project membership or master-client ownership.");
  const config = { enabled: req.body.enabled, ownerIds: [...new Set(req.body.ownerIds)], editorIds: [...new Set(req.body.editorIds)], timezone: timezone(req.body.timezone), automation: automation(req.body.automation), enabledAt: req.body.enabled && !previous.enabled ? Date.now() : previous.enabledAt ?? 0, updatedAt: Date.now(), updatedBy: ctx(req).uid };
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
    const material = ["title", "type", "brief", "caption", "platforms"].some(k => k in data && JSON.stringify(i[k]) !== JSON.stringify(data[k]));
    Object.assign(i, data);
    if (material) invalidate(i);
    if (["plannedAt", "timezone"].some(k => k in data)) i.scheduled = null;
  }, "edited");
  res.json({ deliverable: project(item, false) });
}));
router.post("/clients/:clientId/deliverables/:id/assets", route(async (req, res) => {
  staff(req); strict(req.body, ["revision", "assetId", "phase", "kind", "label", "url"]);
  const b = req.body;
  if (!["reference", "final"].includes(b.phase) || !["thumbnail", "main", "video", "copy", "file"].includes(b.kind) || (b.assetId !== undefined && !safeKey(b.assetId))) fail(400, "Invalid asset.");
  const label = text(b.label, 200, true), url = https(b.url), id = b.assetId ?? randomUUID(), now = Date.now();
  const item = await mutate(req, i => {
    if (i.archived) fail(409, "Restore before editing.");
    i.assets ??= {};
    const previous = i.assets[id];
    if (b.assetId && (!previous || previous.phase !== b.phase)) fail(400, "Asset does not exist in this phase.");
    const history = previous?.history ?? {};
    if (previous) { const { history: _history, ...version } = previous; history[String(previous.revision)] = version; }
    i.assets[id] = { id, phase: b.phase, kind: b.kind, label, url, revision: (previous?.revision ?? 0) + 1, updatedAt: now, updatedBy: ctx(req).uid, history };
    invalidate(i, b.phase);
  }, "asset_revision");
  res.json({ deliverable: project(item, false) });
}));
router.post("/clients/:clientId/deliverables/:id/actions", route(async (req, res) => {
  strict(req.body, ["revision", "action", "phase", "approverUid", "decision", "feedback", "link"]);
  const b = req.body, c = ctx(req);
  if (!["share", "unshare", "archive", "restore", "duplicate", "request_approval", "decide", "schedule", "unschedule", "remind"].includes(b.action)) fail(400, "Unknown action.");
  if (b.action !== "decide") staff(req);
  if (["request_approval", "decide"].includes(b.action) && !["reference", "final"].includes(b.phase)) fail(400, "Invalid approval phase.");
  if (b.action === "request_approval") await checkApprover(String(req.params.clientId), b.approverUid);
  if (b.action === "decide" && (!c.external || !["approved", "changes_requested"].includes(b.decision))) fail(403, "Assigned client approver required.");
  const feedback = b.feedback === undefined ? "" : text(b.feedback, 5000);
  if (b.decision === "changes_requested" && !feedback) fail(400, "Feedback is required.");
  const link = b.link ? https(b.link) : null;
  if (b.action === "duplicate") {
    const original = await itemFor(req);
    if (original.revision !== b.revision) fail(409, "Reload the current revision.");
    let duplicatedCampaignId: string | null = null;
    if (original.campaignId) {
      const camp = await read(`creativeStudio/campaigns/${original.clientId}/${original.campaignId}`);
      if (camp && camp.archived !== true) duplicatedCampaignId = original.campaignId;
    }
    const id = randomUUID(), now = Date.now();
    const copy: RecordData = { ...Object.fromEntries(["title", "type", "ownerId", "brief", "caption", "platforms", "productionDueDate", "productionDueTime", "plannedAt", "timezone"].map(k => [k, original[k] ?? null])), campaignId: duplicatedCampaignId, id, clientId: original.clientId, title: `${original.title} (copy)`, revision: 1, stage: "internal_draft", shared: false, archived: false, scheduled: null, approvals: {}, assets: {}, createdAt: now, updatedAt: now };
    for (const asset of values(original.assets)) { const aid = randomUUID(); copy.assets[aid] = { ...asset, id: aid, history: {}, revision: 1, updatedAt: now, updatedBy: c.uid }; }
    audit(copy, c.uid, "duplicated", now);
    await db().ref(`creativeStudio/items/${original.clientId}/${id}`).set(copy);
    res.status(201).json({ deliverable: project(copy, false) }); return;
  }
  const item = await mutate(req, i => {
    if (i.archived && b.action !== "restore") fail(409, "Restore before changing this deliverable.");
    if (b.action === "share") i.shared = true;
    if (b.action === "unshare") { i.shared = false; invalidate(i); }
    if (b.action === "archive") { i.archived = true; i.scheduled = null; i.reminderEpoch = Date.now(); }
    if (b.action === "restore") { i.archived = false; i.reminderEpoch = Date.now(); }
    if (b.action === "request_approval") {
      if (b.phase === "final" && i.approvals?.reference?.status !== "approved") fail(409, "Reference approval is required first.");
      const assets = values(i.assets).filter(a => a.phase === b.phase);
      if (!assets.length) fail(400, "Add an asset for this approval phase.");
      if (b.phase === "reference") invalidate(i);
      i.shared = true; i.scheduled = null; i.approvals ??= {};
      i.approvals[b.phase] = { revision: i.revision + 1, approverUid: b.approverUid, status: "pending", requestedAt: Date.now(), snapshot: { caption: i.caption ?? "", assets: assets.map(a => ({ id: a.id, revision: a.revision, label: a.label, url: a.url, kind: a.kind })) } };
      i.stage = b.phase === "reference" ? "awaiting_reference" : "awaiting_final";
    }
    if (b.action === "decide") {
      const a = i.approvals?.[b.phase];
      if (!a || a.status !== "pending" || a.approverUid !== c.uid || i.stage !== `awaiting_${b.phase}`) fail(403, "No pending approval assigned to you.");
      Object.assign(a, { status: b.decision, feedback, decidedAt: Date.now(), actor: c.uid });
      i.stage = b.decision === "changes_requested" ? `${b.phase}_changes` : b.phase === "reference" ? "in_production" : "final_approved";
    }
    if (b.action === "schedule") {
      if (i.stage !== "final_approved" || i.approvals?.final?.status !== "approved" || !i.plannedAt || !i.platforms?.length) fail(409, "Current final approval, posting time and platforms required.");
      i.scheduled = { at: Date.now(), actor: c.uid, link };
    }
    if (b.action === "unschedule") i.scheduled = null;
    if (b.action === "remind" && !["awaiting_reference", "awaiting_final"].includes(i.stage)) fail(409, "No pending approval.");
  }, b.action);
  let emailError: string | undefined;
  if (["request_approval", "remind", "decide"].includes(b.action)) {
    try { await queueStudioEmail(item, b.action === "decide" ? "decision" : b.action === "request_approval" ? "request" : "reminder"); }
    catch { emailError = "The deliverable was saved, but its notification could not be queued."; }
  }
  res.json({ deliverable: project(item, c.external), ...(emailError ? { emailError } : {}) });
}));
router.get("/clients/:clientId/deliverables/:id/activity", route(async (req, res) => { staff(req); const item = await itemFor(req); res.json({ activity: values(item.activity).sort((a, b) => a.at - b.at) }); }));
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
  strict(req.body, ["name"]);
  const name = text(req.body.name, 120, true);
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
  const now = Date.now(), id = randomUUID(), uid = ctx(req).uid;
  const record = { id, clientId, name, normalizedName, archived: false, archivedAt: null, revision: 1, createdAt: now, createdBy: uid, updatedAt: now, updatedBy: uid };
  await db().ref(`creativeStudio/campaigns/${clientId}/${id}`).set(record);
  res.status(201).json({ campaign: projectCampaign(record) });
}));

router.patch("/clients/:clientId/campaigns/:campaignId", route(async (req, res) => {
  const { clientId } = await staffScope(req, true, true);
  const campaignId = String(req.params.campaignId);
  if (!safeKey(campaignId)) fail(400, "Invalid campaign.");
  strict(req.body, ["revision", "name", "archived"]);
  if (!Number.isInteger(req.body.revision) || req.body.revision < 1) fail(400, "Current revision required.");
  const nextName = req.body.name !== undefined ? text(req.body.name, 120, true) : undefined;
  if (req.body.archived !== undefined && typeof req.body.archived !== "boolean") fail(400, "archived must be a boolean.");
  if (nextName === undefined && req.body.archived === undefined) fail(400, "Provide a name or archived state to update.");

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
      return updated;
    }, undefined, false);
    if (notFound) fail(404, "Campaign not found.");
    if (!result.committed) fail(409, "This campaign changed. Reload before trying again.", "REVISION_CONFLICT");
    res.json({ campaign: projectCampaign(result.snapshot.val()) });
  } finally {
    ref.off("value", retain);
  }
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
        entry.kind === "pdf" && entry.status !== "trashed" && campaign?.archived === true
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
  const campaignId = await validateCampaignRef(clientId, req.body.campaignId ?? null, null);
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
  const ct = String(req.headers["content-type"] ?? "").toLowerCase();
  if (!ct.includes("multipart/form-data")) fail(400, "Upload PDFs using multipart/form-data.");

  // Check storage availability before reading bytes
  const health = await checkStorageHealth();
  if (health.status !== "healthy") {
    fail(
      503,
      health.reason ?? "Private PDF storage is currently unavailable. Saved HTTPS links remain available.",
      health.providerErrorCode === "PROVIDER_QUOTA_EXCEEDED" ? "PROVIDER_QUOTA_EXCEEDED" : "STORAGE_UNAVAILABLE"
    );
  }

  const uid = ctx(req).uid;
  const entryId = randomUUID();
  const objectPath = `${REPO_OBJECT_PREFIX}${clientId}/${entryId}.pdf`;
  const { bucket } = getRepositoryBucket();

  // Reserve capacity atomically up front (bounded by Content-Length or 20 MB max)
  const contentLength = Number(req.headers["content-length"] ?? 0);
  const reserveEstimate = contentLength > 0 ? Math.min(contentLength, MAX_PDF_BYTES) : MAX_PDF_BYTES;
  const { reservationId } = await reserveUploadCapacity({
    clientId,
    entryId,
    objectPath,
    bytes: reserveEstimate,
    uid,
  });

  let uploadedToStorage = false;
  let committed = false;

  try {
    const parsed = await new Promise<{
      fields: Record<string, string>;
      fileName: string;
      sizeBytes: number;
    }>((resolve, reject) => {
      const formFields: Record<string, string> = {};
      let fileSeen = false;
      let fileName = "document.pdf";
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
        limits: { files: 1, fileSize: MAX_PDF_BYTES, fields: 10, fieldSize: 4096 },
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

        if (!rawName.toLowerCase().endsWith(".pdf")) {
          fileStream.resume();
          abortWith(new StudioError(400, "Only PDF files (.pdf) can be uploaded. Use a saved HTTPS link for other formats."));
          return;
        }
        if (mime !== "application/pdf") {
          fileStream.resume();
          abortWith(new StudioError(400, "Invalid file type. Only application/pdf files are accepted."));
          return;
        }
        fileName = sanitizePdfFileName(rawName);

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
            contentType: "application/pdf",
            metadata: {
              contentType: "application/pdf",
              metadata: { clientId, entryId, uploadedBy: uid },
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
          if (!signatureChecked) {
            headerBuf = Buffer.concat([headerBuf, chunk]);
            if (headerBuf.length >= PDF_MAGIC.length) {
              signatureChecked = true;
              if (!headerBuf.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC)) {
                fileStream.resume();
                abortWith(new StudioError(400, "Invalid PDF file signature. The uploaded file does not appear to be a valid PDF."));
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
          abortWith(new StudioError(413, "PDF exceeds the 20 MB file size limit."));
        });

        fileStream.on("error", (err: Error) => {
          if (gcsWrite && "destroy" in gcsWrite) (gcsWrite as any).destroy();
          abortWith(new StudioError(400, `Upload interrupted: ${err.message}`));
        });

        fileStream.on("end", () => {
          if (aborted) return;
          if (bytesWritten === 0) {
            abortWith(new StudioError(400, "Uploaded PDF file is empty."));
            return;
          }
          if (!signatureChecked) {
            abortWith(new StudioError(400, "Invalid PDF file signature. File is too short to be a valid PDF."));
            return;
          }
          gcsWrite?.end();
        });
      });

      bb.on("error", (err: Error) => abortWith(new StudioError(400, `Upload error: ${err.message}`)));
      req.on("aborted", () => abortWith(new StudioError(499, "Upload was cancelled before completion.")));

      bb.on("finish", async () => {
        if (aborted) return;
        if (!fileSeen) {
          abortWith(new StudioError(400, "A PDF file is required."));
          return;
        }
        try {
          if (writeStreamDone) await writeStreamDone;
          resolve({ fields: formFields, fileName, sizeBytes: bytesWritten });
        } catch (err: any) {
          abortWith(err instanceof Error ? err : new Error(String(err)));
        }
      });

      req.pipe(bb);
    });

    // Check optional idempotency key for bounded retry safety
    const idempotencyKey = parsed.fields.idempotencyKey?.trim() || "";
    if (idempotencyKey && !safeKey(idempotencyKey)) fail(400, "Invalid retry key.");
    if (idempotencyKey) {
      const existingEntries = values(await read(`creativeStudio/repository/${clientId}`));
      const existing = existingEntries.find(e => e.idempotencyKey === `${uid}_${idempotencyKey}`);
      if (existing) {
        // Delete duplicate newly uploaded object and release reservation; return existing entry
        try { await bucket.file(objectPath).delete({ ignoreNotFound: true }); } catch { /* best effort */ }
        await releaseUploadReservation(reservationId);
        committed = true;
        res.status(200).json({ entry: projectRepoEntry(existing) });
        return;
      }
    }

    const title = text(parsed.fields.title || parsed.fileName.replace(/\.pdf$/i, ""), 200, true);
    const description = parsed.fields.description ? text(parsed.fields.description, 2000, false) : "";
    const campaignId = await validateCampaignRef(clientId, parsed.fields.campaignId || null, null);

    // Live re-authorization before committing metadata
    await staffScope(req, false, false);

    const now = Date.now();
    const entry = {
      id: entryId, clientId, kind: "pdf", title, description, campaignId, url: null,
      fileName: parsed.fileName, mimeType: "application/pdf", sizeBytes: parsed.sizeBytes, objectPath,
      ...(idempotencyKey ? { idempotencyKey: `${uid}_${idempotencyKey}` } : {}),
      status: "active", trashedAt: null, trashedBy: null, scheduledPurgeAt: null, retained: false,
      revision: 1, createdAt: now, createdBy: uid, updatedAt: now, updatedBy: uid,
    };

    await db().ref(`creativeStudio/repository/${clientId}/${entryId}`).set(entry);
    await commitUploadReservation(reservationId, parsed.sizeBytes);
    committed = true;
    res.status(201).json({ entry: projectRepoEntry(entry) });
  } catch (err) {
    if (!committed) {
      if (uploadedToStorage) {
        try { await bucket.file(objectPath).delete({ ignoreNotFound: true }); } catch { /* reconcile will clean up */ }
      }
      await releaseUploadReservation(reservationId);
    }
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
    nextCampaignId = await validateCampaignRef(clientId, req.body.campaignId, current.campaignId ?? null);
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
  if (!entry || entry.kind !== "pdf" || !entry.objectPath) fail(404, "PDF file not found.");
  // Defense-in-depth: ensure objectPath strictly belongs to this client's prefix
  if (!String(entry.objectPath).startsWith(`${REPO_OBJECT_PREFIX}${clientId}/`)) {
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
  if (!exists) fail(404, "Stored PDF file could not be found in private storage.");

  // Live re-check right before streaming bytes
  await staffScope(req, false, true);

  const safeFile = sanitizePdfFileName(entry.fileName || `${entry.title}.pdf`);
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${safeFile.replace(/"/g, "")}"`);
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
      if (!existing || existing.kind !== "pdf") throw new StudioError(404, "File not found.");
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
