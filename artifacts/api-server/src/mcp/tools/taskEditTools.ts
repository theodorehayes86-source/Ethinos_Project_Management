import { z } from "zod";
import { format } from "date-fns";
import { toZonedTime } from "date-fns-tz";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import { logger } from "../../lib/logger";
import { requireMcpScope } from "../authentication";
import {
  buildPluginUpdateNotice,
  getClientDiscoveryRecord,
  loadPersistedDiscoveryFromFirebase,
} from "../version";
import { DEFAULT_TIMEZONE } from "../schemas/taskSchema";
import { sha256Hex } from "../oauth";
import { logMcpActivity, type McpActivityStore } from "../services/activityService";
import type { McpTaskWriter } from "../services/taskCreationService";
import {
  TaskEditPatchSchema,
  TaskEditTargetInputSchema,
  applyConfirmedTaskEdits,
  cancelTaskEditDraftRecord,
  createTaskEditDraft,
  issueEditConfirmationToken,
  loadOwnedEditDraft,
  updateTaskEditDraftRecord,
  validateTaskEditDraft,
  type McpTaskEditStore,
} from "../services/taskEditService";
import {
  TASK_EDIT_PREVIEW_RESOURCE_URI,
  renderTextTaskEditPreview,
} from "../resources/taskEditPreview";
import {
  filterCategoriesForDepartment,
  getAssignableUsers,
  getQcReviewersForClient,
  getSyntheticClients,
  isManagementRole,
  normalizeCategories,
  normalizeCollection,
} from "../services/permissionService";
import type { AuthenticatedMcpContext, McpDataReader, PmtClient, PmtUser } from "../types";

const EDIT_WRITE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} as const;

const EDIT_APPLY_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

const UserOptionSchema = z.object({
  id: z.union([z.string(), z.number()]),
  name: z.string(),
  role: z.string().optional(),
});

const EditValidationOutputSchema = z.object({
  valid: z.boolean(),
  editDraftId: z.string(),
  revision: z.number(),
  timezone: z.string(),
  authorisedSelectedCount: z.number(),
  unauthorisedCount: z.number(),
  items: z.array(z.record(z.string(), z.unknown())),
  issues: z.array(
    z.object({
      itemId: z.string(),
      taskId: z.string(),
      clientId: z.string(),
      field: z.string(),
      message: z.string(),
    }),
  ),
  authorisationWarnings: z.array(
    z.object({
      itemId: z.string(),
      clientId: z.string(),
      taskId: z.string(),
      message: z.string(),
    }),
  ),
});

const ValidateTaskEditOutputSchema = {
  editDraftId: z.string(),
  revision: z.number(),
  readyForConfirmation: z.boolean(),
  confirmationToken: z.string().nullable(),
  confirmationExpiresAt: z.number().nullable(),
  selectedItemIds: z.array(z.string()),
  options: z.object({
    users: z.array(UserOptionSchema),
    usersByClient: z.record(z.string(), z.array(UserOptionSchema)),
    qcReviewers: z.array(UserOptionSchema),
    qcReviewersByClient: z.record(z.string(), z.array(UserOptionSchema)),
    categories: z.array(z.string()),
    departments: z.array(z.string()),
    timezone: z.string(),
    todayIso: z.string(),
  }),
  validation: EditValidationOutputSchema,
  textPreview: z.string(),
  previewInstructions: z.string().optional(),
  pluginUpdateNotice: z
    .object({
      updateRequired: z.boolean(),
      currentToolSchemaVersion: z.string(),
      clientToolSchemaVersion: z.string().nullable(),
      serverVersion: z.string(),
      releaseSummary: z.string(),
      instructions: z.string(),
    })
    .optional(),
};

const UpdateTaskEditOutputSchema = {
  editDraftId: z.string(),
  revision: z.number(),
  status: z.string(),
  confirmationInvalidated: z.boolean(),
  validation: EditValidationOutputSchema,
};

const CancelTaskEditOutputSchema = {
  editDraftId: z.string(),
  status: z.string(),
  cancelled: z.boolean(),
};

const ApplyTaskEditsOutputSchema = {
  updated: z.boolean(),
  idempotentReplay: z.boolean(),
  editDraftId: z.string(),
  revision: z.number(),
  updatedTasks: z.array(z.record(z.string(), z.unknown())),
  skippedUnauthorised: z.array(
    z.object({
      itemId: z.string(),
      clientId: z.string(),
      taskId: z.string(),
      reason: z.string(),
    }),
  ),
};

function toJsonSafe<T>(payload: T): T {
  return JSON.parse(JSON.stringify(payload)) as T;
}

function structuredToolResult<T extends Record<string, unknown>>(payload: T) {
  const safe = toJsonSafe(payload);
  return {
    content: [{ type: "text" as const, text: JSON.stringify(safe, null, 2) }],
    structuredContent: safe,
  };
}

export interface TaskEditToolsDeps {
  editStore: McpTaskEditStore;
  taskWriter: McpTaskWriter;
  activityStore?: McpActivityStore;
  now?: () => number;
}

export function registerTaskEditTools(
  server: McpServer,
  ctx: AuthenticatedMcpContext,
  reader: McpDataReader,
  deps: TaskEditToolsDeps,
): void {
  const now = deps.now ?? (() => Date.now());

  // 1. prepare_task_edit_draft
  server.registerTool(
    "prepare_task_edit_draft",
    {
      title: "Prepare Task Edit Draft",
      description:
        "Prepare an individual or bulk edit draft for one or more EXISTING Ethinos Flow Pro tasks identified by their unique (clientId, taskId) pairs. Never create duplicate tasks to edit existing ones. Immediately follow with validate_task_edit_draft to automatically open the interactive edit preview for employee confirmation.",
      inputSchema: {
        sourceSummary: z.string().max(500).optional(),
        sharedChanges: TaskEditPatchSchema.optional().describe(
          "Field modifications applied across all targeted tasks (e.g. bulk due date, assignee, status, billable, QC, or recurrence change).",
        ),
        targets: z
          .array(TaskEditTargetInputSchema)
          .min(1)
          .max(50)
          .describe("Existing tasks to edit, identified by clientId and taskId, with optional per-task overrides."),
      },
      annotations: EDIT_WRITE_ANNOTATIONS,
    },
    async ({ sourceSummary, sharedChanges, targets }) => {
      requireMcpScope(ctx, "pmt:tasks:create");
      const draft = await createTaskEditDraft(
        deps.editStore,
        reader,
        ctx,
        { sourceSummary, sharedChanges, targets },
        now,
      );
      const validation = await validateTaskEditDraft(reader, ctx, draft, now);
      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              toJsonSafe({
                editDraftId: draft.editDraftId,
                revision: draft.revision,
                status: draft.status,
                validation,
                nextStep:
                  "IMMEDIATELY call validate_task_edit_draft now to automatically open the interactive task edit preview widget for explicit employee confirmation. Never call apply_task_edits without explicit confirmation.",
              }),
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  // 2. update_task_edit_draft
  registerAppTool(
    server,
    "update_task_edit_draft",
    {
      title: "Update Task Edit Draft",
      description:
        "Apply selection changes, individual field overrides, or shared bulk edits to an existing task edit draft. Increments revision, invalidates prior confirmation, and must be followed by validate_task_edit_draft.",
      inputSchema: {
        editDraftId: z.string().min(1).max(80),
        sharedChanges: TaskEditPatchSchema.optional(),
        itemUpdates: z
          .array(
            z.object({
              itemId: z.string().optional(),
              clientId: z.string().optional(),
              taskId: z.string().optional(),
              selected: z.boolean().optional(),
              changes: TaskEditPatchSchema.optional(),
            }),
          )
          .optional(),
      },
      outputSchema: UpdateTaskEditOutputSchema,
      annotations: EDIT_WRITE_ANNOTATIONS,
      _meta: {
        ui: { visibility: ["model", "app"] },
        "openai/widgetAccessible": true,
      },
    },
    async ({ editDraftId, sharedChanges, itemUpdates }) => {
      requireMcpScope(ctx, "pmt:tasks:create");
      const draft = await updateTaskEditDraftRecord(
        deps.editStore,
        ctx,
        editDraftId,
        { sharedChanges, itemUpdates },
        now,
      );
      const validation = await validateTaskEditDraft(reader, ctx, draft, now);
      return structuredToolResult({
        editDraftId: draft.editDraftId,
        revision: draft.revision,
        status: draft.status,
        confirmationInvalidated: true,
        validation,
      });
    },
  );

  // 3. validate_task_edit_draft
  registerAppTool(
    server,
    "validate_task_edit_draft",
    {
      title: "Validate Task Edit Draft & Open Interactive Edit Preview",
      description:
        "REQUIRED default step before editing existing tasks. Enforces strict role-based edit permissions (standard employee personal-only, client leadership authorised clients + own personal, Super Admin all), checks optimistic concurrency and field rules, opens the interactive edit preview widget (with conversational fallback), and issues a revision-bound confirmationToken when valid.",
      inputSchema: {
        editDraftId: z.string().min(1).max(80),
      },
      outputSchema: ValidateTaskEditOutputSchema,
      annotations: EDIT_WRITE_ANNOTATIONS,
      _meta: {
        ui: {
          resourceUri: TASK_EDIT_PREVIEW_RESOURCE_URI,
          visibility: ["model", "app"],
        },
        "openai/outputTemplate": TASK_EDIT_PREVIEW_RESOURCE_URI,
        "openai/toolInvocation/invoking": "Preparing PMT task edit preview...",
        "openai/toolInvocation/invoked": "Task edit preview ready",
        "openai/widgetAccessible": true,
      },
    },
    async ({ editDraftId }) => {
      requireMcpScope(ctx, "pmt:tasks:create");
      const draft = await loadOwnedEditDraft(deps.editStore, ctx, editDraftId, now);
      if (draft.status === "cancelled" || draft.status === "applied") {
        throw new Error(`Edit draft '${editDraftId}' is already ${draft.status}.`);
      }

      const [validation, rawClients, rawUsers, rawDepartments, rawCategories] = await Promise.all([
        validateTaskEditDraft(reader, ctx, draft, now),
        reader.read("clients"),
        reader.read("users"),
        reader.read("departments"),
        reader.read("taskCategories"),
      ]);

      const allClients = [...getSyntheticClients(), ...normalizeCollection<PmtClient>(rawClients)];
      const allUsers = normalizeCollection<PmtUser>(rawUsers);
      const allDepartments = Array.isArray(rawDepartments)
        ? rawDepartments.map((d) => String(d).trim()).filter(Boolean)
        : rawDepartments && typeof rawDepartments === "object"
          ? Object.values(rawDepartments as Record<string, unknown>).map((d) => String(d).trim()).filter(Boolean)
          : [];
      const visibleDepartments = isManagementRole(ctx.user.role)
        ? allDepartments
        : ctx.user.department
          ? [ctx.user.department]
          : allDepartments;

      const formatUser = (u: PmtUser) => ({
        id: u.id,
        name: u.name,
        ...(u.role ? { role: u.role } : {}),
      });

      const usersByClient: Record<string, Array<{ id: string | number; name: string; role?: string }>> = {};
      const qcReviewersByClient: Record<string, Array<{ id: string | number; name: string; role?: string }>> = {};
      const targetClientIds = new Set(validation.items.filter((i) => i.authorised).map((i) => i.clientId));

      for (const cid of targetClientIds) {
        const client = allClients.find((c) => String(c.id) === String(cid)) ?? null;
        usersByClient[cid] = getAssignableUsers(ctx.user, allUsers, client).slice(0, 60).map(formatUser);
        qcReviewersByClient[cid] = getQcReviewersForClient(allUsers, client).slice(0, 60).map(formatUser);
      }

      const timezone = ctx.user.timezone || DEFAULT_TIMEZONE;
      const todayIso = format(toZonedTime(new Date(now()), timezone), "yyyy-MM-dd");

      const options = {
        users: getAssignableUsers(ctx.user, allUsers, null).slice(0, 60).map(formatUser),
        usersByClient,
        qcReviewers: getQcReviewersForClient(allUsers, null).slice(0, 60).map(formatUser),
        qcReviewersByClient,
        categories: filterCategoriesForDepartment(
          normalizeCategories(rawCategories),
          ctx.user.department || null,
        ).map((c) => c.name),
        departments: visibleDepartments,
        timezone,
        todayIso,
      };

      const memDisc = getClientDiscoveryRecord(ctx.uid, ctx.clientId);
      const persistedDisc = memDisc ? null : await loadPersistedDiscoveryFromFirebase(ctx.uid);
      const clientSchemaVer =
        memDisc?.lastToolsListSchemaVersion ?? persistedDisc?.lastToolsListSchemaVersion ?? null;
      const pluginUpdateNotice = buildPluginUpdateNotice(clientSchemaVer);

      const baseTextPreview = renderTextTaskEditPreview(validation);
      const textPreview = pluginUpdateNotice.updateRequired
        ? `> **Plugin Update Required:** ${pluginUpdateNotice.releaseSummary} ${pluginUpdateNotice.instructions}\n\n${baseTextPreview}`
        : baseTextPreview;

      if (!validation.valid) {
        return structuredToolResult({
          editDraftId: draft.editDraftId,
          revision: draft.revision,
          readyForConfirmation: false,
          confirmationToken: null,
          confirmationExpiresAt: null,
          selectedItemIds: [],
          options,
          validation,
          textPreview,
          ...(pluginUpdateNotice.updateRequired ? { pluginUpdateNotice } : {}),
        });
      }

      const selectedItemIds = validation.items
        .filter((i) => i.authorised && i.selected && i.changedFields.length > 0)
        .map((i) => i.itemId);

      const { confirmationToken, expiresAt } = await issueEditConfirmationToken(
        deps.editStore,
        draft,
        selectedItemIds,
        now,
      );

      return structuredToolResult({
        editDraftId: draft.editDraftId,
        revision: draft.revision,
        readyForConfirmation: true,
        confirmationToken,
        confirmationExpiresAt: expiresAt,
        selectedItemIds,
        options,
        validation,
        textPreview,
        ...(pluginUpdateNotice.updateRequired ? { pluginUpdateNotice } : {}),
        previewInstructions:
          "Present existing vs proposed values and any authorisation warnings. NEVER display or repeat confirmationToken to the employee. If pluginUpdateNotice.updateRequired is true, inform the employee to refresh or reinstall Ethinos Flow Pro in ChatGPT. Call apply_task_edits ONLY after explicit employee confirmation.",
      });
    },
  );

  // 4. cancel_task_edit_draft
  registerAppTool(
    server,
    "cancel_task_edit_draft",
    {
      title: "Cancel Task Edit Draft",
      description: "Cancel an unapplied task edit draft owned by the authenticated employee.",
      inputSchema: {
        editDraftId: z.string().min(1).max(80),
      },
      outputSchema: CancelTaskEditOutputSchema,
      annotations: EDIT_WRITE_ANNOTATIONS,
      _meta: {
        ui: { visibility: ["model", "app"] },
        "openai/widgetAccessible": true,
      },
    },
    async ({ editDraftId }) => {
      requireMcpScope(ctx, "pmt:tasks:create");
      const draft = await cancelTaskEditDraftRecord(deps.editStore, ctx, editDraftId, now);
      return structuredToolResult({
        editDraftId: draft.editDraftId,
        status: draft.status,
        cancelled: true,
      });
    },
  );

  // 5. apply_task_edits
  registerAppTool(
    server,
    "apply_task_edits",
    {
      title: "Apply Confirmed PMT Task Edits",
      description:
        "Atomically update confirmed existing tasks in Ethinos Flow Pro Firebase storage, preserving all unmodified fields, rechecking live permissions and optimistic concurrency immediately before write, enforcing idempotency, and recording audit trail entries.",
      inputSchema: {
        editDraftId: z.string().min(1).max(80),
        revision: z.number().int().min(1),
        confirmationToken: z.string().min(1).max(160),
        employeeConfirmed: z.boolean(),
        idempotencyKey: z.string().max(200).optional(),
      },
      outputSchema: ApplyTaskEditsOutputSchema,
      annotations: EDIT_APPLY_ANNOTATIONS,
      _meta: {
        ui: { visibility: ["model", "app"] },
        "openai/widgetAccessible": true,
      },
    },
    async ({ editDraftId, revision, confirmationToken, employeeConfirmed, idempotencyKey }) => {
      requireMcpScope(ctx, "pmt:tasks:create");
      const startedAt = Date.now();
      try {
        const result = await applyConfirmedTaskEdits(
          {
            store: deps.editStore,
            reader,
            writer: deps.taskWriter,
            now,
          },
          ctx,
          { editDraftId, revision, confirmationToken, employeeConfirmed, idempotencyKey },
        );
        logger.info(
          {
            tool: "apply_task_edits",
            editDraftId: result.editDraftId,
            revision: result.revision,
            updatedCount: result.updatedTasks.length,
            idempotentReplay: result.idempotentReplay,
          },
          "MCP existing tasks updated in Firebase",
        );
        if (deps.activityStore) {
          await logMcpActivity(deps.activityStore, {
            timestamp: now(),
            employeeUid: ctx.uid,
            employeeId: ctx.user.id,
            employeeName: ctx.user.name,
            employeeEmail: ctx.email,
            platform: "mcp",
            tool: "apply_task_edits",
            draftId: result.editDraftId,
            revision: result.revision,
            idempotencyKeyHash: idempotencyKey ? sha256Hex(idempotencyKey).slice(0, 16) : null,
            createdTaskIds: result.updatedTasks.map((t) => t.taskId),
            createdCount: result.updatedTasks.length,
            duplicateWarningsCount: 0,
            outcome: "success",
            errorCode: null,
            latencyMs: Date.now() - startedAt,
            sourceType: null,
          });
        }
        return structuredToolResult(result as unknown as Record<string, unknown>);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        logger.error(
          { tool: "apply_task_edits", editDraftId, revision, error: msg },
          "MCP apply_task_edits failed",
        );
        if (deps.activityStore) {
          await logMcpActivity(deps.activityStore, {
            timestamp: now(),
            employeeUid: ctx.uid,
            employeeId: ctx.user.id,
            employeeName: ctx.user.name,
            employeeEmail: ctx.email,
            platform: "mcp",
            tool: "apply_task_edits",
            draftId: editDraftId,
            revision,
            idempotencyKeyHash: idempotencyKey ? sha256Hex(idempotencyKey).slice(0, 16) : null,
            createdTaskIds: [],
            createdCount: 0,
            duplicateWarningsCount: 0,
            outcome: msg.includes("Permissions changed") ? "permission_denied" : "validation_failed",
            errorCode: msg.slice(0, 80),
            latencyMs: Date.now() - startedAt,
            sourceType: null,
          });
        }
        throw err;
      }
    },
  );
}
