import { Router, type IRouter, type Request, type Response } from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { getAdminAuth, readFirebasePath } from "../lib/firebase-admin";
import { logger } from "../lib/logger";
import {
  MCP_RELEASE_SUMMARY,
  MCP_SERVER_VERSION,
  MCP_TOOL_SCHEMA_VERSION,
  MCP_WIDGET_VERSIONS,
  buildPluginUpdateNotice,
  emitCatalogChangeNotifications,
  getClientDiscoveryRecord,
  loadPersistedDiscoveryFromFirebase,
  persistToolsListDiscoveryToFirebase,
  recordResourceReadDiscovery,
  recordToolsListDiscovery,
} from "./version";
import {
  McpAuthError,
  authenticateMcpRequest,
  sendMcpAuthChallenge,
} from "./authentication";
import { createEthinosMcpServer } from "./server";
import { resolvePublicOrigin, type McpOAuthStore } from "./oauth";
import {
  createFirebaseDraftStore,
  issueDraftConfirmationToken,
  loadOwnedDraft,
  type McpDraftStore,
} from "./services/draftService";
import {
  createFirebaseTaskEditStore,
  createInMemoryTaskEditStore,
  type McpTaskEditStore,
} from "./services/taskEditService";
import { validateTaskDraft } from "./services/validationService";
import {
  createFirebaseTaskWriter,
  createTasksFromConfirmedDraft,
  type McpTaskWriter,
} from "./services/taskCreationService";
import {
  createFirebaseConfigStore,
  type McpConfigStore,
} from "./services/configService";
import {
  createFirebaseActivityStore,
  logMcpActivity,
  type McpActivityStore,
} from "./services/activityService";
import {
  REVIEWER_SANDBOX_UID,
  createReviewerSandboxRuntime,
  type ReviewerSandboxRuntime,
} from "./services/reviewerSandbox";
import {
  createInMemoryChecklistDraftStore,
  type ChecklistDraftStore,
} from "./tools/checklistTools";
import {
  createInMemoryTemplateDraftStore,
  type TemplateDraftStore,
} from "./tools/templateTools";
import { isActiveStaff, normalizeCollection } from "./services/permissionService";
import { ALL_MCP_SCOPES, type AuthenticatedMcpContext, type McpDataReader, type PmtUser } from "./types";

const MAX_REQUESTS_PER_MINUTE = 60;
const WINDOW_MS = 60_000;

export interface McpTransportDeps {
  store: McpOAuthStore;
  reader?: McpDataReader;
  draftStore?: McpDraftStore;
  editStore?: McpTaskEditStore;
  taskWriter?: McpTaskWriter;
  configStore?: McpConfigStore;
  activityStore?: McpActivityStore;
  reviewerSandbox?: ReviewerSandboxRuntime;
  verifyFirebaseIdToken?: (idToken: string) => Promise<{ uid: string; email?: string }>;
  expectedResource?: string;
  now?: () => number;
  maxRequestsPerMinute?: number;
}

const defaultReader: McpDataReader = {
  read: <T = unknown>(path: string) => readFirebasePath<T>(path),
};

export function createMcpTransportRouter(deps: McpTransportDeps): IRouter {
  const router: IRouter = Router();
  const reader = deps.reader ?? defaultReader;
  const draftStore = deps.draftStore ?? createFirebaseDraftStore();
  const editStore = deps.editStore ?? createFirebaseTaskEditStore();
  const reviewerEditStore = createInMemoryTaskEditStore();
  const taskWriter = deps.taskWriter ?? createFirebaseTaskWriter();
  const configStore = deps.configStore ?? createFirebaseConfigStore();
  const activityStore = deps.activityStore ?? createFirebaseActivityStore();
  const reviewerSandbox = deps.reviewerSandbox ?? createReviewerSandboxRuntime();
  const checklistDraftStore: ChecklistDraftStore = createInMemoryChecklistDraftStore();
  const templateDraftStore: TemplateDraftStore = createInMemoryTemplateDraftStore();
  const verifyFirebaseIdToken =
    deps.verifyFirebaseIdToken ??
    (async (idToken: string) => getAdminAuth().verifyIdToken(idToken, true));
  const now = deps.now ?? (() => Date.now());
  const defaultLimit = deps.maxRequestsPerMinute ?? MAX_REQUESTS_PER_MINUTE;
  const rateBuckets = new Map<string, { count: number; resetAt: number }>();

  function checkRateLimit(uid: string, effectiveLimit: number): boolean {
    const t = now();
    const bucket = rateBuckets.get(uid);
    if (!bucket || bucket.resetAt <= t) {
      rateBuckets.set(uid, { count: 1, resetAt: t + WINDOW_MS });
      return true;
    }
    if (bucket.count >= effectiveLimit) return false;
    bucket.count += 1;
    return true;
  }

  async function authenticateReviewRequest(req: Request): Promise<AuthenticatedMcpContext> {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith("Bearer ")) {
      throw new McpAuthError(401, "unauthorized", "Firebase staff ID token required.");
    }
    let decoded: { uid: string; email?: string };
    try {
      decoded = await verifyFirebaseIdToken(authHeader.slice(7).trim());
    } catch {
      throw new McpAuthError(401, "invalid_token", "Invalid or expired Firebase session.");
    }
    const email = (decoded.email || "").toLowerCase();
    const [rawUsers, portalUser] = await Promise.all([
      reader.read("users"),
      reader.read(`clientPortalUsers/${decoded.uid}`),
    ]);
    if (portalUser) {
      throw new McpAuthError(403, "access_denied", "External client accounts cannot review staff drafts.");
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
      tokenId: "pmt-review",
      clientId: "pmt-web",
      audience: resolvePublicOrigin(req),
    };
  }

  const handleMcpPost = async (req: Request, res: Response): Promise<void> => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-MCP-Server-Version", MCP_SERVER_VERSION);
    res.setHeader("X-MCP-Tool-Schema-Version", MCP_TOOL_SCHEMA_VERSION);
    let ctx;
    try {
      ctx = await authenticateMcpRequest(req, {
        store: deps.store,
        reader,
        reviewerSandbox,
        expectedResource: deps.expectedResource,
        now,
      });
    } catch (err) {
      if (err instanceof McpAuthError) {
        sendMcpAuthChallenge(req, res, err);
        return;
      }
      res.status(401).json({ error: "invalid_token", error_description: "Authentication failed." });
      return;
    }

    const liveConfig = await configStore.getConfig().catch(() => undefined);
    if (liveConfig && !liveConfig.connectorEnabled) {
      res.status(503).json({
        error: "connector_disabled",
        error_description: "The AI Connector is currently disabled by an Ethinos administrator.",
      });
      return;
    }
    if (
      liveConfig &&
      liveConfig.allowedRoles.length > 0 &&
      !liveConfig.allowedRoles.includes(ctx.user.role)
    ) {
      res.status(403).json({
        error: "role_not_permitted",
        error_description: "Your PMT role does not currently have AI Connector access.",
      });
      return;
    }

    const effectiveLimit =
      deps.maxRequestsPerMinute ?? liveConfig?.limits.maxRequestsPerMinute ?? defaultLimit;
    if (!checkRateLimit(ctx.uid, effectiveLimit)) {
      res.status(429).json({
        error: "rate_limited",
        error_description: "Too many MCP requests. Please wait a moment and try again.",
      });
      return;
    }

    const isReviewerSandbox = ctx.uid === REVIEWER_SANDBOX_UID;
    const server = createEthinosMcpServer(
      ctx,
      isReviewerSandbox ? reviewerSandbox.reader : reader,
      {
        draftStore: isReviewerSandbox ? reviewerSandbox.draftStore : draftStore,
        editStore: isReviewerSandbox ? reviewerEditStore : editStore,
        taskWriter: isReviewerSandbox ? reviewerSandbox.taskWriter : taskWriter,
        checklistDraftStore: isReviewerSandbox ? reviewerSandbox.checklistDraftStore : checklistDraftStore,
        templateDraftStore: isReviewerSandbox ? reviewerSandbox.templateDraftStore : templateDraftStore,
        config: liveConfig,
        activityStore: isReviewerSandbox ? reviewerSandbox.activityStore : activityStore,
        publicOrigin: resolvePublicOrigin(req),
        now,
      },
    );
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });

    res.on("close", () => {
      void transport.close();
      void server.close();
    });

    try {
      await server.connect(transport);

      const rpcMethod =
        req.body && typeof req.body === "object" && typeof (req.body as { method?: unknown }).method === "string"
          ? (req.body as { method: string }).method
          : null;
      const effectiveActivityStore = isReviewerSandbox ? reviewerSandbox.activityStore : activityStore;

      if (rpcMethod === "tools/list") {
        const rec = recordToolsListDiscovery({
          uid: ctx.uid,
          email: ctx.email,
          clientId: ctx.clientId,
          nowMs: now(),
        });
        if (!isReviewerSandbox) {
          void persistToolsListDiscoveryToFirebase(rec);
        }
        logger.info(
          {
            method: "tools/list",
            uid: ctx.uid,
            clientId: ctx.clientId,
            serverVersion: MCP_SERVER_VERSION,
            toolSchemaVersion: MCP_TOOL_SCHEMA_VERSION,
            widgetVersions: MCP_WIDGET_VERSIONS,
            toolsListCount: rec.toolsListCount,
          },
          "MCP client requested tools/list",
        );
        void logMcpActivity(effectiveActivityStore, {
          timestamp: now(),
          employeeUid: ctx.uid,
          employeeId: ctx.user.id,
          employeeName: ctx.user.name,
          employeeEmail: ctx.email,
          platform: "mcp",
          tool: "tools/list",
          draftId: null,
          revision: null,
          idempotencyKeyHash: null,
          createdTaskIds: [],
          createdCount: 0,
          duplicateWarningsCount: 0,
          outcome: "success",
          errorCode: null,
          latencyMs: 0,
          sourceType: MCP_TOOL_SCHEMA_VERSION,
        });
      } else if (rpcMethod === "resources/read") {
        const uri =
          req.body &&
          typeof req.body === "object" &&
          (req.body as { params?: { uri?: unknown } }).params &&
          typeof (req.body as { params?: { uri?: unknown } }).params?.uri === "string"
            ? ((req.body as { params: { uri: string } }).params.uri)
            : "";
        if (uri) {
          recordResourceReadDiscovery({
            uid: ctx.uid,
            email: ctx.email,
            clientId: ctx.clientId,
            uri,
            nowMs: now(),
          });
          logger.info(
            {
              method: "resources/read",
              uri,
              uid: ctx.uid,
              clientId: ctx.clientId,
              widgetVersions: MCP_WIDGET_VERSIONS,
            },
            "MCP client read resource",
          );
        }
      } else if (rpcMethod === "tools/call") {
        const priorDiscovery = getClientDiscoveryRecord(ctx.uid, ctx.clientId);
        if (
          priorDiscovery &&
          priorDiscovery.lastToolsListSchemaVersion &&
          priorDiscovery.lastToolsListSchemaVersion !== MCP_TOOL_SCHEMA_VERSION
        ) {
          emitCatalogChangeNotifications(server, { toolsChanged: true, resourcesChanged: true });
        }
      }

      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: "2.0",
          error: {
            code: -32603,
            message: err instanceof Error ? err.message : "Internal MCP server error",
          },
          id: null,
        });
      }
    }
  };

  router.post("/mcp", handleMcpPost);
  router.post("/api/mcp", handleMcpPost);

  // Authenticated PMT endpoint so the web app can show an update popup when an employee's
  // connected ChatGPT plugin has not yet refreshed to the latest MCP_TOOL_SCHEMA_VERSION.
  router.get("/api/mcp/plugin-status", async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const ctx = await authenticateReviewRequest(req);
      const tokens = await deps.store.listUserAccessTokens(ctx.uid).catch(() => []);
      const activeTokens = tokens.filter((t) => !t.revoked);
      const persisted = await loadPersistedDiscoveryFromFirebase(ctx.uid);
      const connected = activeTokens.length > 0 || persisted !== null;
      const clientVersion = persisted?.lastToolsListSchemaVersion ?? null;
      const notice = buildPluginUpdateNotice(clientVersion);
      res.json({
        connected,
        updateRequired: connected && notice.updateRequired,
        currentToolSchemaVersion: MCP_TOOL_SCHEMA_VERSION,
        clientToolSchemaVersion: clientVersion,
        serverVersion: MCP_SERVER_VERSION,
        releaseSummary: MCP_RELEASE_SUMMARY,
        instructions: notice.instructions,
      });
    } catch (err) {
      if (err instanceof McpAuthError) {
        res.status(err.status).json({ error: err.code, message: err.message });
        return;
      }
      res.status(500).json({ error: "status_failed", message: "Could not check ChatGPT plugin status." });
    }
  });

  // Authenticated PMT review fallback endpoints when platform confirmation is unavailable.
  router.get("/api/mcp/drafts/:draftId/review", async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const ctx = await authenticateReviewRequest(req);
      const draft = await loadOwnedDraft(draftStore, ctx, String(req.params.draftId), now);
      const validation = await validateTaskDraft(reader, ctx, draft, now);
      res.json({
        draftId: draft.draftId,
        revision: draft.revision,
        status: draft.status,
        sourceType: draft.sourceType,
        sourceSummary: draft.sourceSummary,
        expiresAt: draft.expiresAt,
        validation,
      });
    } catch (err) {
      if (err instanceof McpAuthError) {
        res.status(err.status).json({ error: err.code, message: err.message });
        return;
      }
      res.status(400).json({ error: "review_failed", message: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post("/api/mcp/drafts/:draftId/confirm", async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const ctx = await authenticateReviewRequest(req);
      const draft = await loadOwnedDraft(draftStore, ctx, String(req.params.draftId), now);
      if (draft.status === "cancelled" || draft.status === "created" || draft.status === "expired") {
        res.status(409).json({
          error: "draft_terminal_state",
          message: `Cannot confirm draft '${draft.draftId}' because it is already ${draft.status}.`,
        });
        return;
      }
      const body = (req.body || {}) as {
        revision?: number;
        createImmediately?: boolean;
        idempotencyKey?: string;
      };
      if (typeof body.revision === "number" && body.revision !== draft.revision) {
        res.status(409).json({
          error: "revision_mismatch",
          message: `Draft is at revision ${draft.revision}, not ${body.revision}.`,
        });
        return;
      }
      const validation = await validateTaskDraft(reader, ctx, draft, now);
      if (!validation.valid) {
        res.status(422).json({
          error: "validation_failed",
          validation,
        });
        return;
      }
      const selectedTempIds = validation.resolvedTasks.map((t) => t.tempId);
      const { confirmationToken, expiresAt } = await issueDraftConfirmationToken(
        draftStore,
        draft,
        selectedTempIds,
        "pmt_review_page",
        now,
      );

      if (body.createImmediately) {
        const created = await createTasksFromConfirmedDraft(
          { store: draftStore, reader, writer: taskWriter, now },
          ctx,
          {
            draftId: draft.draftId,
            revision: draft.revision,
            confirmationToken,
            employeeConfirmed: true,
            idempotencyKey: body.idempotencyKey,
          },
        );
        res.json({ confirmed: true, confirmationExpiresAt: expiresAt, ...created });
        return;
      }

      res.json({
        confirmed: true,
        draftId: draft.draftId,
        revision: draft.revision,
        confirmationToken,
        confirmationExpiresAt: expiresAt,
      });
    } catch (err) {
      if (err instanceof McpAuthError) {
        res.status(err.status).json({ error: err.code, message: err.message });
        return;
      }
      res.status(400).json({ error: "confirm_failed", message: err instanceof Error ? err.message : String(err) });
    }
  });

  const methodNotAllowed = (_req: Request, res: Response): void => {
    res.setHeader("Allow", "POST");
    res.status(405).json({
      jsonrpc: "2.0",
      error: { code: -32000, message: "Method not allowed. Use POST for Streamable HTTP MCP requests." },
      id: null,
    });
  };
  router.get("/mcp", methodNotAllowed);
  router.delete("/mcp", methodNotAllowed);
  router.get("/api/mcp", methodNotAllowed);
  router.delete("/api/mcp", methodNotAllowed);

  return router;
}
