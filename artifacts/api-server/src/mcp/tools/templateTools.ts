import { randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { requireMcpScope } from "../authentication";
import { sha256Hex } from "../oauth";
import {
  TEMPLATE_REPEAT_FREQUENCIES,
  TemplateTaskItemInputSchema,
  type TemplateDraftRecord,
} from "../schemas/templateSchema";
import {
  normalizeCategories,
} from "../services/permissionService";
import { sanitizeForFirebase, type McpTaskWriter } from "../services/taskCreationService";
import { logMcpActivity, type McpActivityStore } from "../services/activityService";
import type { AuthenticatedMcpContext, McpDataReader } from "../types";

const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;
const CONFIRM_TTL_MS = 15 * 60 * 1000;
const DEFAULT_TEMPLATE_ROLES = ["Super Admin", "Director"];

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

const WRITE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} as const;

function jsonResult(payload: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
  };
}

function safeHexEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

function normalizeList<T>(raw: unknown): T[] {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw.filter(Boolean) as T[];
  if (typeof raw === "object") return Object.values(raw as Record<string, unknown>).filter(Boolean) as T[];
  return [];
}

async function canManageTaskTemplates(
  reader: McpDataReader,
  role: string,
): Promise<boolean> {
  if (role === "Super Admin") return true;
  const tabAccess = await reader.read<Record<string, string[]> | null>("controlCenterTabAccess");
  const allowed = tabAccess?.templates ?? DEFAULT_TEMPLATE_ROLES;
  return Array.isArray(allowed) && allowed.includes(role);
}

export interface TemplateDraftStore {
  get(draftId: string): Promise<TemplateDraftRecord | null>;
  save(draft: TemplateDraftRecord): Promise<void>;
}

export function createInMemoryTemplateDraftStore(): TemplateDraftStore {
  const map = new Map<string, TemplateDraftRecord>();
  return {
    async get(id) {
      const hit = map.get(id);
      return hit ? structuredClone(hit) : null;
    },
    async save(draft) {
      map.set(draft.draftId, structuredClone(draft));
    },
  };
}

export function registerTemplateTools(
  server: McpServer,
  ctx: AuthenticatedMcpContext,
  reader: McpDataReader,
  deps: {
    store: TemplateDraftStore;
    writer: McpTaskWriter;
    activityStore?: McpActivityStore;
    now?: () => number;
  },
): void {
  const now = deps.now ?? (() => Date.now());

  async function validateDraft(draft: TemplateDraftRecord) {
    const [rawCats, rawTemplates, canCreate] = await Promise.all([
      reader.read("taskCategories"),
      reader.read("taskTemplates"),
      canManageTaskTemplates(reader, ctx.user.role),
    ]);
    const validCategories = normalizeCategories(rawCats).map((c) => c.name);
    const existing = normalizeList<{ id: string; name?: string }>(rawTemplates);

    const issues: Array<{ field: string; message: string }> = [];
    if (!canCreate) {
      issues.push({
        field: "permissions",
        message: `Role '${ctx.user.role}' is not permitted to create PMT task templates.`,
      });
    }
    if (!draft.name.trim()) {
      issues.push({ field: "name", message: "Template name is required." });
    }
    if (draft.tasks.length === 0) {
      issues.push({ field: "tasks", message: "At least one task item is required in the template." });
    }
    draft.tasks.forEach((t, idx) => {
      if (!t.name.trim()) {
        issues.push({ field: `tasks[${idx}].name`, message: `Task #${idx + 1} name is required.` });
      }
      if (validCategories.length > 0 && t.category && !validCategories.includes(t.category)) {
        issues.push({
          field: `tasks[${idx}].category`,
          message: `Category '${t.category}' on task #${idx + 1} is not in live PMT categories.`,
        });
      }
    });

    const duplicateWarning = existing.find(
      (t) => String(t.name || "").trim().toLowerCase() === draft.name.trim().toLowerCase(),
    );

    return {
      valid: issues.length === 0,
      issues,
      duplicateWarning: duplicateWarning
        ? `A task template named "${duplicateWarning.name}" already exists (${duplicateWarning.id}).`
        : null,
      allowedCategories: validCategories,
    };
  }

  async function loadOwned(draftId: string): Promise<TemplateDraftRecord> {
    const draft = await deps.store.get(draftId);
    if (!draft || draft.ownerUid !== ctx.uid) {
      throw new Error(`Template draft '${draftId}' was not found for this employee.`);
    }
    if (draft.expiresAt <= now()) {
      throw new Error(`Template draft '${draftId}' has expired.`);
    }
    return draft;
  }

  // 1. get_template_schema
  server.registerTool(
    "get_template_schema",
    {
      title: "Get Live Task Template Schema",
      description:
        "Return the authoritative Ethinos Flow Pro task & recurring template schema, allowed repeat frequencies, live categories, and employee permissions.",
      inputSchema: {},
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async () => {
      requireMcpScope(ctx, "pmt:templates:read");
      const [rawCats, canCreate] = await Promise.all([
        reader.read("taskCategories"),
        canManageTaskTemplates(reader, ctx.user.role),
      ]);
      return jsonResult({
        schemaVersion: "2026.12.template-v1",
        requiredFields: ["name", "tasks", "tasks[].name"],
        optionalFields: [
          "description",
          "isHomeTemplate",
          "targetRoles",
          "tasks[].comment",
          "tasks[].category",
          "tasks[].repeatFrequency",
          "tasks[].steps",
        ],
        defaults: { isHomeTemplate: false, repeatFrequency: "Monthly" },
        allowedValues: {
          repeatFrequencies: [...TEMPLATE_REPEAT_FREQUENCIES],
          categories: normalizeCategories(rawCats).map((c) => c.name),
        },
        permissions: { canCreateTaskTemplates: canCreate },
      });
    },
  );

  // 2. get_task_templates
  server.registerTool(
    "get_task_templates",
    {
      title: "Get Task Templates",
      description: "List existing Ethinos Flow Pro task and recurring deliverable templates.",
      inputSchema: {
        query: z.string().max(120).optional(),
        isHomeTemplate: z.boolean().optional(),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ query, isHomeTemplate }) => {
      requireMcpScope(ctx, "pmt:templates:read");
      const raw = await reader.read("taskTemplates");
      const all = normalizeList<Record<string, unknown>>(raw);
      const q = (query || "").trim().toLowerCase();
      const filtered = all.filter((t) => {
        if (typeof isHomeTemplate === "boolean" && Boolean(t.isHomeTemplate) !== isHomeTemplate) return false;
        if (q && !String(t.name || "").toLowerCase().includes(q) && !String(t.description || "").toLowerCase().includes(q)) {
          return false;
        }
        return true;
      });
      return jsonResult({
        total: filtered.length,
        templates: filtered.map((t) => ({
          id: t.id,
          name: t.name,
          description: t.description ?? "",
          isPrebuilt: Boolean(t.isPrebuilt),
          isHomeTemplate: Boolean(t.isHomeTemplate),
          taskCount: Array.isArray(t.tasks) ? t.tasks.length : 0,
        })),
      });
    },
  );

  // 3. prepare_template_draft
  server.registerTool(
    "prepare_template_draft",
    {
      title: "Prepare Task Template Draft",
      description: "Create a per-employee task/recurring template draft from an onboarding guide, monthly deliverables plan, or SOP.",
      inputSchema: {
        name: z.string().trim().max(160).optional(),
        description: z.string().trim().max(600).optional(),
        isHomeTemplate: z.boolean().optional(),
        targetRoles: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
        tasks: z.array(TemplateTaskItemInputSchema).max(40).optional(),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ name, description, isHomeTemplate, targetRoles, tasks }) => {
      requireMcpScope(ctx, "pmt:templates:create");
      const t = now();
      const draft: TemplateDraftRecord = {
        draftId: `tpld_${t}_${randomBytes(4).toString("hex")}`,
        ownerUid: ctx.uid,
        ownerEmail: ctx.email,
        revision: 1,
        status: "draft",
        name: name?.trim() || "",
        description: description?.trim() || "",
        isHomeTemplate: Boolean(isHomeTemplate),
        targetRoles: isHomeTemplate ? (targetRoles || []) : [],
        tasks: (tasks || []).map((item) => ({
          name: item.name.trim(),
          comment: (item.comment || "").trim(),
          category: (item.category || "").trim(),
          repeatFrequency: item.repeatFrequency || "Monthly",
          steps: (item.steps || []).map((s) => s.trim()).filter(Boolean),
        })),
        confirmationTokenHash: null,
        confirmationRevision: null,
        confirmationExpiresAt: null,
        createdId: null,
        createdAt: t,
        updatedAt: t,
        expiresAt: t + DRAFT_TTL_MS,
      };
      await deps.store.save(draft);
      const validation = await validateDraft(draft);
      return jsonResult({ draftId: draft.draftId, revision: draft.revision, validation });
    },
  );

  // 4. update_template_draft
  server.registerTool(
    "update_template_draft",
    {
      title: "Update Task Template Draft",
      description: "Update an existing task template draft, increment revision, and invalidate prior confirmation.",
      inputSchema: {
        draftId: z.string().min(1).max(80),
        name: z.string().trim().max(160).optional(),
        description: z.string().trim().max(600).optional(),
        isHomeTemplate: z.boolean().optional(),
        targetRoles: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
        tasks: z.array(TemplateTaskItemInputSchema).max(40).optional(),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ draftId, name, description, isHomeTemplate, targetRoles, tasks }) => {
      requireMcpScope(ctx, "pmt:templates:create");
      const draft = await loadOwned(draftId);
      if (draft.status === "created" || draft.status === "cancelled") {
        throw new Error(`Template draft '${draftId}' is already ${draft.status}.`);
      }
      if (name !== undefined) draft.name = name.trim();
      if (description !== undefined) draft.description = description.trim();
      if (isHomeTemplate !== undefined) draft.isHomeTemplate = isHomeTemplate;
      if (targetRoles !== undefined) draft.targetRoles = draft.isHomeTemplate ? targetRoles : [];
      if (tasks !== undefined) {
        draft.tasks = tasks.map((item) => ({
          name: item.name.trim(),
          comment: (item.comment || "").trim(),
          category: (item.category || "").trim(),
          repeatFrequency: item.repeatFrequency || "Monthly",
          steps: (item.steps || []).map((s) => s.trim()).filter(Boolean),
        }));
      }
      draft.revision += 1;
      draft.status = "draft";
      draft.confirmationTokenHash = null;
      draft.confirmationRevision = null;
      draft.confirmationExpiresAt = null;
      draft.updatedAt = now();
      await deps.store.save(draft);
      const validation = await validateDraft(draft);
      return jsonResult({ draftId: draft.draftId, revision: draft.revision, validation });
    },
  );

  // 5. validate_template_draft
  server.registerTool(
    "validate_template_draft",
    {
      title: "Validate Task Template Draft & Prepare Confirmation",
      description: "Validate a task template draft against live PMT rules and issue a revision-bound confirmationToken.",
      inputSchema: {
        draftId: z.string().min(1).max(80),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ draftId }) => {
      requireMcpScope(ctx, "pmt:templates:create");
      const draft = await loadOwned(draftId);
      const validation = await validateDraft(draft);
      if (!validation.valid) {
        return jsonResult({
          draftId: draft.draftId,
          revision: draft.revision,
          readyForConfirmation: false,
          validation,
        });
      }
      const token = `tplcfm_${randomBytes(18).toString("base64url")}`;
      const expiresAt = now() + CONFIRM_TTL_MS;
      draft.status = "ready";
      draft.confirmationTokenHash = sha256Hex(token);
      draft.confirmationRevision = draft.revision;
      draft.confirmationExpiresAt = expiresAt;
      draft.updatedAt = now();
      await deps.store.save(draft);
      return jsonResult({
        draftId: draft.draftId,
        revision: draft.revision,
        readyForConfirmation: true,
        confirmationToken: token,
        confirmationExpiresAt: expiresAt,
        preview: {
          name: draft.name,
          description: draft.description,
          isHomeTemplate: draft.isHomeTemplate,
          targetRoles: draft.targetRoles,
          tasks: draft.tasks,
        },
        validation,
      });
    },
  );

  // 6. create_template
  server.registerTool(
    "create_template",
    {
      title: "Create Confirmed Task Template",
      description: "Atomically persist a validated task/recurring template in Ethinos Flow Pro after explicit employee confirmation.",
      inputSchema: {
        draftId: z.string().min(1).max(80),
        revision: z.number().int().min(1),
        confirmationToken: z.string().min(1).max(160),
        employeeConfirmed: z.boolean(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ draftId, revision, confirmationToken, employeeConfirmed }) => {
      requireMcpScope(ctx, "pmt:templates:create");
      const startedAt = Date.now();
      if (employeeConfirmed !== true) {
        throw new Error("Explicit employee confirmation (employeeConfirmed: true) is required.");
      }
      const draft = await loadOwned(draftId);
      if (draft.status === "created" && draft.createdId) {
        return jsonResult({ created: true, idempotentReplay: true, templateId: draft.createdId });
      }
      if (
        draft.revision !== revision ||
        !draft.confirmationTokenHash ||
        draft.confirmationRevision !== revision ||
        !draft.confirmationExpiresAt ||
        draft.confirmationExpiresAt <= now() ||
        !safeHexEqual(sha256Hex(confirmationToken), draft.confirmationTokenHash)
      ) {
        throw new Error("Invalid, mismatched, or expired confirmationToken for this template draft revision.");
      }

      const validation = await validateDraft(draft);
      if (!validation.valid) {
        throw new Error(`Template draft failed validation: ${validation.issues.map((i) => i.message).join("; ")}`);
      }

      const defaultCategory = validation.allowedCategories[0] || "Other";
      const ts = now();
      const id = `custom-${ts}-${randomBytes(3).toString("hex")}`;
      const record = sanitizeForFirebase({
        id,
        name: draft.name,
        description: draft.description,
        isPrebuilt: false,
        isHomeTemplate: draft.isHomeTemplate,
        targetRoles: draft.isHomeTemplate ? draft.targetRoles : [],
        createdBy: ctx.user.id,
        createdVia: "mcp",
        tasks: draft.tasks.map((item) => ({
          name: item.name,
          comment: item.comment,
          category: item.category || defaultCategory,
          repeatFrequency: item.repeatFrequency || "Monthly",
          steps: item.steps,
        })),
      });

      await deps.writer.commitMultiPathUpdate({
        [`taskTemplates/${id}`]: record,
      });

      draft.status = "created";
      draft.createdId = id;
      draft.updatedAt = ts;
      await deps.store.save(draft);

      if (deps.activityStore) {
        await logMcpActivity(deps.activityStore, {
          timestamp: ts,
          employeeUid: ctx.uid,
          employeeId: ctx.user.id,
          employeeName: ctx.user.name,
          employeeEmail: ctx.email,
          platform: "mcp",
          tool: "create_template",
          draftId: draft.draftId,
          revision: draft.revision,
          idempotencyKeyHash: null,
          createdTaskIds: [id],
          createdCount: 1,
          duplicateWarningsCount: validation.duplicateWarning ? 1 : 0,
          outcome: "success",
          errorCode: null,
          latencyMs: Date.now() - startedAt,
          sourceType: "document",
        });
      }

      return jsonResult({
        created: true,
        idempotentReplay: false,
        templateId: id,
        name: draft.name,
        taskCount: draft.tasks.length,
      });
    },
  );
}
