import { describe, expect, it } from "vitest";
import express from "express";
import request from "supertest";
import { createInMemoryOAuthStore, sha256Hex } from "../mcp/oauth";
import { createMcpTransportRouter } from "../mcp/transport";
import { createInMemoryDraftStore } from "../mcp/services/draftService";
import { createInMemoryConfigStore } from "../mcp/services/configService";
import { createInMemoryActivityStore } from "../mcp/services/activityService";
import type { McpTaskWriter } from "../mcp/services/taskCreationService";
import {
  TASK_PREVIEW_MIME_TYPE,
  TASK_PREVIEW_RESOURCE_URI,
} from "../mcp/resources/taskPreview";
import { ALL_MCP_SCOPES, type McpDataReader } from "../mcp/types";

const MCP_HEADERS = {
  Accept: "application/json, text/event-stream",
  "Content-Type": "application/json",
};

function createTestClientHarness(initialNowMs = Date.UTC(2026, 11, 21, 10, 0, 0)) {
  let currentNow = initialNowMs;
  const now = () => currentNow;
  const advanceMs = (ms: number) => {
    currentNow += ms;
  };

  const oauthStore = createInMemoryOAuthStore();
  const draftStore = createInMemoryDraftStore();
  const configStore = createInMemoryConfigStore();
  const activityStore = createInMemoryActivityStore();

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
        id: "u-mgr",
        name: "Priya Manager",
        email: "priya@ethinos.com",
        role: "Manager",
        department: "Growth",
        assignedProjects: ["Test Client"],
      },
      {
        id: "u-exec",
        name: "Rohan Executive",
        email: "rohan@ethinos.com",
        role: "Executive",
        department: "Growth",
        assignedProjects: ["Test Client"],
      },
      {
        id: "u-other",
        name: "Other Director",
        email: "director@ethinos.com",
        role: "Director",
        department: "SEO",
        assignedProjects: ["Other Client"],
      },
    ],
    clients: [
      { id: "c-test-client", name: "Test Client" },
      { id: "c-other-client", name: "Other Client" },
    ],
    departments: ["Growth", "SEO", "Content"],
    taskCategories: [
      { name: "Campaign Setup", departments: [] },
      { name: "Reporting & Analysis", departments: [] },
      { name: "Strategy & Planning", departments: [] },
    ],
    clientLogs: {
      "c-test-client": {},
      "c-other-client": {},
    },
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

  let pushSeq = 0;
  const committedUpdates: Array<Record<string, unknown>> = [];
  const taskWriter: McpTaskWriter = {
    generatePushKey(clientId: string) {
      pushSeq += 1;
      return `-Ktest_${clientId}_${pushSeq}`;
    },
    async commitMultiPathUpdate(updates: Record<string, unknown>) {
      committedUpdates.push(updates);
      for (const [fullPath, value] of Object.entries(updates)) {
        const [, clientId, key] = fullPath.split("/");
        const logs = db.clientLogs as Record<string, Record<string, unknown>>;
        if (!logs[clientId]) logs[clientId] = {};
        logs[clientId][key] = value;
      }
    },
  };

  const app = express();
  app.use(express.json());
  app.use(
    createMcpTransportRouter({
      store: oauthStore,
      reader,
      draftStore,
      taskWriter,
      configStore,
      activityStore,
      expectedResource: "https://project.ethinos.com/mcp",
      now,
    }),
  );

  async function mintToken(uid: string, email: string): Promise<string> {
    const raw = `tok_${uid}_${Math.random().toString(36).slice(2)}`;
    await oauthStore.saveAccessToken({
      tokenHash: sha256Hex(raw),
      uid,
      email,
      clientId: "chatgpt-staging",
      scopes: [...ALL_MCP_SCOPES],
      resource: "https://project.ethinos.com/mcp",
      createdAt: now(),
      expiresAt: now() + 3600_000,
      revoked: false,
    });
    return raw;
  }

  let rpcId = 1;
  async function callRpc(token: string, method: string, params: Record<string, unknown>) {
    const res = await request(app)
      .post("/mcp")
      .set(MCP_HEADERS)
      .set("X-Forwarded-Proto", "https")
      .set("Host", "project.ethinos.com")
      .set("Authorization", `Bearer ${token}`)
      .send({ jsonrpc: "2.0", id: rpcId++, method, params })
      .expect(200);
    return res.body;
  }

  async function callTool(token: string, name: string, args: Record<string, unknown>) {
    const body = await callRpc(token, "tools/call", { name, arguments: args });
    return body.result;
  }

  return {
    app,
    db,
    draftStore,
    committedUpdates,
    now,
    advanceMs,
    mintToken,
    callRpc,
    callTool,
  };
}

describe("MCP Apps Widget & Test Client End-to-End Acceptance Suite", () => {
  it("verifies raw MCP wire format, resource registration, CSP, outputSchema, and token redaction", async () => {
    const h = createTestClientHarness();
    const token = await h.mintToken("fb-mgr", "priya@ethinos.com");

    // 1. Verify tools/list exposes outputSchema + _meta.ui.resourceUri + legacy openai/outputTemplate
    const listBody = await h.callRpc(token, "tools/list", {});
    const valTool = listBody.result.tools.find((t: { name: string }) => t.name === "validate_task_draft");
    expect(valTool).toBeDefined();
    expect(valTool.outputSchema).toBeDefined();
    expect(valTool._meta.ui.resourceUri).toBe(TASK_PREVIEW_RESOURCE_URI);
    expect(valTool._meta["openai/outputTemplate"]).toBe(TASK_PREVIEW_RESOURCE_URI);

    for (const name of ["update_task_draft", "cancel_task_draft", "create_tasks"]) {
      const tool = listBody.result.tools.find((t: { name: string }) => t.name === name);
      expect(tool?.outputSchema).toBeDefined();
      expect(tool?._meta?.ui?.visibility).toContain("app");
      expect(tool?._meta?.["openai/widgetAccessible"]).toBe(true);
    }

    // 2. Verify resources/read returns text/html;profile=mcp-app, minimal CSP, and dual bridge
    const resBody = await h.callRpc(token, "resources/read", { uri: TASK_PREVIEW_RESOURCE_URI });
    const content = resBody.result.contents[0];
    expect(content.mimeType).toBe("text/html;profile=mcp-app");
    expect(content.mimeType).toBe(TASK_PREVIEW_MIME_TYPE);
    expect(content._meta.ui.prefersBorder).toBe(true);
    expect(content._meta.ui.csp).toEqual({
      connectDomains: [],
      resourceDomains: [],
      frameDomains: [],
    });
    expect(content._meta.ui.domain).toBeUndefined();
    expect(content.text).toContain("ui/initialize");
    expect(content.text).toContain("ui/notifications/tool-result");
    expect(content.text).toContain("window.openai.callTool");

    // 3. Verify validate_task_draft wire format has valid non-empty content[0].text, structuredContent, and never leaks token into textPreview
    const prep = await h.callTool(token, "prepare_task_draft", {
      sourceType: "email",
      tasks: [
        {
          clientName: "Test Client",
          name: "Wire Format Check",
          comment: "Verify raw MCP response shape",
          category: "Campaign Setup",
          assigneeName: "Priya Manager",
          dueDate: "2026-12-26",
        },
      ],
    });
    const prepData = JSON.parse(prep.content[0].text);
    const val = await h.callTool(token, "validate_task_draft", { draftId: prepData.draftId });

    expect(val.isError).not.toBe(true);
    expect(typeof val.content[0].text).toBe("string");
    expect(() => JSON.parse(val.content[0].text)).not.toThrow();
    expect(val.structuredContent.readyForConfirmation).toBe(true);
    expect(val.structuredContent.confirmationToken).toBeTruthy();
    expect(val.structuredContent.textPreview).not.toContain(val.structuredContent.confirmationToken);
    expect(val.structuredContent.textPreview).toContain('Reply **"Confirm"**');
  });

  it("Scenario 1 & 12: Single task creation + database verification + token invalidation", async () => {
    const h = createTestClientHarness();
    const token = await h.mintToken("fb-mgr", "priya@ethinos.com");

    const prep = await h.callTool(token, "prepare_task_draft", {
      sourceType: "instruction",
      tasks: [
        {
          clientName: "Test Client",
          name: "Single Launch Audit",
          comment: "Audit tracking pixels for Test Client",
          category: "Campaign Setup",
          assigneeName: "Rohan Executive",
          dueDate: "2026-12-24",
        },
      ],
    });
    const draftId = JSON.parse(prep.content[0].text).draftId;

    const val = await h.callTool(token, "validate_task_draft", { draftId });
    expect(val.structuredContent.readyForConfirmation).toBe(true);

    const created = await h.callTool(token, "create_tasks", {
      draftId,
      revision: val.structuredContent.revision,
      confirmationToken: val.structuredContent.confirmationToken,
      employeeConfirmed: true,
      idempotencyKey: `${draftId}:rev:1`,
    });

    expect(created.structuredContent.created).toBe(true);
    expect(created.structuredContent.createdTasks).toHaveLength(1);
    const task = created.structuredContent.createdTasks[0];
    expect(task.name).toBe("Single Launch Audit");
    expect(task.clientName).toBe("Test Client");
    expect(task.assigneeName).toBe("Rohan Executive");
    expect(task.taskUrl).toBe(`https://project.ethinos.com/?clientId=c-test-client&taskId=${encodeURIComponent(task.id)}`);

    // Database verification
    const storedLogs = (h.db.clientLogs as Record<string, Record<string, Record<string, unknown>>>)["c-test-client"];
    expect(storedLogs[task.id]).toBeDefined();
    expect(storedLogs[task.id].name).toBe("Single Launch Audit");
    expect(storedLogs[task.id].createdVia).toBe("mcp");

    // Confirmation token invalidated after submission
    const persistedDraft = await h.draftStore.getDraft("fb-mgr", draftId);
    expect(persistedDraft?.status).toBe("created");
    expect(persistedDraft?.confirmation).toBeNull();
  });

  it("Scenario 2, 3 & 4: Multiple task creation, editing before submission, and removing a task from a batch", async () => {
    const h = createTestClientHarness();
    const token = await h.mintToken("fb-mgr", "priya@ethinos.com");

    const prep = await h.callTool(token, "prepare_task_draft", {
      sourceType: "transcript",
      tasks: [
        {
          tempId: "t1",
          clientName: "Test Client",
          name: "Batch Task One",
          comment: "First deliverable",
          category: "Campaign Setup",
          assigneeName: "Priya Manager",
          dueDate: "2026-12-25",
        },
        {
          tempId: "t2",
          clientName: "Test Client",
          name: "Batch Task Two",
          comment: "Second deliverable",
          category: "Reporting & Analysis",
          assigneeName: "Rohan Executive",
          dueDate: "2026-12-26",
        },
        {
          tempId: "t3",
          clientName: "Test Client",
          name: "Batch Task Three (Remove Me)",
          comment: "Should be removed before creation",
          category: "Strategy & Planning",
          assigneeName: "Priya Manager",
          dueDate: "2026-12-27",
        },
      ],
    });
    const draftId = JSON.parse(prep.content[0].text).draftId;

    const val1 = await h.callTool(token, "validate_task_draft", { draftId });
    expect(val1.structuredContent.revision).toBe(1);
    const oldToken = val1.structuredContent.confirmationToken;

    // Edit t1 and remove t3
    const upd = await h.callTool(token, "update_task_draft", {
      draftId,
      taskUpdates: [{ tempId: "t1", name: "Batch Task One (Edited)", dueDate: "2026-12-28" }],
      removeTempIds: ["t3"],
    });
    expect(upd.structuredContent.revision).toBe(2);
    expect(upd.structuredContent.confirmationInvalidated).toBe(true);

    // Old confirmation token from revision 1 MUST be rejected
    const staleAttempt = await h.callTool(token, "create_tasks", {
      draftId,
      revision: 1,
      confirmationToken: oldToken,
      employeeConfirmed: true,
    });
    expect(staleAttempt.isError).toBe(true);

    // Revalidate revision 2 and create remaining 2 tasks
    const val2 = await h.callTool(token, "validate_task_draft", { draftId });
    expect(val2.structuredContent.revision).toBe(2);
    expect(val2.structuredContent.validation.resolvedTasks).toHaveLength(2);

    const created = await h.callTool(token, "create_tasks", {
      draftId,
      revision: 2,
      confirmationToken: val2.structuredContent.confirmationToken,
      employeeConfirmed: true,
    });
    expect(created.structuredContent.createdTasks).toHaveLength(2);
    expect(created.structuredContent.createdTasks.map((t: { name: string }) => t.name)).toEqual([
      "Batch Task One (Edited)",
      "Batch Task Two",
    ]);
  });

  it("Scenario 5 & 6: Missing required fields and invalid assignee or client", async () => {
    const h = createTestClientHarness();
    const token = await h.mintToken("fb-mgr", "priya@ethinos.com");

    const prep = await h.callTool(token, "prepare_task_draft", {
      tasks: [
        {
          tempId: "bad-1",
          clientName: "Nonexistent Client",
          name: "Broken Task",
          assigneeName: "Ghost Person",
        },
      ],
    });
    const draftId = JSON.parse(prep.content[0].text).draftId;
    const val = await h.callTool(token, "validate_task_draft", { draftId });

    expect(val.structuredContent.readyForConfirmation).toBe(false);
    expect(val.structuredContent.confirmationToken).toBeNull();
    const missingFields = val.structuredContent.validation.missingFields.map((i: { field: string }) => i.field);
    const invalidFields = val.structuredContent.validation.invalidFields.map((i: { field: string }) => i.field);
    expect(missingFields).toContain("comment");
    expect(missingFields).toContain("category");
    expect(invalidFields).toContain("clientId");
    expect(invalidFields).toContain("assigneeId");
  });

  it("Scenario 7: Duplicate submission prevented via server-side idempotency", async () => {
    const h = createTestClientHarness();
    const token = await h.mintToken("fb-mgr", "priya@ethinos.com");

    const prep = await h.callTool(token, "prepare_task_draft", {
      tasks: [
        {
          clientName: "Test Client",
          name: "Idempotent Task",
          comment: "Ensure double click creates only once",
          category: "Campaign Setup",
          assigneeName: "Priya Manager",
          dueDate: "2026-12-26",
        },
      ],
    });
    const draftId = JSON.parse(prep.content[0].text).draftId;
    const val = await h.callTool(token, "validate_task_draft", { draftId });
    const args = {
      draftId,
      revision: val.structuredContent.revision,
      confirmationToken: val.structuredContent.confirmationToken,
      employeeConfirmed: true,
      idempotencyKey: "double-click-key-1",
    };

    const first = await h.callTool(token, "create_tasks", args);
    const second = await h.callTool(token, "create_tasks", args);

    expect(first.structuredContent.idempotentReplay).toBe(false);
    expect(second.structuredContent.idempotentReplay).toBe(true);
    expect(second.structuredContent.createdTasks).toEqual(first.structuredContent.createdTasks);
    expect(h.committedUpdates).toHaveLength(1);
  });

  it("Scenario 8: Expired confirmation token is rejected", async () => {
    const h = createTestClientHarness();
    const token = await h.mintToken("fb-mgr", "priya@ethinos.com");

    const prep = await h.callTool(token, "prepare_task_draft", {
      tasks: [
        {
          clientName: "Test Client",
          name: "Expiring Token Task",
          comment: "Token expires after 15 minutes",
          category: "Campaign Setup",
          assigneeName: "Priya Manager",
          dueDate: "2026-12-26",
        },
      ],
    });
    const draftId = JSON.parse(prep.content[0].text).draftId;
    const val = await h.callTool(token, "validate_task_draft", { draftId });

    // Advance 20 minutes past 15-minute token TTL
    h.advanceMs(20 * 60 * 1000);

    const res = await h.callTool(token, "create_tasks", {
      draftId,
      revision: val.structuredContent.revision,
      confirmationToken: val.structuredContent.confirmationToken,
      employeeConfirmed: true,
    });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain("expired");
  });

  it("Scenario 9: Cancelled draft rejects further validation or creation", async () => {
    const h = createTestClientHarness();
    const token = await h.mintToken("fb-mgr", "priya@ethinos.com");

    const prep = await h.callTool(token, "prepare_task_draft", {
      tasks: [
        {
          clientName: "Test Client",
          name: "Cancel Me Task",
          comment: "Should not be created",
          category: "Campaign Setup",
          assigneeName: "Priya Manager",
          dueDate: "2026-12-26",
        },
      ],
    });
    const draftId = JSON.parse(prep.content[0].text).draftId;
    const val = await h.callTool(token, "validate_task_draft", { draftId });

    const cancelled = await h.callTool(token, "cancel_task_draft", { draftId });
    expect(cancelled.structuredContent.cancelled).toBe(true);

    const createAfterCancel = await h.callTool(token, "create_tasks", {
      draftId,
      revision: val.structuredContent.revision,
      confirmationToken: val.structuredContent.confirmationToken,
      employeeConfirmed: true,
    });
    expect(createAfterCancel.isError).toBe(true);
    expect(h.committedUpdates).toHaveLength(0);
  });

  it("Scenario 10: Unauthorized employee access (non-Super Admin unassigned client + cross-user draft isolation)", async () => {
    const h = createTestClientHarness();
    const directorToken = await h.mintToken("fb-dir", "director@ethinos.com");
    const mgrToken = await h.mintToken("fb-mgr", "priya@ethinos.com");

    // Director is assigned only to Other Client, NOT Test Client -> must be blocked from updating Test Client
    const dirPrep = await h.callTool(directorToken, "prepare_task_draft", {
      tasks: [
        {
          clientName: "Test Client",
          name: "Unauthorized Client Write",
          comment: "Should be blocked",
          category: "Campaign Setup",
          assigneeName: "Other Director",
          dueDate: "2026-12-26",
        },
      ],
    });
    const dirDraftId = JSON.parse(dirPrep.content[0].text).draftId;
    const dirVal = await h.callTool(directorToken, "validate_task_draft", { draftId: dirDraftId });
    expect(dirVal.structuredContent.readyForConfirmation).toBe(false);
    expect(dirVal.structuredContent.validation.invalidFields[0].field).toBe("clientId");

    // Manager creates a draft; Director cannot read, validate, or create from Manager's draft
    const mgrPrep = await h.callTool(mgrToken, "prepare_task_draft", {
      tasks: [
        {
          clientName: "Test Client",
          name: "Priya Private Draft",
          comment: "Owned by Priya",
          category: "Campaign Setup",
          assigneeName: "Priya Manager",
          dueDate: "2026-12-26",
        },
      ],
    });
    const mgrDraftId = JSON.parse(mgrPrep.content[0].text).draftId;
    const crossUserAttempt = await h.callTool(directorToken, "validate_task_draft", { draftId: mgrDraftId });
    expect(crossUserAttempt.isError).toBe(true);
  });

  it("Scenario 11: Conversational fallback completes creation cleanly without any widget interaction", async () => {
    const h = createTestClientHarness();
    const token = await h.mintToken("fb-sa", "theo@ethinos.com");

    // Super Admin can create on Test Client even with empty assignedProjects
    const prep = await h.callTool(token, "prepare_task_draft", {
      tasks: [
        {
          clientName: "Test Client",
          name: "Conversational Fallback Task",
          comment: "Confirmed in plain text chat without widget",
          category: "Reporting & Analysis",
          assigneeName: "Priya Manager",
          dueDate: "2026-12-29",
        },
      ],
    });
    const draftId = JSON.parse(prep.content[0].text).draftId;
    const val = await h.callTool(token, "validate_task_draft", { draftId });

    // Confirm conversational fallback text is present and safe
    expect(val.structuredContent.textPreview).toContain("Conversational Fallback Task");
    expect(val.structuredContent.textPreview).toContain('Reply **"Confirm"**');
    expect(val.structuredContent.textPreview).not.toContain(val.structuredContent.confirmationToken);
    expect(val.structuredContent.previewInstructions).toContain("NEVER display or repeat confirmationToken");

    // Model invokes create_tasks after user replies "Confirm"
    const created = await h.callTool(token, "create_tasks", {
      draftId,
      revision: val.structuredContent.revision,
      confirmationToken: val.structuredContent.confirmationToken,
      employeeConfirmed: true,
    });
    expect(created.structuredContent.created).toBe(true);
    expect(created.structuredContent.createdTasks[0].name).toBe("Conversational Fallback Task");
  });

  it("Standardisation 1 & 4: Simple prompt automatically opens interactive preview with defaulted assignee, today start date, blank due date for BOTH Super Admin and standard employee", async () => {
    const h = createTestClientHarness();
    const superAdminToken = await h.mintToken("fb-sa", "theo@ethinos.com");
    const employeeToken = await h.mintToken("fb-exec", "rohan@ethinos.com");

    // Verify server instructions & tool descriptions enforce automatic interactive preview as default
    const toolsRes = await h.callRpc(employeeToken, "tools/list", {});
    const validateTool = toolsRes.result.tools.find((t: { name: string }) => t.name === "validate_task_draft");
    const prepareTool = toolsRes.result.tools.find((t: { name: string }) => t.name === "prepare_task_draft");
    expect(validateTool.description).toContain("REQUIRED default step");
    expect(validateTool._meta?.ui?.resourceUri).toBe("ui://widget/ethinos-task-preview.html");
    expect(prepareTool.description).toContain("validate_task_draft");

    // Test simple prompt: "Create a task for Test Client to review campaign performance"
    for (const actor of [
      { label: "Super Admin", token: superAdminToken, expectedAssigneeId: "u-sa", expectedAssigneeName: "Theo SuperAdmin" },
      { label: "Standard Employee", token: employeeToken, expectedAssigneeId: "u-exec", expectedAssigneeName: "Rohan Executive" },
    ]) {
      const prep = await h.callTool(actor.token, "prepare_task_draft", {
        sourceType: "instruction",
        tasks: [
          {
            clientName: "Test Client",
            name: "Review campaign performance",
            comment: "Review campaign performance metrics for Test Client.",
            category: "Reporting & Analysis",
          },
        ],
      });
      const prepJson = JSON.parse(prep.content[0].text);
      expect(prepJson.validation.valid).toBe(true);
      expect(prepJson.nextStep).toContain("IMMEDIATELY call validate_task_draft");

      const val = await h.callTool(actor.token, "validate_task_draft", { draftId: prepJson.draftId });
      expect(val.isError).toBeUndefined();
      expect(val.structuredContent.readyForConfirmation).toBe(true);
      expect(val.structuredContent.options.timezone).toBe("Asia/Kolkata");
      expect(val.structuredContent.options.todayIso).toBe("2026-12-21");

      const resolved = val.structuredContent.validation.resolvedTasks[0];
      // Assignee defaults to authenticated employee for both Super Admin and standard employee
      expect(resolved.assigneeId).toBe(actor.expectedAssigneeId);
      expect(resolved.assigneeName).toBe(actor.expectedAssigneeName);
      // Start date defaults to today in employee's timezone; due date stays blank
      expect(resolved.date).toBe("21st Dec 2026");
      expect(resolved.dueDate).toBeNull();

      // Confirm and persist cleanly
      const created = await h.callTool(actor.token, "create_tasks", {
        draftId: prepJson.draftId,
        revision: val.structuredContent.revision,
        confirmationToken: val.structuredContent.confirmationToken,
        employeeConfirmed: true,
      });
      expect(created.structuredContent.created).toBe(true);
      expect(created.structuredContent.createdTasks).toHaveLength(1);
      expect(created.structuredContent.createdTasks[0].assigneeName).toBe(actor.expectedAssigneeName);
    }
  });

  it("Standardisation 2: Calendar date selectors in widget HTML + backend date validation (dueDate >= date, repeatEnd >= date, clearing optional dates, zero timezone shift)", async () => {
    const h = createTestClientHarness();
    const token = await h.mintToken("fb-mgr", "priya@ethinos.com");

    // 1. Inspect widget HTML for calendar selectors, DD MMM YYYY display, Clear buttons, min constraints, and valid JS syntax
    const res = await h.callRpc(token, "resources/read", { uri: "ui://widget/ethinos-task-preview.html" });
    const html: string = res.result.contents[0].text;
    expect(html).toContain("type='date'");
    expect(html).toContain("isoToDisplayDate");
    expect(html).toContain("pmtDateToIso");
    expect(html).toContain("clear-date-btn");
    expect(html).toContain("Recurrence End Date");
    expect(html).toContain("color-scheme: light dark");
    expect(html).toContain("@media (max-width: 520px)");

    // Ensure the embedded <script> parses cleanly as valid JavaScript
    const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
    expect(scriptMatch).not.toBeNull();
    expect(() => new Function(scriptMatch![1])).not.toThrow();

    // 2. Reject dueDate earlier than start date
    const prep = await h.callTool(token, "prepare_task_draft", {
      sourceType: "instruction",
      tasks: [
        {
          tempId: "t-date",
          clientName: "Test Client",
          name: "Date Validation Task",
          comment: "Verify start, due, and recurrence end dates.",
          category: "Campaign Setup",
          date: "2026-12-25",
          dueDate: "2026-12-22",
          repeatFrequency: "Weekly",
          repeatEnd: "2026-12-20",
        },
      ],
    });
    const draftId = JSON.parse(prep.content[0].text).draftId;
    const badVal = await h.callTool(token, "validate_task_draft", { draftId });
    expect(badVal.structuredContent.readyForConfirmation).toBe(false);
    const invalidFields = badVal.structuredContent.validation.invalidFields as Array<{ field: string; message: string }>;
    expect(invalidFields.some((i) => i.field === "dueDate" && i.message.includes("earlier than the task start date"))).toBe(true);
    expect(invalidFields.some((i) => i.field === "repeatEnd" && i.message.includes("earlier than the task start date"))).toBe(true);

    // 3. Fix dates (same-day due date allowed, valid recurrence end date) -> valid with zero timezone shift
    await h.callTool(token, "update_task_draft", {
      draftId,
      taskUpdates: [
        {
          tempId: "t-date",
          date: "2026-12-25",
          dueDate: "2026-12-25",
          repeatFrequency: "Weekly",
          repeatEnd: "2027-01-15",
        },
      ],
    });
    const okVal = await h.callTool(token, "validate_task_draft", { draftId });
    expect(okVal.structuredContent.readyForConfirmation).toBe(true);
    expect(okVal.structuredContent.validation.resolvedTasks[0].date).toBe("25th Dec 2026");
    expect(okVal.structuredContent.validation.resolvedTasks[0].dueDate).toBe("25th Dec 2026");
    expect(okVal.structuredContent.validation.resolvedTasks[0].repeatEnd).toBe("15th Jan 2027");
    expect(okVal.structuredContent.textPreview).toContain("25 Dec 2026");

    // 4. Clear optional dueDate and repeatEnd back to null -> valid
    await h.callTool(token, "update_task_draft", {
      draftId,
      taskUpdates: [
        {
          tempId: "t-date",
          dueDate: null,
          repeatEnd: null,
        },
      ],
    });
    const clearedVal = await h.callTool(token, "validate_task_draft", { draftId });
    expect(clearedVal.structuredContent.readyForConfirmation).toBe(true);
    expect(clearedVal.structuredContent.validation.resolvedTasks[0].dueDate).toBeNull();
    expect(clearedVal.structuredContent.validation.resolvedTasks[0].repeatEnd).toBeNull();
  });

  it("Standardisation 3: Bulk task editing applies shared fields while keeping individual tasks independently editable and invalidating confirmation", async () => {
    const h = createTestClientHarness();
    const token = await h.mintToken("fb-mgr", "priya@ethinos.com");

    // Confirm widget HTML contains bulk-edit panel with all 9 shared fields
    const res = await h.callRpc(token, "resources/read", { uri: "ui://widget/ethinos-task-preview.html" });
    const html: string = res.result.contents[0].text;
    expect(html).toContain("bulk-edit-panel");
    expect(html).toContain("btn-bulk-apply");
    for (const bulkField of [
      "data-bulk='clientId'",
      "data-bulk='assigneeId'",
      "data-bulk='date'",
      "data-bulk='dueDate'",
      "data-bulk='department'",
      "data-bulk='category'",
      "data-bulk='billable'",
      "data-bulk='qcEnabled'",
      "data-bulk='repeatFrequency'",
    ]) {
      expect(html).toContain(bulkField);
    }

    // Prepare 2 tasks and validate (rev 1)
    const prep = await h.callTool(token, "prepare_task_draft", {
      sourceType: "transcript",
      tasks: [
        {
          tempId: "b1",
          clientName: "Test Client",
          name: "Bulk Task 1",
          comment: "First campaign deliverable",
          category: "Campaign Setup",
        },
        {
          tempId: "b2",
          clientName: "Test Client",
          name: "Bulk Task 2",
          comment: "Second campaign deliverable",
          category: "Campaign Setup",
        },
      ],
    });
    const draftId = JSON.parse(prep.content[0].text).draftId;
    const val1 = await h.callTool(token, "validate_task_draft", { draftId });
    expect(val1.structuredContent.readyForConfirmation).toBe(true);
    const oldToken = val1.structuredContent.confirmationToken;

    // Apply shared bulk fields across both tasks AND explicit bulk taskUpdates (as the widget's Apply to Selected does),
    // with an independent override on b2 for dueDate and billable
    await h.callTool(token, "update_task_draft", {
      draftId,
      sharedFields: {
        clientId: "c-test-client",
        assigneeId: "u-exec",
        date: "2026-12-22",
        dueDate: "2026-12-28",
        department: "SEO",
        billable: false,
        qcEnabled: true,
        repeatFrequency: "Weekly",
        repeatEnd: "2027-01-31",
      },
      taskUpdates: [
        {
          tempId: "b1",
          category: "Reporting & Analysis",
        },
        {
          tempId: "b2",
          category: "Reporting & Analysis",
          dueDate: "2026-12-30",
          billable: true,
        },
      ],
    });

    // Stale confirmation token from rev 1 MUST be rejected
    const staleCreate = await h.callTool(token, "create_tasks", {
      draftId,
      revision: 1,
      confirmationToken: oldToken,
      employeeConfirmed: true,
    });
    expect(staleCreate.isError).toBe(true);

    // Revalidate rev 2 and verify shared fields + independent b2 override
    const val2 = await h.callTool(token, "validate_task_draft", { draftId });
    expect(val2.structuredContent.readyForConfirmation).toBe(true);
    const t1 = val2.structuredContent.validation.resolvedTasks.find((t: { tempId: string }) => t.tempId === "b1");
    const t2 = val2.structuredContent.validation.resolvedTasks.find((t: { tempId: string }) => t.tempId === "b2");

    expect(t1.assigneeId).toBe("u-exec");
    expect(t1.date).toBe("22nd Dec 2026");
    expect(t1.dueDate).toBe("28th Dec 2026");
    expect(t1.departments).toEqual(["SEO"]);
    expect(t1.category).toBe("Reporting & Analysis");
    expect(t1.billable).toBe(false);
    expect(t1.qcEnabled).toBe(true);
    expect(t1.repeatFrequency).toBe("Weekly");
    expect(t1.repeatEnd).toBe("31st Jan 2027");

    // b2 inherits shared fields but keeps its independent overrides
    expect(t2.assigneeId).toBe("u-exec");
    expect(t2.dueDate).toBe("30th Dec 2026");
    expect(t2.billable).toBe(true);
    expect(t2.qcEnabled).toBe(true);
  });

  it("Standardisation 4: Standard employee permissions restrict clients/assignees/departments and return clear unauthorised errors without exposing Super Admin privileges", async () => {
    const h = createTestClientHarness();
    const employeeToken = await h.mintToken("fb-exec", "rohan@ethinos.com");
    const superAdminToken = await h.mintToken("fb-sa", "theo@ethinos.com");

    // 1. Standard employee attempts unassigned client ("Other Client") and assigning to another staff member ("Priya Manager")
    const badPrep = await h.callTool(employeeToken, "prepare_task_draft", {
      sourceType: "instruction",
      tasks: [
        {
          tempId: "u1",
          clientId: "c-other-client",
          name: "Unauthorised Client Task",
          comment: "Attempt on unassigned client",
          category: "Campaign Setup",
          assigneeId: "u-mgr",
        },
      ],
    });
    const badDraftId = JSON.parse(badPrep.content[0].text).draftId;
    const badVal = await h.callTool(employeeToken, "validate_task_draft", { draftId: badDraftId });
    expect(badVal.structuredContent.readyForConfirmation).toBe(false);

    // Clear unauthorised error messages
    const invalidFields = badVal.structuredContent.validation.invalidFields as Array<{ field: string; message: string }>;
    expect(invalidFields.some((i) => i.field === "clientId" && i.message.includes("not authorised"))).toBe(true);
    expect(
      invalidFields.some((i) => i.field === "assigneeId" && i.message.includes("do not have permission to assign tasks to other employees")),
    ).toBe(true);

    // Dropdown options for standard employee NEVER expose unassigned clients, other assignees, or other departments
    const empOpts = badVal.structuredContent.options;
    expect(empOpts.clients.map((c: { id: string }) => c.id)).not.toContain("c-other-client");
    expect(empOpts.clients.map((c: { id: string }) => c.id)).toContain("c-test-client");
    expect(empOpts.users).toEqual([{ id: "u-exec", name: "Rohan Executive" }]);
    expect(empOpts.departments).toEqual(["Growth"]);

    // 2. Super Admin retains full cross-client/cross-department/assignable access
    const saPrep = await h.callTool(superAdminToken, "prepare_task_draft", {
      sourceType: "instruction",
      tasks: [
        {
          clientId: "c-other-client",
          name: "Super Admin Cross-Client Task",
          comment: "Permitted for Super Admin",
          category: "Campaign Setup",
          assigneeId: "u-other",
        },
      ],
    });
    const saDraftId = JSON.parse(saPrep.content[0].text).draftId;
    const saVal = await h.callTool(superAdminToken, "validate_task_draft", { draftId: saDraftId });
    expect(saVal.structuredContent.readyForConfirmation).toBe(true);
    expect(saVal.structuredContent.options.clients.map((c: { id: string }) => c.id)).toContain("c-other-client");
    expect(saVal.structuredContent.options.departments).toEqual(["Growth", "SEO", "Content"]);
  });

  it("Live QC Reviewers: Shows available client QC reviewers when QC is selected and reflects live PMT user changes without reconnect or refresh", async () => {
    const h = createTestClientHarness();
    const employeeToken = await h.mintToken("fb-exec", "rohan@ethinos.com");

    // 1. Confirm widget HTML contains QC Reviewer selectors for both individual tasks and bulk edit, and parses cleanly
    const res = await h.callRpc(employeeToken, "resources/read", { uri: "ui://widget/ethinos-task-preview.html" });
    const html: string = res.result.contents[0].text;
    expect(html).toContain("data-field='qcAssigneeId'");
    expect(html).toContain("data-bulk='qcAssigneeId'");
    expect(html).toContain("getQcReviewers");
    const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
    expect(scriptMatch).not.toBeNull();
    expect(() => new Function(scriptMatch![1])).not.toThrow();

    // 2. Initial validate_task_draft shows Priya Manager (management role assigned to Test Client),
    //    not Rohan Executive (non-management) and not Other Director (not assigned to Test Client)
    const prep = await h.callTool(employeeToken, "prepare_task_draft", {
      sourceType: "instruction",
      tasks: [
        {
          tempId: "qc1",
          clientName: "Test Client",
          name: "QC Review Task",
          comment: "Deliverable requiring Quality Check.",
          category: "Campaign Setup",
          qcEnabled: true,
        },
      ],
    });
    const draftId = JSON.parse(prep.content[0].text).draftId;
    const val1 = await h.callTool(employeeToken, "validate_task_draft", { draftId });
    const initialReviewers = val1.structuredContent.options.qcReviewersByClient["c-test-client"] as Array<{ id: string; name: string }>;
    expect(initialReviewers.map((r) => r.id)).toEqual(["u-mgr"]);

    // 3. Simulate an admin adding a new QC reviewer for Test Client directly in PMT (Firebase) — NO reconnect or refresh
    (h.db.users as Array<Record<string, unknown>>).push({
      id: "u-qc-new",
      name: "Meera SnrManager",
      email: "meera@ethinos.com",
      role: "Snr Manager",
      department: "Growth",
      assignedProjects: ["Test Client"],
    });

    // 4. Same OAuth token immediately sees the newly added QC reviewer live and can assign & create the task
    await h.callTool(employeeToken, "update_task_draft", {
      draftId,
      taskUpdates: [{ tempId: "qc1", qcEnabled: true, qcAssigneeId: "u-qc-new" }],
    });
    const val2 = await h.callTool(employeeToken, "validate_task_draft", { draftId });
    expect(val2.structuredContent.readyForConfirmation).toBe(true);
    const liveReviewers = val2.structuredContent.options.qcReviewersByClient["c-test-client"] as Array<{ id: string; name: string }>;
    expect(liveReviewers.map((r) => r.id)).toEqual(["u-mgr", "u-qc-new"]);
    expect(val2.structuredContent.validation.resolvedTasks[0].qcAssigneeName).toBe("Meera SnrManager");
    expect(val2.structuredContent.textPreview).toContain("QC: Required (Meera SnrManager)");

    const created = await h.callTool(employeeToken, "create_tasks", {
      draftId,
      revision: val2.structuredContent.revision,
      confirmationToken: val2.structuredContent.confirmationToken,
      employeeConfirmed: true,
    });
    expect(created.structuredContent.created).toBe(true);
    const taskId = created.structuredContent.createdTasks[0].id;
    const stored = (h.db.clientLogs as Record<string, Record<string, Record<string, unknown>>>)["c-test-client"][taskId];
    expect(stored.qcEnabled).toBe(true);
    expect(stored.qcAssigneeId).toBe("u-qc-new");
    expect(stored.qcAssigneeName).toBe("Meera SnrManager");
  });
});
