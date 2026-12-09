import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import { PassThrough, Readable } from "node:stream";

const state = vi.hoisted(() => ({
  data: {} as Record<string, any>,
  objects: new Map<string, { data: Buffer; metadata: Record<string, any> }>(),
  bucketExists: true,
  bucketAvailable: true,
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
    createReadStream: (opts?: { start?: number; end?: number }) => {
      const obj = state.objects.get(name);
      if (!obj) {
        const s = new Readable({ read() {} });
        process.nextTick(() => s.emit("error", new Error("No such object")));
        return s;
      }
      const slice = opts && typeof opts.start === "number" && typeof opts.end === "number"
        ? obj.data.subarray(opts.start, opts.end + 1)
        : obj.data;
      return Readable.from(slice);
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
import { runStorageCleanupWorker, reconcileStorage } from "../lib/creative-studio-storage";

const VALID_PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("IHDR_FAKE_PNG_DATA")]);
const VALID_JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from("JFIF_FAKE_JPG_DATA")]);
const VALID_MP4 = Buffer.concat([Buffer.from([0x00, 0x00, 0x00, 0x18]), Buffer.from("ftypisom"), Buffer.from("00000200mp41FAKE_MP4_BYTES")]);
const VALID_WEBM = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.from("FAKE_WEBM_BYTES_123456")]);
const VALID_PDF = Buffer.from("%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n", "ascii");

const app = express();
app.use(express.json());
app.use("/api/creative-studio", router);

const asUser = (token: string) => ({ Authorization: `Bearer ${token}` });

beforeEach(() => {
  state.objects.clear();
  state.bucketExists = true;
  state.bucketAvailable = true;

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
    displayName: "Client Buyer",
  }));

  state.data = {
    users: {
      "u-staff": { id: "u-staff", name: "Staff Designer", email: "staff@ethinos.com", role: "Employee", department: "Design", assignedProjects: ["Client A"], active: true },
      "u-admin": { id: "u-admin", name: "Admin User", email: "admin@ethinos.com", role: "Admin", department: "Operations", assignedProjects: ["Client A"], active: true },
    },
    clients: {
      cA: { id: "cA", name: "Client A", ownerIds: ["u-admin"] },
      cB: { id: "cB", name: "Client B", ownerIds: ["u-admin"] },
    },
    clientPortalUsers: {
      "u-clientA": { uid: "u-clientA", email: "buyer@clienta.com", disabled: false, status: "active", clientIds: ["cA"], name: "Buyer A" },
      "u-clientB": { uid: "u-clientB", email: "other@clientb.com", disabled: false, status: "active", clientIds: ["cB"], name: "Buyer B" },
    },
    creativeStudio: {
      configs: {
        cA: { enabled: true, timezone: "Asia/Kolkata", editorIds: ["u-staff"], ownerIds: ["u-admin"] },
        cB: { enabled: true, timezone: "Asia/Kolkata", editorIds: [], ownerIds: ["u-admin"] },
      },
      items: {
        cA: {
          d1: {
            id: "d1", clientId: "cA", title: "Meta Launch Carousel", type: "Carousel", ownerId: "u-staff",
            brief: "INTERNAL_SECRET_BRIEF", caption: "Hello India! नमस्ते 🚀", description: "Launch hero carousel",
            hashtags: ["#Launch", "#Meta"], platforms: ["Instagram", "Facebook"], previewSpecId: "ig_carousel-4x5",
            revision: 1, stage: "internal_draft", shared: false, archived: false, scheduled: null,
            timezone: "Asia/Kolkata", assets: {}, approvals: {}, createdAt: 1000, updatedAt: 1000,
          },
        },
      },
      campaigns: {
        cA: {
          campOld: { id: "campOld", clientId: "cA", name: "Old Q1", archived: true, archivedAt: Date.now() - 120 * 86400000, revision: 1, createdAt: 1000, updatedAt: 1000 },
        },
      },
      repository: {},
      storage: {
        settings: {
          capacityCapBytes: 500 * 1024 * 1024,
          warnThresholdPct: 80,
          criticalThresholdPct: 90,
          autoPurgeEnabled: false,
          trashRetentionDays: 30,
          archiveReviewMonths: 3,
          autoExpireArchivedEnabled: false,
          archivedRetentionMonths: 3,
        },
        state: { liveBytes: 0, trashBytes: 0, reservedBytes: 0, usageState: "known" },
      },
    },
  };
});

describe("Creative Studio multi-format uploads, carousels, redaction & streaming", () => {
  it("accepts PNG, JPG, MP4, WebM, and PDF in the repository and rejects spoofed magic bytes", async () => {
    const cases = [
      { buf: VALID_PNG, name: "hero.png", ct: "image/png", expectedKind: "image" },
      { buf: VALID_JPG, name: "feed.jpg", ct: "image/jpeg", expectedKind: "image" },
      { buf: VALID_MP4, name: "reel.mp4", ct: "video/mp4", expectedKind: "video" },
      { buf: VALID_WEBM, name: "story.webm", ct: "video/webm", expectedKind: "video" },
      { buf: VALID_PDF, name: "deck.pdf", ct: "application/pdf", expectedKind: "pdf" },
    ];
    for (const c of cases) {
      const res = await request(app)
        .post("/api/creative-studio/clients/cA/repository/files")
        .set(asUser("staff"))
        .field("title", c.name)
        .field("campaignId", "__always_on__")
        .attach("file", c.buf, { filename: c.name, contentType: c.ct });
      expect(res.status, c.name).toBe(201);
      expect(res.body.entry.kind).toBe(c.expectedKind);
      expect(res.body.entry.mimeType).toBe(c.ct);
      expect(res.body.entry.campaignId).toBe("__always_on__");
      expect(res.body.entry.objectPath).toBeUndefined();
    }

    // Spoofed PNG bytes claiming to be MP4 -> rejected 400 and no object left behind
    const beforeCount = state.objects.size;
    const spoofed = await request(app)
      .post("/api/creative-studio/clients/cA/repository/files")
      .set(asUser("staff"))
      .field("title", "Spoofed")
      .attach("file", VALID_PNG, { filename: "fake.mp4", contentType: "video/mp4" });
    expect(spoofed.status).toBe(400);
    expect(spoofed.body.error).toMatch(/signature/i);
    expect(state.objects.size).toBe(beforeCount);
  });

  it("uploads multi-slide carousel directly onto a deliverable, reorders slides, and redacts internal slideNote from clients", async () => {
    // Upload Slide 1 (PNG) with altText + internal slideNote
    const u1 = await request(app)
      .post("/api/creative-studio/clients/cA/deliverables/d1/assets/upload")
      .set(asUser("staff"))
      .field("revision", "1")
      .field("phase", "reference")
      .field("kind", "slide")
      .field("label", "Slide 1 Hero")
      .field("slideOrder", "1")
      .field("altText", "Festive product hero banner")
      .field("slideNote", "INTERNAL_SLIDE_SECRET_DO_NOT_LEAK")
      .attach("file", VALID_PNG, { filename: "slide1.png", contentType: "image/png" });
    expect(u1.status).toBe(201);
    expect(u1.body.asset.slideNote).toBe("INTERNAL_SLIDE_SECRET_DO_NOT_LEAK");
    expect(u1.body.asset.objectPath).toBeUndefined();
    const asset1Id = u1.body.asset.id;

    // Upload Slide 2 (MP4 video slide)
    const u2 = await request(app)
      .post("/api/creative-studio/clients/cA/deliverables/d1/assets/upload")
      .set(asUser("staff"))
      .field("revision", String(u1.body.deliverable.revision))
      .field("phase", "reference")
      .field("kind", "slide")
      .field("label", "Slide 2 Reel Clip")
      .field("slideOrder", "2")
      .field("altText", "Product unboxing clip")
      .field("slideNote", "INTERNAL_VIDEO_NOTE")
      .attach("file", VALID_MP4, { filename: "slide2.mp4", contentType: "video/mp4" });
    expect(u2.status).toBe(201);
    const asset2Id = u2.body.asset.id;

    // Reorder slides: swap Slide 2 before Slide 1
    const reordered = await request(app)
      .patch("/api/creative-studio/clients/cA/deliverables/d1/assets/reorder")
      .set(asUser("staff"))
      .send({
        revision: u2.body.deliverable.revision,
        phase: "reference",
        slides: [
          { assetId: asset2Id, slideOrder: 1 },
          { assetId: asset1Id, slideOrder: 2 },
        ],
      });
    expect(reordered.status).toBe(200);
    expect(reordered.body.deliverable.assets.map((a: any) => a.id)).toEqual([asset2Id, asset1Id]);

    // External client CANNOT stream unsubmitted asset before approval is requested
    const blockedBeforeShare = await request(app)
      .get(`/api/creative-studio/clients/cA/deliverables/d1/assets/${asset1Id}/content`)
      .set(asUser("clientA"));
    expect([403, 404]).toContain(blockedBeforeShare.status);

    // Staff requests reference approval for Client A
    const reqApproval = await request(app)
      .post("/api/creative-studio/clients/cA/deliverables/d1/actions")
      .set(asUser("staff"))
      .send({
        revision: reordered.body.deliverable.revision,
        action: "request_approval",
        phase: "reference",
        approverUid: "u-clientA",
      });
    expect(reqApproval.status).toBe(200);

    // External client listing MUST NOT contain slideNote, brief, or objectPath, but MUST contain altText, hashtags, description
    const clientList = await request(app)
      .get("/api/creative-studio/clients/cA/deliverables")
      .set(asUser("clientA"));
    expect(clientList.status).toBe(200);
    const bodyText = JSON.stringify(clientList.body);
    expect(bodyText).not.toContain("INTERNAL_SLIDE_SECRET_DO_NOT_LEAK");
    expect(bodyText).not.toContain("INTERNAL_VIDEO_NOTE");
    expect(bodyText).not.toContain("INTERNAL_SECRET_BRIEF");
    expect(bodyText).not.toContain("creative-studio-deliverables/");
    expect(clientList.body.deliverables[0].hashtags).toEqual(["#Launch", "#Meta"]);
    expect(clientList.body.deliverables[0].assets[0].altText).toBe("Product unboxing clip");

    // Assigned external client CAN stream the submitted video with Range support
    const streamRange = await request(app)
      .get(`/api/creative-studio/clients/cA/deliverables/d1/assets/${asset2Id}/content`)
      .set(asUser("clientA"))
      .set("Range", "bytes=0-11");
    expect(streamRange.status).toBe(206);
    expect(streamRange.headers["content-type"]).toBe("video/mp4");
    expect(streamRange.headers["content-range"]).toBe(`bytes 0-11/${VALID_MP4.length}`);

    // Cross-client external user (Client B) is blocked
    const crossClient = await request(app)
      .get(`/api/creative-studio/clients/cA/deliverables/d1/assets/${asset2Id}/content`)
      .set(asUser("clientB"));
    expect(crossClient.status).toBe(403);
  });

  it("cleans up uploaded GCS object on revision conflict (409) and counts deliverable media in reconcileStorage", async () => {
    // Stale revision 99 -> 409 and object must be deleted
    const conflict = await request(app)
      .post("/api/creative-studio/clients/cA/deliverables/d1/assets/upload")
      .set(asUser("staff"))
      .field("revision", "99")
      .field("phase", "reference")
      .field("kind", "cover")
      .field("label", "Reel Cover")
      .attach("file", VALID_JPG, { filename: "cover.jpg", contentType: "image/jpeg" });
    expect(conflict.status).toBe(409);
    expect(state.objects.size).toBe(0);

    // Valid upload is preserved and counted by reconcileStorage
    const ok = await request(app)
      .post("/api/creative-studio/clients/cA/deliverables/d1/assets/upload")
      .set(asUser("staff"))
      .field("revision", "1")
      .field("phase", "reference")
      .field("kind", "cover")
      .field("label", "Reel Cover")
      .attach("file", VALID_JPG, { filename: "cover.jpg", contentType: "image/jpeg" });
    expect(ok.status).toBe(201);

    // Duplicated deliverable's copied uploaded asset must stream with 200 (not 403)
    const dup = await request(app)
      .post("/api/creative-studio/clients/cA/deliverables/d1/actions")
      .set(asUser("staff"))
      .send({ revision: ok.body.deliverable.revision, action: "duplicate" });
    expect(dup.status).toBe(201);
    const dupDeliverable = dup.body.deliverable;
    const dupAssetId = dupDeliverable.assets[0].id;
    const dupStream = await request(app)
      .get(`/api/creative-studio/clients/cA/deliverables/${dupDeliverable.id}/assets/${dupAssetId}/content`)
      .set(asUser("staff"));
    expect(dupStream.status).toBe(200);
    expect(dupStream.headers["content-type"]).toBe("image/jpeg");

    const rec = await reconcileStorage();
    expect(rec.ok).toBe(true);
    expect(state.data.creativeStudio.storage.state.liveBytes).toBe(VALID_JPG.length);
  });

  it("enforces archived-campaign expiry and keep-authorization on uploaded image/video repository files", async () => {
    // Upload while campaign is active, then archive the campaign 120 days ago
    state.data.creativeStudio.campaigns.cA.campOld.archived = false;
    state.data.creativeStudio.campaigns.cA.campOld.archivedAt = null;
    const up = await request(app)
      .post("/api/creative-studio/clients/cA/repository/files")
      .set(asUser("staff"))
      .field("title", "Archived Campaign Video")
      .field("campaignId", "campOld")
      .attach("file", VALID_MP4, { filename: "old-reel.mp4", contentType: "video/mp4" });
    expect(up.status).toBe(201);
    const entryId = up.body.entry.id;

    state.data.creativeStudio.campaigns.cA.campOld.archived = true;
    state.data.creativeStudio.campaigns.cA.campOld.archivedAt = Date.now() - 120 * 86400000;

    // Enable auto-expire archived (confirmed 10 days ago to satisfy 7-day safety floor)
    state.data.creativeStudio.storage.settings.autoExpireArchivedEnabled = true;
    state.data.creativeStudio.storage.settings.autoExpireConfirmedAt = Date.now() - 10 * 86400000;

    // Repository listing must expose expiresAt and autoExpireActive for uploaded video/image entries
    const repoList = await request(app)
      .get("/api/creative-studio/clients/cA/repository")
      .set(asUser("admin"));
    expect(repoList.status).toBe(200);
    const listedVideo = repoList.body.entries.find((e: any) => e.id === entryId);
    expect(listedVideo.expiresAt).toBeTypeOf("number");
    expect(listedVideo.autoExpireActive).toBe(true);

    // Authorize keep protects the video from auto-expiry
    const retain = await request(app)
      .patch(`/api/creative-studio/clients/cA/repository/${entryId}`)
      .set(asUser("admin"))
      .send({ revision: 1, retained: true });
    expect(retain.status).toBe(200);
    expect(retain.body.entry.retained).toBe(true);

    const run1 = await runStorageCleanupWorker();
    expect(run1.expiredCount).toBe(0);

    // Removing keep allows auto-expiry to move the video to recoverable trash
    await request(app)
      .patch(`/api/creative-studio/clients/cA/repository/${entryId}`)
      .set(asUser("admin"))
      .send({ revision: 2, retained: false });
    const run2 = await runStorageCleanupWorker();
    expect(run2.expiredCount).toBe(1);
    expect(state.data.creativeStudio.repository.cA?.[entryId]).toBeUndefined();
    expect(state.objects.size).toBe(0);
  });
});
