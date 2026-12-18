import { Router, type IRouter, type Request, type Response } from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { readFirebasePath } from "../lib/firebase-admin";
import {
  McpAuthError,
  authenticateMcpRequest,
  sendMcpAuthChallenge,
} from "./authentication";
import { createEthinosMcpServer } from "./server";
import type { McpOAuthStore } from "./oauth";
import type { McpDataReader } from "./types";

const MAX_REQUESTS_PER_MINUTE = 60;
const WINDOW_MS = 60_000;

export interface McpTransportDeps {
  store: McpOAuthStore;
  reader?: McpDataReader;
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
  const now = deps.now ?? (() => Date.now());
  const limit = deps.maxRequestsPerMinute ?? MAX_REQUESTS_PER_MINUTE;
  const rateBuckets = new Map<string, { count: number; resetAt: number }>();

  function checkRateLimit(uid: string): boolean {
    const t = now();
    const bucket = rateBuckets.get(uid);
    if (!bucket || bucket.resetAt <= t) {
      rateBuckets.set(uid, { count: 1, resetAt: t + WINDOW_MS });
      return true;
    }
    if (bucket.count >= limit) return false;
    bucket.count += 1;
    return true;
  }

  const handleMcpPost = async (req: Request, res: Response): Promise<void> => {
    res.setHeader("Cache-Control", "no-store");
    let ctx;
    try {
      ctx = await authenticateMcpRequest(req, {
        store: deps.store,
        reader,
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

    if (!checkRateLimit(ctx.uid)) {
      res.status(429).json({
        error: "rate_limited",
        error_description: "Too many MCP requests. Please wait a moment and try again.",
      });
      return;
    }

    const server = createEthinosMcpServer(ctx, reader);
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
