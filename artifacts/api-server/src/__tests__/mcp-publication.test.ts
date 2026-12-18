import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import express from "express";
import request from "supertest";
import { createInMemoryOAuthStore, createMcpOAuthRouter, sha256Hex } from "../mcp/oauth";
import { createMcpTransportRouter } from "../mcp/transport";
import { createMcpLegalRouter } from "../mcp/legal";
import {
  REVIEWER_SANDBOX_EMAIL,
  REVIEWER_SANDBOX_UID,
  createReviewerSandboxRuntime,
} from "../mcp/services/reviewerSandbox";
import {
  TASK_PREVIEW_MIME_TYPE,
  TASK_PREVIEW_RESOURCE_URI,
} from "../mcp/resources/taskPreview";
import { createInMemoryConfigStore } from "../mcp/services/configService";
import { createInMemoryActivityStore } from "../mcp/services/activityService";
import { ALL_MCP_SCOPES, type McpDataReader } from "../mcp/types";

const MCP_HEADERS = {
  Accept: "application/json, text/event-stream",
  "Content-Type": "application/json",
};

describe("MCP Connector Release 4 — Apps SDK Preview, Plugin Packaging & Synthetic Reviewer Sandbox", () => {
  it("serves public legal & support pages without authentication", async () => {
    const app = express();
    app.use(createMcpLegalRouter());

    for (const path of ["/legal/privacy", "/legal/terms", "/legal/support"]) {
      const res = await request(app).get(path).expect(200);
      expect(res.headers["content-type"]).toContain("text/html");
      expect(res.text).toContain("Ethinos Flow Pro");
    }
  });

  it("packages valid plugin/manifest.json with OpenAI submission metadata", () => {
    const manifestPath = resolve(process.cwd(), "../../plugin/manifest.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    expect(manifest.displayName).toBe("Ethinos Flow Pro");
    expect(manifest.mcp.transport).toBe("streamable-http");
    expect(manifest.mcp.endpointPath).toBe("/mcp");
    expect(manifest.mcp.auth.pkceRequired).toBe(true);
    expect(manifest.mcp.appsSdkResources[0].uri).toBe(TASK_PREVIEW_RESOURCE_URI);
    expect(manifest.mcp.appsSdkResources[0].mimeType).toBe(TASK_PREVIEW_MIME_TYPE);
    expect(manifest.legal.privacyPolicyUrl).toContain("/legal/privacy");
    expect(manifest.legal.termsOfServiceUrl).toContain("/legal/terms");
    expect(manifest.reviewerSandbox.isolated).toBe(true);
    expect(manifest.reviewerSandbox.liveFirebaseAccess).toBe(false);
    expect(manifest.publicationStatus).toBe("pending_external_review");
  });

  it("exposes the Apps SDK task preview resource and runs full reviewer sandbox flow with zero live data access", async () => {
    const now = () => Date.UTC(2026, 11, 18, 8, 0, 0);
    const oauthStore = createInMemoryOAuthStore();
    const reviewerSandbox = createReviewerSandboxRuntime();
    const configStore = createInMemoryConfigStore();
    const activityStore = createInMemoryActivityStore();

    // Live reader contains confidential production clients — reviewer MUST NEVER see them!
    let liveReaderTouched = false;
    const liveReader: McpDataReader = {
      async read() {
        liveReaderTouched = true;
        return [{ id: "live-secret", name: "Confidential Live Client" }] as never;
      },
    };

    const rawToken = "rev_sandbox_access_token_123";
    await oauthStore.saveAccessToken({
      tokenHash: sha256Hex(rawToken),
      uid: REVIEWER_SANDBOX_UID,
      email: REVIEWER_SANDBOX_EMAIL,
      clientId: "openai-reviewer-client",
      scopes: [...ALL_MCP_SCOPES],
      resource: "https://project.ethinos.com/mcp",
      createdAt: now(),
      expiresAt: now() + 3600_000,
      revoked: false,
    });

    const app = express();
    app.use(express.json());
    app.use(
      createMcpTransportRouter({
        store: oauthStore,
        reader: liveReader,
        configStore,
        activityStore,
        reviewerSandbox,
        expectedResource: "https://project.ethinos.com/mcp",
        now,
      }),
    );

    const callRpc = async (id: number, method: string, params: Record<string, unknown>) => {
      const res = await request(app)
        .post("/mcp")
        .set(MCP_HEADERS)
        .set("Authorization", `Bearer ${rawToken}`)
        .send({ jsonrpc: "2.0", id, method, params })
        .expect(200);
      return res.body.result;
    };

    // 1. Read Apps SDK preview HTML resource + verify widgetAccessible metadata on widget-called tools
    const resWidget = await callRpc(1, "resources/read", {
      uri: TASK_PREVIEW_RESOURCE_URI,
    });
    expect(resWidget.contents[0].mimeType).toBe(TASK_PREVIEW_MIME_TYPE);
    expect(resWidget.contents[0].text).toContain("Create Selected Tasks");
    expect(resWidget.contents[0].text).toContain("window.openai.callTool");
    expect(resWidget.contents[0].text).toContain("state.dirty = true");

    const listedTools = await callRpc(10, "tools/list", {});
    for (const toolName of ["update_task_draft", "validate_task_draft", "cancel_task_draft", "create_tasks"]) {
      const found = listedTools.tools.find((t: { name: string }) => t.name === toolName);
      expect(found?._meta?.["openai/widgetAccessible"]).toBe(true);
    }

    // 2. Reviewer sees ONLY synthetic clients, NEVER live Firebase clients
    const clientsRes = await callRpc(2, "tools/call", {
      name: "search_clients",
      arguments: {},
    });
    const clientsData = JSON.parse(clientsRes.content[0].text);
    expect(clientsData.clients.map((c: { name: string }) => c.name)).toContain("Northstar Outdoor Gear");
    expect(clientsData.clients.map((c: { name: string }) => c.name)).not.toContain("Confidential Live Client");
    expect(liveReaderTouched).toBe(false);

    // 3. Prepare + validate task draft -> returns structuredContent options + duplicate warning + textPreview
    const prep = await callRpc(3, "tools/call", {
      name: "prepare_task_draft",
      arguments: {
        sourceType: "email",
        tasks: [
          {
            clientName: "Northstar Outdoor Gear",
            name: "Q1 Campaign Performance Report",
            comment: "Compile synthetic Q1 channel metrics for Northstar Outdoor Gear",
            category: "Analytics Report",
            assigneeName: "Arjun Rao",
            dueDate: "2026-12-23",
          },
        ],
      },
    });
    const prepData = JSON.parse(prep.content[0].text);

    const val = await callRpc(4, "tools/call", {
      name: "validate_task_draft",
      arguments: { draftId: prepData.draftId },
    });
    expect(val.structuredContent.readyForConfirmation).toBe(true);
    expect(val.structuredContent.options.clients.some((c: { name: string }) => c.name === "Northstar Outdoor Gear")).toBe(true);
    expect(val.structuredContent.validation.duplicateWarnings.length).toBeGreaterThan(0);
    expect(val.structuredContent.textPreview).toContain("Ethinos Flow Pro Task Preview");

    // 4. Confirm & create in isolated synthetic store -> visible via search_tasks, live reader still untouched!
    const created = await callRpc(5, "tools/call", {
      name: "create_tasks",
      arguments: {
        draftId: prepData.draftId,
        revision: val.structuredContent.revision,
        confirmationToken: val.structuredContent.confirmationToken,
        employeeConfirmed: true,
        idempotencyKey: "rev-test-1",
      },
    });
    const createdData = JSON.parse(created.content[0].text);
    expect(createdData.created).toBe(true);
    expect(createdData.createdTasks[0].id).toMatch(/^-Ksyn_syn-northstar_/);
    expect(liveReaderTouched).toBe(false);
    // Live activityStore must also remain untouched by synthetic reviewer traffic
    expect(await activityStore.list()).toHaveLength(0);
    expect((await reviewerSandbox.activityStore.list()).length).toBeGreaterThan(0);
  });

  it("authenticates reviewer.sandbox@ethinos.com end-to-end via OAuth 2.1 PKCE with a random Firebase UID and zero live Firebase access", async () => {
    const now = () => Date.UTC(2026, 11, 18, 9, 0, 0);
    const oauthStore = createInMemoryOAuthStore();
    const reviewerSandbox = createReviewerSandboxRuntime();
    const configStore = createInMemoryConfigStore();
    const activityStore = createInMemoryActivityStore();

    let liveFindStaffCalled = false;
    let liveReaderCalled = false;
    const liveReader: McpDataReader = {
      async read() {
        liveReaderCalled = true;
        return [] as never;
      },
    };

    const app = express();
    app.use(express.json());
    app.use(
      createMcpOAuthRouter({
        store: oauthStore,
        now,
        verifyFirebaseIdToken: async () => ({
          // Non-matching standard Firebase Auth UID — must still isolate strictly to reviewerSandbox!
          uid: "fb-random-reviewer-uid-999",
          email: REVIEWER_SANDBOX_EMAIL,
        }),
        findActiveStaffByEmail: async () => {
          liveFindStaffCalled = true;
          return null;
        },
      }),
    );
    app.use(
      createMcpTransportRouter({
        store: oauthStore,
        reader: liveReader,
        configStore,
        activityStore,
        reviewerSandbox,
        expectedResource: "https://project.ethinos.com/mcp",
        now,
      }),
    );

    // 1. Register client
    const reg = await request(app)
      .post("/oauth/register")
      .send({ client_name: "OpenAI Reviewer", redirect_uris: ["https://chatgpt.com/connector_platform_oauth_redirect"] })
      .expect(201);

    // 2. Approve OAuth with PKCE S256
    const verifier = "reviewer_pkce_verifier_string_with_sufficient_entropy_123456";
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const approve = await request(app)
      .post("/oauth/authorize/approve")
      .set("Authorization", "Bearer fake-firebase-id-token")
      .send({
        client_id: reg.body.client_id,
        redirect_uri: "https://chatgpt.com/connector_platform_oauth_redirect",
        code_challenge: challenge,
        code_challenge_method: "S256",
        scope: "pmt:profile:read pmt:clients:read",
        resource: "https://project.ethinos.com/mcp",
      })
      .expect(200);

    // 3. Exchange auth code for access token
    const tok = await request(app)
      .post("/oauth/token")
      .send({
        grant_type: "authorization_code",
        code: approve.body.code,
        code_verifier: verifier,
        redirect_uri: "https://chatgpt.com/connector_platform_oauth_redirect",
        client_id: reg.body.client_id,
        resource: "https://project.ethinos.com/mcp",
      })
      .expect(200);

    // 4. Call MCP get_current_user & search_clients -> isolated synthetic data, zero live Firebase reads
    const me = await request(app)
      .post("/mcp")
      .set(MCP_HEADERS)
      .set("Authorization", `Bearer ${tok.body.access_token}`)
      .send({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_current_user", arguments: {} } })
      .expect(200);
    const meData = JSON.parse(me.body.result.content[0].text);
    expect(meData.email).toBe(REVIEWER_SANDBOX_EMAIL);
    expect(liveFindStaffCalled).toBe(false);
    expect(liveReaderCalled).toBe(false);
  });
});
