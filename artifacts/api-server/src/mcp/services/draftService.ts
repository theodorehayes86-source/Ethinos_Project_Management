import { randomBytes } from "node:crypto";
import { getAdminDatabase } from "../../lib/firebase-admin";
import { McpAuthError } from "../authentication";
import { sha256Hex } from "../oauth";
import { PMT_TASK_SCHEMA_VERSION } from "../schemas/taskSchema";
import { sanitizeForFirebase } from "./taskCreationService";

const VALID_DRAFT_ID_RE = /^drf_[a-f0-9]{24}$/;

export function isValidDraftId(draftId: string): boolean {
  return VALID_DRAFT_ID_RE.test(draftId);
}
import {
  CONFIRMATION_TTL_MS,
  DRAFT_TTL_MS,
  type CreatedTaskSummary,
  type DraftSharedFields,
  type DraftSourceType,
  type DraftTaskItem,
  type IdempotencyRecord,
  type TaskDraftRecord,
} from "../schemas/draftSchema";
import type { AuthenticatedMcpContext } from "../types";

export interface McpDraftStore {
  saveDraft(draft: TaskDraftRecord): Promise<void>;
  getDraft(ownerUid: string, draftId: string): Promise<TaskDraftRecord | null>;
  findDraftById(draftId: string): Promise<TaskDraftRecord | null>;
  getIdempotency(ownerUid: string, keyHash: string): Promise<IdempotencyRecord | null>;
  saveIdempotency(record: IdempotencyRecord): Promise<void>;
  deleteIdempotency(ownerUid: string, keyHash: string): Promise<void>;
}

export function createFirebaseDraftStore(): McpDraftStore {
  const db = () => getAdminDatabase();
  return {
    async saveDraft(draft) {
      if (!isValidDraftId(draft.draftId)) {
        throw new Error(`Invalid draftId format: '${draft.draftId}'`);
      }
      await db().ref().update({
        [`mcpDrafts/${draft.ownerUid}/${draft.draftId}`]: sanitizeForFirebase(draft),
        [`mcpDraftOwners/${draft.draftId}`]: draft.ownerUid,
      });
    },
    async getDraft(ownerUid, draftId) {
      if (!isValidDraftId(draftId)) return null;
      const snap = await db().ref(`mcpDrafts/${ownerUid}/${draftId}`).once("value");
      return (snap.val() as TaskDraftRecord | null) ?? null;
    },
    async findDraftById(draftId) {
      if (!isValidDraftId(draftId)) return null;
      const ownerSnap = await db().ref(`mcpDraftOwners/${draftId}`).once("value");
      const ownerUid = ownerSnap.val() as string | null;
      if (!ownerUid) return null;
      const draftSnap = await db().ref(`mcpDrafts/${ownerUid}/${draftId}`).once("value");
      return (draftSnap.val() as TaskDraftRecord | null) ?? null;
    },
    async getIdempotency(ownerUid, keyHash) {
      const snap = await db().ref(`mcpIdempotency/${ownerUid}/${keyHash}`).once("value");
      return (snap.val() as IdempotencyRecord | null) ?? null;
    },
    async saveIdempotency(record) {
      await db().ref(`mcpIdempotency/${record.ownerUid}/${record.keyHash}`).set(sanitizeForFirebase(record));
    },
    async deleteIdempotency(ownerUid, keyHash) {
      await db().ref(`mcpIdempotency/${ownerUid}/${keyHash}`).remove();
    },
  };
}

export function createInMemoryDraftStore(): McpDraftStore {
  const drafts = new Map<string, TaskDraftRecord>();
  const idempotency = new Map<string, IdempotencyRecord>();
  return {
    async saveDraft(draft) {
      drafts.set(draft.draftId, structuredClone(draft));
    },
    async getDraft(ownerUid, draftId) {
      const d = drafts.get(draftId);
      if (!d || d.ownerUid !== ownerUid) return null;
      return structuredClone(d);
    },
    async findDraftById(draftId) {
      const d = drafts.get(draftId);
      return d ? structuredClone(d) : null;
    },
    async getIdempotency(ownerUid, keyHash) {
      const rec = idempotency.get(`${ownerUid}:${keyHash}`);
      return rec ? structuredClone(rec) : null;
    },
    async saveIdempotency(record) {
      idempotency.set(`${record.ownerUid}:${record.keyHash}`, structuredClone(record));
    },
    async deleteIdempotency(ownerUid, keyHash) {
      idempotency.delete(`${ownerUid}:${keyHash}`);
    },
  };
}

function assignTempIds(
  items: Array<Omit<DraftTaskItem, "tempId"> & { tempId?: string }>,
  existingCount = 0,
  existingIds: Iterable<string> = [],
): DraftTaskItem[] {
  const used = new Set<string>(existingIds);
  return items.map((item, idx) => {
    let tempId = item.tempId?.trim() || `task-${existingCount + idx + 1}`;
    while (used.has(tempId)) {
      tempId = `task-${existingCount + idx + 1}-${randomBytes(2).toString("hex")}`;
    }
    used.add(tempId);
    return { ...item, tempId };
  });
}

export async function createTaskDraft(
  store: McpDraftStore,
  ctx: AuthenticatedMcpContext,
  input: {
    sourceType?: DraftSourceType;
    sourceSummary?: string | null;
    referenceDate?: string | null;
    sharedFields?: DraftSharedFields;
    tasks: Array<Omit<DraftTaskItem, "tempId"> & { tempId?: string }>;
  },
  now = () => Date.now(),
): Promise<TaskDraftRecord> {
  const ts = now();
  const draft: TaskDraftRecord = {
    draftId: `drf_${randomBytes(12).toString("hex")}`,
    ownerUid: ctx.uid,
    ownerUserId: ctx.user.id,
    ownerEmail: ctx.email,
    schemaVersion: PMT_TASK_SCHEMA_VERSION,
    revision: 1,
    status: "open",
    sourceType: input.sourceType ?? "instruction",
    sourceSummary: input.sourceSummary?.trim().slice(0, 500) || null,
    referenceDate: input.referenceDate?.trim() || null,
    sharedFields: input.sharedFields ?? {},
    tasks: assignTempIds(input.tasks),
    confirmation: null,
    createdTasks: null,
    createdAt: ts,
    updatedAt: ts,
    expiresAt: ts + DRAFT_TTL_MS,
  };
  await store.saveDraft(draft);
  return draft;
}

export async function loadOwnedDraft(
  store: McpDraftStore,
  ctx: AuthenticatedMcpContext,
  draftId: string,
  now = () => Date.now(),
): Promise<TaskDraftRecord> {
  if (!isValidDraftId(draftId)) {
    throw new McpAuthError(404, "draft_not_found", `Task draft '${draftId}' was not found.`);
  }
  const found = await store.findDraftById(draftId);
  if (!found) {
    throw new McpAuthError(404, "draft_not_found", `Task draft '${draftId}' was not found.`);
  }
  if (found.ownerUid !== ctx.uid) {
    throw new McpAuthError(403, "draft_forbidden", "You do not have access to this task draft.");
  }
  if (found.status !== "created" && found.status !== "cancelled" && found.expiresAt <= now()) {
    found.status = "expired";
    found.confirmation = null;
    await store.saveDraft(found);
    throw new McpAuthError(410, "draft_expired", "This task draft has expired. Please prepare a new draft.");
  }
  return found;
}

/**
 * Merge partial updates into an existing draft while retaining all previously supplied fields,
 * incrementing revision, and invalidating any prior confirmation.
 */
export async function updateTaskDraftRecord(
  store: McpDraftStore,
  ctx: AuthenticatedMcpContext,
  draftId: string,
  patch: {
    sourceSummary?: string | null;
    referenceDate?: string | null;
    sharedFields?: DraftSharedFields;
    taskUpdates?: Array<Partial<DraftTaskItem> & { tempId: string }>;
    addTasks?: Array<Omit<DraftTaskItem, "tempId"> & { tempId?: string }>;
    removeTempIds?: string[];
  },
  now = () => Date.now(),
): Promise<TaskDraftRecord> {
  const draft = await loadOwnedDraft(store, ctx, draftId, now);
  if (draft.status === "created" || draft.status === "cancelled") {
    throw new Error(`Cannot update a draft that is already ${draft.status}.`);
  }

  if (patch.sourceSummary !== undefined) {
    draft.sourceSummary = patch.sourceSummary?.trim().slice(0, 500) || null;
  }
  if (patch.referenceDate !== undefined) {
    draft.referenceDate = patch.referenceDate?.trim() || null;
  }
  if (patch.sharedFields) {
    draft.sharedFields = { ...draft.sharedFields, ...patch.sharedFields };
  }

  const removeSet = new Set(patch.removeTempIds ?? []);
  const updatesById = new Map((patch.taskUpdates ?? []).map((u) => [u.tempId, u]));

  draft.tasks = draft.tasks.map((existing) => {
    let next = existing;
    if (removeSet.has(existing.tempId)) {
      next = { ...next, removed: true };
    }
    const taskPatch = updatesById.get(existing.tempId);
    if (taskPatch) {
      next = { ...next, ...taskPatch, tempId: existing.tempId };
    }
    return next;
  });

  if (patch.addTasks && patch.addTasks.length > 0) {
    const existingIds = draft.tasks.map((t) => t.tempId);
    const appended = assignTempIds(patch.addTasks, draft.tasks.length, existingIds);
    draft.tasks = [...draft.tasks, ...appended];
  }

  // Any material edit increments revision and invalidates prior confirmation.
  draft.revision += 1;
  draft.confirmation = null;
  draft.status = "open";
  draft.updatedAt = now();
  await store.saveDraft(draft);
  return draft;
}

export async function issueDraftConfirmationToken(
  store: McpDraftStore,
  draft: TaskDraftRecord,
  selectedTempIds: string[],
  confirmedVia: "mcp_confirmation" | "pmt_review_page",
  now = () => Date.now(),
): Promise<{ confirmationToken: string; expiresAt: number }> {
  if (draft.status === "cancelled" || draft.status === "created" || draft.status === "expired") {
    throw new McpAuthError(
      409,
      "draft_terminal_state",
      `Cannot confirm draft '${draft.draftId}' because it is already ${draft.status}.`,
    );
  }
  const ts = now();
  const rawToken = `cfm_${randomBytes(24).toString("base64url")}`;
  const expiresAt = ts + CONFIRMATION_TTL_MS;
  draft.confirmation = {
    tokenHash: sha256Hex(rawToken),
    revision: draft.revision,
    selectedTempIds: [...selectedTempIds],
    confirmedAt: ts,
    expiresAt,
    confirmedVia,
  };
  draft.status = "confirmed";
  draft.updatedAt = ts;
  await store.saveDraft(draft);
  return { confirmationToken: rawToken, expiresAt };
}

export async function cancelTaskDraftRecord(
  store: McpDraftStore,
  ctx: AuthenticatedMcpContext,
  draftId: string,
  now = () => Date.now(),
): Promise<TaskDraftRecord> {
  const draft = await loadOwnedDraft(store, ctx, draftId, now);
  if (draft.status === "created") {
    throw new Error("Cannot cancel a draft whose tasks have already been created.");
  }
  draft.status = "cancelled";
  draft.confirmation = null;
  draft.updatedAt = now();
  await store.saveDraft(draft);
  return draft;
}

export async function markDraftCreated(
  store: McpDraftStore,
  draft: TaskDraftRecord,
  createdTasks: CreatedTaskSummary[],
  now = () => Date.now(),
): Promise<TaskDraftRecord> {
  draft.status = "created";
  draft.confirmation = null;
  draft.createdTasks = createdTasks;
  draft.updatedAt = now();
  await store.saveDraft(draft);
  return draft;
}
