import admin from "firebase-admin";
import { logger } from "./logger";

let db: admin.database.Database | null = null;

function getProjectIdFromServiceAccount(): string | null {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { project_id?: unknown };
    if (typeof parsed?.project_id === "string" && parsed.project_id.trim()) {
      return parsed.project_id.trim();
    }
  } catch {
    // Malformed JSON is surfaced by initFirebaseAdmin().
  }
  return null;
}

export function getStorageBucketName(): string | null {
  const explicit = (
    process.env.CREATIVE_STUDIO_STORAGE_BUCKET ||
    process.env.FIREBASE_STORAGE_BUCKET ||
    process.env.VITE_FIREBASE_STORAGE_BUCKET ||
    ""
  ).trim();
  if (explicit) return explicit;

  const projectId =
    (process.env.VITE_FIREBASE_PROJECT_ID || "").trim() ||
    getProjectIdFromServiceAccount();
  return projectId ? `${projectId}.firebasestorage.app` : null;
}

function initFirebaseAdmin(): void {
  if (admin.apps.length > 0) return;

  const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  const databaseURL = process.env.VITE_FIREBASE_DATABASE_URL;

  if (!databaseURL) {
    throw new Error("VITE_FIREBASE_DATABASE_URL is not set");
  }

  if (!serviceAccountJson) {
    throw new Error(
      "FIREBASE_SERVICE_ACCOUNT_JSON is not set — generate a service account key in Firebase Console → Project Settings → Service accounts"
    );
  }

  let serviceAccount: admin.ServiceAccount;
  try {
    serviceAccount = JSON.parse(serviceAccountJson);
  } catch {
    throw new Error("FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON");
  }

  const storageBucket = getStorageBucketName() ?? undefined;
  admin.initializeApp({
    credential: admin.credential.cert(serviceAccount),
    databaseURL,
    ...(storageBucket ? { storageBucket } : {}),
  });

  logger.info("Firebase Admin initialized");
}

export function getAdminDatabase(): admin.database.Database {
  if (db) return db;
  initFirebaseAdmin();
  db = admin.app().database();
  return db;
}

export function getAdminAuth(): admin.auth.Auth {
  initFirebaseAdmin();
  return admin.auth();
}

export function getAdminStorage(): admin.storage.Storage {
  initFirebaseAdmin();
  return admin.storage();
}

export async function readFirebasePath<T = unknown>(path: string): Promise<T> {
  const database = getAdminDatabase();
  const snap = await database.ref(path).once("value");
  return snap.val() as T;
}

export async function writeFirebasePath(path: string, value: unknown): Promise<void> {
  const database = getAdminDatabase();
  await database.ref(path).set(value);
}

/**
 * Write multiple paths atomically in a single Firebase multi-path update.
 * Much faster than sequential writeFirebasePath calls — one round-trip instead of N.
 *
 * @param updates - Record of absolute Firebase path → value (null to delete).
 */
export async function multiPathUpdate(
  updates: Record<string, unknown>
): Promise<void> {
  const database = getAdminDatabase();
  await database.ref().update(updates);
}

/**
 * Return the immediate child keys at a Firebase path without downloading
 * child data. Uses the Firebase REST API with `?shallow=true` so large
 * subtrees (e.g. message histories) are never transferred.
 *
 * Returns an empty array when the path does not exist.
 */
export async function listFirebaseChildKeys(path: string): Promise<string[]> {
  // Obtain a short-lived OAuth2 token from the Admin SDK credential.
  const cred = admin.app().options.credential;
  if (!cred) throw new Error("Firebase Admin credential not available");
  const tokenObj = await cred.getAccessToken();

  const databaseURL = (process.env.VITE_FIREBASE_DATABASE_URL ?? "").replace(/\/$/, "");
  if (!databaseURL) throw new Error("VITE_FIREBASE_DATABASE_URL is not set");

  // Encode path segments but preserve forward slashes.
  const safePath = path.split("/").map(encodeURIComponent).join("/");
  const url = `${databaseURL}/${safePath}.json?shallow=true&access_token=${tokenObj.access_token}`;

  const resp = await fetch(url);
  if (!resp.ok) {
    if (resp.status === 404) return [];
    const text = await resp.text();
    throw new Error(`Firebase shallow read failed (${resp.status}): ${text.slice(0, 200)}`);
  }

  const data = (await resp.json()) as Record<string, true> | null;
  if (!data || typeof data !== "object") return [];
  return Object.keys(data);
}
