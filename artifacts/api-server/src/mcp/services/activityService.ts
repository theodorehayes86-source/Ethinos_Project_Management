import { randomBytes } from "node:crypto";
import { getAdminDatabase } from "../../lib/firebase-admin";
import { sanitizeForFirebase } from "./taskCreationService";

export type ActivityPlatform = "mcp" | "json_import" | "pmt_review";
export type ActivityOutcome =
  | "success"
  | "validation_failed"
  | "permission_denied"
  | "persistence_failed"
  | "rate_limited"
  | "error";

/**
 * Structured connector activity event.
 * Deliberately excludes full source emails, transcripts, or raw task descriptions.
 */
export interface McpActivityEvent {
  id: string;
  timestamp: number;
  employeeUid: string;
  employeeId: string | number;
  employeeName: string;
  employeeEmail: string;
  platform: ActivityPlatform;
  tool: string;
  draftId: string | null;
  revision: number | null;
  idempotencyKeyHash: string | null;
  createdTaskIds: string[];
  createdCount: number;
  duplicateWarningsCount: number;
  outcome: ActivityOutcome;
  errorCode: string | null;
  latencyMs: number;
  sourceType: string | null;
}

export interface ActivityQueryFilter {
  employeeEmail?: string;
  platform?: ActivityPlatform;
  tool?: string;
  outcome?: ActivityOutcome;
  dateFrom?: number;
  dateTo?: number;
  limit?: number;
}

export interface McpActivityStore {
  record(event: McpActivityEvent): Promise<void>;
  list(limit?: number): Promise<McpActivityEvent[]>;
}

export function createFirebaseActivityStore(): McpActivityStore {
  const db = () => getAdminDatabase();
  return {
    async record(event) {
      await db()
        .ref(`mcpActivity/${event.id}`)
        .set(sanitizeForFirebase(event));
    },
    async list(limit = 200) {
      const snap = await db()
        .ref("mcpActivity")
        .orderByChild("timestamp")
        .limitToLast(Math.min(Math.max(limit, 1), 500))
        .once("value");
      const val = snap.val() as Record<string, McpActivityEvent> | null;
      if (!val || typeof val !== "object") return [];
      return Object.values(val).sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
    },
  };
}

export function createInMemoryActivityStore(): McpActivityStore {
  const events: McpActivityEvent[] = [];
  return {
    async record(event) {
      events.push(structuredClone(event));
    },
    async list(limit = 200) {
      return [...events]
        .sort((a, b) => b.timestamp - a.timestamp)
        .slice(0, limit);
    },
  };
}

export async function logMcpActivity(
  store: McpActivityStore,
  input: Omit<McpActivityEvent, "id" | "timestamp"> & { timestamp?: number },
): Promise<McpActivityEvent> {
  const event: McpActivityEvent = {
    id: `act_${input.timestamp ?? Date.now()}_${randomBytes(4).toString("hex")}`,
    timestamp: input.timestamp ?? Date.now(),
    ...input,
  };
  try {
    await store.record(event);
  } catch {
    // Activity logging is best-effort and must never break primary workflows.
  }
  return event;
}

export async function queryMcpActivity(
  store: McpActivityStore,
  filter: ActivityQueryFilter = {},
) {
  const raw = await store.list(500);
  const emailQ = filter.employeeEmail?.trim().toLowerCase() || "";
  const filtered = raw.filter((ev) => {
    if (emailQ && !ev.employeeEmail.toLowerCase().includes(emailQ) && !ev.employeeName.toLowerCase().includes(emailQ)) {
      return false;
    }
    if (filter.platform && ev.platform !== filter.platform) return false;
    if (filter.tool && ev.tool !== filter.tool) return false;
    if (filter.outcome && ev.outcome !== filter.outcome) return false;
    if (filter.dateFrom && ev.timestamp < filter.dateFrom) return false;
    if (filter.dateTo && ev.timestamp > filter.dateTo) return false;
    return true;
  });

  const uniqueEmployees = new Set(filtered.map((e) => e.employeeEmail));
  const tasksCreated = filtered.reduce((acc, e) => acc + (e.createdCount || 0), 0);
  const validationFailures = filtered.filter((e) => e.outcome === "validation_failed").length;
  const persistenceFailures = filtered.filter((e) => e.outcome === "persistence_failed").length;
  const duplicatesWarned = filtered.reduce((acc, e) => acc + (e.duplicateWarningsCount || 0), 0);
  const avgLatencyMs =
    filtered.length > 0
      ? Math.round(filtered.reduce((acc, e) => acc + (e.latencyMs || 0), 0) / filtered.length)
      : 0;

  const limit = Math.min(Math.max(filter.limit ?? 100, 1), 250);
  return {
    summary: {
      totalEvents: filtered.length,
      activeEmployees: uniqueEmployees.size,
      tasksCreated,
      validationFailures,
      persistenceFailures,
      duplicatesWarned,
      avgLatencyMs,
    },
    events: filtered.slice(0, limit),
  };
}
