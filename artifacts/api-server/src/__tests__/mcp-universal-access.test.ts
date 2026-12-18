import { describe, expect, it } from "vitest";
import express from "express";
import request from "supertest";
import { createAiConnectorRouter, parseImportedTaskJson } from "../routes/ai-connector";
import { createInMemoryConfigStore } from "../mcp/services/configService";
import { createInMemoryActivityStore } from "../mcp/services/activityService";
import { createInMemoryDraftStore } from "../mcp/services/draftService";
import type { McpTaskWriter } from "../mcp/services/taskCreationService";
import type { McpDataReader, PmtClient, PmtUser } from "../mcp/types";

const STAFF: PmtUser[] = [
  {
    id: 1,
    name: "Asha Admin",
    email: "asha@ethinos.com",
    role: "Super Admin",
    department: "Operations",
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
  { id: "c-secret", name: "Secret Pharma Holdings" },
];

function createTestApp() {
  const configStore = createInMemoryConfigStore();
  const activityStore = createInMemoryActivityStore();
  const draftStore = createInMemoryDraftStore();
  const committed: Array<Record<string, unknown>> = [];
  let keySeq = 0;

  const dbData: Record<string, unknown> = {
    users: STAFF,
    clients: CLIENTS,
    departments: ["SEO", "Operations"],
    taskCategories: [
      { name: "General", departments: [] },
      { name: "SEO Audit", departments: ["SEO"] },
    ],
    "clientLogs/c-acme": {},
    "clientLogs/c-secret": {},
  };

  const reader: McpDataReader = {
    async read<T = unknown>(path: string): Promise<T> {
      return (dbData[path] ?? null) as T;
    },
  };

  const taskWriter: McpTaskWriter = {
    generatePushKey(cid: string) {
      return `-Kimp_${cid}_${++keySeq}`;
    },
    async commitMultiPathUpdate(updates: Record<string, unknown>) {
      committed.push(updates);
    },
  };

  const fbDirectory: Record<string, { uid: string; email: string }> = {
    "fb-asha": { uid: "uid-asha", email: "asha@ethinos.com" },
    "fb-rohan": { uid: "uid-rohan", email: "rohan@ethinos.com" },
  };

  const app = express();
  app.use(express.json());
  app.use(
    "/api/ai-connector",
    createAiConnectorRouter({
      reader,
      configStore,
      activityStore,
      draftStore,
      taskWriter,
      verifyFirebaseIdToken: async (tok) => {
        const hit = fbDirectory[tok];
        if (!hit) throw new Error("invalid token");
        return hit;
      },
      now: () => Date.UTC(2026, 11, 18, 6, 0, 0),
    }),
  );

  return { app, committed, configStore, activityStore };
}

describe("MCP Connector Release 3 — JSON Import, Dynamic Config & Activity Audit", () => {
  it("parses fenced markdown JSON, arrays, and single objects cleanly", () => {
    const fenced = parseImportedTaskJson(
      "```json\n{\"tasks\":[{\"name\":\"Audit\",\"comment\":\"Details\"}]}\n```",
    );
    expect(fenced.tasks).toHaveLength(1);
    expect(fenced.tasks[0].name).toBe("Audit");

    const single = parseImportedTaskJson({ name: "One task", comment: "Desc" });
    expect(single.tasks).toHaveLength(1);
  });

  it("protects admin configuration and enforces stricter department/client rules dynamically", async () => {
    const { app } = createTestApp();

    // Non-admin rejected
    await request(app)
      .get("/api/ai-connector/config")
      .set("Authorization", "Bearer fb-rohan")
      .expect(403);

    // Rejects weakening mandatory PMT field or disabling confirmation
    await request(app)
      .put("/api/ai-connector/config")
      .set("Authorization", "Bearer fb-asha")
      .send({ fieldBehaviours: { comment: "optional" } })
      .expect(400);

    await request(app)
      .put("/api/ai-connector/config")
      .set("Authorization", "Bearer fb-asha")
      .send({ requireConfirmation: false })
      .expect(400);

    // Admin saves stricter SEO department rule requiring dueDate + client defaultQcEnabled
    await request(app)
      .put("/api/ai-connector/config")
      .set("Authorization", "Bearer fb-asha")
      .send({
        connectorEnabled: true,
        departmentRules: {
          SEO: { requiredFields: ["dueDate"] },
        },
        clientRules: {
          "c-acme": { requiredFields: [], defaultQcEnabled: true, allowClientVisibility: false },
        },
      })
      .expect(200);

    // Dynamic prompt reflects stricter dueDate rule and NEVER leaks confidential client/user rosters
    const promptRes = await request(app)
      .get("/api/ai-connector/prompt?department=SEO")
      .set("Authorization", "Bearer fb-rohan")
      .expect(200);
    expect(promptRes.body.requiredFields).toContain("dueDate");
    expect(promptRes.body.prompt).toContain("dueDate");
    expect(promptRes.body.prompt).not.toContain("Secret Pharma Holdings");
    expect(promptRes.body.prompt).not.toContain("asha@ethinos.com");
  });

  it("validates pasted ChatGPT JSON, enforces permissions, persists atomically, and logs sanitized activity", async () => {
    const { app, committed } = createTestApp();

    // Tighten SEO to require dueDate
    await request(app)
      .put("/api/ai-connector/config")
      .set("Authorization", "Bearer fb-asha")
      .send({
        connectorEnabled: true,
        departmentRules: { SEO: { requiredFields: ["dueDate"] } },
        clientRules: { "c-acme": { requiredFields: [], defaultQcEnabled: true } },
      })
      .expect(200);

    // Step 1: Rohan pastes JSON referencing unauthorized client + missing dueDate
    const confidentialBody = "CONFIDENTIAL EMAIL BODY: Revenue is $99M — do not store in audit logs";
    const val1 = await request(app)
      .post("/api/ai-connector/import/validate")
      .set("Authorization", "Bearer fb-rohan")
      .send({
        json: JSON.stringify({
          sourceType: "email",
          tasks: [
            {
              clientName: "Secret Pharma Holdings",
              name: "Q4 Technical SEO Crawl",
              comment: confidentialBody,
              category: "SEO Audit",
            },
          ],
        }),
      })
      .expect(200);

    expect(val1.body.readyForConfirmation).toBe(false);
    expect(val1.body.validation.invalidFields[0].field).toBe("clientId");

    // Step 2: Inline edit fixes client to authorised Acme Retail and supplies required dueDate
    const upd = await request(app)
      .post("/api/ai-connector/import/update")
      .set("Authorization", "Bearer fb-rohan")
      .send({
        draftId: val1.body.draftId,
        taskUpdates: [
          {
            tempId: val1.body.tasks[0].tempId,
            clientId: "c-acme",
            clientName: null,
            dueDate: "2026-12-24",
          },
        ],
      })
      .expect(200);

    expect(upd.body.readyForConfirmation).toBe(true);
    expect(upd.body.confirmationToken).toMatch(/^cfm_/);
    expect(upd.body.validation.resolvedTasks[0].qcEnabled).toBe(true);

    // Step 3: Confirm & persist atomically
    const conf = await request(app)
      .post("/api/ai-connector/import/confirm")
      .set("Authorization", "Bearer fb-rohan")
      .send({
        draftId: upd.body.draftId,
        revision: upd.body.revision,
        confirmationToken: upd.body.confirmationToken,
        employeeConfirmed: true,
        idempotencyKey: "json-imp-1",
      })
      .expect(200);

    expect(conf.body.created).toBe(true);
    expect(conf.body.createdTasks).toHaveLength(1);
    expect(committed).toHaveLength(1);
    const writtenPath = Object.keys(committed[0])[0];
    expect(writtenPath).toMatch(/^clientLogs\/c-acme\/-Kimp_c-acme_/);

    // Step 4: Admin activity audit shows events and NEVER stores confidential email bodies
    const actRes = await request(app)
      .get("/api/ai-connector/activity?platform=json_import")
      .set("Authorization", "Bearer fb-asha")
      .expect(200);

    expect(actRes.body.summary.totalEvents).toBe(2);
    expect(actRes.body.summary.tasksCreated).toBe(1);
    expect(actRes.body.summary.validationFailures).toBe(1);
    expect(JSON.stringify(actRes.body)).not.toContain("CONFIDENTIAL EMAIL BODY");
  });

  it("blocks access cleanly when administrator disables connectorEnabled", async () => {
    const { app } = createTestApp();
    await request(app)
      .put("/api/ai-connector/config")
      .set("Authorization", "Bearer fb-asha")
      .send({ connectorEnabled: false })
      .expect(200);

    await request(app)
      .get("/api/ai-connector/prompt")
      .set("Authorization", "Bearer fb-rohan")
      .expect(503);
  });
});
