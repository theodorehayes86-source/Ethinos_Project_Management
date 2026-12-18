import { randomBytes, timingSafeEqual } from "node:crypto";
import { getAdminDatabase, multiPathUpdate } from "../../lib/firebase-admin";
import { sha256Hex } from "../oauth";
import {
  IDEMPOTENCY_TTL_MS,
  type CreatedTaskSummary,
  type TaskDraftRecord,
} from "../schemas/draftSchema";
import {
  loadOwnedDraft,
  markDraftCreated,
  type McpDraftStore,
} from "./draftService";
import {
  validateTaskDraft,
  type ResolvedDraftTask,
} from "./validationService";
import type { AiConnectorConfig } from "./configService";
import type { AuthenticatedMcpContext, McpDataReader } from "../types";

export interface McpTaskWriter {
  generatePushKey(clientId: string): string;
  commitMultiPathUpdate(updates: Record<string, unknown>): Promise<void>;
}

export function createFirebaseTaskWriter(): McpTaskWriter {
  return {
    generatePushKey(clientId: string): string {
      const key = getAdminDatabase().ref(`clientLogs/${clientId}`).push().key;
      if (!key) throw new Error(`Failed to generate Firebase push key for client '${clientId}'.`);
      return key;
    },
    async commitMultiPathUpdate(updates: Record<string, unknown>): Promise<void> {
      await multiPathUpdate(updates);
    },
  };
}

/**
 * Recursively replace `undefined` with `null` so Firebase RTDB never rejects a write.
 * Mirrors sanitizeForFirebase in artifacts/pmt-app/src/lib/persistClientLogsDiff.js.
 */
export function sanitizeForFirebase(value: unknown): unknown {
  if (value === undefined) return null;
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(sanitizeForFirebase);
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, sanitizeForFirebase(v)]),
  );
}

function constantTimeHexEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function buildCanonicalPmtTaskRecord(
  task: ResolvedDraftTask,
  pushKey: string,
  ctx: AuthenticatedMcpContext,
  nowMs: number,
): Record<string, unknown> {
  const repeatGroupId =
    task.repeatFrequency !== "Once"
      ? `rg-${nowMs}-${randomBytes(4).toString("hex")}`
      : null;

  return sanitizeForFirebase({
    id: pushKey,
    taskKey: pushKey,
    name: task.name,
    date: task.date,
    comment: task.comment,
    result: "",
    status: task.status,
    assigneeId: task.assigneeId,
    assigneeName: task.assigneeName,
    creatorId: ctx.user.id,
    creatorName: ctx.user.name,
    creatorRole: ctx.user.role,
    category: task.category,
    repeatFrequency: task.repeatFrequency,
    repeatEnd: task.repeatEnd,
    repeatDays: task.repeatDays,
    repeatMonthlyWeek: task.repeatMonthlyWeek,
    repeatMonthlyDay: task.repeatMonthlyDay,
    repeatDayOfMonth: task.repeatDayOfMonth,
    repeatWeekendRule: task.repeatWeekendRule,
    ...(repeatGroupId ? { repeatGroupId } : {}),
    dueDate: task.dueDate,
    timerState: "idle",
    timerStartedAt: null,
    elapsedMs: 0,
    timeTaken: null,
    qcEnabled: task.qcEnabled,
    qcAssigneeId: task.qcAssigneeId,
    qcAssigneeName: task.qcAssigneeName,
    qcStatus: null,
    qcRating: null,
    qcFeedback: null,
    qcReviewedAt: null,
    departments: task.departments,
    billable: task.billable,
    estimatedMs: task.estimatedMs,
    reminderOffsets: task.reminderOffsets,
    reminderTime: task.reminderTime,
    reminderTimezone: task.reminderTimezone,
    visibility: task.visibility,
    ...(task.visibility === "client" ? { clientDescription: task.clientDescription } : {}),
    ...(task.steps.length > 0 ? { steps: task.steps } : {}),
    createdVia: "mcp",
    createdAt: nowMs,
  }) as Record<string, unknown>;
}

export interface CreateTasksFromDraftInput {
  draftId: string;
  revision: number;
  confirmationToken: string;
  employeeConfirmed: boolean;
  idempotencyKey?: string;
}

export interface CreateTasksFromDraftResult {
  created: boolean;
  idempotentReplay: boolean;
  draftId: string;
  revision: number;
  createdTasks: CreatedTaskSummary[];
}

export async function createTasksFromConfirmedDraft(
  deps: {
    store: McpDraftStore;
    reader: McpDataReader;
    writer: McpTaskWriter;
    config?: AiConnectorConfig;
    now?: () => number;
  },
  ctx: AuthenticatedMcpContext,
  input: CreateTasksFromDraftInput,
): Promise<CreateTasksFromDraftResult> {
  const now = deps.now ?? (() => Date.now());
  const currentTime = now();

  if (input.employeeConfirmed !== true) {
    throw new Error(
      "Explicit employee confirmation (employeeConfirmed: true) is required before creating tasks.",
    );
  }

  const draft: TaskDraftRecord = await loadOwnedDraft(deps.store, ctx, input.draftId, now);

  const rawIdempotencyKey = (input.idempotencyKey?.trim() || `${draft.draftId}:rev:${input.revision}`).slice(
    0,
    200,
  );
  const keyHash = sha256Hex(rawIdempotencyKey);

  // Durable idempotency check BEFORE confirmation/write so retries after creation return exact IDs.
  const existingIdem = await deps.store.getIdempotency(ctx.uid, keyHash);
  if (existingIdem) {
    if (existingIdem.status === "completed") {
      return {
        created: true,
        idempotentReplay: true,
        draftId: existingIdem.draftId,
        revision: existingIdem.revision,
        createdTasks: existingIdem.createdTasks,
      };
    }
    throw new Error(
      "A task creation request with this idempotencyKey is already in progress. Please wait and retry.",
    );
  }

  if (draft.status === "created" && draft.createdTasks) {
    return {
      created: true,
      idempotentReplay: true,
      draftId: draft.draftId,
      revision: draft.revision,
      createdTasks: draft.createdTasks,
    };
  }
  if (draft.status === "cancelled") {
    throw new Error("Cannot create tasks from a cancelled draft.");
  }

  // Enforce revision-bound confirmation (never rely solely on a model boolean).
  if (draft.revision !== input.revision) {
    throw new Error(
      `Draft revision mismatch: expected revision ${draft.revision}, received ${input.revision}. Please revalidate and confirm the latest preview.`,
    );
  }
  if (!draft.confirmation) {
    throw new Error(
      "Draft has not been validated for confirmation. Call validate_task_draft and present the preview for employee confirmation first.",
    );
  }
  if (draft.confirmation.revision !== draft.revision) {
    throw new Error(
      "Prior confirmation was invalidated by a subsequent edit. Please revalidate and confirm the updated draft.",
    );
  }
  if (draft.confirmation.expiresAt <= currentTime) {
    throw new Error(
      "Confirmation token has expired. Call validate_task_draft to refresh the preview and reconfirm.",
    );
  }
  if (!input.confirmationToken || !constantTimeHexEqual(sha256Hex(input.confirmationToken), draft.confirmation.tokenHash)) {
    throw new Error("Invalid confirmationToken for this draft revision.");
  }

  // Re-run full live server-side validation against current Firebase data right before persistence.
  const validation = await validateTaskDraft(deps.reader, ctx, draft, now, deps.config);
  if (!validation.valid) {
    throw new Error(
      `Draft failed server-side validation (${validation.missingFields.length} missing, ${validation.invalidFields.length} invalid, ${validation.ambiguousFields.length} ambiguous). Resolve all issues before creating tasks.`,
    );
  }

  const confirmedTempIds = new Set(draft.confirmation.selectedTempIds);
  const tasksToCreate = validation.resolvedTasks.filter((t) => confirmedTempIds.has(t.tempId));
  if (tasksToCreate.length === 0) {
    throw new Error("No confirmed tasks remain in this draft revision.");
  }

  // Acquire durable idempotency lock before committing to Firebase.
  await deps.store.saveIdempotency({
    keyHash,
    ownerUid: ctx.uid,
    draftId: draft.draftId,
    revision: draft.revision,
    status: "in_progress",
    createdTasks: [],
    createdAt: currentTime,
    expiresAt: currentTime + IDEMPOTENCY_TTL_MS,
  });

  // Build ONE atomic multi-path update touching ONLY clientLogs/{clientId}/{pushKey}.
  const updates: Record<string, unknown> = {};
  const createdSummaries: CreatedTaskSummary[] = [];

  for (const task of tasksToCreate) {
    const pushKey = deps.writer.generatePushKey(task.clientId);
    const record = buildCanonicalPmtTaskRecord(task, pushKey, ctx, currentTime);
    updates[`clientLogs/${task.clientId}/${pushKey}`] = record;
    createdSummaries.push({
      tempId: task.tempId,
      clientId: task.clientId,
      clientName: task.clientName,
      taskKey: pushKey,
      id: pushKey,
      name: task.name,
      assigneeName: task.assigneeName,
      dueDate: task.dueDate,
    });
  }

  try {
    await deps.writer.commitMultiPathUpdate(updates);
  } catch (err) {
    // Release idempotency lock so the employee can safely retry after a transient persistence failure.
    await deps.store.deleteIdempotency(ctx.uid, keyHash);
    throw new Error(
      `Firebase persistence failed; no tasks were created. (${err instanceof Error ? err.message : String(err)})`,
    );
  }

  // Persist completed idempotency record and mark draft created ONLY after Firebase confirms write.
  await Promise.all([
    deps.store.saveIdempotency({
      keyHash,
      ownerUid: ctx.uid,
      draftId: draft.draftId,
      revision: draft.revision,
      status: "completed",
      createdTasks: createdSummaries,
      createdAt: currentTime,
      expiresAt: currentTime + IDEMPOTENCY_TTL_MS,
    }),
    markDraftCreated(deps.store, draft, createdSummaries, now),
  ]);

  return {
    created: true,
    idempotentReplay: false,
    draftId: draft.draftId,
    revision: draft.revision,
    createdTasks: createdSummaries,
  };
}
