import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { getAdminDatabase } from "../lib/firebase-admin";

/**
 * Centralised version metadata for the Ethinos Flow Pro MCP server.
 * Tracked separately so backend logic updates, tool schema changes, and widget
 * UI updates can be audited independently without breaking existing clients.
 */
export const MCP_SERVER_NAME = "ethinos-flow-pro";
export const MCP_SERVER_VERSION = "1.3.0";
export const MCP_TOOL_SCHEMA_VERSION = "2026-12-21.3";
export const MCP_RELEASE_SUMMARY =
  "Individual & bulk task editing, live per-client QC reviewers, and calendar date selectors are now available.";

export const MCP_WIDGET_VERSIONS = {
  taskPreview: "1.2.0",
  taskEditPreview: "1.0.0",
} as const;

export interface ClientDiscoveryRecord {
  uid: string;
  email: string;
  clientId: string;
  lastToolsListAt: number | null;
  lastToolsListSchemaVersion: string | null;
  lastToolsListServerVersion: string | null;
  lastResourceReadAt: number | null;
  lastResourceReadUri: string | null;
  toolsListCount: number;
}

export interface PluginUpdateNotice {
  updateRequired: boolean;
  currentToolSchemaVersion: string;
  clientToolSchemaVersion: string | null;
  serverVersion: string;
  releaseSummary: string;
  instructions: string;
}

const discoveryByKey = new Map<string, ClientDiscoveryRecord>();

function discoveryKey(uid: string, clientId: string): string {
  return `${uid}::${clientId}`;
}

export function recordToolsListDiscovery(params: {
  uid: string;
  email: string;
  clientId: string;
  nowMs: number;
}): ClientDiscoveryRecord {
  const key = discoveryKey(params.uid, params.clientId);
  const existing = discoveryByKey.get(key);
  const updated: ClientDiscoveryRecord = {
    uid: params.uid,
    email: params.email,
    clientId: params.clientId,
    lastToolsListAt: params.nowMs,
    lastToolsListSchemaVersion: MCP_TOOL_SCHEMA_VERSION,
    lastToolsListServerVersion: MCP_SERVER_VERSION,
    lastResourceReadAt: existing?.lastResourceReadAt ?? null,
    lastResourceReadUri: existing?.lastResourceReadUri ?? null,
    toolsListCount: (existing?.toolsListCount ?? 0) + 1,
  };
  discoveryByKey.set(key, updated);
  return updated;
}

export async function persistToolsListDiscoveryToFirebase(
  record: ClientDiscoveryRecord,
): Promise<void> {
  try {
    await getAdminDatabase()
      .ref(`mcpClientDiscovery/${record.uid}`)
      .update({
        uid: record.uid,
        email: record.email,
        lastClientId: record.clientId,
        lastToolsListAt: record.lastToolsListAt,
        lastToolsListSchemaVersion: record.lastToolsListSchemaVersion,
        lastToolsListServerVersion: record.lastToolsListServerVersion,
        toolsListCount: record.toolsListCount,
      });
  } catch {
    // Best-effort persistence; never block MCP requests (e.g. in unit tests without Firebase)
  }
}

export async function loadPersistedDiscoveryFromFirebase(
  uid: string,
): Promise<{
  lastToolsListAt: number | null;
  lastToolsListSchemaVersion: string | null;
  lastToolsListServerVersion: string | null;
} | null> {
  try {
    const snap = await getAdminDatabase().ref(`mcpClientDiscovery/${uid}`).once("value");
    const val = snap.val() as Record<string, unknown> | null;
    if (!val || typeof val !== "object") return null;
    return {
      lastToolsListAt: typeof val.lastToolsListAt === "number" ? val.lastToolsListAt : null,
      lastToolsListSchemaVersion:
        typeof val.lastToolsListSchemaVersion === "string" ? val.lastToolsListSchemaVersion : null,
      lastToolsListServerVersion:
        typeof val.lastToolsListServerVersion === "string" ? val.lastToolsListServerVersion : null,
    };
  } catch {
    return null;
  }
}

export function recordResourceReadDiscovery(params: {
  uid: string;
  email: string;
  clientId: string;
  uri: string;
  nowMs: number;
}): ClientDiscoveryRecord {
  const key = discoveryKey(params.uid, params.clientId);
  const existing = discoveryByKey.get(key);
  const updated: ClientDiscoveryRecord = {
    uid: params.uid,
    email: params.email,
    clientId: params.clientId,
    lastToolsListAt: existing?.lastToolsListAt ?? null,
    lastToolsListSchemaVersion: existing?.lastToolsListSchemaVersion ?? null,
    lastToolsListServerVersion: existing?.lastToolsListServerVersion ?? null,
    lastResourceReadAt: params.nowMs,
    lastResourceReadUri: params.uri,
    toolsListCount: existing?.toolsListCount ?? 0,
  };
  discoveryByKey.set(key, updated);
  return updated;
}

export function getClientDiscoveryRecord(
  uid: string,
  clientId: string,
): ClientDiscoveryRecord | null {
  return discoveryByKey.get(discoveryKey(uid, clientId)) ?? null;
}

export function buildPluginUpdateNotice(
  clientToolSchemaVersion: string | null,
): PluginUpdateNotice {
  const updateRequired = clientToolSchemaVersion !== MCP_TOOL_SCHEMA_VERSION;
  return {
    updateRequired,
    currentToolSchemaVersion: MCP_TOOL_SCHEMA_VERSION,
    clientToolSchemaVersion,
    serverVersion: MCP_SERVER_VERSION,
    releaseSummary: MCP_RELEASE_SUMMARY,
    instructions:
      "In ChatGPT, open Plugins → Ethinos Flow Pro → Refresh (or remove and re-add https://project.ethinos.com/mcp if new tools do not appear), then start a new chat.",
  };
}

export function resetClientDiscoveryStoreForTests(): void {
  discoveryByKey.clear();
}

/**
 * Emit official MCP SDK catalog change notifications (`notifications/tools/list_changed`
 * and/or `notifications/resources/list_changed`) on an active server instance.
 */
export function emitCatalogChangeNotifications(
  server: McpServer,
  opts: { toolsChanged?: boolean; resourcesChanged?: boolean },
): { toolsNotified: boolean; resourcesNotified: boolean } {
  let toolsNotified = false;
  let resourcesNotified = false;
  if (opts.toolsChanged) {
    try {
      server.sendToolListChanged();
      toolsNotified = true;
    } catch {
      // Transport not streaming SSE; safe no-op
    }
  }
  if (opts.resourcesChanged) {
    try {
      server.sendResourceListChanged();
      resourcesNotified = true;
    } catch {
      // Transport not streaming SSE; safe no-op
    }
  }
  return { toolsNotified, resourcesNotified };
}
