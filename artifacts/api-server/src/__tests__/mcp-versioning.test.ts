import { describe, expect, it, beforeEach } from "vitest";
import express from "express";
import request from "supertest";
import { createInMemoryOAuthStore, sha256Hex } from "../mcp/oauth";
import { createMcpTransportRouter } from "../mcp/transport";
import { createInMemoryDraftStore } from "../mcp/services/draftService";
import { createInMemoryTaskEditStore } from "../mcp/services/taskEditService";
import { createInMemoryConfigStore } from "../mcp/services/configService";
import { createInMemoryActivityStore } from "../mcp/services/activityService";
import type { McpTaskWriter } from "../mcp/services/taskCreationService";
import {
  MCP_SERVER_NAME,
  MCP_SERVER_VERSION,
  MCP_TOOL_SCHEMA_VERSION,
  MCP_WIDGET_VERSIONS,
  emitCatalogChangeNotifications,
  getClientDiscoveryRecord,
  resetClientDiscoveryStoreForTests,
} from "../mcp/version";
import { ALL_MCP_SCOPES, type McpDataReader } from "../mcp/types";

function createVersionHarness() {
  const nowMs = new Date("2026-12-21T08:00:00.000Z").getTime();
  const now = () => nowMs;
  const db: Record<string, unknown> = {
    users: [
      {
        id: "u-sa",
        name: "Theo SuperAdmin",
        email: "theo@ethinos.com",
        role: "Super Admin",
        department: "Growth",
        assignedProjects: [],
      },
      {
        id: "u-exec",
        name: "Rohan Executive",
        email: "rohan@ethinos.com",
        role: "Executive",
        department: "Growth",
        assignedProjects: ["Test Client"],
      },
    ],
    clients: [{ id: "c-test-client", name: "Test Client" }],
    departments: ["Growth"],
    taskCategories: [{ name: "Campaign Setup", departments: [] }],
    clientLogs: { "c-test-client": {} },
  };
  const reader: McpDataReader = {
    async read<T = unknown>(path: string): Promise<T> {
      const parts = path.split("/").filter(Boolean);
      let cursor: unknown = db;
      for (const p of parts) {
        if (!cursor || typeof cursor !== "object") return null as T;
        cursor = (cursor as Record<string, unknown>)[p];
      }
      return (cursor ?? null) as T;
    },
  };
  const taskWriter: McpTaskWriter = {
    generatePushKey: () => "-Push1",
    commitMultiPathUpdate: async () => {},
  };

  const oauthStore = createInMemoryOAuthStore();
  const activityStore = createInMemoryActivityStore();

  const app = express();
  app.use(express.json());
  app.use(
    createMcpTransportRouter({
      store: oauthStore,
      reader,
      draftStore: createInMemoryDraftStore(),
      editStore: createInMemoryTaskEditStore(),
      taskWriter,
      configStore: createInMemoryConfigStore(),
      activityStore,
      verifyFirebaseIdToken: async (idToken: string) => {
        const [uid, email] = idToken.split("|");
        return { uid, email };
      },
      expectedResource: "https://project.ethinos.com/mcp",
      now,
    }),
  );

  async function mintToken(uid: string, email: string): Promise<string> {
    const raw = `tok_ver_${uid}_${Math.random().toString(36).slice(2)}`;
    await oauthStore.saveAccessToken({
      tokenHash: sha256Hex(raw),
      uid,
      email,
      clientId: "chatgpt-test",
      scopes: [...ALL_MCP_SCOPES],
      resource: "https://project.ethinos.com/mcp",
      createdAt: now(),
      expiresAt: now() + 3600_000,
      revoked: false,
    });
    return raw;
  }

  return { app, activityStore, mintToken };
}

describe("MCP Versioning, Capability Advertisement & Discovery Logging", () => {
  beforeEach(() => {
    resetClientDiscoveryStoreForTests();
  });

  it("advertises tools.listChanged, resources.listChanged, prompts.listChanged and centralised server version in initialize", async () => {
    const h = createVersionHarness();
    const token = await h.mintToken("fb-sa", "theo@ethinos.com");

    const res = await request(h.app)
      .post("/mcp")
      .set("Authorization", `Bearer ${token}`)
      .set("Accept", "application/json, text/event-stream")
      .set("Content-Type", "application/json")
      .set("X-Forwarded-Proto", "https")
      .set("Host", "project.ethinos.com")
      .send({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "chatgpt-test", version: "1.0.0" },
        },
      })
      .expect(200);

    expect(res.headers["x-mcp-server-version"]).toBe(MCP_SERVER_VERSION);
    expect(res.headers["x-mcp-tool-schema-version"]).toBe(MCP_TOOL_SCHEMA_VERSION);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.body.result.serverInfo).toEqual({
      name: MCP_SERVER_NAME,
      version: MCP_SERVER_VERSION,
    });
    expect(res.body.result.capabilities.tools).toEqual({ listChanged: true });
    expect(res.body.result.capabilities.resources).toEqual({ listChanged: true });
    expect(res.body.result.capabilities.prompts).toEqual({ listChanged: true });
  });

  it("logs tools/list discovery and exposes live version diagnostics via get_integration_version", async () => {
    const h = createVersionHarness();
    const token = await h.mintToken("fb-exec", "rohan@ethinos.com");

    // 1. Client calls tools/list -> recorded in discovery store and activityStore
    const listRes = await request(h.app)
      .post("/mcp")
      .set("Authorization", `Bearer ${token}`)
      .set("Accept", "application/json, text/event-stream")
      .set("Content-Type", "application/json")
      .set("X-Forwarded-Proto", "https")
      .set("Host", "project.ethinos.com")
      .send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} })
      .expect(200);

    const toolNames = (listRes.body.result.tools as Array<{ name: string }>).map((t) => t.name);
    expect(toolNames).toContain("get_integration_version");

    const discovery = getClientDiscoveryRecord("fb-exec", "chatgpt-test");
    expect(discovery?.lastToolsListSchemaVersion).toBe(MCP_TOOL_SCHEMA_VERSION);
    expect(discovery?.toolsListCount).toBe(1);

    const acts = await h.activityStore.list(10);
    expect(acts.some((a) => a.tool === "tools/list" && a.sourceType === MCP_TOOL_SCHEMA_VERSION)).toBe(true);

    // 2. Client calls read-only get_integration_version diagnostic tool
    const diagRes = await request(h.app)
      .post("/mcp")
      .set("Authorization", `Bearer ${token}`)
      .set("Accept", "application/json, text/event-stream")
      .set("Content-Type", "application/json")
      .set("X-Forwarded-Proto", "https")
      .set("Host", "project.ethinos.com")
      .send({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "get_integration_version", arguments: {} },
      })
      .expect(200);

    const diag = JSON.parse(diagRes.body.result.content[0].text);
    expect(diag.serverName).toBe(MCP_SERVER_NAME);
    expect(diag.serverVersion).toBe(MCP_SERVER_VERSION);
    expect(diag.toolSchemaVersion).toBe(MCP_TOOL_SCHEMA_VERSION);
    expect(diag.widgetVersions).toEqual(MCP_WIDGET_VERSIONS);
    expect(diag.capabilities.toolsListChangedAdvertised).toBe(true);
    expect(diag.capabilities.resourcesListChangedAdvertised).toBe(true);
    expect(diag.clientDiscovery.upToDate).toBe(true);
    expect(diag.authenticatedEmployee.email).toBe("rohan@ethinos.com");
  });

  it("emitCatalogChangeNotifications safely invokes SDK notification methods", () => {
    let toolCalls = 0;
    let resourceCalls = 0;
    const fakeServer = {
      sendToolListChanged() {
        toolCalls += 1;
      },
      sendResourceListChanged() {
        resourceCalls += 1;
      },
    } as unknown as Parameters<typeof emitCatalogChangeNotifications>[0];

    const result = emitCatalogChangeNotifications(fakeServer, {
      toolsChanged: true,
      resourcesChanged: true,
    });
    expect(result).toEqual({ toolsNotified: true, resourcesNotified: true });
    expect(toolCalls).toBe(1);
    expect(resourceCalls).toBe(1);
  });

  it("reports updateRequired via /api/mcp/plugin-status and clears pluginUpdateNotice after tools/list", async () => {
    const h = createVersionHarness();
    const token = await h.mintToken("fb-sa", "theo@ethinos.com");

    // Connected employee who has not yet fetched tools/list for current version
    const statusRes = await request(h.app)
      .get("/api/mcp/plugin-status")
      .set("Authorization", "Bearer fb-sa|theo@ethinos.com")
      .expect(200);
    expect(statusRes.body.connected).toBe(true);
    expect(statusRes.body.updateRequired).toBe(true);
    expect(statusRes.body.currentToolSchemaVersion).toBe(MCP_TOOL_SCHEMA_VERSION);

    // Prepare + validate draft BEFORE tools/list -> pluginUpdateNotice is included
    const prep = await request(h.app)
      .post("/mcp")
      .set("Authorization", `Bearer ${token}`)
      .set("Accept", "application/json, text/event-stream")
      .set("Content-Type", "application/json")
      .set("X-Forwarded-Proto", "https")
      .set("Host", "project.ethinos.com")
      .send({
        jsonrpc: "2.0",
        id: 10,
        method: "tools/call",
        params: {
          name: "prepare_task_draft",
          arguments: {
            sourceSummary: "Test update banner",
            tasks: [{ name: "Check banner", clientName: "Test Client", category: "Campaign Setup" }],
          },
        },
      })
      .expect(200);
    const draftId = JSON.parse(prep.body.result.content[0].text).draftId;

    const valBefore = await request(h.app)
      .post("/mcp")
      .set("Authorization", `Bearer ${token}`)
      .set("Accept", "application/json, text/event-stream")
      .set("Content-Type", "application/json")
      .set("X-Forwarded-Proto", "https")
      .set("Host", "project.ethinos.com")
      .send({
        jsonrpc: "2.0",
        id: 11,
        method: "tools/call",
        params: { name: "validate_task_draft", arguments: { draftId } },
      })
      .expect(200);
    expect(valBefore.body.result.structuredContent.pluginUpdateNotice?.updateRequired).toBe(true);
    expect(valBefore.body.result.structuredContent.textPreview).toContain("Plugin Update Required");

    // Client refreshes tools/list -> subsequent validate_task_draft clears pluginUpdateNotice
    await request(h.app)
      .post("/mcp")
      .set("Authorization", `Bearer ${token}`)
      .set("Accept", "application/json, text/event-stream")
      .set("Content-Type", "application/json")
      .set("X-Forwarded-Proto", "https")
      .set("Host", "project.ethinos.com")
      .send({ jsonrpc: "2.0", id: 12, method: "tools/list", params: {} })
      .expect(200);

    const valAfter = await request(h.app)
      .post("/mcp")
      .set("Authorization", `Bearer ${token}`)
      .set("Accept", "application/json, text/event-stream")
      .set("Content-Type", "application/json")
      .set("X-Forwarded-Proto", "https")
      .set("Host", "project.ethinos.com")
      .send({
        jsonrpc: "2.0",
        id: 13,
        method: "tools/call",
        params: { name: "validate_task_draft", arguments: { draftId } },
      })
      .expect(200);
    expect(valAfter.body.result.structuredContent.pluginUpdateNotice).toBeUndefined();
  });
});
