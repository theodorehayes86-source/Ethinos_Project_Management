import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import { PassThrough, Readable } from "node:stream";
import ExcelJS from "exceljs";

const state = vi.hoisted(() => ({
  data: {} as Record<string, any>,
  objects: new Map<string, { data: Buffer; metadata: Record<string, any> }>(),
  bucketExists: true,
  bucketName: "test-studio-bucket",
  verify: vi.fn(),
  getUser: vi.fn(),
}));

vi.mock("../lib/firebase-admin", () => {
  const get = (path: string) => path.split("/").reduce((v, k) => v?.[k], state.data) ?? null;
  const put = (path: string, value: any) => {
    const parts = path.split("/");
    let node = state.data;
    for (const p of parts.slice(0, -1)) node = node[p] ??= {};
    if (value === null) delete node[parts.at(-1)!];
    else node[parts.at(-1)!] = value;
  };
  const ref = (path: string): any => ({
    on: () => {},
    off: () => {},
    once: async () => ({ val: () => structuredClone(get(path)) }),
    set: async (value: any) => put(path, value),
    update: async (value: any) => {
      const existing = get(path) ?? {};
      const next = { ...existing };
      for (const [k, v] of Object.entries(value || {})) {
        if (v === null) delete next[k];
        else next[k] = v;
      }
      put(path, next);
    },
    remove: async () => put(path, null),
    transaction: async (fn: (current: any) => any) => {
      const current = structuredClone(get(path));
      const value = fn(current);
      if (value === undefined) return { committed: false, snapshot: { val: () => get(path) } };
      put(path, value);
      return { committed: true, snapshot: { val: () => structuredClone(value) } };
    },
  });

  const makeFile = (name: string) => ({
    name,
    get metadata() {
      const obj = state.objects.get(name);
      return { size: String(obj?.data.length ?? 0), ...(obj?.metadata || {}) };
    },
    createWriteStream: (opts?: any) => {
      const chunks: Buffer[] = [];
      const stream = new PassThrough();
      stream.on("data", (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
      stream.on("finish", () => {
        state.objects.set(name, { data: Buffer.concat(chunks), metadata: opts?.metadata || {} });
      });
      return stream;
    },
    createReadStream: () => {
      const obj = state.objects.get(name);
      if (!obj) {
        const s = new Readable({ read() {} });
        process.nextTick(() => s.emit("error", new Error("No such object")));
        return s;
      }
      return Readable.from(obj.data);
    },
    exists: async () => [state.objects.has(name)],
    delete: async () => { state.objects.delete(name); return [{}]; },
  });

  const bucket = () => ({
    name: state.bucketName,
    exists: async () => [state.bucketExists],
    getMetadata: async () => [{ location: "ASIA-SOUTH1", storageClass: "STANDARD" }],
    getFiles: async (opts?: { prefix?: string }) => {
      const prefix = opts?.prefix || "";
      return [[...state.objects.keys()].filter(k => k.startsWith(prefix)).map(makeFile)];
    },
    file: (objectPath: string) => makeFile(objectPath),
  });

  return {
    getAdminDatabase: () => ({ ref }),
    getAdminAuth: () => ({ verifyIdToken: state.verify, getUser: state.getUser }),
    getAdminStorage: () => ({ bucket }),
    getStorageBucketName: () => state.bucketName,
  };
});

vi.mock("../lib/microsoft-graph", () => ({
  sendEmail: vi.fn(async () => ({ success: true })),
  isEmailConfigured: vi.fn(() => true),
}));
vi.mock("../lib/logger", () => ({ logger: { warn: vi.fn(), info: vi.fn(), debug: vi.fn(), error: vi.fn() } }));

import router from "../routes/creative-studio";
import { BANNER_PLACEMENT_SPECS, WORKFLOW_COLOR_PALETTE } from "../lib/creative-studio";
import { reconcileStorage } from "../lib/creative-studio-storage";

const VALID_PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("IHDR_FAKE_PNG")]);
const VALID_ZIP_OFFICE = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from("OFFICE_OOXML_BODY")]);
const VALID_OLE2_OFFICE = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.from("OFFICE_OLE2_BODY")]);
const VALID_CSV = Buffer.from("Title,Content Type,Platforms,Planned Date\nFestive Banner,Banner,\"YouTube, Facebook\",2026-11-01\n", "utf8");

const app = express();
app.use(express.json());
app.use("/api/creative-studio", router);

const asUser = (token: string) => ({ Authorization: `Bearer ${token}` });

beforeEach(() => {
  state.objects.clear();
  state.bucketExists = true;

  state.verify.mockImplementation(async (token: string) => {
    if (token === "staff") return { uid: "u-staff", email: "staff@ethinos.com", email_verified: true };
    if (token === "admin") return { uid: "u-admin", email: "admin@ethinos.com", email_verified: true };
    if (token === "clientA") return { uid: "u-clientA", email: "buyer@clienta.com", email_verified: true };
    if (token === "clientB") return { uid: "u-clientB", email: "other@clientb.com", email_verified: true };
    throw new Error("bad token");
  });
  state.getUser.mockImplementation(async (uid: string) => ({
    uid,
    email: uid === "u-clientA" ? "buyer@clienta.com" : "other@clientb.com",
    emailVerified: true,
    disabled: false,
    displayName: uid === "u-clientA" ? "Aarav Mehta" : "Other Client",
  }));

  state.data = {
    users: {
      "u-staff": { id: "u-staff", name: "Priya Designer", email: "staff@ethinos.com", role: "Employee", department: "Design", assignedProjects: ["Client A"], active: true },
      "u-admin": { id: "u-admin", name: "Rohan Admin", email: "admin@ethinos.com", role: "Admin", department: "Operations", assignedProjects: ["Client A"], active: true },
    },
    clients: {
      cA: { id: "cA", name: "Client A", ownerIds: ["u-admin"] },
      cB: { id: "cB", name: "Client B", ownerIds: ["u-admin"] },
    },
    clientPortalUsers: {
      "u-clientA": { uid: "u-clientA", email: "buyer@clienta.com", disabled: false, status: "active", clientIds: ["cA"], firstName: "Aarav", lastName: "Mehta" },
      "u-clientB": { uid: "u-clientB", email: "other@clientb.com", disabled: false, status: "active", clientIds: ["cB"], firstName: "Beta", lastName: "User" },
    },
    creativeStudio: {
      configs: {
        cA: { enabled: true, timezone: "Asia/Kolkata", editorIds: ["u-staff"], ownerIds: ["u-admin"] },
        cB: { enabled: true, timezone: "Asia/Kolkata", editorIds: [], ownerIds: ["u-admin"] },
      },
      items: {},
      campaigns: {},
      repository: {},
      storage: {
        settings: { capacityCapBytes: 500 * 1024 * 1024, targetThresholdPct: 50 },
        state: { liveBytes: 0, trashBytes: 0, reservedBytes: 0, usageState: "known" },
      },
    },
  };
});

describe("Workflow types, colour coding, and Banner placement registry", () => {
  it("persists BAU and Campaign workflow types with auto-assigned and custom curated colours", async () => {
    const bau = await request(app)
      .post("/api/creative-studio/clients/cA/campaigns")
      .set(asUser("staff"))
      .send({ name: "Nov 2026 BAU", workflowType: "bau" });
    expect(bau.status).toBe(201);
    expect(bau.body.campaign.workflowType).toBe("bau");
    expect(bau.body.campaign.color).toBe(WORKFLOW_COLOR_PALETTE[0]);
    expect(bau.body.campaign.stage).toBe("calendar_draft");

    const camp = await request(app)
      .post("/api/creative-studio/clients/cA/campaigns")
      .set(asUser("staff"))
      .send({ name: "Diwali Mega Sale", workflowType: "campaign" });
    expect(camp.status).toBe(201);
    expect(camp.body.campaign.workflowType).toBe("campaign");
    expect(camp.body.campaign.color).toBe(WORKFLOW_COLOR_PALETTE[1]); // auto-assigned next unused colour
    expect(camp.body.campaign.stage).toBe("deck_draft");

    const badColor = await request(app)
      .post("/api/creative-studio/clients/cA/campaigns")
      .set(asUser("staff"))
      .send({ name: "Bad Color", workflowType: "bau", color: "#123456" });
    expect(badColor.status).toBe(400);

    const updated = await request(app)
      .patch(`/api/creative-studio/clients/cA/campaigns/${camp.body.campaign.id}`)
      .set(asUser("admin"))
      .send({ revision: 1, color: WORKFLOW_COLOR_PALETTE[4] });
    expect(updated.status).toBe(200);
    expect(updated.body.campaign.color).toBe(WORKFLOW_COLOR_PALETTE[4]);
  });

  it("supports Banner deliverable type, banner asset kind, and YouTube/Meta/X banner placements", async () => {
    expect(BANNER_PLACEMENT_SPECS.map(s => [s.id, s.width, s.height])).toEqual([
      ["yt_channel_banner", 2560, 1440],
      ["meta_fb_page_cover", 851, 315],
      ["meta_fb_event_cover", 1920, 1005],
      ["meta_fb_group_cover", 1640, 856],
      ["x_header_banner", 1500, 500],
    ]);

    const boot = await request(app).get("/api/creative-studio/bootstrap").set(asUser("staff"));
    expect(boot.status).toBe(200);
    expect(boot.body.bannerSpecs).toHaveLength(5);
    expect(boot.body.workflowColorPalette).toEqual([...WORKFLOW_COLOR_PALETTE]);

    const created = await request(app)
      .post("/api/creative-studio/clients/cA/deliverables")
      .set(asUser("staff"))
      .send({
        title: "Q4 Channel & Cover Banners",
        type: "Banner",
        ownerId: "u-staff",
        brief: "Refresh brand banners across YouTube, Facebook, and X",
        platforms: ["YouTube", "Facebook", "X"],
        placements: ["yt_channel_banner", "meta_fb_page_cover", "meta_fb_event_cover", "meta_fb_group_cover", "x_header_banner"],
      });
    expect(created.status).toBe(201);
    expect(created.body.deliverable.type).toBe("Banner");
    expect(created.body.deliverable.placements).toContain("yt_channel_banner");
    expect(created.body.deliverable.placements).toContain("x_header_banner");

    const upload = await request(app)
      .post(`/api/creative-studio/clients/cA/deliverables/${created.body.deliverable.id}/assets/upload`)
      .set(asUser("staff"))
      .field("revision", "1")
      .field("phase", "final")
      .field("kind", "banner")
      .field("label", "YouTube 2560x1440 Banner")
      .attach("file", VALID_PNG, { filename: "yt-banner.png", contentType: "image/png" });
    expect(upload.status).toBe(201);
    expect(upload.body.asset.kind).toBe("banner");
    expect(upload.body.asset.uploadedByName).toBe("Priya Designer");
    expect(upload.body.asset.uploadedBySide).toBe("agency");
    expect(typeof upload.body.asset.uploadedAt).toBe("number");
    expect(upload.body.asset.uploadedAtIso).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });
});

describe("BAU workflow approval order, collaborative inputs, and timestamp trackers", () => {
  it("enforces calendar -> deck -> final content -> schedule order and records exact client/agency timestamps", async () => {
    const wfRes = await request(app)
      .post("/api/creative-studio/clients/cA/campaigns")
      .set(asUser("staff"))
      .send({ name: "December BAU", workflowType: "bau", color: "#0D9488" });
    const wfId = wfRes.body.campaign.id;

    // Both client AND agency can attach workflow inputs (Excel, Word, PowerPoint, links)
    const clientInput = await request(app)
      .post(`/api/creative-studio/clients/cA/workflows/${wfId}/inputs/upload`)
      .set(asUser("clientA"))
      .field("title", "Client Festive Brief")
      .field("category", "brief")
      .attach("file", VALID_ZIP_OFFICE, {
        filename: "festive-brief.docx",
        contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      });
    expect(clientInput.status).toBe(201);
    expect(clientInput.body.input.uploadedByName).toBe("Aarav Mehta");
    expect(clientInput.body.input.uploadedBySide).toBe("client");
    expect(clientInput.body.input.uploadedAtIso).toMatch(/Z$/);

    const staffInput = await request(app)
      .post(`/api/creative-studio/clients/cA/workflows/${wfId}/inputs/links`)
      .set(asUser("staff"))
      .send({ title: "NAS Raw Assets", url: "https://nas.ethinos.com/share/dec-bau", category: "assets" });
    expect(staffInput.status).toBe(201);
    expect(staffInput.body.input.uploadedBySide).toBe("agency");

    // Upload BAU Deck (PPTX)
    const deckRes = await request(app)
      .post(`/api/creative-studio/clients/cA/workflows/${wfId}/decks/upload`)
      .set(asUser("staff"))
      .field("title", "December BAU Concept Deck")
      .attach("file", VALID_ZIP_OFFICE, {
        filename: "bau-deck.pptx",
        contentType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      });
    expect(deckRes.status).toBe(201);

    // Create BAU deliverable with final asset
    const deliv = (await request(app)
      .post("/api/creative-studio/clients/cA/deliverables")
      .set(asUser("staff"))
      .send({
        title: "Dec Post 1",
        type: "Post",
        ownerId: "u-staff",
        brief: "BAU post",
        campaignId: wfId,
        platforms: ["Instagram"],
        plannedAt: "2026-12-20T10:00:00.000Z",
      })).body.deliverable;

    const assetUp = await request(app)
      .post(`/api/creative-studio/clients/cA/deliverables/${deliv.id}/assets/upload`)
      .set(asUser("staff"))
      .field("revision", "1")
      .field("phase", "final")
      .field("kind", "main")
      .attach("file", VALID_PNG, { filename: "post1.png", contentType: "image/png" });
    expect(assetUp.status).toBe(201);

    // GATE: Draft final asset upload is allowed, but sending final deliverable to client requires deck approval
    const finalTooEarly = await request(app)
      .post(`/api/creative-studio/clients/cA/deliverables/${deliv.id}/actions`)
      .set(asUser("staff"))
      .send({ revision: assetUp.body.deliverable.revision, action: "request_approval", phase: "final", approverUid: "u-clientA" });
    expect(finalTooEarly.status).toBe(409);
    expect(finalTooEarly.body.code).toBe("WORKFLOW_STAGE_GATE");

    // Step 1: Share calendar with client (optional calendar approval also still works)
    const shareCal = await request(app)
      .post(`/api/creative-studio/clients/cA/workflows/${wfId}/actions`)
      .set(asUser("staff"))
      .send({ revision: deckRes.body.workflow.revision, action: "share_calendar" });
    expect(shareCal.status).toBe(200);
    expect(shareCal.body.workflow.calendarShared).toBe(true);

    // Step 2: Submit BAU deck directly for client preview & approval -> Client approves deck
    const subDeck = await request(app)
      .post(`/api/creative-studio/clients/cA/workflows/${wfId}/actions`)
      .set(asUser("staff"))
      .send({ revision: shareCal.body.workflow.revision, action: "submit_deck", approverUid: "u-clientA" });
    expect(subDeck.status).toBe(200);
    expect(subDeck.body.workflow.stage).toBe("awaiting_deck_approval");

    const appDeck = await request(app)
      .post(`/api/creative-studio/clients/cA/workflows/${wfId}/actions`)
      .set(asUser("clientA"))
      .send({ revision: subDeck.body.workflow.revision, action: "decide", target: "deck", decision: "approved" });
    expect(appDeck.status).toBe(200);
    expect(appDeck.body.workflow.stage).toBe("ready_for_final_content");

    // Step 3: Submit final content -> Client approves -> Staff schedules
    const delivList = await request(app).get("/api/creative-studio/clients/cA/deliverables").set(asUser("staff"));
    const freshDeliv = delivList.body.deliverables.find((d: any) => d.id === deliv.id);
    const reqFinal = await request(app)
      .post(`/api/creative-studio/clients/cA/deliverables/${deliv.id}/actions`)
      .set(asUser("staff"))
      .send({ revision: freshDeliv.revision, action: "request_approval", phase: "final", approverUid: "u-clientA" });
    expect(reqFinal.status).toBe(200);
    expect(reqFinal.body.deliverable.approvals.final.requestedBySide).toBe("agency");
    expect(reqFinal.body.deliverable.publishing).toMatchObject({
      status: "draft",
      timezone: "Asia/Kolkata",
    });

    const decFinal = await request(app)
      .post(`/api/creative-studio/clients/cA/deliverables/${deliv.id}/actions`)
      .set(asUser("clientA"))
      .send({ revision: reqFinal.body.deliverable.revision, action: "decide", phase: "final", decision: "approved" });
    expect(decFinal.status).toBe(200);
    expect(decFinal.body.deliverable.approvals.final.decidedByName).toBe("Aarav Mehta");
    expect(decFinal.body.deliverable.approvals.final.decidedBySide).toBe("client");

    const sched = await request(app)
      .post(`/api/creative-studio/clients/cA/deliverables/${deliv.id}/actions`)
      .set(asUser("staff"))
      .send({ revision: decFinal.body.deliverable.revision, action: "schedule" });
    expect(sched.status).toBe(200);
    expect(sched.body.deliverable.scheduled.actorName).toBe("Priya Designer");
    expect(sched.body.deliverable.scheduled.actorSide).toBe("agency");

    // Chronological trackers at both workflow and deliverable levels
    const wfTracker = await request(app)
      .get(`/api/creative-studio/clients/cA/workflows/${wfId}/tracker`)
      .set(asUser("clientA"));
    expect(wfTracker.status).toBe(200);
    const actions = wfTracker.body.tracker.map((e: any) => e.action);
    expect(actions).toEqual(expect.arrayContaining([
      "input_uploaded", "input_linked", "deck_uploaded", "asset_uploaded",
      "calendar_shared", "deck_submitted", "deck_approved",
      "approval_requested", "approved", "scheduled",
    ]));

    const delivTracker = await request(app)
      .get(`/api/creative-studio/clients/cA/deliverables/${deliv.id}/tracker`)
      .set(asUser("clientA"));
    expect(delivTracker.status).toBe(200);
    expect(delivTracker.body.tracker.map((e: any) => e.action)).toEqual([
      "asset_uploaded", "approval_requested", "approved", "scheduled",
    ]);
  });
});

describe("Campaign workflow order, calendar merge, influencer plans, and client isolation", () => {
  it("enforces deck -> merge into calendar -> calendar approval -> final content, and shares influencer plans", async () => {
    const wfRes = await request(app)
      .post("/api/creative-studio/clients/cA/campaigns")
      .set(asUser("staff"))
      .send({ name: "Republic Day Campaign", workflowType: "campaign" });
    const wfId = wfRes.body.campaign.id;

    // Create campaign deliverable
    const deliv = (await request(app)
      .post("/api/creative-studio/clients/cA/deliverables")
      .set(asUser("staff"))
      .send({
        title: "Campaign Hero Reel",
        type: "Reel",
        ownerId: "u-staff",
        brief: "Hero reel",
        campaignId: wfId,
        platforms: ["Instagram"],
        plannedAt: "2027-01-26T09:00:00.000Z",
      })).body.deliverable;

    await request(app)
      .post(`/api/creative-studio/clients/cA/deliverables/${deliv.id}/assets/upload`)
      .set(asUser("staff"))
      .field("revision", "1")
      .field("phase", "final")
      .field("kind", "main")
      .attach("file", VALID_PNG, { filename: "reel-cover.png", contentType: "image/png" });

    // GATE: Cannot merge before deck approval
    const mergeEarly = await request(app)
      .post(`/api/creative-studio/clients/cA/workflows/${wfId}/actions`)
      .set(asUser("staff"))
      .send({ revision: 1, action: "merge_to_calendar" });
    expect(mergeEarly.status).toBe(409);
    expect(mergeEarly.body.code).toBe("WORKFLOW_STAGE_GATE");

    // Upload Campaign Deck & Influencer Plan (Excel sheet, initially unshared)
    const deckUp = await request(app)
      .post(`/api/creative-studio/clients/cA/workflows/${wfId}/decks/upload`)
      .set(asUser("staff"))
      .field("title", "Republic Day Campaign Deck")
      .attach("file", VALID_OLE2_OFFICE, { filename: "campaign.ppt", contentType: "application/vnd.ms-powerpoint" });
    expect(deckUp.status).toBe(201);

    const planUp = await request(app)
      .post(`/api/creative-studio/clients/cA/workflows/${wfId}/influencer-plans/upload`)
      .set(asUser("staff"))
      .field("title", "Creator Shortlist Q1")
      .field("planKind", "sheet")
      .attach("file", VALID_ZIP_OFFICE, {
        filename: "creators.xlsx",
        contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
    expect(planUp.status).toBe(201);
    const planId = planUp.body.influencerPlan.id;

    // External client cannot download unshared influencer plan
    const unsharedDl = await request(app)
      .get(`/api/creative-studio/clients/cA/workflows/${wfId}/files/influencerPlans/${planId}/download`)
      .set(asUser("clientA"));
    expect(unsharedDl.status).toBe(404);

    // Share influencer plan -> external client can view and download
    const sharedPlan = await request(app)
      .patch(`/api/creative-studio/clients/cA/workflows/${wfId}/influencer-plans/${planId}`)
      .set(asUser("staff"))
      .send({ shared: true });
    expect(sharedPlan.status).toBe(200);

    const sharedDl = await request(app)
      .get(`/api/creative-studio/clients/cA/workflows/${wfId}/files/influencerPlans/${planId}/download`)
      .set(asUser("clientA"));
    expect(sharedDl.status).toBe(200);
    expect(sharedDl.headers["content-type"]).toContain("spreadsheetml");

    // Cross-client isolation: Client B cannot access Client A's workflow or files
    expect((await request(app).get(`/api/creative-studio/clients/cA/workflows`).set(asUser("clientB"))).status).toBe(403);
    expect((await request(app).get(`/api/creative-studio/clients/cA/workflows/${wfId}/files/influencerPlans/${planId}/download`).set(asUser("clientB"))).status).toBe(403);

    // Step 1: Submit deck -> Client approves deck
    const subDeck = await request(app)
      .post(`/api/creative-studio/clients/cA/workflows/${wfId}/actions`)
      .set(asUser("staff"))
      .send({ revision: sharedPlan.body.workflow.revision, action: "submit_deck", approverUid: "u-clientA" });
    expect(subDeck.status).toBe(200);

    const appDeck = await request(app)
      .post(`/api/creative-studio/clients/cA/workflows/${wfId}/actions`)
      .set(asUser("clientA"))
      .send({ revision: subDeck.body.workflow.revision, action: "decide", target: "deck", decision: "approved" });
    expect(appDeck.status).toBe(200);
    expect(appDeck.body.workflow.stage).toBe("deck_approved");

    // Step 2: Merge into calendar AND submit calendar for approval in one action
    const merged = await request(app)
      .post(`/api/creative-studio/clients/cA/workflows/${wfId}/actions`)
      .set(asUser("staff"))
      .send({
        revision: appDeck.body.workflow.revision,
        action: "merge_to_calendar",
        submitForApproval: true,
        approverUid: "u-clientA",
      });
    expect(merged.status).toBe(200);
    expect(merged.body.workflow.mergedIntoCalendar.mergedCount).toBe(1);
    expect(merged.body.workflow.stage).toBe("awaiting_calendar_approval");

    // Verify deliverable marked inCalendar
    const refreshedDeliv = await request(app)
      .get(`/api/creative-studio/clients/cA/deliverables/${deliv.id}`)
      .set(asUser("staff"));
    expect(refreshedDeliv.body.deliverable.inCalendar).toBe(true);
    expect(refreshedDeliv.body.deliverable.mergedIntoCalendarByName).toBe("Priya Designer");

    // Step 3: Client approves calendar -> Final content approval unlocked
    const appCal = await request(app)
      .post(`/api/creative-studio/clients/cA/workflows/${wfId}/actions`)
      .set(asUser("clientA"))
      .send({ revision: merged.body.workflow.revision, action: "decide", target: "calendar", decision: "approved" });
    expect(appCal.status).toBe(200);
    expect(appCal.body.workflow.stage).toBe("ready_for_final_content");

    const reqFinal = await request(app)
      .post(`/api/creative-studio/clients/cA/deliverables/${deliv.id}/actions`)
      .set(asUser("staff"))
      .send({ revision: refreshedDeliv.body.deliverable.revision, action: "request_approval", phase: "final", approverUid: "u-clientA" });
    expect(reqFinal.status).toBe(200);

    // Storage reconciliation preserves workflow files
    const rec = await reconcileStorage();
    expect(rec.ok).toBe(true);
    expect(rec.orphansDeleted).toBe(0);
    expect(state.objects.size).toBe(3); // reel-cover.png + campaign.ppt + creators.xlsx
  });
});

describe("Office file validation and schema-based calendar import", () => {
  it("validates Office file signatures and rejects spoofed headers", async () => {
    const wf = (await request(app)
      .post("/api/creative-studio/clients/cA/campaigns")
      .set(asUser("staff"))
      .send({ name: "Office Check", workflowType: "bau" })).body.campaign;

    // Spoofed .xlsx without ZIP magic
    const badXlsx = await request(app)
      .post(`/api/creative-studio/clients/cA/workflows/${wf.id}/inputs/upload`)
      .set(asUser("staff"))
      .attach("file", Buffer.from("NOT_A_ZIP_FILE"), {
        filename: "spoof.xlsx",
        contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
    expect(badXlsx.status).toBe(400);

    // Spoofed .csv with MZ executable bytes
    const badCsv = await request(app)
      .post(`/api/creative-studio/clients/cA/workflows/${wf.id}/inputs/upload`)
      .set(asUser("staff"))
      .attach("file", Buffer.from("MZ\x90\x00FAKE_EXE"), {
        filename: "spoof.csv",
        contentType: "text/csv",
      });
    expect(badCsv.status).toBe(400);

    // Valid .doc (OLE2) and .csv
    const okDoc = await request(app)
      .post(`/api/creative-studio/clients/cA/workflows/${wf.id}/inputs/upload`)
      .set(asUser("staff"))
      .attach("file", VALID_OLE2_OFFICE, { filename: "legacy-brief.doc", contentType: "application/msword" });
    expect(okDoc.status).toBe(201);

    const okCsv = await request(app)
      .post(`/api/creative-studio/clients/cA/workflows/${wf.id}/inputs/upload`)
      .set(asUser("staff"))
      .attach("file", VALID_CSV, { filename: "sheet.csv", contentType: "text/csv" });
    expect(okCsv.status).toBe(201);
  });

  it("serves CSV/XLSX templates, previews mapped columns, and bulk-imports valid rows into the calendar", async () => {
    const wf = (await request(app)
      .post("/api/creative-studio/clients/cA/campaigns")
      .set(asUser("staff"))
      .send({ name: "Q4 BAU Calendar", workflowType: "bau" })).body.campaign;

    // 1. Download CSV & XLSX templates
    const csvTpl = await request(app)
      .get("/api/creative-studio/clients/cA/calendar-import/template?format=csv")
      .set(asUser("staff"));
    expect(csvTpl.status).toBe(200);
    expect(csvTpl.text).toContain("Title,Content Type,Platforms");

    const xlsxTpl = await request(app)
      .get("/api/creative-studio/clients/cA/calendar-import/template?format=xlsx")
      .set(asUser("staff"))
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => cb(null, Buffer.concat(chunks)));
      });
    expect(xlsxTpl.status).toBe(200);
    expect(Buffer.isBuffer(xlsxTpl.body)).toBe(true);
    expect(xlsxTpl.body.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))).toBe(true);

    // External clients cannot access calendar import
    expect((await request(app).get("/api/creative-studio/clients/cA/calendar-import/template").set(asUser("clientA"))).status).toBe(403);

    // 2. Build a custom-header XLSX workbook with 2 valid rows + 1 invalid row
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Plan");
    ws.addRow(["Post Name", "Format", "Channels", "Ad Placement", "Go Live Date", "Go Live Time", "Owner Email"]);
    ws.addRow(["YouTube Brand Refresh", "Banner", "YouTube", "yt_channel_banner", "2026-11-15", "11:30", "staff@ethinos.com"]);
    ws.addRow(["X Header Update", "Banner", "X", "x_header_banner", "2026-11-18", "09:00", ""]);
    ws.addRow(["", "InvalidFormat", "Instagram", "", "not-a-date", "", ""]);
    const xlsxBuf = Buffer.from(await wb.xlsx.writeBuffer());

    const mapping = JSON.stringify({
      title: "Post Name",
      type: "Format",
      platforms: "Channels",
      placements: "Ad Placement",
      plannedDate: "Go Live Date",
      plannedTime: "Go Live Time",
      ownerEmail: "Owner Email",
    });

    const preview = await request(app)
      .post("/api/creative-studio/clients/cA/calendar-import/preview")
      .set(asUser("staff"))
      .field("workflowId", wf.id)
      .field("columnMapping", mapping)
      .attach("file", xlsxBuf, {
        filename: "q4-plan.xlsx",
        contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
    expect(preview.status).toBe(200);
    expect(preview.body.totalRows).toBe(3);
    expect(preview.body.validCount).toBe(2);
    expect(preview.body.invalidCount).toBe(1);
    expect(preview.body.rows[0].parsed.type).toBe("Banner");
    expect(preview.body.rows[0].parsed.placements).toEqual(["yt_channel_banner"]);
    expect(preview.body.rows[0].parsed.plannedAt).toBe("2026-11-15T06:00:00.000Z"); // 11:30 IST = 06:00 UTC
    expect(preview.body.rows[2].valid).toBe(false);
    expect(preview.body.rows[2].errors.length).toBeGreaterThanOrEqual(2);

    // 3. Commit valid rows directly from spreadsheet upload (skipping invalid row)
    const committed = await request(app)
      .post("/api/creative-studio/clients/cA/calendar-import/commit")
      .set(asUser("staff"))
      .field("workflowId", wf.id)
      .field("columnMapping", mapping)
      .attach("file", xlsxBuf, {
        filename: "q4-plan.xlsx",
        contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
    expect(committed.status).toBe(201);
    expect(committed.body.importedCount).toBe(2);
    expect(committed.body.skippedCount).toBe(1);
    expect(committed.body.deliverables[0].inCalendar).toBe(true);
    expect(committed.body.deliverables[0].importedByName).toBe("Priya Designer");
    expect(committed.body.deliverables[0].importedBySide).toBe("agency");

    // Workflow tracker records the calendar import
    const wfTracker = await request(app)
      .get(`/api/creative-studio/clients/cA/workflows/${wf.id}/tracker`)
      .set(asUser("staff"));
    expect(wfTracker.body.tracker.some((e: any) => e.action === "calendar_imported")).toBe(true);
  });

  it("imports Asset File Name(s), Asset Link, First Comment, and Account Handle and exposes clickable calendar links to clients once shared", async () => {
    const { matchAssetFileName } = await import("../lib/creative-studio-calendar-import");
    expect(matchAssetFileName("Diwali_Hero_01.PNG", ["diwali_hero_01.png"])).toBe(true);
    expect(matchAssetFileName("diwali_hero_01.jpg", ["diwali_hero_01.png"])).toBe(true);
    expect(matchAssetFileName("other.png", ["diwali_hero_01.png"])).toBe(false);

    const wfRes = await request(app)
      .post("/api/creative-studio/clients/cA/campaigns")
      .set(asUser("staff"))
      .send({ name: "Nov BAU", workflowType: "bau" });
    const wf = wfRes.body.workflow || wfRes.body.campaign;

    const csv = [
      "Title,Content Type,Platforms,Planned Date,Planned Time,Asset File Name(s),Asset / Reference Link,Caption,First Comment,Account Handle",
      "Festive Carousel,Post,Instagram,2026-11-20,10:00,\"festive_01.png, festive_02.png\",https://drive.google.com/file/d/festive,Happy Diwali!,Shop link in bio,ethinosbrand",
    ].join("\n");

    const commitRes = await request(app)
      .post("/api/creative-studio/clients/cA/calendar-import/commit")
      .set(asUser("staff"))
      .field("workflowId", wf.id)
      .attach("file", Buffer.from(csv, "utf8"), { filename: "nov-bau.csv", contentType: "text/csv" });
    expect(commitRes.status).toBe(201);
    const item = commitRes.body.deliverables[0];
    expect(item.expectedAssetFileNames).toEqual(["festive_01.png", "festive_02.png"]);
    expect(item.assetLink).toBe("https://drive.google.com/file/d/festive");
    expect(item.firstComment).toBe("Shop link in bio");
    expect(item.profileHandle).toBe("@ethinosbrand");
    expect(item.assets.some((a: any) => a.source === "link" && a.url === "https://drive.google.com/file/d/festive")).toBe(true);
    expect(item.publishing).toMatchObject({
      status: "draft",
      accountHandle: "@ethinosbrand",
      firstComment: "Shop link in bio",
      platforms: ["Instagram"],
    });

    // Share calendar with client -> client can see clickable calendar link asset
    const wfLatest = await request(app)
      .get(`/api/creative-studio/clients/cA/workflows/${wf.id}`)
      .set(asUser("staff"));
    const shareRes = await request(app)
      .post(`/api/creative-studio/clients/cA/workflows/${wf.id}/actions`)
      .set(asUser("staff"))
      .send({ revision: wfLatest.body.workflow.revision, action: "share_calendar" });
    expect(shareRes.status).toBe(200);

    const clientList = await request(app)
      .get("/api/creative-studio/clients/cA/deliverables")
      .set(asUser("clientA"));
    expect(clientList.status).toBe(200);
    const clientItem = clientList.body.deliverables.find((d: any) => d.id === item.id);
    expect(clientItem).toBeTruthy();
    expect(clientItem.assetLink).toBe("https://drive.google.com/file/d/festive");
    expect(clientItem.assets.some((a: any) => a.url === "https://drive.google.com/file/d/festive")).toBe(true);
  });
});
