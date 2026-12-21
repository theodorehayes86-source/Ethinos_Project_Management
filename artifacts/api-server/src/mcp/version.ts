import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

/**
 * Centralised version metadata for the Ethinos Flow Pro MCP server.
 * Tracked separately so backend logic updates, tool schema changes, and widget
 * UI updates can be audited independently without breaking existing clients.
 */
export const MCP_SERVER_NAME = "ethinos-flow-pro";
export const MCP_SERVER_VERSION = "1.3.0";
export const MCP_TOOL_SCHEMA_VERSION = "2026-12-21.3";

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

export function resetClientDiscoveryStoreForTests(): void {
  discoveryByKey.clear();
}

/**
 * Emit official MCP SDK catalog change notifications (`notifications/tools/list_changed`
 * and/or `notifications/resources/list_changed`) on an active server instance.
 *
 * Note: Under stateless JSON-response Streamable HTTP (`enableJsonResponse: true`),
 * notifications are only deliverable when an SSE response stream is active; this helper
 * is safe to call in either mode and never throws into tool execution.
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
