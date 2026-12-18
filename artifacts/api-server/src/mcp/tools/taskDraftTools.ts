import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { requireMcpScope } from "../authentication";
import {
  DRAFT_SOURCE_TYPES,
  DraftSharedFieldsSchema,
  DraftTaskItemInputSchema,
} from "../schemas/draftSchema";
import {
  cancelTaskDraftRecord,
  createTaskDraft,
  issueDraftConfirmationToken,
  loadOwnedDraft,
  updateTaskDraftRecord,
  type McpDraftStore,
} from "../services/draftService";
import { validateTaskDraft } from "../services/validationService";
import {
  createTasksFromConfirmedDraft,
  type McpTaskWriter,
} from "../services/taskCreationService";
import type { AiConnectorConfig } from "../services/configService";
import { logMcpActivity, type McpActivityStore } from "../services/activityService";
import {
  TASK_PREVIEW_RESOURCE_URI,
  renderTextTaskPreview,
} from "../resources/taskPreview";
import {
  filterCategoriesForDepartment,
  getAssignableUsers,
  getAuthorisedClients,
  normalizeCategories,
  normalizeCollection,
} from "../services/permissionService";
import { sha256Hex } from "../oauth";
import type { AuthenticatedMcpContext, McpDataReader, PmtClient, PmtUser } from "../types";

const DRAFT_WRITE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} as const;

const DRAFT_READ_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

const CREATE_TASK_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

function jsonToolResult(payload: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
  };
}

export interface TaskDraftToolsDeps {
  draftStore: McpDraftStore;
  taskWriter: McpTaskWriter;
  config?: AiConnectorConfig;
  activityStore?: McpActivityStore;
  publicOrigin?: string;
  now?: () => number;
}

export function registerTaskDraftTools(
  server: McpServer,
  ctx: AuthenticatedMcpContext,
  reader: McpDataReader,
  deps: TaskDraftToolsDeps,
): void {
  const now = deps.now ?? (() => Date.now());
  const origin = (deps.publicOrigin || "").replace(/\/$/, "");

  // 1. prepare_task_draft
  server.registerTool(
    "prepare_task_draft",
    {
      title: "Prepare Task Draft",
      description:
        "Create a new per-employee PMT task draft from extracted candidate tasks (incomplete fields allowed) and immediately return structured missing, invalid, ambiguous, and duplicate findings.",
      inputSchema: {
        sourceType: z.enum(DRAFT_SOURCE_TYPES).optional().describe("Type of source content."),
        sourceSummary: z
          .string()
          .max(500)
          .optional()
          .describe("Brief non-confidential summary of the input."),
        referenceDate: z
          .string()
          .max(32)
          .optional()
          .describe("Optional YYYY-MM-DD date of the original email/message for relative date checks."),
        sharedFields: DraftSharedFieldsSchema.optional().describe(
          "Fields shared across all tasks in this draft (e.g. clientId, assigneeId, dueDate).",
        ),
        tasks: z
          .array(DraftTaskItemInputSchema)
          .min(1)
          .max(30)
          .describe("One or more candidate tasks extracted from the employee's input."),
      },
      annotations: DRAFT_WRITE_ANNOTATIONS,
    },
    async ({ sourceType, sourceSummary, referenceDate, sharedFields, tasks }) => {
      requireMcpScope(ctx, "pmt:tasks:create");
      const draft = await createTaskDraft(
        deps.draftStore,
        ctx,
        {
          sourceType,
          sourceSummary,
          referenceDate,
          sharedFields,
          tasks,
        },
        now,
      );
      const validation = await validateTaskDraft(reader, ctx, draft, now, deps.config);
      return jsonToolResult({
        draftId: draft.draftId,
        revision: draft.revision,
        status: draft.status,
        expiresAt: draft.expiresAt,
        validation,
        nextStep: validation.valid
          ? "Call validate_task_draft to obtain a revision-bound confirmationToken, present the full preview to the employee, and call create_tasks only after explicit confirmation."
          : "Ask the employee only for the missing, invalid, or ambiguous fields listed in validation, then call update_task_draft.",
      });
    },
  );

  // 2. get_task_draft
  server.registerTool(
    "get_task_draft",
    {
      title: "Get Task Draft",
      description:
        "Retrieve an existing task draft owned by the authenticated employee, including its current revision, tasks, and validation state.",
      inputSchema: {
        draftId: z.string().min(1).max(80).describe("Draft ID returned by prepare_task_draft."),
      },
      annotations: DRAFT_READ_ANNOTATIONS,
    },
    async ({ draftId }) => {
      requireMcpScope(ctx, "pmt:tasks:create");
      const draft = await loadOwnedDraft(deps.draftStore, ctx, draftId, now);
      const validation =
        draft.status === "cancelled" || draft.status === "created"
          ? null
          : await validateTaskDraft(reader, ctx, draft, now, deps.config);
      return jsonToolResult({
        draftId: draft.draftId,
        revision: draft.revision,
        status: draft.status,
        sourceType: draft.sourceType,
        sourceSummary: draft.sourceSummary,
        referenceDate: draft.referenceDate,
        sharedFields: draft.sharedFields,
        tasks: draft.tasks.filter((t) => !t.removed),
        hasActiveConfirmation: Boolean(
          draft.confirmation &&
            draft.confirmation.revision === draft.revision &&
            draft.confirmation.expiresAt > now(),
        ),
        createdTasks: draft.createdTasks,
        expiresAt: draft.expiresAt,
        validation,
      });
    },
  );

  // 3. update_task_draft
  server.registerTool(
    "update_task_draft",
    {
      title: "Update Task Draft",
      description:
        "Apply employee clarification answers or edits to an existing draft while retaining all previously supplied fields. Increments revision and invalidates prior confirmation.",
      inputSchema: {
        draftId: z.string().min(1).max(80).describe("Draft ID to update."),
        sourceSummary: z.string().max(500).nullable().optional(),
        referenceDate: z.string().max(32).nullable().optional(),
        sharedFields: DraftSharedFieldsSchema.optional().describe(
          "Shared field values applied to all tasks in this draft.",
        ),
        taskUpdates: z
          .array(
            DraftTaskItemInputSchema.extend({
              tempId: z.string().trim().min(1).max(64),
            }),
          )
          .optional()
          .describe("Per-task partial updates keyed by tempId."),
        addTasks: z
          .array(DraftTaskItemInputSchema)
          .max(20)
          .optional()
          .describe("Additional candidate tasks to append."),
        removeTempIds: z
          .array(z.string().trim().min(1).max(64))
          .optional()
          .describe("tempIds of tasks the employee wants removed from the draft."),
      },
      annotations: DRAFT_WRITE_ANNOTATIONS,
      _meta: { "openai/widgetAccessible": true },
    },
    async ({
      draftId,
      sourceSummary,
      referenceDate,
      sharedFields,
      taskUpdates,
      addTasks,
      removeTempIds,
    }) => {
      requireMcpScope(ctx, "pmt:tasks:create");
      const draft = await updateTaskDraftRecord(
        deps.draftStore,
        ctx,
        draftId,
        {
          sourceSummary,
          referenceDate,
          sharedFields,
          taskUpdates,
          addTasks,
          removeTempIds,
        },
        now,
      );
      const validation = await validateTaskDraft(reader, ctx, draft, now, deps.config);
      return jsonToolResult({
        draftId: draft.draftId,
        revision: draft.revision,
        status: draft.status,
        confirmationInvalidated: true,
        validation,
      });
    },
  );

  // 4. validate_task_draft
  server.registerTool(
    "validate_task_draft",
    {
      title: "Validate Task Draft & Prepare Confirmation",
      description:
        "Validate all tasks in a draft against live PMT rules and check for duplicates. When valid, issues a short-lived revision-bound confirmationToken for explicit employee confirmation and returns interactive Apps SDK preview data plus a text fallback.",
      inputSchema: {
        draftId: z.string().min(1).max(80).describe("Draft ID to validate."),
      },
      annotations: DRAFT_WRITE_ANNOTATIONS,
      _meta: {
        "openai/outputTemplate": TASK_PREVIEW_RESOURCE_URI,
        "openai/toolInvocation/invoking": "Preparing PMT task preview...",
        "openai/toolInvocation/invoked": "Task preview ready",
        "openai/widgetAccessible": true,
      },
    },
    async ({ draftId }) => {
      requireMcpScope(ctx, "pmt:tasks:create");
      const draft = await loadOwnedDraft(deps.draftStore, ctx, draftId, now);
      if (draft.status === "cancelled" || draft.status === "created") {
        throw new Error(`Draft '${draftId}' is already ${draft.status}.`);
      }

      const [validation, rawClients, rawUsers, rawCategories] = await Promise.all([
        validateTaskDraft(reader, ctx, draft, now, deps.config),
        reader.read("clients"),
        reader.read("users"),
        reader.read("taskCategories"),
      ]);

      const options = {
        clients: getAuthorisedClients(ctx.user, normalizeCollection<PmtClient>(rawClients), true)
          .slice(0, 60)
          .map((c) => ({ id: c.id, name: c.name })),
        users: getAssignableUsers(ctx.user, normalizeCollection<PmtUser>(rawUsers), null)
          .slice(0, 60)
          .map((u) => ({ id: u.id, name: u.name })),
        categories: filterCategoriesForDepartment(
          normalizeCategories(rawCategories),
          ctx.user.department || null,
        ).map((c) => c.name),
      };

      const textPreview = renderTextTaskPreview(validation);

      if (!validation.valid) {
        const payload = {
          draftId: draft.draftId,
          revision: draft.revision,
          readyForConfirmation: false,
          tasks: draft.tasks.filter((t) => !t.removed),
          options,
          validation,
          textPreview,
        };
        return {
          content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
          structuredContent: payload,
        };
      }

      const selectedTempIds = validation.resolvedTasks.map((t) => t.tempId);
      const { confirmationToken, expiresAt } = await issueDraftConfirmationToken(
        deps.draftStore,
        draft,
        selectedTempIds,
        "mcp_confirmation",
        now,
      );

      const reviewFallbackPath = `/api/mcp/drafts/${draft.draftId}/review`;
      const payload = {
        draftId: draft.draftId,
        revision: draft.revision,
        readyForConfirmation: true,
        confirmationToken,
        confirmationExpiresAt: expiresAt,
        selectedTempIds,
        reviewFallbackUrl: origin ? `${origin}${reviewFallbackPath}` : reviewFallbackPath,
        options,
        validation,
        textPreview,
        previewInstructions:
          "Present every resolved task (name, description, client, assignee, start/due dates, category, defaults applied, and any duplicate warnings) to the employee. Call create_tasks ONLY after explicit confirmation.",
      };
      return {
        content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
        structuredContent: payload,
      };
    },
  );

  // 5. cancel_task_draft
  server.registerTool(
    "cancel_task_draft",
    {
      title: "Cancel Task Draft",
      description: "Cancel an uncreated task draft owned by the authenticated employee.",
      inputSchema: {
        draftId: z.string().min(1).max(80).describe("Draft ID to cancel."),
      },
      annotations: DRAFT_WRITE_ANNOTATIONS,
      _meta: { "openai/widgetAccessible": true },
    },
    async ({ draftId }) => {
      requireMcpScope(ctx, "pmt:tasks:create");
      const draft = await cancelTaskDraftRecord(deps.draftStore, ctx, draftId, now);
      return jsonToolResult({
        draftId: draft.draftId,
        status: draft.status,
        cancelled: true,
      });
    },
  );

  // 6. create_tasks
  server.registerTool(
    "create_tasks",
    {
      title: "Create Confirmed PMT Tasks",
      description:
        "Atomically create confirmed tasks in Ethinos Flow Pro Firebase storage. Requires a validated draft, matching revision, active revision-bound confirmationToken, and explicit employee confirmation.",
      inputSchema: {
        draftId: z.string().min(1).max(80).describe("Validated draft ID."),
        revision: z.number().int().min(1).describe("Exact validated draft revision confirmed by the employee."),
        confirmationToken: z
          .string()
          .min(1)
          .max(160)
          .describe("Revision-bound confirmationToken issued by validate_task_draft or PMT review fallback."),
        employeeConfirmed: z
          .boolean()
          .describe("Must be true only after the employee explicitly confirmed the current preview."),
        idempotencyKey: z
          .string()
          .max(200)
          .optional()
          .describe("Optional durable idempotency key to prevent duplicate task creation on retries."),
      },
      annotations: CREATE_TASK_ANNOTATIONS,
      _meta: { "openai/widgetAccessible": true },
    },
    async ({ draftId, revision, confirmationToken, employeeConfirmed, idempotencyKey }) => {
      requireMcpScope(ctx, "pmt:tasks:create");
      const startedAt = Date.now();
      try {
        const result = await createTasksFromConfirmedDraft(
          {
            store: deps.draftStore,
            reader,
            writer: deps.taskWriter,
            config: deps.config,
            now,
          },
          ctx,
          {
            draftId,
            revision,
            confirmationToken,
            employeeConfirmed,
            idempotencyKey,
          },
        );
        if (deps.activityStore) {
          await logMcpActivity(deps.activityStore, {
            timestamp: now(),
            employeeUid: ctx.uid,
            employeeId: ctx.user.id,
            employeeName: ctx.user.name,
            employeeEmail: ctx.email,
            platform: "mcp",
            tool: "create_tasks",
            draftId: result.draftId,
            revision: result.revision,
            idempotencyKeyHash: idempotencyKey ? sha256Hex(idempotencyKey).slice(0, 16) : null,
            createdTaskIds: result.createdTasks.map((t) => t.id),
            createdCount: result.createdTasks.length,
            duplicateWarningsCount: 0,
            outcome: "success",
            errorCode: null,
            latencyMs: Date.now() - startedAt,
            sourceType: null,
          });
        }
        return jsonToolResult(result);
      } catch (err) {
        if (deps.activityStore) {
          const msg = err instanceof Error ? err.message : String(err);
          await logMcpActivity(deps.activityStore, {
            timestamp: now(),
            employeeUid: ctx.uid,
            employeeId: ctx.user.id,
            employeeName: ctx.user.name,
            employeeEmail: ctx.email,
            platform: "mcp",
            tool: "create_tasks",
            draftId,
            revision,
            idempotencyKeyHash: idempotencyKey ? sha256Hex(idempotencyKey).slice(0, 16) : null,
            createdTaskIds: [],
            createdCount: 0,
            duplicateWarningsCount: 0,
            outcome: msg.includes("Firebase persistence failed") ? "persistence_failed" : "validation_failed",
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
