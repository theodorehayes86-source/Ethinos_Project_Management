import { describe, expect, it } from "vitest";
import express from "express";
import request from "supertest";
import {
  createInMemoryOAuthStore,
  createMcpOAuthRouter,
  sha256Base64Url,
} from "../mcp/oauth";
import { createMcpTransportRouter } from "../mcp/transport";
import { PmtTaskInputSchema } from "../mcp/schemas/taskSchema";
import type { McpDataReader, PmtClient, PmtUser } from "../mcp/types";

const STAFF_USERS: PmtUser[] = [
  {
    id: 1,
    name: "Asha Admin",
    email: "asha@ethinos.com",
    role: "Super Admin",
    department: "Operations",
    assignedProjects: [],
    active: true,
  },
  {
    id: 2,
    name: "Rohan Executive",
    email: "rohan@ethinos.com",
    role: "Employee",
    department: "SEO",
    assignedProjects: ["Acme Retail"],
    active: true,
  },
  {
    id: 3,
    name: "Priya Manager",
    email: "priya@ethinos.com",
    role: "Manager",
    department: "SEO",
    assignedProjects: ["Acme Retail", "Beta Health"],
    active: true,
  },
  {
    id: 4,
    name: "Inactive User",
    email: "former@ethinos.com",
    role: "Employee",
    department: "SEO",
    assignedProjects: ["Acme Retail"],
    active: false,
  },
];

const CLIENTS: PmtClient[] = [
  { id: "c-acme", name: "Acme Retail", entityName: "Acme Corp" },
  { id: "c-beta", name: "Beta Health", entityName: "Beta Diagnostics" },
  { id: "c-archived", name: "Old Client", archived: true },
];

const FIXTURE_DB: Record<string, unknown> = {
  users: STAFF_USERS,
  clients: CLIENTS,
  departments: ["SEO", "Paid Media", "Operations"],
  taskCategories: [
    { name: "General", departments: [] },
    { name: "SEO Audit", departments: ["SEO"] },
    { name: "Media Buying", departments: ["Paid Media"] },
  ],
  "clientPortalUsers/uid-portal": { email: "client@acme.com", role: "client" },
  "clientLogs/c-acme": {
    "t-1": {
      id: "t-1",
      name: "Monthly SEO Audit",
      comment: "Run crawl report",
      category: "SEO Audit",
      status: "Pending",
      assigneeId: 2,
      assigneeName: "Rohan Executive",
      creatorId: 3,
      date: "18th Dec 2026",
      dueDate: "22nd Dec 2026",
      departments: ["SEO"],
    },
    "t-2": {
      id: "t-2",
      name: "Paid Search Bid Review",
      comment: "Internal paid media task",
      category: "Media Buying",
      status: "WIP",
      assigneeId: 3,
      assigneeName: "Priya Manager",
      creatorId: 3,
      date: "18th Dec 2026",
      dueDate: "25th Dec 2026",
      departments: ["Paid Media"],
    },
    "t-3": {
      id: "t-3",
      name: "Archived Task",
      comment: "Old",
      category: "General",
      status: "Done",
      assigneeId: 2,
      archived: true,
    },
  },
  "clientLogs/c-beta": {
    "t-beta-1": {
      id: "t-beta-1",
      name: "Beta Confidential Plan",
      comment: "Not visible to Rohan",
      category: "General",
      status: "Pending",
      assigneeId: 3,
      departments: ["SEO"],
    },
  },
  "clientLogs/__personal__": {
    "t-p-1": {
      id: "t-p-1",
      name: "Rohan Personal Note",
      comment: "Private",
      category: "General",
      status: "Pending",
      assigneeId: 2,
      creatorId: 2,
    },
    "t-p-2": {
      id: "t-p-2",
      name: "Priya Personal Note",
      comment: "Private",
      category: "General",
      status: "Pending",
      assigneeId: 3,
      creatorId: 3,
    },
  },
  "clientLogs/__ethinos__": {},
};

function createTestHarness(opts?: { now?: () => number; maxRequestsPerMinute?: number }) {
  const store = createInMemoryOAuthStore();
  let currentNow = 1_800_000_000_000;
  const now = opts?.now ?? (() => currentNow);

  const reader: McpDataReader = {
    async read<T = unknown>(path: string): Promise<T> {
      return (FIXTURE_DB[path] ?? null) as T;
    },
  };

  const tokenDirectory: Record<string, { uid: string; email: string }> = {
    "fb-asha": { uid: "uid-asha", email: "asha@ethinos.com" },
    "fb-rohan": { uid: "uid-rohan", email: "rohan@ethinos.com" },
    "fb-portal": { uid: "uid-portal", email: "client@acme.com" },
    "fb-inactive": { uid: "uid-former", email: "former@ethinos.com" },
  };

  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.use(
    createMcpOAuthRouter({
      store,
      now,
      verifyFirebaseIdToken: async (tok) => {
        const found = tokenDirectory[tok];
        if (!found) throw new Error("invalid firebase token");
        return found;
      },
      findActiveStaffByEmail: async (email, uid) => {
        if (FIXTURE_DB[`clientPortalUsers/${uid}`]) return null;
        return (
          STAFF_USERS.find(
            (u) => u.email.toLowerCase() === email.toLowerCase() && u.active !== false,
          ) ?? null
        );
      },
    }),
  );
  app.use(
    createMcpTransportRouter({
      store,
      reader,
      expectedResource: "https://project.ethinos.com/mcp",
      now,
      maxRequestsPerMinute: opts?.maxRequestsPerMinute ?? 60,
    }),
  );

  async function issueOAuthTokens(
    firebaseToken: string,
    scope = "pmt:profile:read pmt:clients:read pmt:users:read pmt:tasks:read",
    resource = "https://project.ethinos.com/mcp",
  ) {
    const reg = await request(app)
      .post("/oauth/register")
      .send({ client_name: "ChatGPT Test", redirect_uris: ["https://chatgpt.com/connector_platform_oauth_redirect"] })
      .expect(201);
    const clientId = reg.body.client_id as string;
    const codeVerifier = "a".repeat(64);
    const codeChallenge = sha256Base64Url(codeVerifier);

    const approve = await request(app)
      .post("/oauth/authorize/approve")
      .set("Authorization", `Bearer ${firebaseToken}`)
      .send({
        client_id: clientId,
        redirect_uri: "https://chatgpt.com/connector_platform_oauth_redirect",
        code_challenge: codeChallenge,
        code_challenge_method: "S256",
        scope,
        state: "xyz123",
        resource,
      })
      .expect(200);

    const tok = await request(app)
      .post("/oauth/token")
      .send({
        grant_type: "authorization_code",
        code: approve.body.code,
        code_verifier: codeVerifier,
        redirect_uri: "https://chatgpt.com/connector_platform_oauth_redirect",
        client_id: clientId,
      })
      .expect(200);

    return {
      clientId,
      accessToken: tok.body.access_token as string,
      refreshToken: tok.body.refresh_token as string,
      code: approve.body.code as string,
      codeVerifier,
    };
  }

  function mcpCall(accessToken: string, payload: Record<string, unknown>) {
    return request(app)
      .post("/mcp")
      .set("Authorization", `Bearer ${accessToken}`)
      .set("Accept", "application/json, text/event-stream")
      .set("Content-Type", "application/json")
      .send(payload);
  }

  return {
    app,
    store,
    advanceTime: (ms: number) => {
      currentNow += ms;
    },
    issueOAuthTokens,
    mcpCall,
  };
}

describe("MCP Connector Release 1 — OAuth 2.1, Schema, Permissions & Read-Only Tools", () => {
  it("serves RFC 9728 and RFC 8414 OAuth 2.1 discovery metadata", async () => {
    const { app } = createTestHarness();
    const pr = await request(app).get("/.well-known/oauth-protected-resource").expect(200);
    expect(pr.body.bearer_methods_supported).toEqual(["header"]);
    expect(pr.body.scopes_supported).toContain("pmt:tasks:read");
    expect(pr.body.scopes_supported).toContain("pmt:tasks:create");

    const asMeta = await request(app).get("/.well-known/oauth-authorization-server").expect(200);
    expect(asMeta.body.code_challenge_methods_supported).toEqual(["S256"]);
    expect(asMeta.body.grant_types_supported).toEqual(["authorization_code", "refresh_token"]);
    expect(asMeta.body.token_endpoint).toContain("/oauth/token");
  });

  it("enforces PKCE S256, single-use auth codes, and rejects external/inactive accounts", async () => {
    const { app } = createTestHarness();
    await request(app)
      .post("/oauth/register")
      .send({ redirect_uris: ["http://evil.example.com/cb"] })
      .expect(400);

    const reg = await request(app)
      .post("/oauth/register")
      .send({ client_name: "ChatGPT", redirect_uris: ["https://chatgpt.com/cb"] })
      .expect(201);
    const clientId = reg.body.client_id as string;
    const verifier = "v".repeat(50);
    const challenge = sha256Base64Url(verifier);

    // Consent screen renders cleanly
    const consent = await request(app)
      .get("/oauth/authorize")
      .query({
        response_type: "code",
        client_id: clientId,
        redirect_uri: "https://chatgpt.com/cb",
        code_challenge: challenge,
        code_challenge_method: "S256",
        scope: "pmt:profile:read",
      })
      .expect(200);
    expect(consent.text).toContain("Authorize ChatGPT");

    // Reject external portal user and inactive staff
    await request(app)
      .post("/oauth/authorize/approve")
      .set("Authorization", "Bearer fb-portal")
      .send({
        client_id: clientId,
        redirect_uri: "https://chatgpt.com/cb",
        code_challenge: challenge,
        code_challenge_method: "S256",
      })
      .expect(403);

    await request(app)
      .post("/oauth/authorize/approve")
      .set("Authorization", "Bearer fb-inactive")
      .send({
        client_id: clientId,
        redirect_uri: "https://chatgpt.com/cb",
        code_challenge: challenge,
        code_challenge_method: "S256",
      })
      .expect(403);

    // Approve for active employee
    const approve = await request(app)
      .post("/oauth/authorize/approve")
      .set("Authorization", "Bearer fb-rohan")
      .send({
        client_id: clientId,
        redirect_uri: "https://chatgpt.com/cb",
        code_challenge: challenge,
        code_challenge_method: "S256",
        scope: "pmt:profile:read",
      })
      .expect(200);

    // Wrong verifier fails
    await request(app)
      .post("/oauth/token")
      .send({
        grant_type: "authorization_code",
        code: approve.body.code,
        code_verifier: "wrong".repeat(12),
        redirect_uri: "https://chatgpt.com/cb",
        client_id: clientId,
      })
      .expect(400);

    // Correct verifier succeeds once
    await request(app)
      .post("/oauth/token")
      .send({
        grant_type: "authorization_code",
        code: approve.body.code,
        code_verifier: verifier,
        redirect_uri: "https://chatgpt.com/cb",
        client_id: clientId,
      })
      .expect(200);

    // Replay of auth code is rejected
    await request(app)
      .post("/oauth/token")
      .send({
        grant_type: "authorization_code",
        code: approve.body.code,
        code_verifier: verifier,
        redirect_uri: "https://chatgpt.com/cb",
        client_id: clientId,
      })
      .expect(400);
  });

  it("enforces token expiry, revocation, refresh rotation, audience checks, and disconnection", async () => {
    const { app, advanceTime, issueOAuthTokens, mcpCall } = createTestHarness();

    // Missing token returns 401 + WWW-Authenticate metadata header
    const unauth = await request(app).post("/mcp").send({ jsonrpc: "2.0", id: 1, method: "initialize" }).expect(401);
    expect(unauth.headers["www-authenticate"]).toContain("/.well-known/oauth-protected-resource");

    // Audience mismatch returns 403
    const wrongAud = await issueOAuthTokens("fb-rohan", "pmt:profile:read", "https://other.example.com/mcp");
    const audRes = await mcpCall(wrongAud.accessToken, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "1.0" } },
    });
    expect(audRes.status).toBe(403);
    expect(audRes.body.error).toBe("invalid_audience");

    // Refresh token rotation revokes old access token
    const issued = await issueOAuthTokens("fb-rohan");
    const refreshed = await request(app)
      .post("/oauth/token")
      .send({
        grant_type: "refresh_token",
        refresh_token: issued.refreshToken,
        client_id: issued.clientId,
      })
      .expect(200);
    expect(refreshed.body.access_token).not.toBe(issued.accessToken);

    const oldTokRes = await mcpCall(issued.accessToken, { jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect(oldTokRes.status).toBe(401);

    // Employee can list and disconnect all active connections
    const listRes = await request(app)
      .get("/api/mcp/connections")
      .set("Authorization", "Bearer fb-rohan")
      .expect(200);
    expect(listRes.body.connections.length).toBeGreaterThanOrEqual(1);

    await request(app)
      .delete("/api/mcp/connections")
      .set("Authorization", "Bearer fb-rohan")
      .expect(200);

    const postDisconnect = await mcpCall(refreshed.body.access_token, {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
    });
    expect(postDisconnect.status).toBe(401);

    // Expired access token rejected
    const fresh = await issueOAuthTokens("fb-asha");
    advanceTime(61 * 60 * 1000);
    const expiredRes = await mcpCall(fresh.accessToken, { jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect(expiredRes.status).toBe(401);
  });

  it("initializes MCP server with instructions, lists all 7 read-only tools, and exposes Skill resource & prompt", async () => {
    const { issueOAuthTokens, mcpCall } = createTestHarness();
    const { accessToken } = await issueOAuthTokens("fb-asha");

    const init = await mcpCall(accessToken, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "vitest-mcp", version: "1.0.0" },
      },
    }).expect(200);

    expect(init.body.result.serverInfo.name).toBe("ethinos-flow-pro");
    expect(init.body.result.instructions).toContain("get_task_schema");

    const tools = await mcpCall(accessToken, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
      params: {},
    }).expect(200);

    const toolNames = (tools.body.result.tools as Array<{ name: string; annotations?: { readOnlyHint?: boolean } }>).map(
      (t) => t.name,
    );
    expect(toolNames).toEqual(
      expect.arrayContaining([
        "get_current_user",
        "search_clients",
        "search_users",
        "get_departments",
        "get_task_categories",
        "get_task_schema",
        "search_tasks",
      ]),
    );
    const readOnlySet = new Set([
      "get_current_user",
      "search_clients",
      "search_users",
      "get_departments",
      "get_task_categories",
      "get_task_schema",
      "search_tasks",
    ]);
    for (const tool of tools.body.result.tools as Array<{ name: string; annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean } }>) {
      if (readOnlySet.has(tool.name)) {
        expect(tool.annotations?.readOnlyHint).toBe(true);
      }
      expect(tool.annotations?.destructiveHint).toBe(false);
    }

    const skillRes = await mcpCall(accessToken, {
      jsonrpc: "2.0",
      id: 3,
      method: "resources/read",
      params: { uri: "pmt://skills/create-pmt-tasks" },
    }).expect(200);
    expect(skillRes.body.result.contents[0].text).toContain("name: create-pmt-tasks");
  });

  it("enforces strict per-employee client, department, user, and task permission isolation", async () => {
    const { issueOAuthTokens, mcpCall } = createTestHarness();
    const rohan = await issueOAuthTokens("fb-rohan");

    // 1. get_current_user
    const me = await mcpCall(rohan.accessToken, {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "get_current_user", arguments: {} },
    }).expect(200);
    const meData = JSON.parse(me.body.result.content[0].text);
    expect(meData.email).toBe("rohan@ethinos.com");
    expect(meData.permissions.canAssignOthers).toBe(false);

    // 2. search_clients — Rohan sees ONLY Acme Retail + synthetic workspaces, NEVER Beta Health or archived
    const clients = await mcpCall(rohan.accessToken, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "search_clients", arguments: {} },
    }).expect(200);
    const clientIds = (JSON.parse(clients.body.result.content[0].text).clients as Array<{ id: string }>).map(
      (c) => c.id,
    );
    expect(clientIds).toEqual(["__personal__", "__ethinos__", "c-acme"]);
    expect(clientIds).not.toContain("c-beta");
    expect(clientIds).not.toContain("c-archived");

    // 3. search_users — Employee role only sees self
    const users = await mcpCall(rohan.accessToken, {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "search_users", arguments: { clientId: "c-acme" } },
    }).expect(200);
    const userIds = (JSON.parse(users.body.result.content[0].text).users as Array<{ id: number }>).map((u) => u.id);
    expect(userIds).toEqual([2]);

    // 4. get_task_categories — filters to universal + SEO (excludes Paid Media)
    const cats = await mcpCall(rohan.accessToken, {
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "get_task_categories", arguments: {} },
    }).expect(200);
    const catNames = (JSON.parse(cats.body.result.content[0].text).categories as Array<{ name: string }>).map(
      (c) => c.name,
    );
    expect(catNames).toEqual(["General", "SEO Audit"]);

    // 5. get_task_schema — enforces __ethinos__ rules & rejects unauthorized client
    const ethinosSchema = await mcpCall(rohan.accessToken, {
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "get_task_schema", arguments: { clientId: "__ethinos__" } },
    }).expect(200);
    const schemaData = JSON.parse(ethinosSchema.body.result.content[0].text);
    expect(schemaData.defaults.billable).toBe(false);
    expect(schemaData.allowedValues.visibilities).toEqual(["internal"]);
    expect(schemaData.permissions.canAssignOthers).toBe(false);

    // 6. search_tasks — excludes Beta Health, excludes Paid Media task t-2, excludes archived t-3, excludes Priya's personal task
    const tasks = await mcpCall(rohan.accessToken, {
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: { name: "search_tasks", arguments: {} },
    }).expect(200);
    const taskIds = (JSON.parse(tasks.body.result.content[0].text).tasks as Array<{ id: string }>).map((t) => t.id);
    expect(taskIds.sort()).toEqual(["t-1", "t-p-1"]);
  });

  it("enforces OAuth scopes and per-employee rate limits", async () => {
    const { issueOAuthTokens, mcpCall } = createTestHarness({ maxRequestsPerMinute: 2 });
    const limited = await issueOAuthTokens("fb-rohan", "pmt:profile:read");

    // Calling search_clients without pmt:clients:read fails inside tool handler
    const denied = await mcpCall(limited.accessToken, {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "search_clients", arguments: {} },
    }).expect(200);
    expect(denied.body.result.isError).toBe(true);
    expect(denied.body.result.content[0].text).toContain("pmt:clients:read");

    // Second request allowed, third hits 429 rate_limited
    await mcpCall(limited.accessToken, { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }).expect(200);
    const throttled = await mcpCall(limited.accessToken, {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/list",
      params: {},
    });
    expect(throttled.status).toBe(429);
    expect(throttled.body.error).toBe("rate_limited");
  });

  it("validates authoritative PMT task schema constraints accurately", () => {
    expect(
      PmtTaskInputSchema.safeParse({
        clientId: "c-acme",
        name: "Publish Q4 SEO Audit",
        comment: "Compile crawl errors and share recommendations",
        category: "SEO Audit",
        assigneeId: 2,
        date: "2026-12-18",
        dueDate: "2026-12-22",
      }).success,
    ).toBe(true);

    // Rejects client visibility on __personal__
    expect(
      PmtTaskInputSchema.safeParse({
        clientId: "__personal__",
        name: "Private note",
        comment: "Details",
        category: "General",
        assigneeId: 2,
        visibility: "client",
      }).success,
    ).toBe(false);

    // Rejects reminderOffsets without dueDate
    expect(
      PmtTaskInputSchema.safeParse({
        clientId: "c-acme",
        name: "Send report",
        comment: "Details",
        category: "General",
        assigneeId: 2,
        reminderOffsets: ["-1"],
      }).success,
    ).toBe(false);

    // Rejects repeatEnd before start date
    expect(
      PmtTaskInputSchema.safeParse({
        clientId: "c-acme",
        name: "Weekly sync",
        comment: "Details",
        category: "General",
        assigneeId: 2,
        date: "2026-12-20",
        repeatFrequency: "Weekly",
        repeatEnd: "2026-12-18",
      }).success,
    ).toBe(false);
  });
});
