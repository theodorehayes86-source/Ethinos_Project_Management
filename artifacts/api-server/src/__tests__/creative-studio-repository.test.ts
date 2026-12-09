import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import { PassThrough, Readable } from "node:stream";
import { readFileSync } from "node:fs";

const state = vi.hoisted(() => ({
  data: {} as Record<string, any>,
  objects: new Map<string, { data: Buffer; metadata: Record<string, any> }>(),
  bucketExists: true,
  bucketAvailable: true,
  bucketName: "test-studio-bucket",
  failUploadOnWrite: false,
  failDelete: false,
  verify: vi.fn(),
  getUser: vi.fn(),
  send: vi.fn(),
  configured: vi.fn(),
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
      stream.on("data", (chunk: Buffer) => {
        if (state.failUploadOnWrite) {
          stream.destroy(new Error("Simulated GCS write failure"));
          return;
        }
        chunks.push(Buffer.from(chunk));
      });
      stream.on("finish", () => {
        if (!state.failUploadOnWrite) {
          state.objects.set(name, {
            data: Buffer.concat(chunks),
            metadata: opts?.metadata || {},
          });
        }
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
    exists: async () => {
      if (!state.bucketAvailable) throw new Error("GCS outage");
      return [state.objects.has(name)];
    },
    delete: async () => {
      if (!state.bucketAvailable || state.failDelete) throw new Error("GCS delete failed");
      state.objects.delete(name);
      return [{}];
    },
  });

  const bucket = (_name?: string) => ({
    name: state.bucketName,
    exists: async () => {
      if (!state.bucketAvailable) throw new Error("GCS outage");
      return [state.bucketExists];
    },
    getMetadata: async () => {
      if (!state.bucketAvailable) throw new Error("GCS outage");
      return [{ location: "ASIA-SOUTH1", storageClass: "STANDARD", versioning: { enabled: false }, softDeletePolicy: { retentionDurationSeconds: "604800" } }];
    },
    getFiles: async (opts?: { prefix?: string }) => {
      if (!state.bucketAvailable) throw new Error("GCS outage");
      const prefix = opts?.prefix || "";
      const files = [...state.objects.keys()]
        .filter(k => k.startsWith(prefix))
        .map(k => makeFile(k));
      return [files];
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

vi.mock("../lib/microsoft-graph", () => ({ sendEmail: state.send, isEmailConfigured: state.configured }));
vi.mock("../lib/logger", () => ({ logger: { warn: vi.fn(), info: vi.fn(), debug: vi.fn(), error: vi.fn() } }));

import router from "../routes/creative-studio";
import { runStorageCleanupWorker } from "../lib/creative-studio-storage";

const app = express();
app.use(express.json({ limit: "256kb" }));
app.use("/studio", router);

const api = (method: "get" | "post" | "patch" | "put" | "delete", path: string, body?: object) =>
  request(app)[method](`/studio${path}`).set("Authorization", "Bearer test").send(body);

const staffAdmin = { uid: "staffAuth", email: "admin@ethinos.com" };
const staffEditor = { uid: "editorAuth", email: "editor@ethinos.com" };
const staffBh = { uid: "bhAuth", email: "bh@ethinos.com" };
const externalClient = { uid: "external", email: "client@example.test", email_verified: true };

const VALID_PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n");

beforeEach(() => {
  vi.clearAllMocks();
  state.objects.clear();
  state.bucketExists = true;
  state.bucketAvailable = true;
  state.bucketName = "test-studio-bucket";
  state.failUploadOnWrite = false;
  state.failDelete = false;
  state.verify.mockResolvedValue(staffAdmin);
  state.getUser.mockResolvedValue({ email: externalClient.email, emailVerified: true, disabled: false });
  state.configured.mockReturnValue(true);
  state.data = {
    users: {
      staff: { id: "staff", name: "Administrator", email: staffAdmin.email, role: "Admin" },
      editor: { id: "editor", name: "Editor", email: staffEditor.email, role: "Executive", assignedProjects: ["Alpha"] },
      bh: { id: "bh", name: "BH Owner", email: staffBh.email, role: "Business Head" },
    },
    clients: {
      a: { id: "a", name: "Alpha", ownerIds: ["bh"] },
      b: { id: "b", name: "Beta" },
    },
    clientPortalUsers: {
      external: { email: externalClient.email, disabled: false, clientIds: ["a"] },
    },
    creativeStudio: {
      configs: {
        a: { enabled: true, editorIds: ["editor"] },
        b: { enabled: true, editorIds: [] },
      },
      items: {
        a: {
          item1: {
            id: "item1", clientId: "a", title: "Legacy Post", type: "Post", ownerId: "staff",
            brief: "Internal brief", caption: "Caption", revision: 1, stage: "final_approved",
            shared: true, archived: false, scheduled: { at: 1000, actor: "staff", link: "https://example.test/post" },
            timezone: "Asia/Kolkata", platforms: ["Instagram"], assets: {},
            approvals: { final: { status: "approved", at: 900 } }, createdAt: 1, updatedAt: 1,
          },
        },
      },
    },
  };
});

describe("Campaigns CRUD, permissions, archive & deliverable labeling", () => {
  it("supports settings-manager create/rename/archive/restore and editor inline create without admin rights", async () => {
    // Editor can create inline
    state.verify.mockResolvedValue(staffEditor);
    const created = await api("post", "/clients/a/campaigns", { name: "Diwali 2026" });
    expect(created.status).toBe(201);
    const cId = created.body.campaign.id;
    expect(created.body.campaign).toMatchObject({ clientId: "a", name: "Diwali 2026", archived: false, revision: 1 });

    // Duplicate name (case-insensitive) rejected with 409
    const dup = await api("post", "/clients/a/campaigns", { name: "  diwali 2026 " });
    expect(dup.status).toBe(409);

    // Editor cannot rename or archive (settings manager only)
    const deniedRename = await api("patch", `/clients/a/campaigns/${cId}`, { revision: 1, name: "Diwali Renamed" });
    expect(deniedRename.status).toBe(403);

    // BH settings manager can rename, archive, restore
    state.verify.mockResolvedValue(staffBh);
    const renamed = await api("patch", `/clients/a/campaigns/${cId}`, { revision: 1, name: "Diwali Festive" });
    expect(renamed.status).toBe(200);
    expect(renamed.body.campaign).toMatchObject({ name: "Diwali Festive", revision: 2 });

    // Stale revision conflict
    const stale = await api("patch", `/clients/a/campaigns/${cId}`, { revision: 1, archived: true });
    expect(stale.status).toBe(409);

    // Archive & restore
    const archived = await api("patch", `/clients/a/campaigns/${cId}`, { revision: 2, archived: true });
    expect(archived.status).toBe(200);
    expect(archived.body.campaign.archived).toBe(true);
    expect(typeof archived.body.campaign.archivedAt).toBe("number");

    const restored = await api("patch", `/clients/a/campaigns/${cId}`, { revision: 3, archived: false });
    expect(restored.status).toBe(200);
    expect(restored.body.campaign.archived).toBe(false);
    expect(restored.body.campaign.archivedAt).toBeNull();
  });

  it("denies external clients and revoked staff from campaign and repository endpoints", async () => {
    state.verify.mockResolvedValue(externalClient);
    expect((await api("get", "/clients/a/campaigns")).status).toBe(403);
    expect((await api("post", "/clients/a/campaigns", { name: "Nope" })).status).toBe(403);
    expect((await api("get", "/clients/a/repository")).status).toBe(403);
    expect((await api("get", "/storage/overview")).status).toBe(403);

    // Revoked staff
    state.verify.mockResolvedValue(staffEditor);
    state.data.users.editor.assignedProjects = [];
    expect((await api("get", "/clients/a/campaigns")).status).toBe(403);
    expect((await api("get", "/clients/a/repository")).status).toBe(403);
  });

  it("validates deliverable campaignId, preserves approvals on campaign-only edit, and hides campaignId from client projection", async () => {
    const campA = (await api("post", "/clients/a/campaigns", { name: "Q4 Launch" })).body.campaign;
    const campB = (await api("post", "/clients/b/campaigns", { name: "Beta Only" })).body.campaign;

    // Cross-client campaign rejected
    const cross = await api("patch", "/clients/a/deliverables/item1", { revision: 1, campaignId: campB.id });
    expect(cross.status).toBe(400);

    // Campaign-only edit preserves final_approved stage & scheduled state
    const labeled = await api("patch", "/clients/a/deliverables/item1", { revision: 1, campaignId: campA.id });
    expect(labeled.status).toBe(200);
    expect(labeled.body.deliverable.campaignId).toBe(campA.id);
    expect(labeled.body.deliverable.stage).toBe("final_approved");
    expect(labeled.body.deliverable.scheduled).toMatchObject({ link: "https://example.test/post" });

    // External client & ?preview=client must not expose campaignId
    const preview = await api("get", "/clients/a/deliverables?preview=client");
    expect(preview.status).toBe(200);
    expect(preview.body.deliverables[0]).not.toHaveProperty("campaignId");

    state.verify.mockResolvedValue(externalClient);
    const ext = await api("get", "/clients/a/deliverables");
    expect(ext.status).toBe(200);
    expect(ext.body.deliverables[0]).not.toHaveProperty("campaignId");

    // Archive campaign: cannot newly assign, but existing deliverable keeps it; duplicate clears archived campaignId
    state.verify.mockResolvedValue(staffAdmin);
    await api("patch", `/clients/a/campaigns/${campA.id}`, { revision: 1, archived: true });
    const createWithArchived = await api("post", "/clients/a/deliverables", {
      title: "New Post", type: "Post", ownerId: "staff", brief: "Brief", campaignId: campA.id,
    });
    expect(createWithArchived.status).toBe(409);

    const dup = await api("post", "/clients/a/deliverables/item1/actions", { revision: 2, action: "duplicate" });
    expect(dup.status).toBe(201);
    expect(dup.body.deliverable.campaignId).toBeNull();
  });
});

describe("Repository links, private PDF uploads, validation, downloads & isolation", () => {
  it("supports HTTPS links, search/filter, editing, revision conflicts and deletion", async () => {
    const camp = (await api("post", "/clients/a/campaigns", { name: "Brand Refresh" })).body.campaign;

    // Rejects non-HTTPS
    expect((await api("post", "/clients/a/repository/links", { title: "Bad", url: "http://example.com" })).status).toBe(400);
    expect((await api("post", "/clients/a/repository/links", { title: "Bad", url: "javascript:alert(1)" })).status).toBe(400);

    const link = await api("post", "/clients/a/repository/links", {
      title: "Brand Guidelines Deck",
      url: "https://example.test/brand-deck",
      description: "Master typography and tone",
      campaignId: camp.id,
    });
    expect(link.status).toBe(201);
    const id = link.body.entry.id;

    // Missing campaignId rejected with 400 CAMPAIGN_REQUIRED
    const missingCamp = await api("post", "/clients/a/repository/links", {
      title: "No Campaign",
      url: "https://example.test/no-camp",
    });
    expect(missingCamp.status).toBe(400);
    expect(missingCamp.body.code).toBe("CAMPAIGN_REQUIRED");

    // Always-on / Brand-wide link
    const alwaysOn = await api("post", "/clients/a/repository/links", {
      title: "General Reference",
      url: "https://example.test/general",
      campaignId: "__always_on__",
    });
    expect(alwaysOn.status).toBe(201);
    expect(alwaysOn.body.entry.campaignId).toBe("__always_on__");

    // Search & filter
    const filteredCamp = await api("get", `/clients/a/repository?campaignId=${camp.id}`);
    expect(filteredCamp.body.entries).toHaveLength(1);
    expect(filteredCamp.body.entries[0].id).toBe(id);

    const alwaysOnList = await api("get", "/clients/a/repository?campaignId=__always_on__");
    expect(alwaysOnList.body.entries).toHaveLength(1);
    expect(alwaysOnList.body.entries[0].title).toBe("General Reference");

    const searched = await api("get", "/clients/a/repository?q=typography");
    expect(searched.body.entries).toHaveLength(1);

    // Clearing campaignId on edit is rejected
    expect((await api("patch", `/clients/a/repository/${id}`, { revision: 1, campaignId: null })).status).toBe(400);

    // Edit metadata & stale revision conflict
    const edited = await api("patch", `/clients/a/repository/${id}`, { revision: 1, title: "Brand Guidelines v2" });
    expect(edited.status).toBe(200);
    expect(edited.body.entry.revision).toBe(2);
    expect((await api("patch", `/clients/a/repository/${id}`, { revision: 1, title: "Stale" })).status).toBe(409);

    // Delete link
    const del = await api("delete", `/clients/a/repository/${id}?revision=2`);
    expect(del.status).toBe(200);
    expect(del.body.trashed).toBe(false);
  });

  it("validates PDF extension, MIME, magic header, size limit, streams to private storage, downloads with safe headers, and enforces isolation", async () => {
    // Invalid extension / MIME
    const badExt = await request(app)
      .post("/studio/clients/a/repository/files")
      .set("Authorization", "Bearer test")
      .field("title", "Not a PDF")
      .attach("file", Buffer.from("hello"), { filename: "notes.txt", contentType: "text/plain" });
    expect(badExt.status).toBe(400);

    // Forged magic header
    const forged = await request(app)
      .post("/studio/clients/a/repository/files")
      .set("Authorization", "Bearer test")
      .field("title", "Forged PDF")
      .attach("file", Buffer.from("NOT_A_PDF_HEADER"), { filename: "fake.pdf", contentType: "application/pdf" });
    expect(forged.status).toBe(400);
    expect(state.objects.size).toBe(0);

    // Oversized >20 MB rejected with 413 and cleaned up
    const huge = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(20 * 1024 * 1024 + 1024, 65)]);
    const over = await request(app)
      .post("/studio/clients/a/repository/files")
      .set("Authorization", "Bearer test")
      .field("title", "Huge PDF")
      .attach("file", huge, { filename: "huge.pdf", contentType: "application/pdf" });
    expect(over.status).toBe(413);
    expect(state.objects.size).toBe(0);

    // Valid PDF upload
    const uploaded = await request(app)
      .post("/studio/clients/a/repository/files")
      .set("Authorization", "Bearer test")
      .field("title", "Q4 Media Deck")
      .field("description", "Approved internal deck")
      .field("campaignId", "__always_on__")
      .field("idempotencyKey", "idem-upload-1")
      .attach("file", VALID_PDF, { filename: "q4-deck.pdf", contentType: "application/pdf" });
    expect(uploaded.status).toBe(201);
    const entry = uploaded.body.entry;
    expect(entry).toMatchObject({ kind: "pdf", title: "Q4 Media Deck", fileName: "q4-deck.pdf", sizeBytes: VALID_PDF.length, campaignId: "__always_on__" });
    expect(entry).not.toHaveProperty("objectPath");
    expect(state.objects.size).toBe(1);

    // Idempotent retry returns the same entry without duplicating storage
    const retry = await request(app)
      .post("/studio/clients/a/repository/files")
      .set("Authorization", "Bearer test")
      .field("title", "Q4 Media Deck")
      .field("campaignId", "__always_on__")
      .field("idempotencyKey", "idem-upload-1")
      .attach("file", VALID_PDF, { filename: "q4-deck.pdf", contentType: "application/pdf" });
    expect(retry.status).toBe(200);
    expect(retry.body.entry.id).toBe(entry.id);
    expect(state.objects.size).toBe(1);

    // Authenticated download with safe headers
    const dl = await request(app)
      .get(`/studio/clients/a/repository/${entry.id}/download`)
      .set("Authorization", "Bearer test");
    expect(dl.status).toBe(200);
    expect(dl.headers["content-type"]).toContain("application/pdf");
    expect(dl.headers["content-disposition"]).toContain("attachment");
    expect(dl.headers["x-content-type-options"]).toBe("nosniff");
    expect(dl.headers["cache-control"]).toContain("no-store");

    // Cross-client guessing denied
    expect((await api("get", `/clients/b/repository/${entry.id}/download`)).status).toBe(404);

    // External client denied
    state.verify.mockResolvedValue(externalClient);
    expect((await api("get", `/clients/a/repository/${entry.id}/download`)).status).toBe(403);
  });

  it("releases reservation and cleans up orphan when storage write fails", async () => {
    state.failUploadOnWrite = true;
    const failed = await request(app)
      .post("/studio/clients/a/repository/files")
      .set("Authorization", "Bearer test")
      .field("title", "Will Fail")
      .attach("file", VALID_PDF, { filename: "fail.pdf", contentType: "application/pdf" });
    expect(failed.status).toBe(503);
    expect(state.objects.size).toBe(0);
    const list = await api("get", "/clients/a/repository");
    expect(list.body.entries).toHaveLength(0);
    const reservations = state.data.creativeStudio?.storage?.reservations || {};
    expect(Object.keys(reservations)).toHaveLength(0);
  });
});

describe("Storage controls, quota admission, outages, trash/restore/purge, retention & reconciliation", () => {
  it("blocks PDF uploads at 100% app cap while keeping HTTPS links and existing downloads usable", async () => {
    // Upload one valid PDF first
    const first = await request(app)
      .post("/studio/clients/a/repository/files")
      .set("Authorization", "Bearer test")
      .field("title", "First PDF")
      .field("campaignId", "__always_on__")
      .attach("file", VALID_PDF, { filename: "first.pdf", contentType: "application/pdf" });
    expect(first.status).toBe(201);
    const firstId = first.body.entry.id;

    // Set app cap to 1 MB and simulate near-full live usage so next upload exceeds 100% cap
    state.data.creativeStudio.storage.settings = {
      capacityCapBytes: 1024 * 1024,
      archiveReviewMonths: 12,
      trashRetentionDays: 30,
      autoPurgeEnabled: false,
    };
    state.data.creativeStudio.storage.state.liveBytes = 1024 * 1024 - 10;

    // Second PDF upload blocked with 507 CAPACITY_EXCEEDED
    const blocked = await request(app)
      .post("/studio/clients/a/repository/files")
      .set("Authorization", "Bearer test")
      .field("title", "Blocked PDF")
      .field("campaignId", "__always_on__")
      .attach("file", VALID_PDF, { filename: "second.pdf", contentType: "application/pdf" });
    expect(blocked.status).toBe(507);
    expect(blocked.body.code).toBe("APP_CAPACITY_EXCEEDED");

    // HTTPS links and existing downloads still work
    const link = await api("post", "/clients/a/repository/links", { title: "Still works", url: "https://example.test/ok", campaignId: "__always_on__" });
    expect(link.status).toBe(201);
    const dl = await api("get", `/clients/a/repository/${firstId}/download`);
    expect(dl.status).toBe(200);
  });

  it("handles storage outage distinctly from app capacity without showing zero usage or deleting files", async () => {
    await request(app)
      .post("/studio/clients/a/repository/files")
      .set("Authorization", "Bearer test")
      .field("title", "Saved PDF")
      .field("campaignId", "__always_on__")
      .attach("file", VALID_PDF, { filename: "saved.pdf", contentType: "application/pdf" });

    state.bucketAvailable = false;
    const overview = await api("get", "/storage/overview");
    expect(overview.status).toBe(200);
    expect(overview.body.health.status).toBe("unavailable");
    expect(overview.body.usage.state).toBe("unknown");
    expect(overview.body.usage.liveBytes).toBeNull();
    expect(overview.body.warnings.some((w: any) => w.kind === "storage_unavailable")).toBe(true);

    // Upload fails with 503 STORAGE_UNAVAILABLE (not 409 CAPACITY_EXCEEDED)
    const upload = await request(app)
      .post("/studio/clients/a/repository/files")
      .set("Authorization", "Bearer test")
      .field("title", "During Outage")
      .field("campaignId", "__always_on__")
      .attach("file", VALID_PDF, { filename: "outage.pdf", contentType: "application/pdf" });
    expect(upload.status).toBe(503);
    expect(upload.body.code).toBe("STORAGE_UNAVAILABLE");

    // Maintenance does not delete anything during outage
    const maint = await runStorageCleanupWorker();
    expect(maint.purgedCount).toBe(0);
    expect(state.objects.size).toBe(1);
  });

  it("moves removed PDFs to recoverable trash, supports restore, requires opt-in confirmation for auto-purge, and enforces 7-day pre-deletion floor", async () => {
    const uploaded = await request(app)
      .post("/studio/clients/a/repository/files")
      .set("Authorization", "Bearer test")
      .field("title", "Deck A")
      .field("campaignId", "__always_on__")
      .attach("file", VALID_PDF, { filename: "deck-a.pdf", contentType: "application/pdf" });
    const id = uploaded.body.entry.id;

    // Removing a PDF moves it to trash (object still in storage)
    const trashed = await api("delete", `/clients/a/repository/${id}?revision=1`);
    expect(trashed.status).toBe(200);
    expect(trashed.body.trashed).toBe(true);
    expect(trashed.body.entry.trashedAt).toBeTypeOf("number");
    expect(trashed.body.entry.scheduledPurgeAt).toBeNull(); // auto-purge disabled by default
    expect(state.objects.size).toBe(1);

    // Enabling auto-purge without explicit confirmation is rejected
    const unconfirmed = await api("put", "/storage/settings", { autoPurgeEnabled: true, trashRetentionDays: 30 });
    expect(unconfirmed.status).toBe(400);

    // Enabling with confirmation succeeds and sets scheduledPurgeAt with >=7-day floor
    const enabled = await api("put", "/storage/settings", { autoPurgeEnabled: true, confirmAutoPurge: true, trashRetentionDays: 30 });
    expect(enabled.status).toBe(200);
    expect(enabled.body.settings.autoPurgeEnabled).toBe(true);

    // Shortening retention period never immediately purges existing trashed files (>= 7 days from now)
    const nowBefore = Date.now();
    const shortened = await api("put", "/storage/settings", { trashRetentionDays: 7 });
    expect(shortened.status).toBe(200);
    const trashedRecord = state.data.creativeStudio.repository.a[id];
    expect(trashedRecord.scheduledPurgeAt).toBeGreaterThanOrEqual(nowBefore + 7 * 86400000 - 5000);

    // Overview surfaces 7-day pre-deletion warning when scheduledPurgeAt is within 7 days
    trashedRecord.scheduledPurgeAt = Date.now() + 2 * 86400000;
    const overview = await api("get", "/storage/overview");
    expect(overview.body.warnings.some((w: any) => w.kind === "upcoming_purge")).toBe(true);

    // Retained files are skipped by maintenance even when past scheduledPurgeAt
    trashedRecord.retained = true;
    trashedRecord.trashedAt = Date.now() - 10 * 86400000;
    trashedRecord.scheduledPurgeAt = Date.now() - 1000;
    const skippedMaint = await runStorageCleanupWorker();
    expect(skippedMaint.purgedCount).toBe(0);
    expect(state.objects.size).toBe(1);

    // Restore from trash works
    const restored = await api("post", `/clients/a/repository/${id}/restore`, { revision: trashedRecord.revision });
    expect(restored.status).toBe(200);
    expect(restored.body.entry.trashedAt).toBeNull();

    // Trash again, remove hold, backdate >7d & set due -> maintenance purges it (restart-recoverable)
    const trashed2 = await api("delete", `/clients/a/repository/${id}?revision=${restored.body.entry.revision}`);
    expect(trashed2.status).toBe(200);
    state.data.creativeStudio.repository.a[id].retained = false;
    state.data.creativeStudio.repository.a[id].trashedAt = Date.now() - 10 * 86400000;
    state.data.creativeStudio.repository.a[id].scheduledPurgeAt = Date.now() - 5000;
    const purgedMaint = await runStorageCleanupWorker();
    expect(purgedMaint.purgedCount).toBe(1);
    expect(state.objects.size).toBe(0);
    expect(state.data.creativeStudio.repository.a?.[id]).toBeUndefined();
  });

  it("reconciles counters with stored objects and flags archived-campaign files past review period without deleting them", async () => {
    const camp = (await api("post", "/clients/a/campaigns", { name: "Old 2024 Campaign" })).body.campaign;
    const uploaded = await request(app)
      .post("/studio/clients/a/repository/files")
      .set("Authorization", "Bearer test")
      .field("title", "Old Deck")
      .field("campaignId", camp.id)
      .attach("file", VALID_PDF, { filename: "old.pdf", contentType: "application/pdf" });
    expect(uploaded.status).toBe(201);

    // Archive campaign and backdate archivedAt by 14 months
    await api("patch", `/clients/a/campaigns/${camp.id}`, { revision: 1, archived: true });
    state.data.creativeStudio.campaigns.a[camp.id].archivedAt = Date.now() - 14 * 30 * 86400000;

    // Reconcile and verify archivedCampaignReview lists the file without deleting it
    const reconciled = await api("post", "/storage/reconcile");
    expect(reconciled.status).toBe(200);
    expect(reconciled.body.usage.liveBytes).toBe(VALID_PDF.length);
    expect(reconciled.body.usage.lastReconciledAt).toBeTypeOf("number");
    expect(reconciled.body.archivedCampaignReview).toHaveLength(1);
    expect(reconciled.body.archivedCampaignReview[0].title).toBe("Old Deck");
    expect(state.objects.size).toBe(1);
  });

  it("keeps storage.rules deny-all so clients cannot bypass API authorization", () => {
    const rules = readFileSync(`${process.cwd()}/../../storage.rules`, "utf8");
    expect(rules).toContain("allow read, write: if false;");
  });

  it("warns above 50% target, shows archived-campaign expiry dates, auto-deletes expired PDFs when enabled, and preserves authorized-keep PDFs", async () => {
    const camp = (await api("post", "/clients/a/campaigns", { name: "Legacy 2024" })).body.campaign;
    const keepRes = await request(app)
      .post("/studio/clients/a/repository/files")
      .set("Authorization", "Bearer test")
      .field("title", "Keep Me Deck")
      .field("campaignId", camp.id)
      .attach("file", VALID_PDF, { filename: "keep.pdf", contentType: "application/pdf" });
    const expireRes = await request(app)
      .post("/studio/clients/a/repository/files")
      .set("Authorization", "Bearer test")
      .field("title", "Old Expire Deck")
      .field("campaignId", camp.id)
      .attach("file", VALID_PDF, { filename: "expire.pdf", contentType: "application/pdf" });
    expect(keepRes.status).toBe(201);
    expect(expireRes.status).toBe(201);

    // Authorize keeping the first PDF
    const retained = await api("patch", `/clients/a/repository/${keepRes.body.entry.id}`, { revision: 1, retained: true });
    expect(retained.status).toBe(200);
    expect(retained.body.entry.retained).toBe(true);

    // Archive campaign and backdate archivedAt by 14 months
    await api("patch", `/clients/a/campaigns/${camp.id}`, { revision: 1, archived: true });
    state.data.creativeStudio.campaigns.a[camp.id].archivedAt = Date.now() - 14 * 30 * 86400000;

    // Simulate 55% storage usage -> triggers 50% target warning
    state.data.creativeStudio.storage.settings = {
      capacityCapBytes: 1024 * 1024,
      targetThresholdPct: 50,
      archiveReviewMonths: 12,
      trashRetentionDays: 30,
      autoPurgeEnabled: false,
      autoExpireArchivedEnabled: false,
    };
    state.data.creativeStudio.storage.state.liveBytes = Math.round(1024 * 1024 * 0.55);

    const overviewBefore = await api("get", "/storage/overview");
    expect(overviewBefore.body.usage.alertLevel).toBe("target");
    expect(overviewBefore.body.warnings.some((w: any) => w.kind === "target_exceeded")).toBe(true);

    // Repository listing surfaces expiresAt on archived-campaign PDFs
    const repoList = await api("get", "/clients/a/repository");
    const expireEntry = repoList.body.entries.find((e: any) => e.id === expireRes.body.entry.id);
    expect(expireEntry.expiresAt).toBeTypeOf("number");
    expect(expireEntry.autoExpireActive).toBe(false);

    // Enabling auto-expire requires explicit confirmation
    expect((await api("put", "/storage/settings", { autoExpireArchivedEnabled: true })).status).toBe(400);

    // Enable with confirmation -> 7-day pre-deletion safety floor prevents immediate wipe
    const enabled = await api("put", "/storage/settings", { autoExpireArchivedEnabled: true, confirmAutoExpire: true });
    expect(enabled.status).toBe(200);
    expect(enabled.body.settings.autoExpireArchivedEnabled).toBe(true);

    const repoAfterEnable = await api("get", "/clients/a/repository");
    const expireEntryAfter = repoAfterEnable.body.entries.find((e: any) => e.id === expireRes.body.entry.id);
    expect(expireEntryAfter.autoExpireActive).toBe(true);
    expect(expireEntryAfter.expiresAt).toBeGreaterThan(Date.now() + 6 * 86400000);

    // Worker does not delete yet while inside 7-day warning window
    const tooEarly = await runStorageCleanupWorker();
    expect(tooEarly.expiredCount).toBe(0);

    // Advance past the 7-day floor -> worker auto-deletes unretained expired PDF, keeps authorized-keep PDF
    const futureNow = Date.now() + 8 * 86400000;
    const ran = await runStorageCleanupWorker(futureNow);
    expect(ran.expiredCount).toBe(1);
    expect(state.data.creativeStudio.repository.a[expireRes.body.entry.id]).toBeUndefined();
    expect(state.data.creativeStudio.repository.a[keepRes.body.entry.id]).toBeDefined();
    expect(state.objects.size).toBe(1);
  });

  it("supports shared campaign defaults and campaign-wide bulk actions (share, unshare, apply_defaults, archive, restore)", async () => {
    const created = await api("post", "/clients/a/campaigns", {
      name: "Diwali Launch 2026",
      defaults: {
        platforms: ["Instagram", "Facebook"],
        hashtags: ["Diwali2026", "#AcmeBrand"],
        previewSpecId: "ig_feed_portrait",
        profileHandle: "acmebrand",
        profileName: "Acme India",
      },
    });
    expect(created.status).toBe(201);
    const camp = created.body.campaign;
    expect(camp.defaults).toEqual({
      platforms: ["Instagram", "Facebook"],
      hashtags: ["#Diwali2026", "#AcmeBrand"],
      previewSpecId: "ig_feed_portrait",
      profileHandle: "@acmebrand",
      profileName: "Acme India",
    });

    // Update campaign defaults via PATCH
    const updatedCamp = await api("patch", `/clients/a/campaigns/${camp.id}`, {
      revision: camp.revision,
      defaults: {
        platforms: ["Instagram"],
        hashtags: ["#Festive"],
        previewSpecId: "ig_reel",
        profileHandle: "@acme_official",
        profileName: "Acme Official",
      },
    });
    expect(updatedCamp.status).toBe(200);
    expect(updatedCamp.body.campaign.defaults.profileHandle).toBe("@acme_official");

    // Seed two deliverables in this campaign (one with empty platforms/hashtags, one with existing)
    const d1 = await api("post", "/clients/a/deliverables", {
      title: "Teaser Reel", type: "Reel", ownerId: "staff", brief: "Brief 1", campaignId: camp.id,
    });
    const d2 = await api("post", "/clients/a/deliverables", {
      title: "Launch Post", type: "Post", ownerId: "staff", brief: "Brief 2", campaignId: camp.id,
      platforms: ["LinkedIn"], hashtags: ["#Custom"],
    });
    expect(d1.status).toBe(201);
    expect(d2.status).toBe(201);

    // Bulk apply_defaults (fill missing only)
    const applyFill = await api("post", `/clients/a/campaigns/${camp.id}/bulk-action`, { action: "apply_defaults" });
    expect(applyFill.status).toBe(200);
    expect(applyFill.body.updatedCount).toBe(2);
    const d1After = applyFill.body.updated.find((x: any) => x.id === d1.body.deliverable.id);
    const d2After = applyFill.body.updated.find((x: any) => x.id === d2.body.deliverable.id);
    expect(d1After.platforms).toEqual(["Instagram"]);
    expect(d1After.hashtags).toEqual(["#Festive"]);
    expect(d2After.platforms).toEqual(["LinkedIn"]); // preserved existing
    expect(d2After.profileHandle).toBe("@acme_official"); // filled missing

    // Bulk share
    const bulkShare = await api("post", `/clients/a/campaigns/${camp.id}/bulk-action`, { action: "share" });
    expect(bulkShare.status).toBe(200);
    expect(bulkShare.body.updatedCount).toBe(2);
    expect(bulkShare.body.updated.every((x: any) => x.shared === true)).toBe(true);

    // Bulk unshare
    const bulkUnshare = await api("post", `/clients/a/campaigns/${camp.id}/bulk-action`, { action: "unshare" });
    expect(bulkUnshare.status).toBe(200);
    expect(bulkUnshare.body.updatedCount).toBe(2);
    expect(bulkUnshare.body.updated.every((x: any) => x.shared === false)).toBe(true);

    // Bulk archive then restore
    const bulkArchive = await api("post", `/clients/a/campaigns/${camp.id}/bulk-action`, { action: "archive" });
    expect(bulkArchive.status).toBe(200);
    expect(bulkArchive.body.updatedCount).toBe(2);
    const bulkRestore = await api("post", `/clients/a/campaigns/${camp.id}/bulk-action`, { action: "restore" });
    expect(bulkRestore.status).toBe(200);
    expect(bulkRestore.body.updatedCount).toBe(2);
  });
});
