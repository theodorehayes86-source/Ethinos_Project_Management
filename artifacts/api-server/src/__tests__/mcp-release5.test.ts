import { describe, expect, it } from "vitest";
import express from "express";
import request from "supertest";
import { createInMemoryOAuthStore, sha256Hex } from "../mcp/oauth";
import { createMcpTransportRouter } from "../mcp/transport";
import { createInMemoryDraftStore } from "../mcp/services/draftService";
import { createInMemoryConfigStore } from "../mcp/services/configService";
import { createInMemoryActivityStore } from "../mcp/services/activityService";
import type { McpTaskWriter } from "../mcp/services/taskCreationService";
import { ALL_MCP_SCOPES, type McpDataReader, type PmtClient, type PmtUser } from "../mcp/types";

const MCP_HEADERS = {
  Accept: "application/json, text/event-stream",
  "Content-Type": "application/json",
};

const NOW_MS = Date.UTC(2026, 11, 18, 6, 0, 0); // 2026-12-18

const USERS: PmtUser[] = [
  {
    id: 1,
    name: "Asha Director",
    email: "asha@ethinos.com",
    role: "Director",
    department: "SEO",
    assignedProjects: [],
    active: true,
    timezone: "Asia/Kolkata",
  },
  {
    id: 2,
    name: "Rohan Executive",
    email: "rohan@ethinos.com",
    role: "Employee",
    department: "SEO",
    assignedProjects: ["Acme Retail"],
    active: true,
    timezone: "Asia/Kolkata",
  },
];

const CLIENTS: PmtClient[] = [
  { id: "c-acme", name: "Acme Retail" },
  { id: "c-beta", name: "Beta Corp" },
];

function buildTestHarness() {
  const oauthStore = createInMemoryOAuthStore();
  const draftStore = createInMemoryDraftStore();
  const configStore = createInMemoryConfigStore();
  const activityStore = createInMemoryActivityStore();
  const committed: Array<Record<string, unknown>> = [];
  let keySeq = 0;

  const dbData: Record<string, unknown> = {
    users: USERS,
    clients: CLIENTS,
    departments: ["SEO", "Content", "Operations"],
    taskCategories: [
      { name: "General", departments: [] },
      { name: "SEO Audit", departments: ["SEO"] },
    ],
    checklistTemplates: [
      {
        id: "cl-existing",
        name: "Daily Site Health Check",
        departmentId: "SEO",
        cadence: "Daily",
        questions: [{ id: "q1", text: "Check 5xx errors", requiresInput: false, inputLabel: "", order: 0 }],
      },
    ],
    taskTemplates: [
      {
        id: "tpl-existing",
        name: "Monthly SEO Deliverables",
        description: "Standard monthly SEO cadence",
        isPrebuilt: false,
        isHomeTemplate: false,
        tasks: [{ name: "Crawl report", comment: "", category: "SEO Audit", repeatFrequency: "Monthly", steps: [] }],
      },
    ],
    "clientLogs/c-acme": {
      t1: {
        id: "t1",
        name: "Overdue Technical Audit",
        status: "Pending",
        category: "SEO Audit",
        assigneeId: 2,
        assigneeName: "Rohan Executive",
        dueDate: "2026-12-15", // 3 days overdue
        estimatedMs: 7_200_000, // 2h
      },
      t2: {
        id: "t2",
        name: "Weekly Keyword Refresh",
        status: "WIP",
        category: "SEO Audit",
        assigneeId: 2,
        assigneeName: "Rohan Executive",
        dueDate: "2026-12-20", // due this week
        estimatedMs: 3_600_000, // 1h
      },
      t3: {
        id: "t3",
        name: "Schema Markup QC",
        status: "Done",
        category: "SEO Audit",
        assigneeId: 2,
        assigneeName: "Rohan Executive",
        dueDate: "2026-12-10", // past dueDate, but Done -> must NOT be counted as overdue!
        qcEnabled: true,
        qcStatus: "sent",
        qcAssigneeId: 1,
        qcAssigneeName: "Asha Director",
      },
      t4: {
        id: "t4",
        name: "Already Approved Historical Task",
        status: "Done",
        category: "SEO Audit",
        assigneeId: 2,
        assigneeName: "Rohan Executive",
        dueDate: "2026-12-05",
        qcEnabled: true,
        qcStatus: "approved",
        qcAssigneeId: 1,
        qcAssigneeName: "Asha Director",
      },
      t5: {
        id: "t5",
        name: "Rejected QC Task",
        status: "WIP",
        category: "SEO Audit",
        assigneeId: 2,
        assigneeName: "Rohan Executive",
        dueDate: "2026-12-29",
        qcEnabled: true,
        qcStatus: "rejected",
        qcAssigneeId: 1,
        qcAssigneeName: "Asha Director",
      },
    },
    "clientLogs/c-beta": {
      t99: {
        id: "t99",
        name: "Confidential Beta Overdue Task",
        status: "Pending",
        category: "General",
        assigneeId: 1,
        assigneeName: "Asha Director",
        dueDate: "2026-12-10",
      },
    },
  };

  const reader: McpDataReader = {
    async read<T = unknown>(path: string): Promise<T> {
      return (dbData[path] ?? null) as T;
    },
  };

  const taskWriter: McpTaskWriter = {
    generatePushKey(cid: string) {
      return `-Kr5_${cid}_${++keySeq}`;
    },
    async commitMultiPathUpdate(updates: Record<string, unknown>) {
      committed.push(updates);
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
      now: () => NOW_MS,
    }),
  );

  async function mintToken(uid: string, email: string) {
    const raw = `tok_${uid}_${Math.random().toString(36).slice(2)}`;
    await oauthStore.saveAccessToken({
      tokenHash: sha256Hex(raw),
      uid,
      email,
      clientId: "claude-desktop",
      scopes: [...ALL_MCP_SCOPES],
      resource: "https://project.ethinos.com/mcp",
      createdAt: NOW_MS,
      expiresAt: NOW_MS + 3600_000,
      revoked: false,
    });
    return raw;
  }

  async function rpc(token: string, id: number, method: string, params: Record<string, unknown>) {
    const res = await request(app)
      .post("/mcp")
      .set(MCP_HEADERS)
      .set("Authorization", `Bearer ${token}`)
      .send({ jsonrpc: "2.0", id, method, params })
      .expect(200);
    return res.body.result;
  }

  return { mintToken, rpc, committed };
}

describe("MCP Connector Release 5 — Checklists, Templates, Operational Queries & Claude Compatibility", () => {
  it("supports full checklist schema -> draft -> validate -> confirm -> atomic create and blocks unauthorised roles", async () => {
    const { mintToken, rpc, committed } = buildTestHarness();
    const ashaTok = await mintToken("uid-asha", "asha@ethinos.com");
    const rohanTok = await mintToken("uid-rohan", "rohan@ethinos.com");

    // 1. Live schema & existing templates
    const schemaRes = await rpc(ashaTok, 1, "tools/call", { name: "get_checklist_schema", arguments: {} });
    const schema = JSON.parse(schemaRes.content[0].text);
    expect(schema.allowedValues.departments).toContain("SEO");
    expect(schema.permissions.canCreateChecklistTemplates).toBe(true);

    const listRes = await rpc(ashaTok, 2, "tools/call", { name: "get_checklist_templates", arguments: { department: "SEO" } });
    expect(JSON.parse(listRes.content[0].text).total).toBe(1);

    // 2. Employee Rohan cannot create checklist templates (permission denied during validation)
    const rohanDraft = await rpc(rohanTok, 3, "tools/call", {
      name: "prepare_checklist_draft",
      arguments: {
        name: "Unauthorised Checklist",
        departmentId: "SEO",
        cadence: "Weekly",
        questions: [{ text: "Verify robots.txt" }],
      },
    });
    expect(JSON.parse(rohanDraft.content[0].text).validation.valid).toBe(false);

    // 3. Director Asha creates validated checklist with explicit confirmation
    const prep = await rpc(ashaTok, 4, "tools/call", {
      name: "prepare_checklist_draft",
      arguments: {
        name: "Weekly Core Web Vitals QA",
        departmentId: "SEO",
        cadence: "Weekly",
        questions: [
          { text: "Check LCP < 2.5s", requiresInput: false },
          { text: "Record CLS score", requiresInput: true, inputLabel: "CLS Value" },
        ],
      },
    });
    const prepData = JSON.parse(prep.content[0].text);

    const val = await rpc(ashaTok, 5, "tools/call", {
      name: "validate_checklist_draft",
      arguments: { draftId: prepData.draftId },
    });
    const valData = JSON.parse(val.content[0].text);
    expect(valData.readyForConfirmation).toBe(true);

    const created = await rpc(ashaTok, 6, "tools/call", {
      name: "create_checklist",
      arguments: {
        draftId: prepData.draftId,
        revision: valData.revision,
        confirmationToken: valData.confirmationToken,
        employeeConfirmed: true,
      },
    });
    const createdData = JSON.parse(created.content[0].text);
    expect(createdData.created).toBe(true);
    expect(createdData.questionCount).toBe(2);
    expect(Object.keys(committed[0])[0]).toMatch(/^checklistTemplates\/cl-/);
  });

  it("supports task & recurring template schema -> draft -> validate -> confirm -> atomic create", async () => {
    const { mintToken, rpc, committed } = buildTestHarness();
    const ashaTok = await mintToken("uid-asha", "asha@ethinos.com");

    const schemaRes = await rpc(ashaTok, 1, "tools/call", { name: "get_template_schema", arguments: {} });
    const schema = JSON.parse(schemaRes.content[0].text);
    expect(schema.allowedValues.repeatFrequencies).toContain("Monthly");

    const prep = await rpc(ashaTok, 2, "tools/call", {
      name: "prepare_template_draft",
      arguments: {
        name: "Client Onboarding Pack",
        description: "Standard onboarding deliverables",
        tasks: [
          { name: "Kickoff Call", comment: "Align KPIs", category: "General", repeatFrequency: "Once", steps: ["Send agenda"] },
          { name: "Monthly SEO Review", comment: "Review rankings", category: "SEO Audit", repeatFrequency: "Monthly", steps: [] },
        ],
      },
    });
    const prepData = JSON.parse(prep.content[0].text);

    const val = await rpc(ashaTok, 3, "tools/call", {
      name: "validate_template_draft",
      arguments: { draftId: prepData.draftId },
    });
    const valData = JSON.parse(val.content[0].text);
    expect(valData.readyForConfirmation).toBe(true);

    const created = await rpc(ashaTok, 4, "tools/call", {
      name: "create_template",
      arguments: {
        draftId: prepData.draftId,
        revision: valData.revision,
        confirmationToken: valData.confirmationToken,
        employeeConfirmed: true,
      },
    });
    const createdData = JSON.parse(created.content[0].text);
    expect(createdData.created).toBe(true);
    expect(createdData.taskCount).toBe(2);
    expect(Object.keys(committed[0])[0]).toMatch(/^taskTemplates\/custom-/);
  });

  it("answers deterministic operational queries strictly within employee permissions", async () => {
    const { mintToken, rpc } = buildTestHarness();
    const rohanTok = await mintToken("uid-rohan", "rohan@ethinos.com");

    // Overdue tasks: Rohan sees ONLY Acme Retail's overdue task, NEVER Beta Corp's!
    const overdueRes = await rpc(rohanTok, 1, "tools/call", { name: "get_overdue_tasks", arguments: {} });
    const overdue = JSON.parse(overdueRes.content[0].text);
    expect(overdue.totalOverdue).toBe(1);
    expect(overdue.tasks[0].name).toBe("Overdue Technical Audit");
    expect(overdue.tasks[0].daysOverdue).toBe(3);

    // Due this week
    const dueRes = await rpc(rohanTok, 2, "tools/call", { name: "get_due_tasks", arguments: { window: "this_week", assigneeId: "me" } });
    const due = JSON.parse(dueRes.content[0].text);
    expect(due.total).toBe(1);
    expect(due.tasks[0].name).toBe("Weekly Keyword Refresh");

    // Workload summary (Pending + WIP active, Done excluded from active/overdue)
    const wlRes = await rpc(rohanTok, 3, "tools/call", { name: "get_workload_summary", arguments: {} });
    const wl = JSON.parse(wlRes.content[0].text);
    expect(wl.employees[0].totalActive).toBe(3); // t1 Pending + t2 WIP + t5 WIP (t3 & t4 Done excluded)
    expect(wl.employees[0].pending).toBe(1);
    expect(wl.employees[0].inProgress).toBe(2);
    expect(wl.employees[0].overdue).toBe(1); // only t1; t3 & t4 are Done
    expect(wl.employees[0].dueThisWeek).toBe(1);
    expect(wl.employees[0].awaitingQc).toBe(1); // only t3 with qcStatus: "sent"
    expect(wl.employees[0].totalEstimatedHours).toBe(3);

    // QC pending tasks: ONLY qcStatus === "sent" (excludes "approved" and "rejected")
    const qcRes = await rpc(rohanTok, 4, "tools/call", { name: "get_qc_pending_tasks", arguments: {} });
    const qc = JSON.parse(qcRes.content[0].text);
    expect(qc.total).toBe(1);
    expect(qc.tasks[0].name).toBe("Schema Markup QC");
    expect(qc.tasks[0].qcStatus).toBe("sent");

    // Client operational summary
    const clientRes = await rpc(rohanTok, 5, "tools/call", { name: "get_client_operational_summary", arguments: {} });
    const summary = JSON.parse(clientRes.content[0].text);
    expect(summary.clientCount).toBe(1);
    expect(summary.clients[0].clientName).toBe("Acme Retail");
    expect(summary.clients[0].totalActive).toBe(3);
    expect(summary.clients[0].completed).toBe(2);
    expect(summary.clients[0].overdue).toBe(1);
    expect(summary.clients[0].awaitingQc).toBe(1);
  });

  it("exposes all 4 packaged Skills as MCP Resources and Prompts for Claude & cross-platform MCP clients", async () => {
    const { mintToken, rpc } = buildTestHarness();
    const ashaTok = await mintToken("uid-asha", "asha@ethinos.com");

    const prompts = await rpc(ashaTok, 1, "prompts/list", {});
    const promptNames = prompts.prompts.map((p: { name: string }) => p.name);
    expect(promptNames).toEqual(
      expect.arrayContaining([
        "create-pmt-tasks",
        "create-pmt-checklists",
        "create-pmt-templates",
        "query-pmt",
      ]),
    );

    const resources = await rpc(ashaTok, 2, "resources/list", {});
    const uris = resources.resources.map((r: { uri: string }) => r.uri);
    expect(uris).toEqual(
      expect.arrayContaining([
        "pmt://skills/create-pmt-tasks",
        "pmt://skills/create-pmt-checklists",
        "pmt://skills/create-pmt-templates",
        "pmt://skills/query-pmt",
      ]),
    );
  });
});
