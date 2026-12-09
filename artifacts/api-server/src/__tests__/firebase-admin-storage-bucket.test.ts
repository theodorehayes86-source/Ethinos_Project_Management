import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getStorageBucketName } from "../lib/firebase-admin";

const ENV_KEYS = [
  "CREATIVE_STUDIO_STORAGE_BUCKET",
  "FIREBASE_STORAGE_BUCKET",
  "VITE_FIREBASE_STORAGE_BUCKET",
  "VITE_FIREBASE_PROJECT_ID",
  "FIREBASE_SERVICE_ACCOUNT_JSON",
] as const;

describe("getStorageBucketName", () => {
  const saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const key of ENV_KEYS) {
      saved[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });

  it("prefers explicit bucket env vars in priority order", () => {
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON = JSON.stringify({ project_id: "from-sa" });
    process.env.VITE_FIREBASE_PROJECT_ID = "from-vite-proj";
    process.env.VITE_FIREBASE_STORAGE_BUCKET = "vite.firebasestorage.app";
    expect(getStorageBucketName()).toBe("vite.firebasestorage.app");

    process.env.FIREBASE_STORAGE_BUCKET = "fb.firebasestorage.app";
    expect(getStorageBucketName()).toBe("fb.firebasestorage.app");

    process.env.CREATIVE_STUDIO_STORAGE_BUCKET = "studio.firebasestorage.app";
    expect(getStorageBucketName()).toBe("studio.firebasestorage.app");
  });

  it("falls back to VITE_FIREBASE_PROJECT_ID when no bucket env var is set", () => {
    process.env.VITE_FIREBASE_PROJECT_ID = "ethinos-demo";
    expect(getStorageBucketName()).toBe("ethinos-demo.firebasestorage.app");
  });

  it("falls back to project_id inside FIREBASE_SERVICE_ACCOUNT_JSON", () => {
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON = JSON.stringify({ project_id: "ethinos-prod" });
    expect(getStorageBucketName()).toBe("ethinos-prod.firebasestorage.app");
  });

  it("returns null when no bucket or project_id is available or JSON is invalid", () => {
    expect(getStorageBucketName()).toBeNull();
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON = "{invalid-json";
    expect(getStorageBucketName()).toBeNull();
  });
});
