import { randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { format } from "date-fns";
import { toZonedTime } from "date-fns-tz";
import { getAdminDatabase } from "../../lib/firebase-admin";
import { McpAuthError } from "../authentication";
import { sha256Hex } from "../oauth";
import {
  DEFAULT_TIMEZONE,
  PMT_REPEAT_FREQUENCIES,
  PMT_TASK_STATUSES,
  normalizePmtDate,
  toIsoDateKey,
} from "../schemas/taskSchema";
import { CONFIRMATION_TTL_MS, DRAFT_TTL_MS, IDEMPOTENCY_TTL_MS } from "../schemas/draftSchema";
import {
  canUserAccessClient,
  canUserEditExistingTask,
  filterCategoriesForDepartment,
  getAssignableUsers,
  getQcReviewersForClient,
  getSyntheticClients,
  isTaskVisibleToUser,
  normalizeCategories,
  normalizeCollection,
} from "./permissionService";
import { sanitizeForFirebase, type McpTaskWriter } from "./taskCreationService";
import type { AuthenticatedMcpContext, McpDataReader, PmtClient, PmtUser } from "../types";

export const EDITABLE_TASK_FIELDS = [
  "name",
  "comment",
  "date",
  "dueDate",
  "assigneeId",
  "status",
  "category",
  "departments",
  "billable",
  "qcEnabled",
  "qcAssigneeId",
  "repeatFrequency",
  "repeatEnd",
] as const;

export const TaskEditPatchSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  comment: z.string().trim().min(1).max(4000).optional(),
  date: z.string().trim().max(64).optional(),
  dueDate: z.string().trim().max(64).nullable().optional(),
  assigneeId: z.union([z.string().trim().min(1).max(120), z.number()]).optional(),
  assigneeName: z.string().trim().max(200).optional(),
  status: z.enum(PMT_TASK_STATUSES).optional(),
  category: z.string().trim().min(1).max(120).optional(),
  department: z.string().trim().min(1).max(120).optional(),
  departments: z.array(z.string().trim().min(1)).optional(),
  billable: z.boolean().optional(),
  qcEnabled: z.boolean().optional(),
  qcAssigneeId: z.union([z.string().trim().max(120), z.number()]).nullable().optional(),
  repeatFrequency: z.enum(PMT_REPEAT_FREQUENCIES).optional(),
  repeatEnd: z.string().trim().max(64).nullable().optional(),
});

export type TaskEditPatch = z.infer<typeof TaskEditPatchSchema>;

export const TaskEditTargetInputSchema = z.object({
  clientId: z.string().trim().min(1).max(120),
  taskId: z.string().trim().min(1).max(160),
  changes: TaskEditPatchSchema.optional(),
});

export type TaskEditTargetInput = z.infer<typeof TaskEditTargetInputSchema>;

export interface TaskEditDraftItem {
  itemId: string; // `${clientId}::${taskId}`
  clientId: string;
  taskId: string;
  selected: boolean;
  changes: TaskEditPatch;
  snapshotHash: string | null;
}

export interface TaskEditConfirmationRecord {
  tokenHash: string;
  revision: number;
  selectedItemIds: string[];
  confirmedAt: number;
  expiresAt: number;
}

export interface AppliedTaskEditSummary {
  itemId: string;
  clientId: string;
  clientName: string;
  taskId: string;
  taskName: string;
  changedFields: string[];
  previousValues: Record<string, unknown>;
  updatedValues: Record<string, unknown>;
  auditId: string;
}

export interface TaskEditDraftRecord {
  editDraftId: string;
  ownerUid: string;
  ownerUserId: string | number;
  ownerEmail: string;
  revision: number;
  status: "open" | "confirmed" | "applied" | "cancelled" | "expired";
  sourceSummary: string | null;
  sharedChanges: TaskEditPatch;
  items: TaskEditDraftItem[];
  confirmation: TaskEditConfirmationRecord | null;
  appliedTasks: AppliedTaskEditSummary[] | null;
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
}

export interface TaskEditIdempotencyRecord {
  keyHash: string;
  ownerUid: string;
  editDraftId: string;
  revision: number;
  status: "in_progress" | "completed";
  appliedTasks: AppliedTaskEditSummary[];
  createdAt: number;
  expiresAt: number;
}

export interface TaskEditAuditEntry {
  id: string;
  timestamp: number;
  taskId: string;
  clientId: string;
  clientName: string;
  employeeUid: string;
  employeeId: string | number;
  employeeName: string;
  employeeEmail: string;
  previousValues: Record<string, unknown>;
  updatedValues: Record<string, unknown>;
  source: "ChatGPT MCP";
  editDraftId: string;
  revision: number;
}

export interface McpTaskEditStore {
  saveEditDraft(draft: TaskEditDraftRecord): Promise<void>;
  getEditDraft(ownerUid: string, editDraftId: string): Promise<TaskEditDraftRecord | null>;
  getEditIdempotency(ownerUid: string, keyHash: string): Promise<TaskEditIdempotencyRecord | null>;
  saveEditIdempotency(record: TaskEditIdempotencyRecord): Promise<void>;
  deleteEditIdempotency(ownerUid: string, keyHash: string): Promise<void>;
  saveAuditEntry(entry: TaskEditAuditEntry): Promise<void>;
  listAuditEntries?(limit?: number): Promise<TaskEditAuditEntry[]>;
}

const VALID_EDIT_DRAFT_ID_RE = /^edrf_[a-f0-9]{24}$/;

export function isValidEditDraftId(id: string): boolean {
  return VALID_EDIT_DRAFT_ID_RE.test(id);
}

export function createFirebaseTaskEditStore(): McpTaskEditStore {
  const db = () => getAdminDatabase();
  return {
    async saveEditDraft(draft) {
      if (!isValidEditDraftId(draft.editDraftId)) {
        throw new Error(`Invalid editDraftId format: '${draft.editDraftId}'`);
      }
      await db()
        .ref(`mcpEditDrafts/${draft.ownerUid}/${draft.editDraftId}`)
        .set(sanitizeForFirebase(draft));
    },
    async getEditDraft(ownerUid, editDraftId) {
      if (!isValidEditDraftId(editDraftId)) return null;
      const snap = await db().ref(`mcpEditDrafts/${ownerUid}/${editDraftId}`).once("value");
      return (snap.val() as TaskEditDraftRecord | null) ?? null;
    },
    async getEditIdempotency(ownerUid, keyHash) {
      const snap = await db().ref(`mcpEditIdempotency/${ownerUid}/${keyHash}`).once("value");
      return (snap.val() as TaskEditIdempotencyRecord | null) ?? null;
    },
    async saveEditIdempotency(record) {
      await db()
        .ref(`mcpEditIdempotency/${record.ownerUid}/${record.keyHash}`)
        .set(sanitizeForFirebase(record));
    },
    async deleteEditIdempotency(ownerUid, keyHash) {
      await db().ref(`mcpEditIdempotency/${ownerUid}/${keyHash}`).remove();
    },
    async saveAuditEntry(entry) {
      await db().ref(`mcpTaskAudit/${entry.id}`).set(sanitizeForFirebase(entry));
    },
    async listAuditEntries(limit = 100) {
      const snap = await db()
        .ref("mcpTaskAudit")
        .orderByChild("timestamp")
        .limitToLast(Math.min(Math.max(limit, 1), 500))
        .once("value");
      const val = snap.val() as Record<string, TaskEditAuditEntry> | null;
      if (!val || typeof val !== "object") return [];
      return Object.values(val).sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
    },
  };
}

export function createInMemoryTaskEditStore(): McpTaskEditStore {
  const drafts = new Map<string, TaskEditDraftRecord>();
  const idem = new Map<string, TaskEditIdempotencyRecord>();
  const audits: TaskEditAuditEntry[] = [];
  return {
    async saveEditDraft(draft) {
      drafts.set(`${draft.ownerUid}::${draft.editDraftId}`, structuredClone(draft));
    },
    async getEditDraft(ownerUid, editDraftId) {
      const found = drafts.get(`${ownerUid}::${editDraftId}`);
      return found ? structuredClone(found) : null;
    },
    async getEditIdempotency(ownerUid, keyHash) {
      const found = idem.get(`${ownerUid}::${keyHash}`);
      return found ? structuredClone(found) : null;
    },
    async saveEditIdempotency(record) {
      idem.set(`${record.ownerUid}::${record.keyHash}`, structuredClone(record));
    },
    async deleteEditIdempotency(ownerUid, keyHash) {
      idem.delete(`${ownerUid}::${keyHash}`);
    },
    async saveAuditEntry(entry) {
      audits.push(structuredClone(entry));
    },
    async listAuditEntries(limit = 100) {
      return [...audits].sort((a, b) => b.timestamp - a.timestamp).slice(0, limit);
    },
  };
}

export function computeTaskSnapshotHash(task: Record<string, unknown>): string {
  const canonical = {
    name: task.name ?? null,
    comment: task.comment ?? null,
    date: task.date ?? null,
    dueDate: task.dueDate ?? null,
    assigneeId: task.assigneeId ?? null,
    status: task.status ?? null,
    category: task.category ?? null,
    departments: Array.isArray(task.departments) ? task.departments : null,
    billable: task.billable ?? null,
    qcEnabled: task.qcEnabled ?? null,
    qcAssigneeId: task.qcAssigneeId ?? null,
    repeatFrequency: task.repeatFrequency ?? null,
    repeatEnd: task.repeatEnd ?? null,
    updatedAt: task.updatedAt ?? null,
  };
  return sha256Hex(JSON.stringify(canonical));
}

function constantTimeHexEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export interface EditValidationIssue {
  itemId: string;
  taskId: string;
  clientId: string;
  field: string;
  message: string;
}

export interface ResolvedTaskEditItem {
  itemId: string;
  clientId: string;
  clientName: string | null;
  taskId: string;
  selected: boolean;
  authorised: boolean;
  authorisationWarning: string | null;
  existing: Record<string, unknown> | null;
  proposed: Record<string, unknown> | null;
  changedFields: string[];
  snapshotHash: string | null;
  issues: EditValidationIssue[];
}

export interface TaskEditValidationResult {
  valid: boolean;
  editDraftId: string;
  revision: number;
  timezone: string;
  authorisedSelectedCount: number;
  unauthorisedCount: number;
  items: ResolvedTaskEditItem[];
  issues: EditValidationIssue[];
  authorisationWarnings: Array<{ itemId: string; clientId: string; taskId: string; message: string }>;
}

function resolveClientById(allClients: PmtClient[], clientId: string): PmtClient | null {
  const synth = getSyntheticClients().find((c) => c.id === clientId);
  if (synth) return synth;
  return allClients.find((c) => String(c.id) === String(clientId)) ?? null;
}

function mergePatch(shared: TaskEditPatch | undefined, item: TaskEditPatch | undefined): TaskEditPatch {
  return {
    ...(shared || {}),
    ...(item || {}),
  };
}

function extractExistingSnapshot(task: Record<string, unknown>): Record<string, unknown> {
  return {
    name: typeof task.name === "string" ? task.name : "",
    comment: typeof task.comment === "string" ? task.comment : "",
    date: typeof task.date === "string" ? task.date : null,
    dueDate: typeof task.dueDate === "string" ? task.dueDate : null,
    assigneeId: task.assigneeId ?? null,
    assigneeName: typeof task.assigneeName === "string" ? task.assigneeName : null,
    status: typeof task.status === "string" ? task.status : "Pending",
    category: typeof task.category === "string" ? task.category : "",
    departments: Array.isArray(task.departments) ? task.departments : [],
    billable: task.billable !== false,
    qcEnabled: task.qcEnabled === true,
    qcAssigneeId: task.qcAssigneeId ?? null,
    qcAssigneeName: typeof task.qcAssigneeName === "string" ? task.qcAssigneeName : null,
    repeatFrequency: typeof task.repeatFrequency === "string" ? task.repeatFrequency : "Once",
    repeatEnd: typeof task.repeatEnd === "string" ? task.repeatEnd : null,
  };
}

export async function loadOwnedEditDraft(
  store: McpTaskEditStore,
  ctx: AuthenticatedMcpContext,
  editDraftId: string,
  now = () => Date.now(),
): Promise<TaskEditDraftRecord> {
  if (!isValidEditDraftId(editDraftId)) {
    throw new McpAuthError(404, "edit_draft_not_found", `Edit draft '${editDraftId}' was not found.`);
  }
  const draft = await store.getEditDraft(ctx.uid, editDraftId);
  if (!draft || draft.ownerUid !== ctx.uid) {
    throw new McpAuthError(
      404,
      "edit_draft_not_found",
      `Edit draft '${editDraftId}' was not found for your account.`,
    );
  }
  if (draft.status !== "applied" && draft.status !== "cancelled" && draft.expiresAt <= now()) {
    throw new McpAuthError(
      410,
      "edit_draft_expired",
      `Edit draft '${editDraftId}' has expired. Please prepare a new edit draft.`,
    );
  }
  return draft;
}

export async function createTaskEditDraft(
  store: McpTaskEditStore,
  reader: McpDataReader,
  ctx: AuthenticatedMcpContext,
  input: {
    sourceSummary?: string;
    sharedChanges?: TaskEditPatch;
    targets: TaskEditTargetInput[];
  },
  now = () => Date.now(),
): Promise<TaskEditDraftRecord> {
  const currentTime = now();
  const seen = new Set<string>();
  const items: TaskEditDraftItem[] = [];

  for (const t of input.targets) {
    const itemId = `${t.clientId}::${t.taskId}`;
    if (seen.has(itemId)) continue;
    seen.add(itemId);
    const liveTask = (await reader.read(`clientLogs/${t.clientId}/${t.taskId}`)) as Record<string, unknown> | null;
    items.push({
      itemId,
      clientId: t.clientId,
      taskId: t.taskId,
      selected: true,
      changes: t.changes ? { ...t.changes } : {},
      snapshotHash: liveTask && typeof liveTask === "object" ? computeTaskSnapshotHash(liveTask) : null,
    });
  }

  const draft: TaskEditDraftRecord = {
    editDraftId: `edrf_${randomBytes(12).toString("hex")}`,
    ownerUid: ctx.uid,
    ownerUserId: ctx.user.id,
    ownerEmail: ctx.email,
    revision: 1,
    status: "open",
    sourceSummary: input.sourceSummary?.trim() || null,
    sharedChanges: input.sharedChanges ? { ...input.sharedChanges } : {},
    items,
    confirmation: null,
    appliedTasks: null,
    createdAt: currentTime,
    updatedAt: currentTime,
    expiresAt: currentTime + DRAFT_TTL_MS,
  };
  await store.saveEditDraft(draft);
  return draft;
}

export async function updateTaskEditDraftRecord(
  store: McpTaskEditStore,
  ctx: AuthenticatedMcpContext,
  editDraftId: string,
  input: {
    sharedChanges?: TaskEditPatch;
    itemUpdates?: Array<{
      itemId?: string;
      clientId?: string;
      taskId?: string;
      selected?: boolean;
      changes?: TaskEditPatch;
    }>;
  },
  now = () => Date.now(),
): Promise<TaskEditDraftRecord> {
  const draft = await loadOwnedEditDraft(store, ctx, editDraftId, now);
  if (draft.status === "applied" || draft.status === "cancelled") {
    throw new Error(`Cannot edit draft '${editDraftId}' because it is already ${draft.status}.`);
  }

  if (input.sharedChanges) {
    draft.sharedChanges = { ...draft.sharedChanges, ...input.sharedChanges };
  }

  if (Array.isArray(input.itemUpdates)) {
    for (const upd of input.itemUpdates) {
      const targetId = upd.itemId || (upd.clientId && upd.taskId ? `${upd.clientId}::${upd.taskId}` : null);
      if (!targetId) continue;
      const existingItem = draft.items.find((i) => i.itemId === targetId);
      if (!existingItem) continue;
      if (typeof upd.selected === "boolean") {
        existingItem.selected = upd.selected;
      }
      if (upd.changes) {
        existingItem.changes = { ...existingItem.changes, ...upd.changes };
      }
    }
  }

  draft.revision += 1;
  draft.status = "open";
  draft.confirmation = null;
  draft.updatedAt = now();
  await store.saveEditDraft(draft);
  return draft;
}

export async function cancelTaskEditDraftRecord(
  store: McpTaskEditStore,
  ctx: AuthenticatedMcpContext,
  editDraftId: string,
  now = () => Date.now(),
): Promise<TaskEditDraftRecord> {
  const draft = await loadOwnedEditDraft(store, ctx, editDraftId, now);
  if (draft.status === "applied") {
    throw new Error(`Cannot cancel edit draft '${editDraftId}' because updates were already applied.`);
  }
  draft.status = "cancelled";
  draft.confirmation = null;
  draft.updatedAt = now();
  await store.saveEditDraft(draft);
  return draft;
}

export async function issueEditConfirmationToken(
  store: McpTaskEditStore,
  draft: TaskEditDraftRecord,
  selectedItemIds: string[],
  now = () => Date.now(),
): Promise<{ confirmationToken: string; expiresAt: number }> {
  const currentTime = now();
  const confirmationToken = `ecfm_${randomBytes(18).toString("hex")}`;
  const expiresAt = currentTime + CONFIRMATION_TTL_MS;
  draft.status = "confirmed";
  draft.confirmation = {
    tokenHash: sha256Hex(confirmationToken),
    revision: draft.revision,
    selectedItemIds,
    confirmedAt: currentTime,
    expiresAt,
  };
  draft.updatedAt = currentTime;
  await store.saveEditDraft(draft);
  return { confirmationToken, expiresAt };
}

export async function validateTaskEditDraft(
  reader: McpDataReader,
  ctx: AuthenticatedMcpContext,
  draft: TaskEditDraftRecord,
  now = () => Date.now(),
): Promise<TaskEditValidationResult> {
  const [rawClients, rawUsers, rawDepartments, rawCategories] = await Promise.all([
    reader.read("clients"),
    reader.read("users"),
    reader.read("departments"),
    reader.read("taskCategories"),
  ]);

  const allClients = normalizeCollection<PmtClient>(rawClients);
  const allUsers = normalizeCollection<PmtUser>(rawUsers);
  const allDepartments = Array.isArray(rawDepartments)
    ? rawDepartments.map((d) => String(d).trim()).filter(Boolean)
    : rawDepartments && typeof rawDepartments === "object"
      ? Object.values(rawDepartments as Record<string, unknown>)
          .map((d) => String(d).trim())
          .filter(Boolean)
      : [];
  const allCategories = normalizeCategories(rawCategories);
  const timezone = ctx.user.timezone || DEFAULT_TIMEZONE;
  const todayFormatted = format(toZonedTime(new Date(now()), timezone), "do MMM yyyy");

  const resolvedItems: ResolvedTaskEditItem[] = [];
  const allIssues: EditValidationIssue[] = [];
  const authorisationWarnings: Array<{ itemId: string; clientId: string; taskId: string; message: string }> = [];

  for (const item of draft.items) {
    const client = resolveClientById(allClients, item.clientId);
    const liveTask = (await reader.read(`clientLogs/${item.clientId}/${item.taskId}`)) as Record<string, unknown> | null;

    if (!liveTask || typeof liveTask !== "object" || liveTask.archived === true) {
      const msg = "Task not found or you do not have permission to edit it.";
      authorisationWarnings.push({ itemId: item.itemId, clientId: item.clientId, taskId: item.taskId, message: msg });
      resolvedItems.push({
        itemId: item.itemId,
        clientId: item.clientId,
        clientName: null,
        taskId: item.taskId,
        selected: false,
        authorised: false,
        authorisationWarning: msg,
        existing: null,
        proposed: null,
        changedFields: [],
        snapshotHash: null,
        issues: [],
      });
      continue;
    }

    const perm = canUserEditExistingTask(ctx.user, item.clientId, client, liveTask);
    if (!perm.allowed) {
      const msg = perm.reason || "You do not have permission to edit this task.";
      // Only reveal minimal read-only metadata if the user is already allowed to VIEW this task;
      // NEVER expose task details for another employee's personal task or an unauthorised client.
      const canView =
        client !== null &&
        canUserAccessClient(ctx.user, client) &&
        isTaskVisibleToUser(liveTask, item.clientId, ctx.user);

      authorisationWarnings.push({ itemId: item.itemId, clientId: item.clientId, taskId: item.taskId, message: msg });
      resolvedItems.push({
        itemId: item.itemId,
        clientId: item.clientId,
        clientName: canView && client ? client.name : null,
        taskId: item.taskId,
        selected: false,
        authorised: false,
        authorisationWarning: msg,
        existing: canView
          ? { name: typeof liveTask.name === "string" ? liveTask.name : "" }
          : null,
        proposed: null,
        changedFields: [],
        snapshotHash: null,
        issues: [],
      });
      continue;
    }

    const liveHash = computeTaskSnapshotHash(liveTask);
    const existing = extractExistingSnapshot(liveTask);
    const patch = mergePatch(draft.sharedChanges, item.changes);
    const itemIssues: EditValidationIssue[] = [];

    // Check optimistic concurrency if a snapshot was recorded
    if (item.snapshotHash && item.snapshotHash !== liveHash) {
      itemIssues.push({
        itemId: item.itemId,
        taskId: item.taskId,
        clientId: item.clientId,
        field: "concurrency",
        message: "This task was modified by another user since the edit draft was prepared. Please start a fresh edit draft.",
      });
    }

    const proposed: Record<string, unknown> = { ...existing };

    if (patch.name !== undefined) {
      const trimmed = patch.name.trim();
      if (!trimmed) {
        itemIssues.push({ itemId: item.itemId, taskId: item.taskId, clientId: item.clientId, field: "name", message: "Task name cannot be empty." });
      } else {
        proposed.name = trimmed;
      }
    }

    if (patch.comment !== undefined) {
      const trimmed = patch.comment.trim();
      if (!trimmed) {
        itemIssues.push({ itemId: item.itemId, taskId: item.taskId, clientId: item.clientId, field: "comment", message: "Task description cannot be empty." });
      } else {
        proposed.comment = trimmed;
      }
    }

    if (patch.status !== undefined) {
      proposed.status = patch.status;
    }

    // Departments
    if (patch.departments !== undefined || patch.department !== undefined) {
      const nextDepts = Array.isArray(patch.departments)
        ? patch.departments.map((d) => d.trim()).filter(Boolean)
        : patch.department
          ? [patch.department.trim()]
          : [];
      const invalidDepts =
        allDepartments.length > 0
          ? nextDepts.filter((d) => d !== "All" && !allDepartments.includes(d))
          : [];
      if (invalidDepts.length > 0) {
        itemIssues.push({
          itemId: item.itemId,
          taskId: item.taskId,
          clientId: item.clientId,
          field: "departments",
          message: `Unknown department(s): ${invalidDepts.join(", ")}.`,
        });
      } else if (nextDepts.length > 0) {
        proposed.departments = nextDepts;
      }
    }

    // Category
    const effectiveDept =
      (Array.isArray(proposed.departments) && proposed.departments.length > 0
        ? String(proposed.departments[0])
        : ctx.user.department) || null;
    if (patch.category !== undefined) {
      const validCats = filterCategoriesForDepartment(allCategories, effectiveDept).map((c) => c.name);
      const match = validCats.find((c) => c.toLowerCase() === patch.category!.trim().toLowerCase());
      if (!match) {
        itemIssues.push({
          itemId: item.itemId,
          taskId: item.taskId,
          clientId: item.clientId,
          field: "category",
          message: `Category '${patch.category}' is not valid for department '${effectiveDept ?? "All"}'.`,
        });
      } else {
        proposed.category = match;
      }
    }

    // Assignee
    if (patch.assigneeId !== undefined || patch.assigneeName !== undefined) {
      const assignableUsers = getAssignableUsers(ctx.user, allUsers, client);
      let matchedUser: PmtUser | null = null;
      if (patch.assigneeId !== undefined) {
        matchedUser = assignableUsers.find((u) => String(u.id) === String(patch.assigneeId)) ?? null;
      } else if (patch.assigneeName) {
        const q = patch.assigneeName.trim().toLowerCase();
        matchedUser =
          assignableUsers.find((u) => u.name.toLowerCase() === q) ??
          (assignableUsers.filter((u) => u.name.toLowerCase().includes(q)).length === 1
            ? assignableUsers.find((u) => u.name.toLowerCase().includes(q)) ?? null
            : null);
      }
      if (!matchedUser) {
        itemIssues.push({
          itemId: item.itemId,
          taskId: item.taskId,
          clientId: item.clientId,
          field: "assigneeId",
          message: `Assignee '${patch.assigneeId ?? patch.assigneeName}' is not eligible for assignment on '${client?.name ?? item.clientId}'.`,
        });
      } else {
        proposed.assigneeId = matchedUser.id;
        proposed.assigneeName = matchedUser.name;
      }
    }

    // Dates (Start, Due, Repeat End) — zero timezone shift ISO comparison
    if (patch.date !== undefined) {
      const norm = normalizePmtDate(patch.date);
      if (!norm) {
        itemIssues.push({
          itemId: item.itemId,
          taskId: item.taskId,
          clientId: item.clientId,
          field: "date",
          message: `Start date '${patch.date}' is not a valid date.`,
        });
      } else {
        proposed.date = norm;
      }
    }
    const effectiveStartIso = toIsoDateKey(proposed.date ?? todayFormatted);

    if (patch.dueDate !== undefined) {
      if (patch.dueDate === null || patch.dueDate === "") {
        proposed.dueDate = null;
      } else {
        const norm = normalizePmtDate(patch.dueDate);
        if (!norm) {
          itemIssues.push({
            itemId: item.itemId,
            taskId: item.taskId,
            clientId: item.clientId,
            field: "dueDate",
            message: `Due date '${patch.dueDate}' is not a valid date.`,
          });
        } else {
          proposed.dueDate = norm;
        }
      }
    }
    const effectiveDueIso = proposed.dueDate ? toIsoDateKey(proposed.dueDate) : null;
    if (effectiveStartIso && effectiveDueIso && effectiveDueIso < effectiveStartIso) {
      itemIssues.push({
        itemId: item.itemId,
        taskId: item.taskId,
        clientId: item.clientId,
        field: "dueDate",
        message: "Due date cannot be earlier than the task start date.",
      });
    }

    // Recurrence
    if (patch.repeatFrequency !== undefined) {
      proposed.repeatFrequency = patch.repeatFrequency;
      if (patch.repeatFrequency === "Once") {
        proposed.repeatEnd = null;
      }
    }
    if (patch.repeatEnd !== undefined) {
      if (patch.repeatEnd === null || patch.repeatEnd === "" || proposed.repeatFrequency === "Once") {
        proposed.repeatEnd = null;
      } else {
        const norm = normalizePmtDate(patch.repeatEnd);
        if (!norm) {
          itemIssues.push({
            itemId: item.itemId,
            taskId: item.taskId,
            clientId: item.clientId,
            field: "repeatEnd",
            message: `Recurrence end date '${patch.repeatEnd}' is not a valid date.`,
          });
        } else {
          proposed.repeatEnd = norm;
        }
      }
    }
    const effectiveRepeatEndIso =
      proposed.repeatFrequency !== "Once" && proposed.repeatEnd ? toIsoDateKey(proposed.repeatEnd) : null;
    if (effectiveStartIso && effectiveRepeatEndIso && effectiveRepeatEndIso < effectiveStartIso) {
      itemIssues.push({
        itemId: item.itemId,
        taskId: item.taskId,
        clientId: item.clientId,
        field: "repeatEnd",
        message: "Recurrence end date cannot be earlier than the task start date.",
      });
    }

    // Billable
    if (patch.billable !== undefined) {
      proposed.billable = item.clientId === "__ethinos__" ? false : Boolean(patch.billable);
    }

    // QC
    if (patch.qcEnabled !== undefined) {
      proposed.qcEnabled = Boolean(patch.qcEnabled);
      if (!proposed.qcEnabled) {
        proposed.qcAssigneeId = null;
        proposed.qcAssigneeName = null;
      }
    }
    if (patch.qcAssigneeId !== undefined) {
      if (!proposed.qcEnabled || patch.qcAssigneeId === null || String(patch.qcAssigneeId).trim() === "") {
        proposed.qcAssigneeId = null;
        proposed.qcAssigneeName = null;
      } else {
        const eligibleReviewers = getQcReviewersForClient(allUsers, client);
        const reviewer = eligibleReviewers.find((u) => String(u.id) === String(patch.qcAssigneeId)) ?? null;
        if (!reviewer) {
          itemIssues.push({
            itemId: item.itemId,
            taskId: item.taskId,
            clientId: item.clientId,
            field: "qcAssigneeId",
            message: `QC reviewer '${patch.qcAssigneeId}' is not eligible for '${client?.name ?? item.clientId}'.`,
          });
        } else {
          proposed.qcAssigneeId = reviewer.id;
          proposed.qcAssigneeName = reviewer.name;
        }
      }
    }

    // Compute exact changed fields
    const changedFields: string[] = [];
    for (const field of EDITABLE_TASK_FIELDS) {
      if (JSON.stringify(existing[field] ?? null) !== JSON.stringify(proposed[field] ?? null)) {
        changedFields.push(field);
      }
    }

    if (item.selected) {
      allIssues.push(...itemIssues);
    }

    resolvedItems.push({
      itemId: item.itemId,
      clientId: item.clientId,
      clientName: client?.name ?? item.clientId,
      taskId: item.taskId,
      selected: item.selected,
      authorised: true,
      authorisationWarning: null,
      existing,
      proposed,
      changedFields,
      snapshotHash: liveHash,
      issues: itemIssues,
    });
  }

  const authorisedSelected = resolvedItems.filter((i) => i.authorised && i.selected);
  const unauthorisedCount = resolvedItems.filter((i) => !i.authorised).length;
  const hasAnyChanges = authorisedSelected.some((i) => i.changedFields.length > 0);

  if (authorisedSelected.length === 0) {
    allIssues.push({
      itemId: "draft",
      taskId: "",
      clientId: "",
      field: "items",
      message: "No authorised tasks are selected for update.",
    });
  } else if (!hasAnyChanges) {
    allIssues.push({
      itemId: "draft",
      taskId: "",
      clientId: "",
      field: "changes",
      message: "No field modifications were proposed for the selected tasks.",
    });
  }

  return {
    valid: allIssues.length === 0 && authorisedSelected.length > 0 && hasAnyChanges,
    editDraftId: draft.editDraftId,
    revision: draft.revision,
    timezone,
    authorisedSelectedCount: authorisedSelected.length,
    unauthorisedCount,
    items: resolvedItems,
    issues: allIssues,
    authorisationWarnings,
  };
}

export interface ApplyTaskEditsInput {
  editDraftId: string;
  revision: number;
  confirmationToken: string;
  employeeConfirmed: boolean;
  idempotencyKey?: string;
}

export interface ApplyTaskEditsResult {
  updated: boolean;
  idempotentReplay: boolean;
  editDraftId: string;
  revision: number;
  updatedTasks: AppliedTaskEditSummary[];
  skippedUnauthorised: Array<{ itemId: string; clientId: string; taskId: string; reason: string }>;
}

export async function applyConfirmedTaskEdits(
  deps: {
    store: McpTaskEditStore;
    reader: McpDataReader;
    writer: McpTaskWriter;
    now?: () => number;
  },
  ctx: AuthenticatedMcpContext,
  input: ApplyTaskEditsInput,
): Promise<ApplyTaskEditsResult> {
  const now = deps.now ?? (() => Date.now());
  const currentTime = now();

  if (input.employeeConfirmed !== true) {
    throw new Error("Explicit employee confirmation (employeeConfirmed: true) is required before updating tasks.");
  }

  const draft = await loadOwnedEditDraft(deps.store, ctx, input.editDraftId, now);

  const rawIdemKey = (input.idempotencyKey?.trim() || `${draft.editDraftId}:rev:${input.revision}`).slice(0, 200);
  const keyHash = sha256Hex(rawIdemKey);

  const existingIdem = await deps.store.getEditIdempotency(ctx.uid, keyHash);
  if (existingIdem) {
    if (existingIdem.status === "completed") {
      return {
        updated: true,
        idempotentReplay: true,
        editDraftId: existingIdem.editDraftId,
        revision: existingIdem.revision,
        updatedTasks: existingIdem.appliedTasks,
        skippedUnauthorised: [],
      };
    }
    throw new Error("A task update request with this idempotencyKey is already in progress. Please wait and retry.");
  }

  if (draft.status === "applied" && draft.appliedTasks) {
    return {
      updated: true,
      idempotentReplay: true,
      editDraftId: draft.editDraftId,
      revision: draft.revision,
      updatedTasks: draft.appliedTasks,
      skippedUnauthorised: [],
    };
  }
  if (draft.status === "cancelled") {
    throw new Error("Cannot apply updates from a cancelled edit draft.");
  }

  if (draft.revision !== input.revision) {
    throw new Error(
      `Edit draft revision mismatch: expected revision ${draft.revision}, received ${input.revision}. Please revalidate and confirm the latest preview.`,
    );
  }
  if (!draft.confirmation) {
    throw new Error("Edit draft has not been validated for confirmation. Call validate_task_edit_draft first.");
  }
  if (draft.confirmation.revision !== draft.revision) {
    throw new Error("Prior confirmation was invalidated by a subsequent edit. Please revalidate and confirm.");
  }
  if (draft.confirmation.expiresAt <= currentTime) {
    throw new Error("Confirmation token has expired. Call validate_task_edit_draft to refresh the preview.");
  }
  if (!input.confirmationToken || !constantTimeHexEqual(sha256Hex(input.confirmationToken), draft.confirmation.tokenHash)) {
    throw new Error("Invalid confirmationToken for this edit draft revision.");
  }

  // Re-run full live server-side permission, validation, and optimistic concurrency checks right before writing!
  const validation = await validateTaskEditDraft(deps.reader, ctx, draft, now);
  const confirmedSet = new Set(draft.confirmation.selectedItemIds);

  // If ANY previously confirmed task lost permission between preview and confirmation, block the commit!
  const revokedConfirmed = validation.items.filter((i) => confirmedSet.has(i.itemId) && !i.authorised);
  if (revokedConfirmed.length > 0) {
    throw new Error(
      `Permissions changed before commit: ${revokedConfirmed.map((r) => `${r.taskId} (${r.authorisationWarning})`).join("; ")}. No tasks were modified.`,
    );
  }

  if (!validation.valid) {
    throw new Error(
      `Edit draft failed live pre-commit validation: ${validation.issues.map((i) => i.message).join("; ")}`,
    );
  }

  const tasksToUpdate = validation.items.filter(
    (i) => i.authorised && i.selected && confirmedSet.has(i.itemId) && i.changedFields.length > 0,
  );
  if (tasksToUpdate.length === 0) {
    throw new Error("No authorised tasks with changes remain in this confirmed edit revision.");
  }

  await deps.store.saveEditIdempotency({
    keyHash,
    ownerUid: ctx.uid,
    editDraftId: draft.editDraftId,
    revision: draft.revision,
    status: "in_progress",
    appliedTasks: [],
    createdAt: currentTime,
    expiresAt: currentTime + IDEMPOTENCY_TTL_MS,
  });

  // Build ONE atomic multi-path update touching ONLY the changed fields of each authorised task
  // (preserving ALL unmodified fields on every task record!)
  const updates: Record<string, unknown> = {};
  const appliedSummaries: AppliedTaskEditSummary[] = [];
  const auditEntries: TaskEditAuditEntry[] = [];

  for (const item of tasksToUpdate) {
    const existing = item.existing!;
    const proposed = item.proposed!;
    const previousValues: Record<string, unknown> = {};
    const updatedValues: Record<string, unknown> = {};
    const basePath = `clientLogs/${item.clientId}/${item.taskId}`;

    for (const field of item.changedFields) {
      previousValues[field] = existing[field] ?? null;
      updatedValues[field] = proposed[field] ?? null;
      updates[`${basePath}/${field}`] = sanitizeForFirebase(proposed[field] ?? null);
      if (field === "assigneeId") {
        previousValues.assigneeName = existing.assigneeName ?? null;
        updatedValues.assigneeName = proposed.assigneeName ?? null;
        updates[`${basePath}/assigneeName`] = sanitizeForFirebase(proposed.assigneeName ?? null);
      }
      if (field === "qcAssigneeId" || field === "qcEnabled") {
        previousValues.qcAssigneeName = existing.qcAssigneeName ?? null;
        updatedValues.qcAssigneeName = proposed.qcAssigneeName ?? null;
        updates[`${basePath}/qcAssigneeName`] = sanitizeForFirebase(proposed.qcAssigneeName ?? null);
      }
    }
    updates[`${basePath}/updatedAt`] = currentTime;
    updates[`${basePath}/lastEditedVia`] = "ChatGPT MCP";

    const auditId = `aud_${currentTime}_${randomBytes(4).toString("hex")}`;
    auditEntries.push({
      id: auditId,
      timestamp: currentTime,
      taskId: item.taskId,
      clientId: item.clientId,
      clientName: item.clientName || item.clientId,
      employeeUid: ctx.uid,
      employeeId: ctx.user.id,
      employeeName: ctx.user.name,
      employeeEmail: ctx.email,
      previousValues,
      updatedValues,
      source: "ChatGPT MCP",
      editDraftId: draft.editDraftId,
      revision: draft.revision,
    });

    appliedSummaries.push({
      itemId: item.itemId,
      clientId: item.clientId,
      clientName: item.clientName || item.clientId,
      taskId: item.taskId,
      taskName: String(proposed.name || existing.name || item.taskId),
      changedFields: item.changedFields,
      previousValues,
      updatedValues,
      auditId,
    });
  }

  try {
    await deps.writer.commitMultiPathUpdate(updates);
  } catch (err) {
    await deps.store.deleteEditIdempotency(ctx.uid, keyHash);
    throw new Error(
      `Firebase persistence failed; no tasks were modified. (${err instanceof Error ? err.message : String(err)})`,
    );
  }

  // Persist audit trail, completed idempotency record, and mark draft applied + invalidate confirmation token
  draft.status = "applied";
  draft.confirmation = null;
  draft.appliedTasks = appliedSummaries;
  draft.updatedAt = currentTime;

  await Promise.all([
    ...auditEntries.map((entry) => deps.store.saveAuditEntry(entry)),
    deps.store.saveEditIdempotency({
      keyHash,
      ownerUid: ctx.uid,
      editDraftId: draft.editDraftId,
      revision: draft.revision,
      status: "completed",
      appliedTasks: appliedSummaries,
      createdAt: currentTime,
      expiresAt: currentTime + IDEMPOTENCY_TTL_MS,
    }),
    deps.store.saveEditDraft(draft),
  ]);

  const skippedUnauthorised = validation.items
    .filter((i) => !i.authorised)
    .map((i) => ({
      itemId: i.itemId,
      clientId: i.clientId,
      taskId: i.taskId,
      reason: i.authorisationWarning || "Unauthorised",
    }));

  return {
    updated: true,
    idempotentReplay: false,
    editDraftId: draft.editDraftId,
    revision: draft.revision,
    updatedTasks: appliedSummaries,
    skippedUnauthorised,
  };
}
