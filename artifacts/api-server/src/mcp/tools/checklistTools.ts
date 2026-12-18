import { randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { requireMcpScope } from "../authentication";
import { sha256Hex } from "../oauth";
import {
  CHECKLIST_APPLICABILITIES,
  CHECKLIST_CADENCES,
  ChecklistQuestionInputSchema,
  type ChecklistDraftRecord,
} from "../schemas/checklistSchema";
import { sanitizeForFirebase, type McpTaskWriter } from "../services/taskCreationService";
import { logMcpActivity, type McpActivityStore } from "../services/activityService";
import type { AuthenticatedMcpContext, McpDataReader } from "../types";

const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;
const CONFIRM_TTL_MS = 15 * 60 * 1000;
const DEFAULT_CHECKLIST_ROLES = ["Super Admin", "Director"];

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

async function canManageChecklistTemplates(
  reader: McpDataReader,
  role: string,
): Promise<boolean> {
  if (role === "Super Admin") return true;
  const tabAccess = await reader.read<Record<string, string[]> | null>("controlCenterTabAccess");
  const allowed = tabAccess?.checklistTemplates ?? DEFAULT_CHECKLIST_ROLES;
  return Array.isArray(allowed) && allowed.includes(role);
}

export interface ChecklistDraftStore {
  get(draftId: string): Promise<ChecklistDraftRecord | null>;
  save(draft: ChecklistDraftRecord): Promise<void>;
}

export function createInMemoryChecklistDraftStore(): ChecklistDraftStore {
  const map = new Map<string, ChecklistDraftRecord>();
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

export function registerChecklistTools(
  server: McpServer,
  ctx: AuthenticatedMcpContext,
  reader: McpDataReader,
  deps: {
    store: ChecklistDraftStore;
    writer: McpTaskWriter;
    activityStore?: McpActivityStore;
    now?: () => number;
  },
): void {
  const now = deps.now ?? (() => Date.now());

  async function validateDraft(draft: ChecklistDraftRecord) {
    const [rawDepts, rawTemplates, canCreate] = await Promise.all([
      reader.read("departments"),
      reader.read("checklistTemplates"),
      canManageChecklistTemplates(reader, ctx.user.role),
    ]);
    const departments = normalizeList<string>(rawDepts).map((d) => String(d).trim()).filter(Boolean);
    const existing = normalizeList<{ id: string; name?: string }>(rawTemplates);

    const issues: Array<{ field: string; message: string }> = [];
    if (!canCreate) {
      issues.push({
        field: "permissions",
        message: `Role '${ctx.user.role}' is not permitted to create PMT checklist templates.`,
      });
    }
    if (!draft.name.trim()) {
      issues.push({ field: "name", message: "Checklist template name is required." });
    }
    if (!draft.departmentId.trim()) {
      issues.push({ field: "departmentId", message: "A valid PMT department is required." });
    } else if (departments.length > 0 && !departments.includes(draft.departmentId)) {
      issues.push({
        field: "departmentId",
        message: `Department '${draft.departmentId}' is not in live PMT departments (${departments.join(", ")}).`,
      });
    }
    if (draft.questions.length === 0) {
      issues.push({ field: "questions", message: "At least one checklist question is required." });
    }

    const duplicateWarning = existing.find(
      (t) => String(t.name || "").trim().toLowerCase() === draft.name.trim().toLowerCase(),
    );

    return {
      valid: issues.length === 0,
      issues,
      duplicateWarning: duplicateWarning
        ? `A checklist template named "${duplicateWarning.name}" already exists (${duplicateWarning.id}).`
        : null,
      allowedDepartments: departments,
    };
  }

  async function loadOwned(draftId: string): Promise<ChecklistDraftRecord> {
    const draft = await deps.store.get(draftId);
    if (!draft || draft.ownerUid !== ctx.uid) {
      throw new Error(`Checklist draft '${draftId}' was not found for this employee.`);
    }
    if (draft.expiresAt <= now()) {
      throw new Error(`Checklist draft '${draftId}' has expired.`);
    }
    return draft;
  }

  // 1. get_checklist_schema
  server.registerTool(
    "get_checklist_schema",
    {
      title: "Get Live Checklist Schema",
      description:
        "Return the authoritative Ethinos Flow Pro checklist template schema, allowed cadences, applicabilities, live departments, and employee permissions.",
      inputSchema: {},
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async () => {
      requireMcpScope(ctx, "pmt:checklists:read");
      const [rawDepts, canCreate] = await Promise.all([
        reader.read("departments"),
        canManageChecklistTemplates(reader, ctx.user.role),
      ]);
      const departments = normalizeList<string>(rawDepts).map((d) => String(d).trim()).filter(Boolean);
      return jsonResult({
        schemaVersion: "2026.12.checklist-v1",
        requiredFields: ["name", "departmentId", "cadence", "questions"],
        optionalFields: ["applicability", "questions[].requiresInput", "questions[].inputLabel"],
        defaults: { cadence: "Daily", applicability: "any_client" },
        allowedValues: {
          cadences: [...CHECKLIST_CADENCES],
          applicabilities: [...CHECKLIST_APPLICABILITIES],
          departments,
        },
        permissions: { canCreateChecklistTemplates: canCreate },
      });
    },
  );

  // 2. get_checklist_templates
  server.registerTool(
    "get_checklist_templates",
    {
      title: "Get Checklist Templates",
      description: "List existing Ethinos Flow Pro checklist templates, optionally filtered by department, cadence, or search query.",
      inputSchema: {
        department: z.string().max(120).optional(),
        cadence: z.enum(CHECKLIST_CADENCES).optional(),
        query: z.string().max(120).optional(),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ department, cadence, query }) => {
      requireMcpScope(ctx, "pmt:checklists:read");
      const raw = await reader.read("checklistTemplates");
      const all = normalizeList<Record<string, unknown>>(raw);
      const q = (query || "").trim().toLowerCase();
      const filtered = all.filter((t) => {
        if (department && String(t.departmentId || "") !== department) return false;
        if (cadence && String(t.cadence || "") !== cadence) return false;
        if (q && !String(t.name || "").toLowerCase().includes(q)) return false;
        return true;
      });
      return jsonResult({
        total: filtered.length,
        templates: filtered.map((t) => ({
          id: t.id,
          name: t.name,
          departmentId: t.departmentId ?? null,
          cadence: t.cadence ?? "Daily",
          applicability: t.applicability ?? "",
          questionCount: Array.isArray(t.questions) ? t.questions.length : 0,
        })),
      });
    },
  );

  // 3. prepare_checklist_draft
  server.registerTool(
    "prepare_checklist_draft",
    {
      title: "Prepare Checklist Draft",
      description: "Create a per-employee checklist template draft from an SOP or brief and return live validation findings.",
      inputSchema: {
        name: z.string().trim().max(160).optional(),
        departmentId: z.string().trim().max(120).optional(),
        cadence: z.enum(CHECKLIST_CADENCES).optional(),
        applicability: z.enum(CHECKLIST_APPLICABILITIES).optional(),
        questions: z.array(ChecklistQuestionInputSchema).max(60).optional(),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ name, departmentId, cadence, applicability, questions }) => {
      requireMcpScope(ctx, "pmt:checklists:create");
      const t = now();
      const draft: ChecklistDraftRecord = {
        draftId: `cld_${t}_${randomBytes(4).toString("hex")}`,
        ownerUid: ctx.uid,
        ownerEmail: ctx.email,
        revision: 1,
        status: "draft",
        name: name?.trim() || "",
        departmentId: departmentId?.trim() || ctx.user.department || "",
        cadence: cadence || "Daily",
        applicability: applicability ?? "any_client",
        questions: (questions || []).map((q) => ({
          text: q.text.trim(),
          requiresInput: Boolean(q.requiresInput),
          inputLabel: q.requiresInput ? (q.inputLabel || "").trim() : "",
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
      return jsonResult({
        draftId: draft.draftId,
        revision: draft.revision,
        validation,
      });
    },
  );

  // 4. update_checklist_draft
  server.registerTool(
    "update_checklist_draft",
    {
      title: "Update Checklist Draft",
      description: "Update an existing checklist draft, increment its revision, and invalidate prior confirmation.",
      inputSchema: {
        draftId: z.string().min(1).max(80),
        name: z.string().trim().max(160).optional(),
        departmentId: z.string().trim().max(120).optional(),
        cadence: z.enum(CHECKLIST_CADENCES).optional(),
        applicability: z.enum(CHECKLIST_APPLICABILITIES).optional(),
        questions: z.array(ChecklistQuestionInputSchema).max(60).optional(),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ draftId, name, departmentId, cadence, applicability, questions }) => {
      requireMcpScope(ctx, "pmt:checklists:create");
      const draft = await loadOwned(draftId);
      if (draft.status === "created" || draft.status === "cancelled") {
        throw new Error(`Checklist draft '${draftId}' is already ${draft.status}.`);
      }
      if (name !== undefined) draft.name = name.trim();
      if (departmentId !== undefined) draft.departmentId = departmentId.trim();
      if (cadence !== undefined) draft.cadence = cadence;
      if (applicability !== undefined) draft.applicability = applicability;
      if (questions !== undefined) {
        draft.questions = questions.map((q) => ({
          text: q.text.trim(),
          requiresInput: Boolean(q.requiresInput),
          inputLabel: q.requiresInput ? (q.inputLabel || "").trim() : "",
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

  // 5. validate_checklist_draft
  server.registerTool(
    "validate_checklist_draft",
    {
      title: "Validate Checklist Draft & Prepare Confirmation",
      description: "Validate a checklist draft against live PMT rules and issue a revision-bound confirmationToken when valid.",
      inputSchema: {
        draftId: z.string().min(1).max(80),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ draftId }) => {
      requireMcpScope(ctx, "pmt:checklists:create");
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
      const token = `clcfm_${randomBytes(18).toString("base64url")}`;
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
          departmentId: draft.departmentId,
          cadence: draft.cadence,
          applicability: draft.applicability,
          questions: draft.questions,
        },
        validation,
      });
    },
  );

  // 6. create_checklist
  server.registerTool(
    "create_checklist",
    {
      title: "Create Confirmed Checklist Template",
      description: "Atomically persist a validated checklist template in Ethinos Flow Pro after explicit employee confirmation.",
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
      requireMcpScope(ctx, "pmt:checklists:create");
      const startedAt = Date.now();
      if (employeeConfirmed !== true) {
        throw new Error("Explicit employee confirmation (employeeConfirmed: true) is required.");
      }
      const draft = await loadOwned(draftId);
      if (draft.status === "created" && draft.createdId) {
        return jsonResult({ created: true, idempotentReplay: true, checklistTemplateId: draft.createdId });
      }
      if (
        draft.revision !== revision ||
        !draft.confirmationTokenHash ||
        draft.confirmationRevision !== revision ||
        !draft.confirmationExpiresAt ||
        draft.confirmationExpiresAt <= now() ||
        !safeHexEqual(sha256Hex(confirmationToken), draft.confirmationTokenHash)
      ) {
        throw new Error("Invalid, mismatched, or expired confirmationToken for this checklist draft revision.");
      }

      const validation = await validateDraft(draft);
      if (!validation.valid) {
        throw new Error(`Checklist draft failed validation: ${validation.issues.map((i) => i.message).join("; ")}`);
      }

      const ts = now();
      const id = `cl-${ts}-${randomBytes(3).toString("hex")}`;
      const record = sanitizeForFirebase({
        id,
        name: draft.name,
        departmentId: draft.departmentId,
        cadence: draft.cadence,
        ...(draft.applicability ? { applicability: draft.applicability } : {}),
        questions: draft.questions.map((q, idx) => ({
          id: `q-${ts}-${idx}`,
          text: q.text,
          requiresInput: q.requiresInput,
          inputLabel: q.inputLabel,
          order: idx,
        })),
        createdAt: ts,
        createdBy: ctx.user.id,
        createdVia: "mcp",
      });

      await deps.writer.commitMultiPathUpdate({
        [`checklistTemplates/${id}`]: record,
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
          tool: "create_checklist",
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
        checklistTemplateId: id,
        name: draft.name,
        questionCount: draft.questions.length,
      });
    },
  );
}
