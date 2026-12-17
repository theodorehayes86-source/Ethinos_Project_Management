import { randomUUID } from "node:crypto";
import cron from "node-cron";
import { getAdminDatabase, getAdminStorage, getStorageBucketName } from "./firebase-admin";
import { fail, isStoredRepoFile, projectRepoEntry, StudioError, values, type RecordData } from "./creative-studio";
import { withJobLock } from "./job-lock";
import { logger } from "./logger";

export const REPO_OBJECT_PREFIX = "creative-studio-repo/";
export const DELIVERABLE_OBJECT_PREFIX = "creative-studio-deliverables/";
export const WORKFLOW_OBJECT_PREFIX = "creative-studio-workflows/";
export const DAY_MS = 86_400_000;
export const RESERVATION_TTL_MS = 30 * 60_000; // 30 minutes
export const ORPHAN_GRACE_MS = 60 * 60_000; // 1 hour
export const STALE_RECONCILE_MS = 24 * 60 * 60_000; // 24 hours
export const MIN_PRE_DELETE_WARNING_DAYS = 7;

export const DEFAULT_STORAGE_SETTINGS = {
  capacityCapBytes: 500 * 1024 * 1024, // 500 MB default app-level cap
  targetThresholdPct: 50,
  warnThresholdPct: 80,
  criticalThresholdPct: 90,
  autoPurgeEnabled: false,
  trashRetentionDays: 30,
  archiveReviewMonths: 12,
  autoExpireArchivedEnabled: false,
  autoExpireConfirmedAt: null as number | null,
  autoExpireConfirmedBy: null as string | null,
  autoExpireUpdatedAt: null as number | null,
  policyConfirmedAt: null as number | null,
  policyConfirmedBy: null as string | null,
  updatedAt: 0,
};

export type StorageSettings = typeof DEFAULT_STORAGE_SETTINGS;

export type StorageHealth = {
  status: "healthy" | "unavailable" | "degraded" | "unknown";
  bucketConfigured: boolean;
  bucketName: string | null;
  reason: string | null;
  providerErrorCode: string | null;
  checkedAt: number;
  region: string | null;
  storageClass: string | null;
  softDeleteRetentionSeconds: number | null;
  versioningEnabled: boolean | null;
  providerBillingAvailable: false;
  providerBillingNote: string;
};

const PROVIDER_BILLING_NOTE =
  "Live provider billing and free-tier balances are not available through the Firebase Admin SDK. " +
  "Application capacity limits are enforced by Flow Pro only and do not cap Firebase/GCP charges. " +
  "Cloud Storage soft-delete, object versioning, and backups can retain chargeable bytes after app deletion, " +
  "and cloud budget alerts notify only without stopping billing.";

const db = () => getAdminDatabase();
const read = async (path: string) => (await db().ref(path).once("value")).val();

export function isProviderQuotaError(err: any): boolean {
  const code = Number(err?.code ?? err?.status ?? 0);
  const msg = String(err?.message ?? "").toLowerCase();
  return (
    code === 402 ||
    code === 429 ||
    msg.includes("quota") ||
    msg.includes("billing") ||
    msg.includes("payment required") ||
    msg.includes("rate limit")
  );
}

export function classifyStorageError(err: any): StudioError {
  if (err instanceof StudioError) return err;
  if (isProviderQuotaError(err)) {
    return new StudioError(
      503,
      "Cloud storage provider quota or billing limit prevented this operation. Saved links and existing downloads remain available.",
      "PROVIDER_QUOTA_EXCEEDED"
    );
  }
  return new StudioError(
    503,
    "Private file storage is currently unavailable. Saved HTTPS links remain available; try PDF upload again later.",
    "STORAGE_UNAVAILABLE"
  );
}

export function getRepositoryBucket() {
  const bucketName = getStorageBucketName();
  if (!bucketName) {
    fail(
      503,
      "Private PDF storage bucket is not configured. Set CREATIVE_STUDIO_STORAGE_BUCKET and provision Cloud Storage before uploading PDFs.",
      "STORAGE_UNAVAILABLE"
    );
  }
  return { bucketName: bucketName!, bucket: getAdminStorage().bucket(bucketName!) };
}

export async function checkStorageHealth(): Promise<StorageHealth> {
  const checkedAt = Date.now();
  const bucketName = getStorageBucketName();
  if (!bucketName) {
    return {
      status: "unavailable",
      bucketConfigured: false,
      bucketName: null,
      reason:
        "No storage bucket is configured. Set CREATIVE_STUDIO_STORAGE_BUCKET (or FIREBASE_STORAGE_BUCKET) and provision a private Cloud Storage bucket.",
      providerErrorCode: "BUCKET_NOT_CONFIGURED",
      checkedAt,
      region: null,
      storageClass: null,
      softDeleteRetentionSeconds: null,
      versioningEnabled: null,
      providerBillingAvailable: false,
      providerBillingNote: PROVIDER_BILLING_NOTE,
    };
  }
  try {
    const bucket = getAdminStorage().bucket(bucketName);
    const [exists] = await bucket.exists();
    if (!exists) {
      return {
        status: "unavailable",
        bucketConfigured: true,
        bucketName,
        reason:
          "Configured storage bucket does not exist yet in Google Cloud / Firebase Storage. Provision Cloud Storage in Firebase Console before uploading PDFs.",
        providerErrorCode: "BUCKET_NOT_FOUND",
        checkedAt,
        region: null,
        storageClass: null,
        softDeleteRetentionSeconds: null,
        versioningEnabled: null,
        providerBillingAvailable: false,
        providerBillingNote: PROVIDER_BILLING_NOTE,
      };
    }
    let meta: RecordData = {};
    try {
      const [m] = await bucket.getMetadata();
      meta = m ?? {};
    } catch {
      // Bucket exists, metadata fetch may lack storage.buckets.get permission
    }
    const softSec = meta.softDeletePolicy?.retentionDurationSeconds;
    return {
      status: "healthy",
      bucketConfigured: true,
      bucketName,
      reason: null,
      providerErrorCode: null,
      checkedAt,
      region: typeof meta.location === "string" ? meta.location : null,
      storageClass: typeof meta.storageClass === "string" ? meta.storageClass : null,
      softDeleteRetentionSeconds: softSec !== undefined && softSec !== null ? Number(softSec) : null,
      versioningEnabled: meta.versioning !== undefined ? !!meta.versioning?.enabled : null,
      providerBillingAvailable: false,
      providerBillingNote: PROVIDER_BILLING_NOTE,
    };
  } catch (err: any) {
    const quota = isProviderQuotaError(err);
    return {
      status: quota ? "degraded" : "unavailable",
      bucketConfigured: true,
      bucketName,
      reason: quota
        ? "Cloud storage provider reported a quota or billing error."
        : "Could not verify private storage bucket availability.",
      providerErrorCode: quota ? "PROVIDER_QUOTA_EXCEEDED" : String(err?.code ?? "STORAGE_ERROR"),
      checkedAt,
      region: null,
      storageClass: null,
      softDeleteRetentionSeconds: null,
      versioningEnabled: null,
      providerBillingAvailable: false,
      providerBillingNote: PROVIDER_BILLING_NOTE,
    };
  }
}

export async function getStorageSettings(): Promise<StorageSettings> {
  const raw = (await read("creativeStudio/storage/settings")) ?? {};
  return {
    capacityCapBytes:
      typeof raw.capacityCapBytes === "number" && raw.capacityCapBytes >= 1024 * 1024
        ? raw.capacityCapBytes
        : DEFAULT_STORAGE_SETTINGS.capacityCapBytes,
    targetThresholdPct:
      Number.isInteger(raw.targetThresholdPct) && raw.targetThresholdPct >= 10 && raw.targetThresholdPct < 80
        ? raw.targetThresholdPct
        : DEFAULT_STORAGE_SETTINGS.targetThresholdPct,
    warnThresholdPct: 80,
    criticalThresholdPct: 90,
    autoPurgeEnabled: raw.autoPurgeEnabled === true && typeof raw.policyConfirmedAt === "number",
    trashRetentionDays:
      Number.isInteger(raw.trashRetentionDays) && raw.trashRetentionDays >= 7 && raw.trashRetentionDays <= 365
        ? raw.trashRetentionDays
        : DEFAULT_STORAGE_SETTINGS.trashRetentionDays,
    archiveReviewMonths:
      Number.isInteger(raw.archiveReviewMonths) && raw.archiveReviewMonths >= 1 && raw.archiveReviewMonths <= 120
        ? raw.archiveReviewMonths
        : DEFAULT_STORAGE_SETTINGS.archiveReviewMonths,
    autoExpireArchivedEnabled:
      raw.autoExpireArchivedEnabled === true && typeof raw.autoExpireConfirmedAt === "number",
    autoExpireConfirmedAt: typeof raw.autoExpireConfirmedAt === "number" ? raw.autoExpireConfirmedAt : null,
    autoExpireConfirmedBy: typeof raw.autoExpireConfirmedBy === "string" ? raw.autoExpireConfirmedBy : null,
    autoExpireUpdatedAt: typeof raw.autoExpireUpdatedAt === "number" ? raw.autoExpireUpdatedAt : null,
    policyConfirmedAt: typeof raw.policyConfirmedAt === "number" ? raw.policyConfirmedAt : null,
    policyConfirmedBy: typeof raw.policyConfirmedBy === "string" ? raw.policyConfirmedBy : null,
    updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : 0,
  };
}

export function computeArchivedExpiryAt(
  campaignArchivedAt: number | null | undefined,
  settings: StorageSettings
): number | null {
  if (typeof campaignArchivedAt !== "number") return null;
  const rawExpiry = campaignArchivedAt + settings.archiveReviewMonths * 30 * DAY_MS;
  if (settings.autoExpireArchivedEnabled && typeof settings.autoExpireConfirmedAt === "number") {
    const floorBase = Math.max(settings.autoExpireConfirmedAt, settings.autoExpireUpdatedAt ?? 0);
    return Math.max(rawExpiry, floorBase + MIN_PRE_DELETE_WARNING_DAYS * DAY_MS);
  }
  return rawExpiry;
}

export async function saveStorageSettings(input: RecordData, uid: string): Promise<StorageSettings> {
  const prev = await getStorageSettings();
  const now = Date.now();
  const next: StorageSettings = { ...prev, updatedAt: now };

  if (input.capacityCapBytes !== undefined) {
    const cap = Number(input.capacityCapBytes);
    if (!Number.isFinite(cap) || !Number.isInteger(cap) || cap < 1024 * 1024 || cap > 50 * 1024 * 1024 * 1024) {
      fail(400, "Capacity cap must be between 1 MB and 50 GB.");
    }
    next.capacityCapBytes = cap;
  }
  if (input.targetThresholdPct !== undefined) {
    const pct = Number(input.targetThresholdPct);
    if (!Number.isInteger(pct) || pct < 10 || pct >= 80) {
      fail(400, "Target usage threshold must be between 10% and 79%.");
    }
    next.targetThresholdPct = pct;
  }
  if (input.trashRetentionDays !== undefined) {
    const days = Number(input.trashRetentionDays);
    if (!Number.isInteger(days) || days < MIN_PRE_DELETE_WARNING_DAYS || days > 365) {
      fail(400, `Trash retention must be between ${MIN_PRE_DELETE_WARNING_DAYS} and 365 days.`);
    }
    next.trashRetentionDays = days;
  }
  if (input.archiveReviewMonths !== undefined) {
    const months = Number(input.archiveReviewMonths);
    if (!Number.isInteger(months) || months < 1 || months > 120) {
      fail(400, "Archive expiry period must be between 1 and 120 months.");
    }
    if (months < prev.archiveReviewMonths) {
      // Enforce 7-day pre-deletion floor when shortening the expiry period
      next.autoExpireUpdatedAt = now;
    }
    next.archiveReviewMonths = months;
  }
  if (input.autoExpireArchivedEnabled !== undefined) {
    if (typeof input.autoExpireArchivedEnabled !== "boolean") {
      fail(400, "autoExpireArchivedEnabled must be a boolean.");
    }
    if (input.autoExpireArchivedEnabled && !prev.autoExpireArchivedEnabled) {
      if (input.confirmAutoExpire !== true) {
        fail(400, "Explicit confirmation is required before enabling automatic expiry deletion for archived-campaign PDFs.");
      }
      next.autoExpireArchivedEnabled = true;
      next.autoExpireConfirmedAt = now;
      next.autoExpireConfirmedBy = uid;
      next.autoExpireUpdatedAt = now;
    } else if (!input.autoExpireArchivedEnabled) {
      next.autoExpireArchivedEnabled = false;
    }
  }
  if (input.autoPurgeEnabled !== undefined) {
    if (typeof input.autoPurgeEnabled !== "boolean") fail(400, "autoPurgeEnabled must be a boolean.");
    if (input.autoPurgeEnabled && !prev.autoPurgeEnabled) {
      if (input.confirmAutoPurge !== true) {
        fail(400, "Explicit confirmation is required before enabling automatic trash purge.");
      }
      next.autoPurgeEnabled = true;
      next.policyConfirmedAt = now;
      next.policyConfirmedBy = uid;
    } else if (!input.autoPurgeEnabled) {
      next.autoPurgeEnabled = false;
    }
  }

  await db().ref("creativeStudio/storage/settings").set(next);

  // Safely update scheduledPurgeAt on existing trashed PDFs:
  // - If disabled: clear scheduledPurgeAt.
  // - If enabled or retention shortened: enforce at least 7 days from now so
  //   shortening a policy NEVER silently purges existing files immediately.
  const allRepo = (await read("creativeStudio/repository")) ?? {};
  const minFloor = now + MIN_PRE_DELETE_WARNING_DAYS * DAY_MS;
  for (const [clientId, entries] of Object.entries(allRepo)) {
    for (const entry of values(entries)) {
      if (!isStoredRepoFile(entry) || entry.status !== "trashed") continue;
      let newScheduled: number | null = null;
      if (next.autoPurgeEnabled && !entry.retained) {
        const computed = (entry.trashedAt ?? now) + next.trashRetentionDays * DAY_MS;
        newScheduled = Math.max(computed, minFloor);
      }
      if (entry.scheduledPurgeAt !== newScheduled) {
        await db().ref(`creativeStudio/repository/${clientId}/${entry.id}`).update({
          scheduledPurgeAt: newScheduled,
        });
      }
    }
  }

  return next;
}

export async function getStorageState(): Promise<RecordData> {
  const raw = (await read("creativeStudio/storage/state")) ?? {};
  return {
    liveBytes: typeof raw.liveBytes === "number" && raw.liveBytes >= 0 ? raw.liveBytes : 0,
    trashBytes: typeof raw.trashBytes === "number" && raw.trashBytes >= 0 ? raw.trashBytes : 0,
    reservedBytes: typeof raw.reservedBytes === "number" && raw.reservedBytes >= 0 ? raw.reservedBytes : 0,
    usageState: raw.usageState === "unknown" ? "unknown" : raw.usageState === "known" ? "known" : "known",
    lastReconciledAt: typeof raw.lastReconciledAt === "number" ? raw.lastReconciledAt : null,
    lastReconcileError: typeof raw.lastReconcileError === "string" ? raw.lastReconcileError : null,
  };
}

export async function reserveUploadCapacity(params: {
  clientId: string;
  entryId: string;
  objectPath: string;
  bytes: number;
  uid: string;
}): Promise<{ reservationId: string; reservedBytes: number }> {
  const settings = await getStorageSettings();
  const reservationId = randomUUID();
  const bytes = Math.max(1, Math.floor(params.bytes));
  const stateRef = db().ref("creativeStudio/storage/state");
  let rejection: StudioError | null = null;

  const retain = () => {};
  stateRef.on("value", retain, () => {});
  try {
    await stateRef.once("value");
    const result = await stateRef.transaction(
      (raw) => {
        rejection = null;
        const cur = raw ?? { liveBytes: 0, trashBytes: 0, reservedBytes: 0, usageState: "known" };
        if (cur.usageState === "unknown") {
          rejection = new StudioError(
            503,
            "Storage usage is currently unknown after a provider error. Reconcile storage in Control Centre before uploading PDFs.",
            "STORAGE_USAGE_UNKNOWN"
          );
          return;
        }
        const live = Math.max(0, Number(cur.liveBytes ?? 0));
        const trash = Math.max(0, Number(cur.trashBytes ?? 0));
        const reserved = Math.max(0, Number(cur.reservedBytes ?? 0));
        if (live + trash + reserved + bytes > settings.capacityCapBytes) {
          rejection = new StudioError(
            507,
            "Repository storage capacity cap reached. Saved HTTPS links and existing downloads remain available.",
            "APP_CAPACITY_EXCEEDED"
          );
          return;
        }
        return {
          ...cur,
          liveBytes: live,
          trashBytes: trash,
          reservedBytes: reserved + bytes,
        };
      },
      undefined,
      false
    );
    if (!result.committed) {
      throw rejection ?? new StudioError(409, "Could not reserve upload capacity. Retry shortly.");
    }
  } finally {
    stateRef.off("value", retain);
  }

  await db().ref(`creativeStudio/storage/reservations/${reservationId}`).set({
    id: reservationId,
    clientId: params.clientId,
    entryId: params.entryId,
    objectPath: params.objectPath,
    reservedBytes: bytes,
    uid: params.uid,
    createdAt: Date.now(),
  });

  return { reservationId, reservedBytes: bytes };
}

export async function commitUploadReservation(reservationId: string, actualBytes: number): Promise<void> {
  const resRef = db().ref(`creativeStudio/storage/reservations/${reservationId}`);
  const reservation = (await resRef.once("value")).val();
  const reserved = Number(reservation?.reservedBytes ?? 0);
  await resRef.set(null);

  const stateRef = db().ref("creativeStudio/storage/state");
  const retain = () => {};
  stateRef.on("value", retain, () => {});
  try {
    await stateRef.once("value");
    await stateRef.transaction(
      (raw) => {
        const cur = raw ?? { liveBytes: 0, trashBytes: 0, reservedBytes: 0, usageState: "known" };
        return {
          ...cur,
          liveBytes: Math.max(0, Number(cur.liveBytes ?? 0)) + Math.max(0, actualBytes),
          trashBytes: Math.max(0, Number(cur.trashBytes ?? 0)),
          reservedBytes: Math.max(0, Number(cur.reservedBytes ?? 0) - reserved),
        };
      },
      undefined,
      false
    );
  } finally {
    stateRef.off("value", retain);
  }
}

export async function releaseUploadReservation(reservationId: string): Promise<void> {
  const resRef = db().ref(`creativeStudio/storage/reservations/${reservationId}`);
  const reservation = (await resRef.once("value")).val();
  if (!reservation) return;
  const reserved = Number(reservation.reservedBytes ?? 0);
  await resRef.set(null);

  const stateRef = db().ref("creativeStudio/storage/state");
  const retain = () => {};
  stateRef.on("value", retain, () => {});
  try {
    await stateRef.once("value");
    await stateRef.transaction(
      (raw) => {
        const cur = raw ?? { liveBytes: 0, trashBytes: 0, reservedBytes: 0, usageState: "known" };
        return {
          ...cur,
          liveBytes: Math.max(0, Number(cur.liveBytes ?? 0)),
          trashBytes: Math.max(0, Number(cur.trashBytes ?? 0)),
          reservedBytes: Math.max(0, Number(cur.reservedBytes ?? 0) - reserved),
        };
      },
      undefined,
      false
    );
  } finally {
    stateRef.off("value", retain);
  }
}

export async function adjustStorageCounters(deltaLive: number, deltaTrash: number): Promise<void> {
  const stateRef = db().ref("creativeStudio/storage/state");
  const retain = () => {};
  stateRef.on("value", retain, () => {});
  try {
    await stateRef.once("value");
    await stateRef.transaction(
      (raw) => {
        const cur = raw ?? { liveBytes: 0, trashBytes: 0, reservedBytes: 0, usageState: "known" };
        return {
          ...cur,
          liveBytes: Math.max(0, Number(cur.liveBytes ?? 0) + deltaLive),
          trashBytes: Math.max(0, Number(cur.trashBytes ?? 0) + deltaTrash),
          reservedBytes: Math.max(0, Number(cur.reservedBytes ?? 0)),
        };
      },
      undefined,
      false
    );
  } finally {
    stateRef.off("value", retain);
  }
}

/**
 * Reconcile RTDB storage counters against actual GCS objects under creative-studio-repo/.
 * On provider error or unavailable bucket, marks usage as "unknown" without resetting
 * counters to 0 and without deleting any objects.
 */
export async function reconcileStorage(now = Date.now()): Promise<{
  ok: boolean;
  orphansDeleted: number;
  reservationsReleased: number;
  error?: string;
}> {
  const health = await checkStorageHealth();
  if (health.status !== "healthy") {
    const prev = await getStorageState();
    await db().ref("creativeStudio/storage/state").set({
      ...prev,
      usageState: "unknown",
      lastReconcileError: health.reason ?? "Storage bucket unavailable.",
    });
    return { ok: false, orphansDeleted: 0, reservationsReleased: 0, error: health.reason ?? "Storage unavailable." };
  }

  try {
    const { bucket } = getRepositoryBucket();
    const [[repoFiles], [deliverableFiles], [workflowFiles]] = await Promise.all([
      bucket.getFiles({ prefix: REPO_OBJECT_PREFIX }),
      bucket.getFiles({ prefix: DELIVERABLE_OBJECT_PREFIX }),
      bucket.getFiles({ prefix: WORKFLOW_OBJECT_PREFIX }),
    ]);
    const actualByPath = new Map<string, { size: number; createdAt: number; file: any }>();
    for (const file of [...repoFiles, ...deliverableFiles, ...workflowFiles]) {
      const size = Number(file.metadata?.size ?? 0);
      const createdAt = Date.parse(file.metadata?.timeCreated ?? "") || 0;
      actualByPath.set(file.name, { size: Number.isFinite(size) ? size : 0, createdAt, file });
    }

    const [allRepo, allItems, allCampaigns] = await Promise.all([
      read("creativeStudio/repository"),
      read("creativeStudio/items"),
      read("creativeStudio/campaigns"),
    ]);
    const referencedPaths = new Set<string>();
    let liveBytes = 0;
    let trashBytes = 0;

    for (const entries of Object.values(allRepo ?? {})) {
      for (const entry of values(entries)) {
        if (!isStoredRepoFile(entry)) continue;
        referencedPaths.add(entry.objectPath);
        const actual = actualByPath.get(entry.objectPath);
        const bytes = actual ? actual.size : Number(entry.sizeBytes ?? 0);
        if (entry.status === "trashed") trashBytes += bytes;
        else liveBytes += bytes;
      }
    }

    for (const clientWorkflows of Object.values(allCampaigns ?? {})) {
      for (const wf of values(clientWorkflows)) {
        for (const section of ["inputs", "decks", "influencerPlans"] as const) {
          for (const entry of values(wf[section])) {
            if (entry.objectPath && !referencedPaths.has(entry.objectPath)) {
              referencedPaths.add(entry.objectPath);
              const actual = actualByPath.get(entry.objectPath);
              liveBytes += actual ? actual.size : Number(entry.sizeBytes ?? 0);
            }
          }
        }
      }
    }

    for (const clientItems of Object.values(allItems ?? {})) {
      for (const item of values(clientItems)) {
        for (const asset of values(item.assets)) {
          if (asset.objectPath && !referencedPaths.has(asset.objectPath)) {
            referencedPaths.add(asset.objectPath);
            const actual = actualByPath.get(asset.objectPath);
            liveBytes += actual ? actual.size : Number(asset.sizeBytes ?? 0);
          }
          for (const hist of values(asset.history)) {
            if (hist.objectPath && !referencedPaths.has(hist.objectPath)) {
              referencedPaths.add(hist.objectPath);
              const actual = actualByPath.get(hist.objectPath);
              liveBytes += actual ? actual.size : Number(hist.sizeBytes ?? 0);
            }
          }
        }
        for (const approval of Object.values(item.approvals ?? {})) {
          for (const sa of values((approval as RecordData)?.snapshot?.assets)) {
            if (sa.objectPath && !referencedPaths.has(sa.objectPath)) {
              referencedPaths.add(sa.objectPath);
              const actual = actualByPath.get(sa.objectPath);
              liveBytes += actual ? actual.size : Number(sa.sizeBytes ?? 0);
            }
          }
        }
      }
    }

    // Check in-flight reservations
    const rawReservations = (await read("creativeStudio/storage/reservations")) ?? {};
    let reservedBytes = 0;
    let reservationsReleased = 0;
    const activeReservationPaths = new Set<string>();
    for (const res of values(rawReservations)) {
      const expired = now - Number(res.createdAt ?? 0) > RESERVATION_TTL_MS;
      if (expired) {
        await db().ref(`creativeStudio/storage/reservations/${res.id}`).set(null);
        reservationsReleased++;
        if (res.objectPath && !referencedPaths.has(res.objectPath)) {
          const orphan = actualByPath.get(res.objectPath);
          if (orphan) {
            try {
              await orphan.file.delete({ ignoreNotFound: true });
              actualByPath.delete(res.objectPath);
            } catch { /* retry next reconcile */ }
          }
        }
      } else {
        reservedBytes += Math.max(0, Number(res.reservedBytes ?? 0));
        if (res.objectPath) activeReservationPaths.add(res.objectPath);
      }
    }

    // Delete unreferenced orphaned GCS objects older than grace period
    let orphansDeleted = 0;
    for (const [objPath, info] of actualByPath.entries()) {
      if (referencedPaths.has(objPath) || activeReservationPaths.has(objPath)) continue;
      if (info.createdAt > 0 && now - info.createdAt < ORPHAN_GRACE_MS) continue;
      try {
        await info.file.delete({ ignoreNotFound: true });
        orphansDeleted++;
      } catch { /* retry next reconcile */ }
    }

    await db().ref("creativeStudio/storage/state").set({
      liveBytes,
      trashBytes,
      reservedBytes,
      usageState: "known",
      lastReconciledAt: now,
      lastReconcileError: null,
    });

    return { ok: true, orphansDeleted, reservationsReleased };
  } catch (err: any) {
    const prev = await getStorageState();
    const message = isProviderQuotaError(err)
      ? "Provider quota or billing error during reconciliation."
      : "Failed to list storage objects during reconciliation.";
    await db().ref("creativeStudio/storage/state").set({
      ...prev,
      usageState: "unknown",
      lastReconcileError: message,
    });
    return { ok: false, orphansDeleted: 0, reservationsReleased: 0, error: message };
  }
}

export async function purgeSingleTrashedPdf(clientId: string, entryId: string, expectedRevision?: number): Promise<void> {
  const ref = db().ref(`creativeStudio/repository/${clientId}/${entryId}`);
  const entry = (await ref.once("value")).val();
  if (!entry || !isStoredRepoFile(entry)) fail(404, "Repository file not found.");
  if (entry.status !== "trashed") fail(409, "Move file to trash before permanently purging.");
  if (entry.retained === true) fail(409, "This file has a retention hold and cannot be purged until the hold is removed.");
  if (expectedRevision !== undefined && entry.revision !== expectedRevision) {
    fail(409, "This repository entry changed. Reload before trying again.");
  }

  // Delete from GCS first (retry-safe: if GCS fails with non-404, RTDB stays intact for retry)
  if (entry.objectPath) {
    const { bucket } = getRepositoryBucket();
    try {
      await bucket.file(entry.objectPath).delete({ ignoreNotFound: true });
    } catch (err: any) {
      throw classifyStorageError(err);
    }
  }

  const sizeBytes = Number(entry.sizeBytes ?? 0);
  await ref.set(null);
  if (sizeBytes > 0) await adjustStorageCounters(0, -sizeBytes);
}

export async function getStorageOverview(
  manageableClients: Array<{ id: string; name: string }>,
  campaignsByClient: Record<string, RecordData[]>,
  now = Date.now()
) {
  const [health, settings, state, allRepoRaw, allItemsRaw, allCampaignsRaw] = await Promise.all([
    checkStorageHealth(),
    getStorageSettings(),
    getStorageState(),
    read("creativeStudio/repository"),
    read("creativeStudio/items"),
    read("creativeStudio/campaigns"),
  ]);

  const allRepo = (allRepoRaw ?? {}) as Record<string, RecordData>;
  const allItems = (allItemsRaw ?? {}) as Record<string, RecordData>;
  const allCampaigns = (allCampaignsRaw ?? {}) as Record<string, RecordData>;
  const manageableMap = new Map(manageableClients.map(c => [c.id, c.name]));

  // Compute per-client usage from RTDB metadata (for manageable clients)
  const perClient: Array<{
    clientId: string;
    clientName: string;
    liveBytes: number;
    trashBytes: number;
    fileCount: number;
    trashCount: number;
  }> = [];

  const uploadsByClient: Array<{
    clientId: string;
    clientName: string;
    totalBytes: number;
    fileCount: number;
    uploads: Array<{
      id: string;
      clientId: string;
      title: string;
      fileName: string;
      mimeType: string;
      sizeBytes: number;
      sourceKind: string;
      trackName: string | null;
      uploadedAt: number;
      expiresAt: number | null;
      retained: boolean;
      downloadType: "repo" | "workflow" | "deliverable";
      workflowId?: string;
      workflowSection?: string;
      deliverableId?: string;
      assetId?: string;
    }>;
  }> = [];

  const largestCandidates: RecordData[] = [];
  const archivedCampaignReview: RecordData[] = [];
  const trashFiles: RecordData[] = [];

  const reviewThresholdMs = settings.archiveReviewMonths * 30 * DAY_MS;

  for (const [clientId, clientName] of manageableMap.entries()) {
    const entries = values(allRepo[clientId]);
    const campaigns = new Map((campaignsByClient[clientId] ?? []).map(c => [c.id, c]));
    let liveBytes = 0;
    let trashBytes = 0;
    let fileCount = 0;
    let trashCount = 0;

    for (const raw of entries) {
      if (!isStoredRepoFile(raw)) continue;
      const entry = projectRepoEntry(raw);
      const campaign = entry.campaignId ? campaigns.get(entry.campaignId) ?? null : null;
      const expiresAt =
        entry.status !== "trashed" && campaign?.archived === true
          ? computeArchivedExpiryAt(campaign.archivedAt, settings)
          : null;
      const autoExpireActive =
        expiresAt !== null && settings.autoExpireArchivedEnabled === true && entry.retained !== true;
      const enriched = {
        ...entry,
        clientName,
        campaignName: campaign?.name ?? null,
        campaignArchived: campaign?.archived === true,
        campaignArchivedAt: campaign?.archivedAt ?? null,
        expiresAt,
        autoExpireActive,
      };
      const sz = Number(entry.sizeBytes ?? 0);

      if (entry.status === "trashed") {
        trashBytes += sz;
        trashCount++;
        trashFiles.push(enriched);
      } else {
        liveBytes += sz;
        fileCount++;
        largestCandidates.push(enriched);
        if (campaign?.archived === true && typeof campaign.archivedAt === "number") {
          archivedCampaignReview.push(enriched);
        }
      }
    }

    perClient.push({ clientId, clientName, liveBytes, trashBytes, fileCount, trashCount });

    // Build complete client-bucketed uploads list (repository + deleted-track preserved assets + workflow & post uploads)
    const clientUploads: typeof uploadsByClient[number]["uploads"] = [];
    const seenPaths = new Set<string>();

    for (const raw of entries) {
      if (!isStoredRepoFile(raw) || raw.status === "trashed") continue;
      const objPath = String(raw.objectPath || "");
      if (objPath) seenPaths.add(objPath);
      const createdAt = Number(raw.createdAt ?? raw.uploadedAt ?? now);
      const campaign = raw.campaignId ? campaigns.get(String(raw.campaignId)) ?? null : null;
      const explicitExpiry = typeof raw.expiresAt === "number" ? raw.expiresAt : null;
      const computedExpiry = explicitExpiry ?? computeArchivedExpiryAt(
        campaign?.archived === true && typeof campaign.archivedAt === "number" ? campaign.archivedAt : createdAt,
        settings
      );
      clientUploads.push({
        id: String(raw.id),
        clientId,
        title: String(raw.title || raw.fileName || "Uploaded file"),
        fileName: String(raw.fileName || ""),
        mimeType: String(raw.mimeType || "application/octet-stream"),
        sizeBytes: Number(raw.sizeBytes ?? 0),
        sourceKind: raw.originType === "deleted_track" ? "Preserved from deleted track" : "Repository",
        trackName: raw.originTrackName ? String(raw.originTrackName) : (campaign?.name ? String(campaign.name) : null),
        uploadedAt: createdAt,
        expiresAt: raw.retained === true ? null : computedExpiry,
        retained: raw.retained === true,
        downloadType: "repo",
      });
    }

    const clientWorkflows = values(allCampaigns[clientId]);
    const wfNameById = new Map(clientWorkflows.map(w => [String(w.id), String(w.name || "Track")]));
    for (const wf of clientWorkflows) {
      const wfLabel = `${wf.workflowType === "bau" ? "BAU" : "Campaign"}: ${wf.name || "Track"}`;
      for (const [sec, kindLabel] of [["inputs", "Client Input"], ["decks", "Deck"], ["influencerPlans", "Influencer Plan"]] as const) {
        for (const u of values(wf[sec])) {
          if (!u || u.source !== "upload" || !u.objectPath) continue;
          const objPath = String(u.objectPath);
          if (seenPaths.has(objPath)) continue;
          seenPaths.add(objPath);
          const upAt = Number(u.uploadedAt ?? u.createdAt ?? now);
          clientUploads.push({
            id: `${wf.id}-${sec}-${u.id}`,
            clientId,
            title: String(u.title || u.fileName || kindLabel),
            fileName: String(u.fileName || ""),
            mimeType: String(u.mimeType || "application/octet-stream"),
            sizeBytes: Number(u.sizeBytes ?? 0),
            sourceKind: kindLabel,
            trackName: wfLabel,
            uploadedAt: upAt,
            expiresAt: computeArchivedExpiryAt(upAt, settings),
            retained: false,
            downloadType: "workflow",
            workflowId: String(wf.id),
            workflowSection: sec,
            assetId: String(u.id),
          });
        }
      }
    }

    for (const item of values(allItems[clientId])) {
      if (!item || typeof item !== "object") continue;
      const trackName = item.campaignId ? wfNameById.get(String(item.campaignId)) ?? null : null;
      for (const a of values(item.assets)) {
        if (!a || a.source !== "upload" || !a.objectPath) continue;
        const objPath = String(a.objectPath);
        if (seenPaths.has(objPath)) continue;
        seenPaths.add(objPath);
        const upAt = Number(a.uploadedAt ?? item.createdAt ?? now);
        clientUploads.push({
          id: `${item.id}-${a.id}`,
          clientId,
          title: `${item.title || "Post"} — ${a.label || a.fileName || "Asset"}`,
          fileName: String(a.fileName || ""),
          mimeType: String(a.mimeType || "application/octet-stream"),
          sizeBytes: Number(a.sizeBytes ?? 0),
          sourceKind: a.phase === "final" ? "Final Asset" : "Reference Asset",
          trackName,
          uploadedAt: upAt,
          expiresAt: computeArchivedExpiryAt(upAt, settings),
          retained: false,
          downloadType: "deliverable",
          deliverableId: String(item.id),
          assetId: String(a.id),
        });
      }
    }

    clientUploads.sort((a, b) => b.uploadedAt - a.uploadedAt);
    const totalClientUploadBytes = clientUploads.reduce((sum, u) => sum + (Number(u.sizeBytes) || 0), 0);
    uploadsByClient.push({
      clientId,
      clientName,
      totalBytes: totalClientUploadBytes,
      fileCount: clientUploads.length,
      uploads: clientUploads,
    });
  }

  uploadsByClient.sort((a, b) => b.fileCount - a.fileCount || a.clientName.localeCompare(b.clientName));

  perClient.sort((a, b) => (b.liveBytes + b.trashBytes) - (a.liveBytes + a.trashBytes));
  const largestFiles = largestCandidates.sort((a, b) => (b.sizeBytes ?? 0) - (a.sizeBytes ?? 0)).slice(0, 20);
  archivedCampaignReview.sort((a, b) => (a.expiresAt ?? Number.MAX_SAFE_INTEGER) - (b.expiresAt ?? Number.MAX_SAFE_INTEGER));
  trashFiles.sort((a, b) => (a.scheduledPurgeAt ?? Number.MAX_SAFE_INTEGER) - (b.scheduledPurgeAt ?? Number.MAX_SAFE_INTEGER));

  // Determine usage state: never claim "known" zero usage when storage is unavailable or reconcile failed
  let usageState: "known" | "stale" | "unknown" = state.usageState === "unknown" ? "unknown" : "known";
  if (health.status === "unavailable" && state.lastReconciledAt === null) {
    usageState = "unknown";
  } else if (
    usageState === "known" &&
    state.lastReconciledAt !== null &&
    now - state.lastReconciledAt > STALE_RECONCILE_MS
  ) {
    usageState = "stale";
  }

  const totalAppBytes = state.liveBytes + state.trashBytes + state.reservedBytes;
  const usagePct =
    usageState === "unknown"
      ? null
      : settings.capacityCapBytes > 0
        ? Math.min(999, Math.round((totalAppBytes / settings.capacityCapBytes) * 1000) / 10)
        : 0;

  let alertLevel: "ok" | "target" | "warning" | "critical" | "blocked" | "unknown" = "ok";
  if (usageState === "unknown") alertLevel = "unknown";
  else if (usagePct !== null && usagePct >= 100) alertLevel = "blocked";
  else if (usagePct !== null && usagePct >= settings.criticalThresholdPct) alertLevel = "critical";
  else if (usagePct !== null && usagePct >= settings.warnThresholdPct) alertLevel = "warning";
  else if (usagePct !== null && usagePct >= settings.targetThresholdPct) alertLevel = "target";

  const warnings: Array<{ kind: string; severity: "info" | "warning" | "critical"; message: string; count?: number; earliestAt?: number }> = [];

  if (health.status !== "healthy") {
    warnings.push({
      kind: "storage_unavailable",
      severity: "critical",
      message: health.reason ?? "Private PDF storage is unavailable. Saved HTTPS links remain usable.",
    });
  }
  if (usageState === "unknown") {
    warnings.push({
      kind: "usage_unknown",
      severity: "warning",
      message: state.lastReconcileError ?? "Storage usage could not be verified against cloud objects. Reconcile once storage is available.",
    });
  } else if (usageState === "stale") {
    warnings.push({
      kind: "usage_stale",
      severity: "info",
      message: "Storage counters have not been reconciled in over 24 hours. Run reconciliation to verify against stored objects.",
    });
  }

  if (alertLevel === "blocked") {
    warnings.push({
      kind: "capacity_blocked",
      severity: "critical",
      message: "Application storage cap (100%) reached. New PDF uploads are blocked; existing downloads and saved HTTPS links remain available.",
    });
  } else if (alertLevel === "critical") {
    warnings.push({
      kind: "capacity_critical",
      severity: "critical",
      message: `Repository storage is at ${usagePct}% of the configured application cap (90% threshold).`,
    });
  } else if (alertLevel === "warning") {
    warnings.push({
      kind: "capacity_warning",
      severity: "warning",
      message: `Repository storage is at ${usagePct}% of the configured application cap (80% threshold).`,
    });
  } else if (alertLevel === "target") {
    warnings.push({
      kind: "target_exceeded",
      severity: "warning",
      message: `Repository storage has reached ${usagePct}% (above the ${settings.targetThresholdPct}% target). Review archived-campaign PDFs or enable automatic expiry to stay below ${settings.targetThresholdPct}%.`,
    });
  }

  // Pre-deletion warning: archived-campaign PDFs scheduled for auto-expiry within 7 days
  const upcomingExpiries = archivedCampaignReview.filter(
    (f) => f.autoExpireActive && typeof f.expiresAt === "number" && f.expiresAt <= now + MIN_PRE_DELETE_WARNING_DAYS * DAY_MS
  );
  if (upcomingExpiries.length > 0) {
    const earliestAt = Math.min(...upcomingExpiries.map((f) => f.expiresAt));
    warnings.push({
      kind: "upcoming_expiry",
      severity: "warning",
      count: upcomingExpiries.length,
      earliestAt,
      message: `${upcomingExpiries.length} archived-campaign PDF${upcomingExpiries.length === 1 ? "" : "s"} will expire and be automatically deleted within 7 days (earliest: ${new Date(earliestAt).toISOString().slice(0, 10)}). Authorize keep (Retain) to exempt any file.`,
    });
  }

  // Pre-deletion warning: trashed files scheduled for purge within 7 days
  const upcomingPurges = trashFiles.filter(
    (f) => !f.retained && typeof f.scheduledPurgeAt === "number" && f.scheduledPurgeAt <= now + MIN_PRE_DELETE_WARNING_DAYS * DAY_MS
  );
  if (upcomingPurges.length > 0) {
    const earliestAt = Math.min(...upcomingPurges.map((f) => f.scheduledPurgeAt));
    warnings.push({
      kind: "upcoming_purge",
      severity: "warning",
      count: upcomingPurges.length,
      earliestAt,
      message: `${upcomingPurges.length} trashed PDF${upcomingPurges.length === 1 ? "" : "s"} scheduled for permanent deletion within 7 days (earliest: ${new Date(earliestAt).toISOString().slice(0, 10)}). Restore or place a retention hold to keep them.`,
    });
  }

  const providerRetainedNote =
    health.softDeleteRetentionSeconds || health.versioningEnabled
      ? `Cloud bucket metadata reports ${health.softDeleteRetentionSeconds ? `soft-delete retention (${Math.round(health.softDeleteRetentionSeconds / 86400)} days)` : "no soft-delete"}${health.versioningEnabled ? " and object versioning enabled" : ""}. Provider-retained bytes are not included in app counters.`
      : "Provider-retained soft-deleted/versioned/backup bytes are not exposed via Admin SDK and are not included in app counters.";

  return {
    health,
    settings,
    usage: {
      state: usageState,
      liveBytes: usageState === "unknown" ? null : state.liveBytes,
      trashBytes: usageState === "unknown" ? null : state.trashBytes,
      reservedBytes: usageState === "unknown" ? null : state.reservedBytes,
      totalAppBytes: usageState === "unknown" ? null : totalAppBytes,
      providerRetainedBytes: null,
      providerRetainedNote,
      usagePct,
      alertLevel,
      lastReconciledAt: state.lastReconciledAt,
      perClient,
    },
    warnings,
    largestFiles,
    archivedCampaignReview,
    trashFiles,
    uploadsByClient,
  };
}

/**
 * Restart-recoverable, retry-safe cleanup worker:
 * 1. Releases expired in-flight upload reservations and deletes unreferenced partial objects.
 * 2. If auto-purge is explicitly enabled & confirmed AND bucket is healthy, purges trashed
 *    non-retained PDFs past their scheduledPurgeAt (with a 7-day safety floor).
 */
export async function runStorageCleanupWorker(now = Date.now()): Promise<{
  reservationsReleased: number;
  purgedCount: number;
  expiredCount: number;
  skippedReason?: string;
}> {
  if (!getStorageBucketName()) {
    return { reservationsReleased: 0, purgedCount: 0, expiredCount: 0, skippedReason: "no_bucket_configured" };
  }

  let result = { reservationsReleased: 0, purgedCount: 0, expiredCount: 0, skippedReason: undefined as string | undefined };

  await withJobLock("creative-studio-storage-cleanup", 120_000, async () => {
    const health = await checkStorageHealth();
    if (health.status !== "healthy") {
      result.skippedReason = "storage_unavailable";
      return;
    }

    const { bucket } = getRepositoryBucket();

    // 1. Clean up expired in-flight reservations
    const rawReservations = (await read("creativeStudio/storage/reservations")) ?? {};
    for (const res of values(rawReservations)) {
      if (now - Number(res.createdAt ?? 0) <= RESERVATION_TTL_MS) continue;
      if (res.objectPath) {
        const entry = res.clientId && res.entryId
          ? await read(`creativeStudio/repository/${res.clientId}/${res.entryId}`)
          : null;
        if (!entry) {
          try {
            await bucket.file(res.objectPath).delete({ ignoreNotFound: true });
          } catch {
            // Retry next cycle
          }
        }
      }
      await releaseUploadReservation(res.id);
      result.reservationsReleased++;
    }

    const settings = await getStorageSettings();
    const allRepo = (await read("creativeStudio/repository")) ?? {};

    // 2. Policy-driven auto-purge of trashed files (disabled by default; requires explicit confirmation)
    if (settings.autoPurgeEnabled && settings.policyConfirmedAt) {
      for (const [clientId, entries] of Object.entries(allRepo)) {
        for (const entry of values(entries)) {
          if (!isStoredRepoFile(entry) || entry.status !== "trashed") continue;
          if (entry.retained === true) continue;
          if (typeof entry.scheduledPurgeAt !== "number" || entry.scheduledPurgeAt > now) continue;
          // Safety floor: never auto-purge anything trashed less than 7 days ago
          if (typeof entry.trashedAt !== "number" || now - entry.trashedAt < MIN_PRE_DELETE_WARNING_DAYS * DAY_MS) continue;
          try {
            await purgeSingleTrashedPdf(clientId, entry.id, entry.revision);
            result.purgedCount++;
          } catch (err) {
            logger.warn({ err, clientId, entryId: entry.id }, "Auto-purge failed for trashed PDF; will retry");
          }
        }
      }
    }

    // 3. Policy-driven automatic expiry of archived-campaign files (opt-in; skips retained/exempt files)
    if (settings.autoExpireArchivedEnabled && settings.autoExpireConfirmedAt) {
      const allCampaigns = (await read("creativeStudio/campaigns")) ?? {};
      for (const [clientId, entries] of Object.entries(allRepo)) {
        const clientCampaigns = (allCampaigns as Record<string, RecordData>)[clientId] ?? {};
        for (const entry of values(entries)) {
          if (!isStoredRepoFile(entry) || entry.status !== "active") continue;
          if (entry.retained === true) continue;
          if (!entry.campaignId) continue;
          const campaign = clientCampaigns[entry.campaignId];
          if (!campaign || campaign.archived !== true || typeof campaign.archivedAt !== "number") continue;
          const expiresAt = computeArchivedExpiryAt(campaign.archivedAt, settings);
          if (expiresAt === null || expiresAt > now) continue;
          if (now - campaign.archivedAt < MIN_PRE_DELETE_WARNING_DAYS * DAY_MS) continue;
          try {
            if (entry.objectPath) {
              await bucket.file(entry.objectPath).delete({ ignoreNotFound: true });
            }
            const sizeBytes = Number(entry.sizeBytes ?? 0);
            await db().ref(`creativeStudio/repository/${clientId}/${entry.id}`).set(null);
            if (sizeBytes > 0) await adjustStorageCounters(-sizeBytes, 0);
            result.expiredCount++;
          } catch (err) {
            logger.warn({ err, clientId, entryId: entry.id }, "Auto-expiry deletion failed for archived-campaign PDF; will retry");
          }
        }
      }
    }
  });

  return result;
}

export function startStudioStorageScheduler(): void {
  if (!getStorageBucketName()) return;
  // Startup catch-up so missed cleanup runs recover after server restarts
  const startupTimer = setTimeout(() => {
    void runStorageCleanupWorker().catch((err) =>
      logger.error({ err }, "Creative Studio storage startup cleanup failed")
    );
  }, 5000);
  startupTimer.unref?.();

  cron.schedule("*/15 * * * *", () => {
    void runStorageCleanupWorker().catch((err) =>
      logger.error({ err }, "Creative Studio storage cleanup worker failed")
    );
  });
}
