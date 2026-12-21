import { z } from "zod";
import { format } from "date-fns";
import { toZonedTime } from "date-fns-tz";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import { logger } from "../../lib/logger";
import { requireMcpScope } from "../authentication";
import { DEFAULT_TIMEZONE } from "../schemas/taskSchema";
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
  getQcReviewersForClient,
  getWritableClients,
  isManagementRole,
  normalizeCategories,
  normalizeCollection,
} from "../services/permissionService";
import { sha256Hex } from "../oauth";
import {
  buildPluginUpdateNotice,
  getClientDiscoveryRecord,
  loadPersistedDiscoveryFromFirebase,
} from "../version";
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

// ── Output Schemas for tools returning structuredContent ─────────────────────

const ValidationIssueOutputSchema = z.object({
  tempId: z.string(),
  taskName: z.string().nullable(),
  field: z.string(),
  dependencyOrder: z.number(),
  kind: z.enum(["missing", "invalid", "ambiguous"]),
  message: z.string(),
  allowedValues: z.array(z.string()).optional(),
  candidates: z.array(z.object({ id: z.union([z.string(), z.number()]), name: z.string() })).optional(),
});

const DuplicateWarningOutputSchema = z.object({
  tempId: z.string(),
  draftTaskName: z.string(),
  clientId: z.string(),
  existingTaskId: z.string(),
  existingTaskName: z.string(),
  existingStatus: z.string(),
  existingDueDate: z.string().nullable(),
  existingAssigneeName: z.string().nullable(),
  reason: z.string(),
});

const ValidationResultOutputSchema = z.object({
  valid: z.boolean(),
  draftId: z.string(),
  revision: z.number(),
  schemaVersion: z.string(),
  timezone: z.string(),
  activeTaskCount: z.number(),
  missingFields: z.array(ValidationIssueOutputSchema),
  invalidFields: z.array(ValidationIssueOutputSchema),
  ambiguousFields: z.array(ValidationIssueOutputSchema),
  duplicateWarnings: z.array(DuplicateWarningOutputSchema),
  resolvedTasks: z.array(z.record(z.string(), z.unknown())),
});

const QcReviewerOptionSchema = z.object({
  id: z.union([z.string(), z.number()]),
  name: z.string(),
  role: z.string().optional(),
});

const PreviewOptionsOutputSchema = z.object({
  clients: z.array(z.object({ id: z.string(), name: z.string() })),
  users: z.array(z.object({ id: z.union([z.string(), z.number()]), name: z.string() })),
  qcReviewers: z.array(QcReviewerOptionSchema).optional(),
  qcReviewersByClient: z.record(z.string(), z.array(QcReviewerOptionSchema)).optional(),
  categories: z.array(z.string()),
  departments: z.array(z.string()),
  timezone: z.string(),
  todayIso: z.string(),
});

const PluginUpdateNoticeOutputSchema = z.object({
  updateRequired: z.boolean(),
  currentToolSchemaVersion: z.string(),
  clientToolSchemaVersion: z.string().nullable(),
  serverVersion: z.string(),
  releaseSummary: z.string(),
  instructions: z.string(),
});

const ValidateTaskDraftOutputSchema = {
  draftId: z.string(),
  revision: z.number(),
  readyForConfirmation: z.boolean(),
  confirmationToken: z.string().nullable(),
  confirmationExpiresAt: z.number().nullable(),
  selectedTempIds: z.array(z.string()),
  reviewFallbackUrl: z.string().nullable(),
  tasks: z.array(z.record(z.string(), z.unknown())).optional(),
  options: PreviewOptionsOutputSchema,
  validation: ValidationResultOutputSchema,
  textPreview: z.string(),
  previewInstructions: z.string().optional(),
  pluginUpdateNotice: PluginUpdateNoticeOutputSchema.optional(),
};

const UpdateTaskDraftOutputSchema = {
  draftId: z.string(),
  revision: z.number(),
  status: z.string(),
  confirmationInvalidated: z.boolean(),
  validation: ValidationResultOutputSchema,
};

const CancelTaskDraftOutputSchema = {
  draftId: z.string(),
  status: z.string(),
  cancelled: z.boolean(),
};

const CreatedTaskOutputSchema = z.object({
  tempId: z.string(),
  clientId: z.string(),
  clientName: z.string(),
  taskKey: z.string(),
  id: z.string(),
  name: z.string(),
  assigneeName: z.string(),
  dueDate: z.string().nullable(),
  taskUrl: z.string().nullable(),
});

const CreateTasksOutputSchema = {
  created: z.boolean(),
  idempotentReplay: z.boolean(),
  draftId: z.string(),
  revision: z.number(),
  createdTasks: z.array(CreatedTaskOutputSchema),
};

function toJsonSafe<T>(payload: T): T {
  return JSON.parse(JSON.stringify(payload)) as T;
}

function jsonToolResult(payload: unknown) {
  const safe = toJsonSafe(payload);
  return {
    content: [{ type: "text" as const, text: JSON.stringify(safe, null, 2) }],
  };
}

function structuredToolResult<T extends Record<string, unknown>>(payload: T) {
  const safe = toJsonSafe(payload);
  return {
    content: [{ type: "text" as const, text: JSON.stringify(safe, null, 2) }],
    structuredContent: safe,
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
        "Create a new per-employee PMT task draft from extracted candidate tasks (single or multiple, from emails, transcripts, documents, messages, or direct instructions). Immediately follow with validate_task_draft to automatically open the interactive task preview for employee confirmation.",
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
          ? "IMMEDIATELY call validate_task_draft now to automatically open the interactive task preview widget for explicit employee confirmation (do not wait for the employee to request a preview). Call create_tasks only after explicit confirmation."
          : "Ask the employee only for the missing, invalid, or ambiguous fields listed in validation (or call validate_task_draft to let them complete fields in the interactive preview), then call update_task_draft and validate_task_draft.",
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
  registerAppTool(
    server,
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
      outputSchema: UpdateTaskDraftOutputSchema,
      annotations: DRAFT_WRITE_ANNOTATIONS,
      _meta: {
        ui: { visibility: ["model", "app"] },
        "openai/widgetAccessible": true,
      },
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
      try {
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
        logger.info(
          {
            tool: "update_task_draft",
            draftId: draft.draftId,
            revision: draft.revision,
            valid: validation.valid,
            activeTaskCount: validation.activeTaskCount,
          },
          "MCP task draft updated",
        );
        return structuredToolResult({
          draftId: draft.draftId,
          revision: draft.revision,
          status: draft.status,
          confirmationInvalidated: true,
          validation,
        });
      } catch (err) {
        logger.error(
          {
            tool: "update_task_draft",
            draftId,
            error: err instanceof Error ? err.message : String(err),
          },
          "MCP update_task_draft failed",
        );
        throw err;
      }
    },
  );

  // 4. validate_task_draft
  registerAppTool(
    server,
    "validate_task_draft",
    {
      title: "Validate Task Draft & Prepare Confirmation",
      description:
        "REQUIRED default step for every task creation request (single or multiple, for all authenticated employees). Validates all tasks in a draft against live PMT rules, checks duplicates, automatically opens the interactive MCP Apps / Apps SDK task preview widget (with conversational text fallback), and issues a short-lived revision-bound confirmationToken when valid.",
      inputSchema: {
        draftId: z.string().min(1).max(80).describe("Draft ID to validate."),
      },
      outputSchema: ValidateTaskDraftOutputSchema,
      annotations: DRAFT_WRITE_ANNOTATIONS,
      _meta: {
        ui: {
          resourceUri: TASK_PREVIEW_RESOURCE_URI,
          visibility: ["model", "app"],
        },
        "openai/outputTemplate": TASK_PREVIEW_RESOURCE_URI,
        "openai/toolInvocation/invoking": "Preparing PMT task preview...",
        "openai/toolInvocation/invoked": "Task preview ready",
        "openai/widgetAccessible": true,
      },
    },
    async ({ draftId }) => {
      requireMcpScope(ctx, "pmt:tasks:create");
      try {
        const draft = await loadOwnedDraft(deps.draftStore, ctx, draftId, now);
        if (draft.status === "cancelled" || draft.status === "created") {
          throw new Error(`Draft '${draftId}' is already ${draft.status}.`);
        }

        const [validation, rawClients, rawUsers, rawDepartments, rawCategories] = await Promise.all([
          validateTaskDraft(reader, ctx, draft, now, deps.config),
          reader.read("clients"),
          reader.read("users"),
          reader.read("departments"),
          reader.read("taskCategories"),
        ]);

        const allDepartments = Array.isArray(rawDepartments)
          ? rawDepartments.map((d) => String(d).trim()).filter(Boolean)
          : rawDepartments && typeof rawDepartments === "object"
            ? Object.values(rawDepartments as Record<string, unknown>)
                .map((d) => String(d).trim())
                .filter(Boolean)
            : [];
        const visibleDepartments = isManagementRole(ctx.user.role)
          ? allDepartments
          : ctx.user.department
            ? [ctx.user.department]
            : allDepartments;
        const timezone = ctx.user.timezone || DEFAULT_TIMEZONE;
        const todayIso = format(toZonedTime(new Date(now()), timezone), "yyyy-MM-dd");

        const allUsersList = normalizeCollection<PmtUser>(rawUsers);
        const writableClientsList = getWritableClients(
          ctx.user,
          normalizeCollection<PmtClient>(rawClients),
          true,
        ).slice(0, 60);

        const formatReviewer = (u: PmtUser) => ({
          id: u.id,
          name: u.name,
          ...(u.role ? { role: u.role } : {}),
        });
        const qcReviewers = getQcReviewersForClient(allUsersList, null)
          .slice(0, 60)
          .map(formatReviewer);
        const qcReviewersByClient: Record<string, Array<{ id: string | number; name: string; role?: string }>> = {};
        for (const client of writableClientsList) {
          qcReviewersByClient[client.id] = getQcReviewersForClient(allUsersList, client)
            .slice(0, 60)
            .map(formatReviewer);
        }

        const options = {
          clients: writableClientsList.map((c) => ({ id: c.id, name: c.name })),
          users: getAssignableUsers(ctx.user, allUsersList, null)
            .slice(0, 60)
            .map((u) => ({ id: u.id, name: u.name })),
          qcReviewers,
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

        const baseTextPreview = renderTextTaskPreview(validation);
        const textPreview = pluginUpdateNotice.updateRequired
          ? `> **Plugin Update Required:** ${pluginUpdateNotice.releaseSummary} ${pluginUpdateNotice.instructions}\n\n${baseTextPreview}`
          : baseTextPreview;

        if (!validation.valid) {
          logger.info(
            {
              tool: "validate_task_draft",
              draftId: draft.draftId,
              revision: draft.revision,
              valid: false,
              missingCount: validation.missingFields.length,
              invalidCount: validation.invalidFields.length,
              ambiguousCount: validation.ambiguousFields.length,
            },
            "MCP task draft validation requires clarification",
          );
          return structuredToolResult({
            draftId: draft.draftId,
            revision: draft.revision,
            readyForConfirmation: false,
            confirmationToken: null,
            confirmationExpiresAt: null,
            selectedTempIds: [],
            reviewFallbackUrl: null,
            tasks: draft.tasks.filter((t) => !t.removed) as unknown as Record<string, unknown>[],
            options,
            validation,
            textPreview,
            ...(pluginUpdateNotice.updateRequired ? { pluginUpdateNotice } : {}),
          });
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
        logger.info(
          {
            tool: "validate_task_draft",
            draftId: draft.draftId,
            revision: draft.revision,
            valid: true,
            taskCount: selectedTempIds.length,
            duplicateWarningsCount: validation.duplicateWarnings.length,
          },
          "MCP task draft validated and ready for confirmation",
        );

        return structuredToolResult({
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
          ...(pluginUpdateNotice.updateRequired ? { pluginUpdateNotice } : {}),
          previewInstructions:
            "Present every resolved task (name, description, client, assignee, start/due dates, category, defaults applied, and any duplicate warnings) to the employee. NEVER display or repeat confirmationToken to the employee. If pluginUpdateNotice.updateRequired is true, inform the employee to refresh or reinstall Ethinos Flow Pro in ChatGPT. If the interactive widget does not render, ask the employee to reply 'Confirm' in chat and call create_tasks ONLY after explicit confirmation.",
        });
      } catch (err) {
        logger.error(
          {
            tool: "validate_task_draft",
            draftId,
            error: err instanceof Error ? err.message : String(err),
          },
          "MCP validate_task_draft failed",
        );
        throw err;
      }
    },
  );

  // 5. cancel_task_draft
  registerAppTool(
    server,
    "cancel_task_draft",
    {
      title: "Cancel Task Draft",
      description: "Cancel an uncreated task draft owned by the authenticated employee.",
      inputSchema: {
        draftId: z.string().min(1).max(80).describe("Draft ID to cancel."),
      },
      outputSchema: CancelTaskDraftOutputSchema,
      annotations: DRAFT_WRITE_ANNOTATIONS,
      _meta: {
        ui: { visibility: ["model", "app"] },
        "openai/widgetAccessible": true,
      },
    },
    async ({ draftId }) => {
      requireMcpScope(ctx, "pmt:tasks:create");
      const draft = await cancelTaskDraftRecord(deps.draftStore, ctx, draftId, now);
      logger.info(
        { tool: "cancel_task_draft", draftId: draft.draftId, status: draft.status },
        "MCP task draft cancelled",
      );
      return structuredToolResult({
        draftId: draft.draftId,
        status: draft.status,
        cancelled: true,
      });
    },
  );

  // 6. create_tasks
  registerAppTool(
    server,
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
      outputSchema: CreateTasksOutputSchema,
      annotations: CREATE_TASK_ANNOTATIONS,
      _meta: {
        ui: { visibility: ["model", "app"] },
        "openai/widgetAccessible": true,
      },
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
        const taskUrlBase = origin.startsWith("https://") ? origin : "";
        const enrichedTasks = result.createdTasks.map((t) => ({
          ...t,
          taskUrl: `${taskUrlBase}/?clientId=${encodeURIComponent(t.clientId)}&taskId=${encodeURIComponent(t.id)}`,
        }));
        const enrichedResult = {
          ...result,
          createdTasks: enrichedTasks,
        };
        logger.info(
          {
            tool: "create_tasks",
            draftId: result.draftId,
            revision: result.revision,
            createdCount: result.createdTasks.length,
            idempotentReplay: result.idempotentReplay,
          },
          "MCP tasks created in Firebase",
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
        return structuredToolResult(enrichedResult);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        logger.error(
          {
            tool: "create_tasks",
            draftId,
            revision,
            error: msg,
          },
          "MCP create_tasks failed",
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
