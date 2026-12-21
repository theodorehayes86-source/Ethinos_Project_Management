import { describe, expect, it } from "vitest";
import express from "express";
import request from "supertest";
import { createInMemoryOAuthStore, sha256Hex } from "../mcp/oauth";
import { createMcpTransportRouter } from "../mcp/transport";
import { createInMemoryDraftStore } from "../mcp/services/draftService";
import { createInMemoryTaskEditStore } from "../mcp/services/taskEditService";
import { createInMemoryConfigStore } from "../mcp/services/configService";
import { createInMemoryActivityStore } from "../mcp/services/activityService";
import type { McpTaskWriter } from "../mcp/services/taskCreationService";
import { ALL_MCP_SCOPES, type McpDataReader } from "../mcp/types";

function createEditHarness() {
  let currentNow = new Date("2026-12-21T06:00:00.000Z").getTime();
  const now = () => currentNow;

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
        id: "u-other-mgr",
        name: "Neha Manager",
        email: "neha@ethinos.com",
        role: "Manager",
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
      __personal__: {
        "p-rohan-1": {
          id: "p-rohan-1",
          taskKey: "p-rohan-1",
          name: "Rohan Personal Notes",
          comment: "Organise Q4 notes",
          date: "21st Dec 2026",
          dueDate: "24th Dec 2026",
          status: "Pending",
          assigneeId: "u-exec",
          assigneeName: "Rohan Executive",
          creatorId: "u-exec",
          creatorName: "Rohan Executive",
          category: "Reporting & Analysis",
          departments: ["Growth"],
          billable: true,
          qcEnabled: false,
          qcAssigneeId: null,
          qcAssigneeName: null,
          repeatFrequency: "Once",
          repeatEnd: null,
          timerState: "idle",
          elapsedMs: 4200,
          result: "Initial draft",
          updatedAt: 1000,
        },
        "p-priya-1": {
          id: "p-priya-1",
          taskKey: "p-priya-1",
          name: "Priya Confidential Personal Task",
          comment: "Private manager salary review notes",
          date: "21st Dec 2026",
          dueDate: "25th Dec 2026",
          status: "Pending",
          assigneeId: "u-mgr",
          assigneeName: "Priya Manager",
          creatorId: "u-mgr",
          creatorName: "Priya Manager",
          category: "Strategy & Planning",
          departments: ["Growth"],
          billable: false,
          qcEnabled: false,
          repeatFrequency: "Once",
          repeatEnd: null,
          updatedAt: 1000,
        },
      },
      "c-test-client": {
        "tc-1": {
          id: "tc-1",
          taskKey: "tc-1",
          name: "Test Client Campaign Review",
          comment: "Review weekly ROAS",
          date: "21st Dec 2026",
          dueDate: "23rd Dec 2026",
          status: "Pending",
          assigneeId: "u-exec",
          assigneeName: "Rohan Executive",
          creatorId: "u-mgr",
          creatorName: "Priya Manager",
          category: "Reporting & Analysis",
          departments: ["Growth"],
          billable: true,
          qcEnabled: false,
          qcAssigneeId: null,
          qcAssigneeName: null,
          repeatFrequency: "Once",
          repeatEnd: null,
          timerState: "idle",
          elapsedMs: 9000,
          updatedAt: 1000,
        },
        "tc-2": {
          id: "tc-2",
          taskKey: "tc-2",
          name: "Test Client Creative Brief",
          comment: "Draft social creative brief",
          date: "21st Dec 2026",
          dueDate: "24th Dec 2026",
          status: "WIP",
          assigneeId: "u-exec",
          assigneeName: "Rohan Executive",
          creatorId: "u-mgr",
          creatorName: "Priya Manager",
          category: "Campaign Setup",
          departments: ["Growth"],
          billable: true,
          qcEnabled: false,
          repeatFrequency: "Once",
          repeatEnd: null,
          updatedAt: 1000,
        },
      },
      "c-other-client": {
        "oc-1": {
          id: "oc-1",
          taskKey: "oc-1",
          name: "Other Client Secret Launch",
          comment: "Confidential launch plan",
          date: "21st Dec 2026",
          dueDate: "28th Dec 2026",
          status: "Pending",
          assigneeId: "u-other-mgr",
          assigneeName: "Neha Manager",
          creatorId: "u-other-mgr",
          creatorName: "Neha Manager",
          category: "Campaign Setup",
          departments: ["SEO"],
          billable: true,
          qcEnabled: false,
          repeatFrequency: "Once",
          repeatEnd: null,
          updatedAt: 1000,
        },
      },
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

  const committedUpdates: Array<Record<string, unknown>> = [];
  const taskWriter: McpTaskWriter = {
    generatePushKey(clientId: string) {
      return `-Push_${clientId}`;
    },
    async commitMultiPathUpdate(updates: Record<string, unknown>) {
      committedUpdates.push(structuredClone(updates));
      for (const [path, val] of Object.entries(updates)) {
        const parts = path.split("/").filter(Boolean);
        let cursor = db as Record<string, unknown>;
        for (let i = 0; i < parts.length - 1; i++) {
          const p = parts[i];
          if (!cursor[p] || typeof cursor[p] !== "object") cursor[p] = {};
          cursor = cursor[p] as Record<string, unknown>;
        }
        cursor[parts[parts.length - 1]] = val;
      }
    },
  };

  const oauthStore = createInMemoryOAuthStore();
  const draftStore = createInMemoryDraftStore();
  const editStore = createInMemoryTaskEditStore();
  const configStore = createInMemoryConfigStore();
  const activityStore = createInMemoryActivityStore();

  const app = express();
  app.use(express.json());
  app.use(
    createMcpTransportRouter({
      store: oauthStore,
      reader,
      draftStore,
      editStore,
      taskWriter,
      configStore,
      activityStore,
      expectedResource: "https://project.ethinos.com/mcp",
      now,
    }),
  );

  async function mintToken(uid: string, email: string): Promise<string> {
    const raw = `tok_edit_${uid}_${Math.random().toString(36).slice(2)}`;
    await oauthStore.saveAccessToken({
      tokenHash: sha256Hex(raw),
      uid,
      email,
      clientId: "chatgpt-edit-test",
      scopes: [...ALL_MCP_SCOPES],
      resource: "https://project.ethinos.com/mcp",
      createdAt: now(),
      expiresAt: now() + 3600_000,
      revoked: false,
    });
    return raw;
  }

  let reqId = 1;
  async function callRpc(token: string, method: string, params: Record<string, unknown>) {
    const res = await request(app)
      .post("/mcp")
      .set("Authorization", `Bearer ${token}`)
      .set("Accept", "application/json, text/event-stream")
      .set("Content-Type", "application/json")
      .set("X-Forwarded-Proto", "https")
      .set("Host", "project.ethinos.com")
      .send({ jsonrpc: "2.0", id: reqId++, method, params });
    expect(res.status).toBe(200);
    return res.body;
  }

  async function callTool(token: string, name: string, args: Record<string, unknown>) {
    const body = await callRpc(token, "tools/call", { name, arguments: args });
    expect(body.error).toBeUndefined();
    return body.result;
  }

  return { app, db, editStore, activityStore, committedUpdates, mintToken, callRpc, callTool };
}

describe("MCP Individual & Bulk Task Editing Acceptance Suite", () => {
  it("1. Standard employee editing own personal task: allowed, preserves unmodified fields, and records accurate audit trail", async () => {
    const h = createEditHarness();
    const rohanToken = await h.mintToken("fb-exec", "rohan@ethinos.com");

    const prep = await h.callTool(rohanToken, "prepare_task_edit_draft", {
      sourceSummary: "Change due date of my personal task to 1 January 2027",
      targets: [
        {
          clientId: "__personal__",
          taskId: "p-rohan-1",
          changes: { dueDate: "2027-01-01", status: "WIP" },
        },
      ],
    });
    const editDraftId = JSON.parse(prep.content[0].text).editDraftId;

    const val = await h.callTool(rohanToken, "validate_task_edit_draft", { editDraftId });
    expect(val.structuredContent.readyForConfirmation).toBe(true);
    expect(val.structuredContent.validation.items[0].authorised).toBe(true);
    expect(val.structuredContent.validation.items[0].changedFields).toEqual(
      expect.arrayContaining(["dueDate", "status"]),
    );

    const applied = await h.callTool(rohanToken, "apply_task_edits", {
      editDraftId,
      revision: val.structuredContent.revision,
      confirmationToken: val.structuredContent.confirmationToken,
      employeeConfirmed: true,
      idempotencyKey: "rohan-personal-edit-1",
    });
    expect(applied.structuredContent.updated).toBe(true);
    expect(applied.structuredContent.updatedTasks).toHaveLength(1);

    // Unmodified fields preserved
    const stored = (h.db.clientLogs as Record<string, Record<string, Record<string, unknown>>>).__personal__["p-rohan-1"];
    expect(stored.dueDate).toBe("1st Jan 2027");
    expect(stored.status).toBe("WIP");
    expect(stored.elapsedMs).toBe(4200);
    expect(stored.timerState).toBe("idle");
    expect(stored.result).toBe("Initial draft");

    // Audit trail accuracy (Section 6 & 7)
    const audits = await h.editStore.listAuditEntries!(10);
    expect(audits).toHaveLength(1);
    expect(audits[0].taskId).toBe("p-rohan-1");
    expect(audits[0].clientId).toBe("__personal__");
    expect(audits[0].employeeEmail).toBe("rohan@ethinos.com");
    expect(audits[0].previousValues.dueDate).toBe("24th Dec 2026");
    expect(audits[0].updatedValues.dueDate).toBe("1st Jan 2027");
    expect(audits[0].source).toBe("ChatGPT MCP");
    expect(typeof audits[0].timestamp).toBe("number");

    const acts = await h.activityStore.list(10);
    expect(acts.some((a) => a.tool === "apply_task_edits" && a.outcome === "success")).toBe(true);
  });

  it("2 & 3. Standard employee editing another employee's personal task OR an existing client task: both denied without leaking unauthorised details", async () => {
    const h = createEditHarness();
    const rohanToken = await h.mintToken("fb-exec", "rohan@ethinos.com");

    // Attempt another employee's personal task
    const prepOtherPersonal = await h.callTool(rohanToken, "prepare_task_edit_draft", {
      targets: [{ clientId: "__personal__", taskId: "p-priya-1", changes: { dueDate: "2027-01-01" } }],
    });
    const d1 = JSON.parse(prepOtherPersonal.content[0].text).editDraftId;
    const v1 = await h.callTool(rohanToken, "validate_task_edit_draft", { editDraftId: d1 });
    expect(v1.structuredContent.readyForConfirmation).toBe(false);
    expect(v1.structuredContent.validation.items[0].authorised).toBe(false);
    expect(v1.structuredContent.validation.items[0].existing).toBeNull();
    expect(JSON.stringify(v1.structuredContent)).not.toContain("Private manager salary review notes");

    // Attempt existing client task (even though Rohan is the assignee!)
    const prepClient = await h.callTool(rohanToken, "prepare_task_edit_draft", {
      targets: [{ clientId: "c-test-client", taskId: "tc-1", changes: { dueDate: "2027-01-05" } }],
    });
    const d2 = JSON.parse(prepClient.content[0].text).editDraftId;
    const v2 = await h.callTool(rohanToken, "validate_task_edit_draft", { editDraftId: d2 });
    expect(v2.structuredContent.readyForConfirmation).toBe(false);
    expect(v2.structuredContent.validation.items[0].authorised).toBe(false);
    expect(v2.structuredContent.validation.items[0].authorisationWarning).toContain("Standard employees cannot edit existing client tasks");
  });

  it("4, 5 & 6. Client leadership can edit authorised client tasks (even assigned to others), but denied on unauthorised clients and other employees' personal tasks", async () => {
    const h = createEditHarness();
    const priyaToken = await h.mintToken("fb-mgr", "priya@ethinos.com");

    // 4. Allowed on Test Client (task assigned to Rohan) — test all editable fields including QC, billable, recurrence, assignee
    const prepOk = await h.callTool(priyaToken, "prepare_task_edit_draft", {
      targets: [
        {
          clientId: "c-test-client",
          taskId: "tc-1",
          changes: {
            name: "Updated Campaign Review",
            comment: "Updated description with Q4 benchmarks",
            date: "2026-12-22",
            dueDate: "2026-12-30",
            assigneeId: "u-mgr",
            status: "WIP",
            category: "Strategy & Planning",
            departments: ["SEO"],
            billable: false,
            qcEnabled: true,
            qcAssigneeId: "u-mgr",
            repeatFrequency: "Weekly",
            repeatEnd: "2027-01-31",
          },
        },
      ],
    });
    const dOk = JSON.parse(prepOk.content[0].text).editDraftId;
    const vOk = await h.callTool(priyaToken, "validate_task_edit_draft", { editDraftId: dOk });
    expect(vOk.structuredContent.readyForConfirmation).toBe(true);

    const applied = await h.callTool(priyaToken, "apply_task_edits", {
      editDraftId: dOk,
      revision: vOk.structuredContent.revision,
      confirmationToken: vOk.structuredContent.confirmationToken,
      employeeConfirmed: true,
    });
    expect(applied.structuredContent.updated).toBe(true);
    const updatedTask = (h.db.clientLogs as Record<string, Record<string, Record<string, unknown>>>)["c-test-client"]["tc-1"];
    expect(updatedTask.name).toBe("Updated Campaign Review");
    expect(updatedTask.assigneeName).toBe("Priya Manager");
    expect(updatedTask.qcEnabled).toBe(true);
    expect(updatedTask.qcAssigneeName).toBe("Priya Manager");
    expect(updatedTask.repeatFrequency).toBe("Weekly");
    expect(updatedTask.repeatEnd).toBe("31st Jan 2027");
    expect(updatedTask.elapsedMs).toBe(9000); // preserved!

    // 5. Denied on Other Client (outside Priya's leadership)
    const prepOtherClient = await h.callTool(priyaToken, "prepare_task_edit_draft", {
      targets: [{ clientId: "c-other-client", taskId: "oc-1", changes: { dueDate: "2027-01-10" } }],
    });
    const dOc = JSON.parse(prepOtherClient.content[0].text).editDraftId;
    const vOc = await h.callTool(priyaToken, "validate_task_edit_draft", { editDraftId: dOc });
    expect(vOc.structuredContent.readyForConfirmation).toBe(false);
    expect(vOc.structuredContent.validation.items[0].authorised).toBe(false);
    expect(JSON.stringify(vOc.structuredContent)).not.toContain("Confidential launch plan");

    // 6. Denied on another employee's personal task
    const prepOtherPersonal = await h.callTool(priyaToken, "prepare_task_edit_draft", {
      targets: [{ clientId: "__personal__", taskId: "p-rohan-1", changes: { status: "Done" } }],
    });
    const dOp = JSON.parse(prepOtherPersonal.content[0].text).editDraftId;
    const vOp = await h.callTool(priyaToken, "validate_task_edit_draft", { editDraftId: dOp });
    expect(vOp.structuredContent.readyForConfirmation).toBe(false);
    expect(vOp.structuredContent.validation.items[0].authorised).toBe(false);
  });

  it("7. Super Admin editing any existing task (including another employee's personal task and any client): allowed", async () => {
    const h = createEditHarness();
    const saToken = await h.mintToken("fb-sa", "theo@ethinos.com");

    const prep = await h.callTool(saToken, "prepare_task_edit_draft", {
      sharedChanges: { dueDate: "2027-01-15" },
      targets: [
        { clientId: "__personal__", taskId: "p-rohan-1" },
        { clientId: "c-other-client", taskId: "oc-1" },
      ],
    });
    const editDraftId = JSON.parse(prep.content[0].text).editDraftId;
    const val = await h.callTool(saToken, "validate_task_edit_draft", { editDraftId });
    expect(val.structuredContent.readyForConfirmation).toBe(true);
    expect(val.structuredContent.validation.authorisedSelectedCount).toBe(2);

    const applied = await h.callTool(saToken, "apply_task_edits", {
      editDraftId,
      revision: val.structuredContent.revision,
      confirmationToken: val.structuredContent.confirmationToken,
      employeeConfirmed: true,
    });
    expect(applied.structuredContent.updated).toBe(true);
    expect(applied.structuredContent.updatedTasks).toHaveLength(2);
  });

  it("8. Bulk update containing both authorised and unauthorised tasks flags unauthorised tasks and updates ONLY authorised tasks", async () => {
    const h = createEditHarness();
    const priyaToken = await h.mintToken("fb-mgr", "priya@ethinos.com");

    const prep = await h.callTool(priyaToken, "prepare_task_edit_draft", {
      sharedChanges: { dueDate: "2027-01-08" },
      targets: [
        { clientId: "c-test-client", taskId: "tc-1" }, // authorised
        { clientId: "c-other-client", taskId: "oc-1" }, // unauthorised
      ],
    });
    const editDraftId = JSON.parse(prep.content[0].text).editDraftId;
    const val = await h.callTool(priyaToken, "validate_task_edit_draft", { editDraftId });
    expect(val.structuredContent.readyForConfirmation).toBe(true);
    expect(val.structuredContent.validation.authorisedSelectedCount).toBe(1);
    expect(val.structuredContent.validation.unauthorisedCount).toBe(1);
    expect(val.structuredContent.validation.authorisationWarnings).toHaveLength(1);

    const applied = await h.callTool(priyaToken, "apply_task_edits", {
      editDraftId,
      revision: val.structuredContent.revision,
      confirmationToken: val.structuredContent.confirmationToken,
      employeeConfirmed: true,
    });
    expect(applied.structuredContent.updatedTasks).toHaveLength(1);
    expect(applied.structuredContent.updatedTasks[0].taskId).toBe("tc-1");
    expect(applied.structuredContent.skippedUnauthorised).toHaveLength(1);
    expect(applied.structuredContent.skippedUnauthorised[0].taskId).toBe("oc-1");

    // Confirm Other Client task was untouched
    const oc = (h.db.clientLogs as Record<string, Record<string, Record<string, unknown>>>)["c-other-client"]["oc-1"];
    expect(oc.dueDate).toBe("28th Dec 2026");
  });

  it("9. Permission changes AND concurrent updates between preview and confirmation block commit with zero writes", async () => {
    const h = createEditHarness();
    const priyaToken = await h.mintToken("fb-mgr", "priya@ethinos.com");

    // A. Permission revoked between preview and commit
    const prep1 = await h.callTool(priyaToken, "prepare_task_edit_draft", {
      targets: [{ clientId: "c-test-client", taskId: "tc-1", changes: { dueDate: "2027-01-12" } }],
    });
    const d1 = JSON.parse(prep1.content[0].text).editDraftId;
    const v1 = await h.callTool(priyaToken, "validate_task_edit_draft", { editDraftId: d1 });
    expect(v1.structuredContent.readyForConfirmation).toBe(true);

    // Revoke Priya's Test Client assignment live before commit
    const priya = (h.db.users as Array<Record<string, unknown>>).find((u) => u.id === "u-mgr")!;
    priya.assignedProjects = [];

    const revokedAttempt = await h.callTool(priyaToken, "apply_task_edits", {
      editDraftId: d1,
      revision: v1.structuredContent.revision,
      confirmationToken: v1.structuredContent.confirmationToken,
      employeeConfirmed: true,
    });
    expect(revokedAttempt.isError).toBe(true);
    expect(revokedAttempt.content[0].text).toContain("Permissions changed before commit");
    expect(h.committedUpdates).toHaveLength(0);

    // Restore permission and test B. Concurrent update conflict
    priya.assignedProjects = ["Test Client"];
    const prep2 = await h.callTool(priyaToken, "prepare_task_edit_draft", {
      targets: [{ clientId: "c-test-client", taskId: "tc-2", changes: { status: "Done" } }],
    });
    const d2 = JSON.parse(prep2.content[0].text).editDraftId;
    const v2 = await h.callTool(priyaToken, "validate_task_edit_draft", { editDraftId: d2 });
    expect(v2.structuredContent.readyForConfirmation).toBe(true);

    // Another user modifies tc-2 concurrently
    (h.db.clientLogs as Record<string, Record<string, Record<string, unknown>>>)["c-test-client"]["tc-2"].updatedAt = 999999;

    const conflictAttempt = await h.callTool(priyaToken, "apply_task_edits", {
      editDraftId: d2,
      revision: v2.structuredContent.revision,
      confirmationToken: v2.structuredContent.confirmationToken,
      employeeConfirmed: true,
    });
    expect(conflictAttempt.isError).toBe(true);
    expect(conflictAttempt.content[0].text).toContain("modified by another user");
    expect(h.committedUpdates).toHaveLength(0);
  });

  it("10 & 11. Date validation, calendar widget HTML syntax, edit invalidation, and duplicate submission prevention (idempotency)", async () => {
    const h = createEditHarness();
    const priyaToken = await h.mintToken("fb-mgr", "priya@ethinos.com");

    // Widget HTML verification
    const res = await h.callRpc(priyaToken, "resources/read", { uri: "ui://widget/ethinos-task-edit-preview.html" });
    const html: string = res.result.contents[0].text;
    expect(html).toContain("type='date'");
    expect(html).toContain("Update Selected Tasks");
    expect(html).toContain("bulk-edit-panel");
    expect(html).toContain("diff-chip");
    const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
    expect(scriptMatch).not.toBeNull();
    expect(() => new Function(scriptMatch![1])).not.toThrow();

    // Invalid dueDate < startDate rejected
    const prep = await h.callTool(priyaToken, "prepare_task_edit_draft", {
      targets: [
        {
          clientId: "c-test-client",
          taskId: "tc-1",
          changes: { date: "2026-12-25", dueDate: "2026-12-20" },
        },
      ],
    });
    const editDraftId = JSON.parse(prep.content[0].text).editDraftId;
    const badVal = await h.callTool(priyaToken, "validate_task_edit_draft", { editDraftId });
    expect(badVal.structuredContent.readyForConfirmation).toBe(false);
    expect(badVal.structuredContent.validation.issues[0].field).toBe("dueDate");

    // Fix date -> valid (rev 2)
    await h.callTool(priyaToken, "update_task_edit_draft", {
      editDraftId,
      itemUpdates: [{ itemId: "c-test-client::tc-1", changes: { dueDate: "2026-12-29" } }],
    });
    const val2 = await h.callTool(priyaToken, "validate_task_edit_draft", { editDraftId });
    expect(val2.structuredContent.readyForConfirmation).toBe(true);
    const rev2Token = val2.structuredContent.confirmationToken;

    // Subsequent edit invalidates rev 2 confirmation token
    await h.callTool(priyaToken, "update_task_edit_draft", {
      editDraftId,
      itemUpdates: [{ itemId: "c-test-client::tc-1", changes: { dueDate: "2026-12-30" } }],
    });
    const staleAttempt = await h.callTool(priyaToken, "apply_task_edits", {
      editDraftId,
      revision: 2,
      confirmationToken: rev2Token,
      employeeConfirmed: true,
    });
    expect(staleAttempt.isError).toBe(true);

    // Revalidate rev 3 and submit twice with same idempotencyKey -> only 1 DB write!
    const val3 = await h.callTool(priyaToken, "validate_task_edit_draft", { editDraftId });
    expect(val3.structuredContent.readyForConfirmation).toBe(true);

    const first = await h.callTool(priyaToken, "apply_task_edits", {
      editDraftId,
      revision: val3.structuredContent.revision,
      confirmationToken: val3.structuredContent.confirmationToken,
      employeeConfirmed: true,
      idempotencyKey: "edit-idem-001",
    });
    expect(first.structuredContent.updated).toBe(true);
    expect(first.structuredContent.idempotentReplay).toBe(false);

    const replay = await h.callTool(priyaToken, "apply_task_edits", {
      editDraftId,
      revision: val3.structuredContent.revision,
      confirmationToken: val3.structuredContent.confirmationToken,
      employeeConfirmed: true,
      idempotencyKey: "edit-idem-001",
    });
    expect(replay.structuredContent.updated).toBe(true);
    expect(replay.structuredContent.idempotentReplay).toBe(true);
    expect(h.committedUpdates).toHaveLength(1);
  });
});
