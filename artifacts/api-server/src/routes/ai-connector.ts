import { Router, type IRouter, type Request, type Response } from "express";
import { getAdminAuth, readFirebasePath } from "../lib/firebase-admin";
import {
  ALL_MCP_SCOPES,
  type AuthenticatedMcpContext,
  type McpDataReader,
  type PmtUser,
} from "../mcp/types";
import { isActiveStaff, normalizeCollection } from "../mcp/services/permissionService";
import { getEffectiveTaskSchema } from "../mcp/services/schemaService";
import {
  LOCKED_MANDATORY_FIELDS,
  buildDynamicAiTaskPrompt,
  createFirebaseConfigStore,
  validateAdminConfigUpdate,
  type McpConfigStore,
} from "../mcp/services/configService";
import {
  createFirebaseActivityStore,
  logMcpActivity,
  queryMcpActivity,
  type ActivityOutcome,
  type ActivityPlatform,
  type McpActivityStore,
} from "../mcp/services/activityService";
import {
  createFirebaseDraftStore,
  createTaskDraft,
  issueDraftConfirmationToken,
  loadOwnedDraft,
  updateTaskDraftRecord,
  type McpDraftStore,
} from "../mcp/services/draftService";
import { validateTaskDraft } from "../mcp/services/validationService";
import {
  createFirebaseTaskWriter,
  createTasksFromConfirmedDraft,
  type McpTaskWriter,
} from "../mcp/services/taskCreationService";
import { DraftTaskItemInputSchema, type DraftSourceType } from "../mcp/schemas/draftSchema";
import { McpAuthError } from "../mcp/authentication";
import { sha256Hex } from "../mcp/oauth";

const ADMIN_CONFIG_ROLES = new Set(["Super Admin", "Admin", "Director"]);

export interface AiConnectorRouterDeps {
  reader?: McpDataReader;
  configStore?: McpConfigStore;
  activityStore?: McpActivityStore;
  draftStore?: McpDraftStore;
  taskWriter?: McpTaskWriter;
  verifyFirebaseIdToken?: (idToken: string) => Promise<{ uid: string; email?: string }>;
  now?: () => number;
}

const defaultReader: McpDataReader = {
  read: <T = unknown>(path: string) => readFirebasePath<T>(path),
};

/**
 * Parse pasted JSON from Free/Paid ChatGPT or Claude (tolerates ```json code fences,
 * single task object, array of tasks, or { tasks: [...] } envelope).
 */
export function parseImportedTaskJson(rawInput: unknown): {
  sourceType: DraftSourceType;
  referenceDate: string | null;
  tasks: Array<Record<string, unknown>>;
} {
  let parsed: unknown = rawInput;
  if (typeof rawInput === "string") {
    let trimmed = rawInput.trim();
    const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
    if (fenceMatch) trimmed = fenceMatch[1].trim();
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error("Invalid JSON. Please paste valid JSON output from ChatGPT or Claude.");
    }
  }

  if (Array.isArray(parsed)) {
    return {
      sourceType: "instruction",
      referenceDate: null,
      tasks: parsed.filter((t): t is Record<string, unknown> => Boolean(t && typeof t === "object")),
    };
  }

  if (parsed && typeof parsed === "object") {
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj.tasks)) {
      const validTypes = new Set(["email", "message", "transcript", "brief", "document", "instruction"]);
      const sourceType = (
        typeof obj.sourceType === "string" && validTypes.has(obj.sourceType)
          ? obj.sourceType
          : "instruction"
      ) as DraftSourceType;
      return {
        sourceType,
        referenceDate: typeof obj.referenceDate === "string" ? obj.referenceDate : null,
        tasks: obj.tasks.filter((t): t is Record<string, unknown> => Boolean(t && typeof t === "object")),
      };
    }
    // Single task object pasted directly
    if ("name" in obj || "comment" in obj || "clientName" in obj || "clientId" in obj) {
      return {
        sourceType: "instruction",
        referenceDate: null,
        tasks: [obj],
      };
    }
  }

  throw new Error("JSON must contain a 'tasks' array or a task object.");
}

export function createAiConnectorRouter(deps: AiConnectorRouterDeps = {}): IRouter {
  const router: IRouter = Router();
  const reader = deps.reader ?? defaultReader;
  const configStore = deps.configStore ?? createFirebaseConfigStore();
  const activityStore = deps.activityStore ?? createFirebaseActivityStore();
  const draftStore = deps.draftStore ?? createFirebaseDraftStore();
  const taskWriter = deps.taskWriter ?? createFirebaseTaskWriter();
  const verifyIdToken =
    deps.verifyFirebaseIdToken ??
    (async (tok: string) => getAdminAuth().verifyIdToken(tok, true));
  const now = deps.now ?? (() => Date.now());

  async function requireStaff(req: Request): Promise<AuthenticatedMcpContext> {
    const header = req.headers.authorization;
    if (!header?.startsWith("Bearer ")) {
      throw new McpAuthError(401, "unauthorized", "Sign in required.");
    }
    let decoded: { uid: string; email?: string };
    try {
      decoded = await verifyIdToken(header.slice(7).trim());
    } catch {
      throw new McpAuthError(401, "invalid_token", "Invalid or expired session.");
    }
    const email = (decoded.email || "").toLowerCase();
    const [rawUsers, portalUser] = await Promise.all([
      reader.read("users"),
      reader.read(`clientPortalUsers/${decoded.uid}`),
    ]);
    if (portalUser) {
      throw new McpAuthError(403, "access_denied", "External client accounts cannot use staff AI tools.");
    }
    const staff = normalizeCollection<PmtUser>(rawUsers).find(
      (u) => String(u.email || "").toLowerCase() === email,
    );
    if (!isActiveStaff(staff)) {
      throw new McpAuthError(403, "access_denied", "Active Ethinos staff account required.");
    }
    return {
      uid: decoded.uid,
      email,
      user: staff,
      scopes: new Set(ALL_MCP_SCOPES),
      tokenId: "pmt-web",
      clientId: "pmt-web",
      audience: "pmt-web",
    };
  }

  function handleRouteError(res: Response, err: unknown): void {
    if (err instanceof McpAuthError) {
      res.status(err.status).json({ error: err.code, message: err.message });
      return;
    }
    res.status(400).json({
      error: "request_failed",
      message: err instanceof Error ? err.message : String(err),
    });
  }

  // ── 1. Dynamic AI Task Prompt (for Free/Paid ChatGPT & Claude) ────────────
  router.get("/prompt", async (req: Request, res: Response) => {
    try {
      const ctx = await requireStaff(req);
      const config = await configStore.getConfig();
      if (!config.connectorEnabled) {
        res.status(503).json({ error: "connector_disabled", message: "AI Connector is currently disabled." });
        return;
      }
      if (config.allowedRoles.length > 0 && !config.allowedRoles.includes(ctx.user.role)) {
        res.status(403).json({ error: "role_not_permitted", message: "Your role does not have AI Connector access." });
        return;
      }
      const clientId = typeof req.query.clientId === "string" && req.query.clientId.trim()
        ? req.query.clientId.trim()
        : undefined;
      const department = typeof req.query.department === "string" && req.query.department.trim()
        ? req.query.department.trim()
        : undefined;
      const effectiveSchema = await getEffectiveTaskSchema(reader, ctx.user, {
        clientId,
        department,
        config,
      });
      const prompt = buildDynamicAiTaskPrompt(effectiveSchema);
      res.json({
        schemaVersion: effectiveSchema.schemaVersion,
        prompt,
        requiredFields: effectiveSchema.requiredFields,
        defaults: effectiveSchema.defaults,
      });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  // ── 2. Free ChatGPT JSON Import — Validate & Preview ──────────────────────
  router.post("/import/validate", async (req: Request, res: Response) => {
    const startedAt = Date.now();
    let ctx: AuthenticatedMcpContext | null = null;
    try {
      ctx = await requireStaff(req);
      const config = await configStore.getConfig();
      if (!config.connectorEnabled) {
        res.status(503).json({ error: "connector_disabled", message: "AI Connector is currently disabled." });
        return;
      }
      if (config.allowedRoles.length > 0 && !config.allowedRoles.includes(ctx.user.role)) {
        res.status(403).json({ error: "role_not_permitted", message: "Your role does not have AI Connector access." });
        return;
      }

      const body = (req.body || {}) as {
        json?: unknown;
        defaultClientId?: string;
      };
      const rawJson = body.json ?? req.body;
      const parsed = parseImportedTaskJson(rawJson);
      if (parsed.tasks.length === 0) {
        throw new Error("No tasks were found in the pasted JSON.");
      }
      if (parsed.tasks.length > config.limits.maxTasksPerDraft) {
        throw new Error(`Maximum ${config.limits.maxTasksPerDraft} tasks allowed per import.`);
      }

      const sanitizedTasks = parsed.tasks.map((t, i) => {
        const safe = DraftTaskItemInputSchema.safeParse({
          ...t,
          tempId: typeof t.tempId === "string" && t.tempId.trim() ? t.tempId.trim() : `import-${i + 1}`,
        });
        if (!safe.success) {
          throw new Error(`Task #${i + 1}: ${safe.error.issues[0]?.message || "Invalid task shape."}`);
        }
        return safe.data;
      });

      const draft = await createTaskDraft(
        draftStore,
        ctx,
        {
          sourceType: parsed.sourceType,
          sourceSummary: "JSON import via PMT",
          referenceDate: parsed.referenceDate,
          sharedFields: body.defaultClientId ? { clientId: body.defaultClientId } : {},
          tasks: sanitizedTasks,
        },
        now,
      );

      const validation = await validateTaskDraft(reader, ctx, draft, now, config);
      let confirmationToken: string | null = null;
      let confirmationExpiresAt: number | null = null;
      if (validation.valid) {
        const issued = await issueDraftConfirmationToken(
          draftStore,
          draft,
          validation.resolvedTasks.map((t) => t.tempId),
          "pmt_review_page",
          now,
        );
        confirmationToken = issued.confirmationToken;
        confirmationExpiresAt = issued.expiresAt;
      }

      await logMcpActivity(activityStore, {
        timestamp: now(),
        employeeUid: ctx.uid,
        employeeId: ctx.user.id,
        employeeName: ctx.user.name,
        employeeEmail: ctx.email,
        platform: "json_import",
        tool: "import_validate",
        draftId: draft.draftId,
        revision: draft.revision,
        idempotencyKeyHash: null,
        createdTaskIds: [],
        createdCount: 0,
        duplicateWarningsCount: validation.duplicateWarnings.length,
        outcome: validation.valid ? "success" : "validation_failed",
        errorCode: null,
        latencyMs: Date.now() - startedAt,
        sourceType: draft.sourceType,
      });

      res.json({
        draftId: draft.draftId,
        revision: draft.revision,
        readyForConfirmation: validation.valid,
        confirmationToken,
        confirmationExpiresAt,
        tasks: draft.tasks.filter((t) => !t.removed),
        validation,
      });
    } catch (err) {
      if (ctx) {
        await logMcpActivity(activityStore, {
          timestamp: now(),
          employeeUid: ctx.uid,
          employeeId: ctx.user.id,
          employeeName: ctx.user.name,
          employeeEmail: ctx.email,
          platform: "json_import",
          tool: "import_validate",
          draftId: null,
          revision: null,
          idempotencyKeyHash: null,
          createdTaskIds: [],
          createdCount: 0,
          duplicateWarningsCount: 0,
          outcome: "validation_failed",
          errorCode: err instanceof Error ? err.message.slice(0, 80) : "invalid_json",
          latencyMs: Date.now() - startedAt,
          sourceType: null,
        });
      }
      handleRouteError(res, err);
    }
  });

  // ── 3. Free ChatGPT JSON Import — Inline Edit & Re-validate ───────────────
  router.post("/import/update", async (req: Request, res: Response) => {
    try {
      const ctx = await requireStaff(req);
      const config = await configStore.getConfig();
      const body = (req.body || {}) as {
        draftId?: string;
        sharedFields?: Record<string, unknown>;
        taskUpdates?: Array<Record<string, unknown>>;
        removeTempIds?: string[];
      };
      if (!body.draftId) throw new Error("draftId is required.");

      const draft = await updateTaskDraftRecord(
        draftStore,
        ctx,
        body.draftId,
        {
          sharedFields: body.sharedFields as never,
          taskUpdates: body.taskUpdates as never,
          removeTempIds: body.removeTempIds,
        },
        now,
      );

      const validation = await validateTaskDraft(reader, ctx, draft, now, config);
      let confirmationToken: string | null = null;
      let confirmationExpiresAt: number | null = null;
      if (validation.valid) {
        const issued = await issueDraftConfirmationToken(
          draftStore,
          draft,
          validation.resolvedTasks.map((t) => t.tempId),
          "pmt_review_page",
          now,
        );
        confirmationToken = issued.confirmationToken;
        confirmationExpiresAt = issued.expiresAt;
      }

      res.json({
        draftId: draft.draftId,
        revision: draft.revision,
        readyForConfirmation: validation.valid,
        confirmationToken,
        confirmationExpiresAt,
        tasks: draft.tasks.filter((t) => !t.removed),
        validation,
      });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  // ── 4. Free ChatGPT JSON Import — Confirm & Atomically Persist ────────────
  router.post("/import/confirm", async (req: Request, res: Response) => {
    const startedAt = Date.now();
    let ctx: AuthenticatedMcpContext | null = null;
    const body = (req.body || {}) as {
      draftId?: string;
      revision?: number;
      confirmationToken?: string;
      employeeConfirmed?: boolean;
      idempotencyKey?: string;
    };
    try {
      ctx = await requireStaff(req);
      const config = await configStore.getConfig();
      if (!body.draftId || typeof body.revision !== "number" || !body.confirmationToken) {
        throw new Error("draftId, revision, and confirmationToken are required.");
      }

      const result = await createTasksFromConfirmedDraft(
        {
          store: draftStore,
          reader,
          writer: taskWriter,
          config,
          now,
        },
        ctx,
        {
          draftId: body.draftId,
          revision: body.revision,
          confirmationToken: body.confirmationToken,
          employeeConfirmed: body.employeeConfirmed === true,
          idempotencyKey: body.idempotencyKey,
        },
      );

      await logMcpActivity(activityStore, {
        timestamp: now(),
        employeeUid: ctx.uid,
        employeeId: ctx.user.id,
        employeeName: ctx.user.name,
        employeeEmail: ctx.email,
        platform: "json_import",
        tool: "import_confirm",
        draftId: result.draftId,
        revision: result.revision,
        idempotencyKeyHash: body.idempotencyKey ? sha256Hex(body.idempotencyKey).slice(0, 16) : null,
        createdTaskIds: result.createdTasks.map((t) => t.id),
        createdCount: result.createdTasks.length,
        duplicateWarningsCount: 0,
        outcome: "success",
        errorCode: null,
        latencyMs: Date.now() - startedAt,
        sourceType: null,
      });

      res.json(result);
    } catch (err) {
      if (ctx) {
        const msg = err instanceof Error ? err.message : String(err);
        await logMcpActivity(activityStore, {
          timestamp: now(),
          employeeUid: ctx.uid,
          employeeId: ctx.user.id,
          employeeName: ctx.user.name,
          employeeEmail: ctx.email,
          platform: "json_import",
          tool: "import_confirm",
          draftId: body.draftId ?? null,
          revision: typeof body.revision === "number" ? body.revision : null,
          idempotencyKeyHash: body.idempotencyKey ? sha256Hex(body.idempotencyKey).slice(0, 16) : null,
          createdTaskIds: [],
          createdCount: 0,
          duplicateWarningsCount: 0,
          outcome: msg.includes("Firebase persistence failed") ? "persistence_failed" : "validation_failed",
          errorCode: msg.slice(0, 80),
          latencyMs: Date.now() - startedAt,
          sourceType: null,
        });
      }
      handleRouteError(res, err);
    }
  });

  // ── 5. Admin AI Connector Configuration ───────────────────────────────────
  router.get("/config", async (req: Request, res: Response) => {
    try {
      const ctx = await requireStaff(req);
      if (!ADMIN_CONFIG_ROLES.has(ctx.user.role)) {
        throw new McpAuthError(403, "admin_required", "Administrator role required.");
      }
      const config = await configStore.getConfig();
      res.json({
        config,
        lockedInvariants: {
          mandatoryFields: [...LOCKED_MANDATORY_FIELDS],
          requireAuthentication: true,
          requireEmployeeConfirmation: true,
          atomicFirebasePersistence: true,
        },
        health: {
          status: config.connectorEnabled ? "enabled" : "disabled",
          mcpEndpoint: "/mcp",
          oauthDiscovery: "/.well-known/oauth-protected-resource",
        },
      });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  router.put("/config", async (req: Request, res: Response) => {
    try {
      const ctx = await requireStaff(req);
      if (!ADMIN_CONFIG_ROLES.has(ctx.user.role)) {
        throw new McpAuthError(403, "admin_required", "Administrator role required.");
      }
      const validated = validateAdminConfigUpdate(req.body, ctx.email, now);
      const saved = await configStore.saveConfig(validated);
      res.json({ saved: true, config: saved });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  // ── 6. Admin Connector Activity & Audit Logs ──────────────────────────────
  router.get("/activity", async (req: Request, res: Response) => {
    try {
      const ctx = await requireStaff(req);
      if (!ADMIN_CONFIG_ROLES.has(ctx.user.role)) {
        throw new McpAuthError(403, "admin_required", "Administrator role required.");
      }
      const result = await queryMcpActivity(activityStore, {
        employeeEmail: typeof req.query.employee === "string" ? req.query.employee : undefined,
        platform: typeof req.query.platform === "string" && req.query.platform
          ? (req.query.platform as ActivityPlatform)
          : undefined,
        tool: typeof req.query.tool === "string" && req.query.tool ? req.query.tool : undefined,
        outcome: typeof req.query.outcome === "string" && req.query.outcome
          ? (req.query.outcome as ActivityOutcome)
          : undefined,
        limit: typeof req.query.limit === "string" ? Number(req.query.limit) || 100 : 100,
      });
      res.json(result);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  // Re-export loadOwnedDraft sanity check not needed externally
  void loadOwnedDraft;
  return router;
}

export default createAiConnectorRouter();
