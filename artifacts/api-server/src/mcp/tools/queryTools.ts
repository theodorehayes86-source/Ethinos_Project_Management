import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { requireMcpScope } from "../authentication";
import { DEFAULT_TIMEZONE, toIsoDateKey } from "../schemas/taskSchema";
import {
  getAuthorisedClients,
  isTaskVisibleToUser,
  normalizeCollection,
} from "../services/permissionService";
import type { AuthenticatedMcpContext, McpDataReader, PmtClient } from "../types";

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

function jsonResult(payload: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
  };
}

function getTodayIsoInTz(nowMs: number, timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date(nowMs));
    const y = parts.find((p) => p.type === "year")?.value;
    const m = parts.find((p) => p.type === "month")?.value;
    const d = parts.find((p) => p.type === "day")?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // fallback to UTC
  }
  return new Date(nowMs).toISOString().slice(0, 10);
}

function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function diffDaysIso(earlierIso: string, laterIso: string): number {
  const [y1, m1, d1] = earlierIso.split("-").map(Number);
  const [y2, m2, d2] = laterIso.split("-").map(Number);
  const ms1 = Date.UTC(y1, m1 - 1, d1);
  const ms2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((ms2 - ms1) / 86_400_000);
}

function isTaskDone(status: string): boolean {
  return status === "Done";
}

function isTaskWip(status: string): boolean {
  return status === "WIP";
}

function isTaskAwaitingQc(t: ScopedTaskRow): boolean {
  return t.qcEnabled && t.qcStatus === "sent";
}

interface ScopedTaskRow {
  id: string;
  clientId: string;
  clientName: string;
  name: string;
  category: string;
  status: string;
  assigneeId: string;
  assigneeName: string;
  dueDateIso: string | null;
  dueDateRaw: string | null;
  qcEnabled: boolean;
  qcStatus: string | null;
  qcAssigneeId: string;
  qcAssigneeName: string;
  estimatedMs: number;
}

async function loadAuthorisedTasks(
  reader: McpDataReader,
  ctx: AuthenticatedMcpContext,
  clientIdFilter?: string,
): Promise<{ tasks: ScopedTaskRow[]; clientMap: Map<string, PmtClient>; error?: string }> {
  const rawClients = await reader.read("clients");
  const allClients = normalizeCollection<PmtClient>(rawClients);
  const authorised = getAuthorisedClients(ctx.user, allClients, true);
  const clientMap = new Map(authorised.map((c) => [c.id, c]));

  let targetIds: string[];
  if (clientIdFilter) {
    if (!clientMap.has(clientIdFilter)) {
      return {
        tasks: [],
        clientMap,
        error: "Requested client is unavailable or not authorised for this employee.",
      };
    }
    targetIds = [clientIdFilter];
  } else {
    targetIds = authorised.map((c) => c.id);
  }

  const buckets = await Promise.all(
    targetIds.map(async (cid) => ({
      cid,
      raw: await reader.read<Record<string, unknown> | null>(`clientLogs/${cid}`),
    })),
  );

  const tasks: ScopedTaskRow[] = [];
  for (const { cid, raw } of buckets) {
    if (!raw || typeof raw !== "object") continue;
    const clientName = clientMap.get(cid)?.name ?? cid;
    for (const [key, val] of Object.entries(raw)) {
      if (!val || typeof val !== "object") continue;
      const t = val as Record<string, unknown>;
      if (!isTaskVisibleToUser(t, cid, ctx.user)) continue;
      tasks.push({
        id: String(t.id ?? key),
        clientId: cid,
        clientName,
        name: String(t.name ?? ""),
        category: String(t.category ?? ""),
        status: String(t.status ?? "Pending"),
        assigneeId: String(t.assigneeId ?? ""),
        assigneeName: String(t.assigneeName ?? "Unassigned"),
        dueDateIso: toIsoDateKey(t.dueDate),
        dueDateRaw: typeof t.dueDate === "string" ? t.dueDate : null,
        qcEnabled: t.qcEnabled === true,
        qcStatus: typeof t.qcStatus === "string" ? t.qcStatus : null,
        qcAssigneeId: String(t.qcAssigneeId ?? ""),
        qcAssigneeName: String(t.qcAssigneeName ?? ""),
        estimatedMs: typeof t.estimatedMs === "number" && Number.isFinite(t.estimatedMs) ? t.estimatedMs : 0,
      });
    }
  }
  return { tasks, clientMap };
}

export function registerOperationalQueryTools(
  server: McpServer,
  ctx: AuthenticatedMcpContext,
  reader: McpDataReader,
  now = () => Date.now(),
): void {
  const tz = ctx.user.timezone || DEFAULT_TIMEZONE;

  // 1. get_overdue_tasks
  server.registerTool(
    "get_overdue_tasks",
    {
      title: "Get Overdue Tasks",
      description:
        "Return active (non-completed) overdue PMT tasks scoped strictly to the employee's authorised clients, with deterministic counts by client and assignee.",
      inputSchema: {
        clientId: z.string().max(120).optional().describe("Optional authorised client ID."),
        assigneeId: z.union([z.string(), z.number()]).optional().describe("Optional assignee ID or 'me'."),
        limit: z.number().int().min(1).max(100).optional().describe("Max task rows (default 50)."),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ clientId, assigneeId, limit = 50 }) => {
      requireMcpScope(ctx, "pmt:tasks:read");
      const todayIso = getTodayIsoInTz(now(), tz);
      const { tasks, error } = await loadAuthorisedTasks(reader, ctx, clientId);
      if (error) return jsonResult({ error, totalOverdue: 0, tasks: [] });

      const targetAssignee =
        assigneeId === "me" ? String(ctx.user.id) : assigneeId !== undefined ? String(assigneeId) : null;

      const overdue = tasks
        .filter((t) => {
          if (isTaskDone(t.status)) return false;
          if (!t.dueDateIso || t.dueDateIso >= todayIso) return false;
          if (targetAssignee && t.assigneeId !== targetAssignee) return false;
          return true;
        })
        .map((t) => ({
          id: t.id,
          clientId: t.clientId,
          clientName: t.clientName,
          name: t.name,
          category: t.category,
          status: t.status,
          assigneeId: t.assigneeId,
          assigneeName: t.assigneeName,
          dueDate: t.dueDateIso,
          daysOverdue: diffDaysIso(t.dueDateIso!, todayIso),
        }))
        .sort((a, b) => b.daysOverdue - a.daysOverdue);

      const byClient: Record<string, number> = {};
      const byAssignee: Record<string, number> = {};
      for (const item of overdue) {
        byClient[item.clientName] = (byClient[item.clientName] || 0) + 1;
        byAssignee[item.assigneeName] = (byAssignee[item.assigneeName] || 0) + 1;
      }

      return jsonResult({
        asOfDate: todayIso,
        timezone: tz,
        totalOverdue: overdue.length,
        byClient,
        byAssignee,
        tasks: overdue.slice(0, limit),
      });
    },
  );

  // 2. get_due_tasks
  server.registerTool(
    "get_due_tasks",
    {
      title: "Get Due Tasks (Today / This Week / Custom Range)",
      description:
        "Return active PMT tasks due today, within the next 7 days, or within a custom YYYY-MM-DD range for the employee or their authorised team/clients.",
      inputSchema: {
        window: z.enum(["today", "this_week", "custom"]).optional().describe("Date window preset (default 'this_week')."),
        fromDate: z.string().max(32).optional().describe("Custom start date YYYY-MM-DD."),
        toDate: z.string().max(32).optional().describe("Custom end date YYYY-MM-DD."),
        clientId: z.string().max(120).optional(),
        assigneeId: z.union([z.string(), z.number()]).optional().describe("Assignee ID or 'me'."),
        limit: z.number().int().min(1).max(100).optional(),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ window = "this_week", fromDate, toDate, clientId, assigneeId, limit = 50 }) => {
      requireMcpScope(ctx, "pmt:tasks:read");
      const todayIso = getTodayIsoInTz(now(), tz);
      const startIso =
        window === "custom" && fromDate
          ? toIsoDateKey(fromDate) || todayIso
          : todayIso;
      const endIso =
        window === "today"
          ? todayIso
          : window === "custom" && toDate
            ? toIsoDateKey(toDate) || addDaysIso(startIso, 7)
            : addDaysIso(todayIso, 6);

      const { tasks, error } = await loadAuthorisedTasks(reader, ctx, clientId);
      if (error) return jsonResult({ error, total: 0, tasks: [] });

      const targetAssignee =
        assigneeId === "me" ? String(ctx.user.id) : assigneeId !== undefined ? String(assigneeId) : null;

      const due = tasks
        .filter((t) => {
          if (isTaskDone(t.status)) return false;
          if (!t.dueDateIso || t.dueDateIso < startIso || t.dueDateIso > endIso) return false;
          if (targetAssignee && t.assigneeId !== targetAssignee) return false;
          return true;
        })
        .sort((a, b) => (a.dueDateIso || "").localeCompare(b.dueDateIso || ""))
        .map((t) => ({
          id: t.id,
          clientId: t.clientId,
          clientName: t.clientName,
          name: t.name,
          category: t.category,
          status: t.status,
          assigneeName: t.assigneeName,
          dueDate: t.dueDateIso,
        }));

      return jsonResult({
        window,
        fromDate: startIso,
        toDate: endIso,
        timezone: tz,
        total: due.length,
        tasks: due.slice(0, limit),
      });
    },
  );

  // 3. get_workload_summary
  server.registerTool(
    "get_workload_summary",
    {
      title: "Get Employee Workload Summary",
      description:
        "Calculate deterministic active workload per employee (pending, in-progress, overdue, due this week, awaiting QC, estimated hours) strictly across authorised tasks.",
      inputSchema: {
        clientId: z.string().max(120).optional(),
        assigneeId: z.union([z.string(), z.number()]).optional().describe("Optional assignee ID or 'me'."),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ clientId, assigneeId }) => {
      requireMcpScope(ctx, "pmt:tasks:read");
      const todayIso = getTodayIsoInTz(now(), tz);
      const weekEndIso = addDaysIso(todayIso, 6);
      const { tasks, error } = await loadAuthorisedTasks(reader, ctx, clientId);
      if (error) return jsonResult({ error, employees: [] });

      const targetAssignee =
        assigneeId === "me" ? String(ctx.user.id) : assigneeId !== undefined ? String(assigneeId) : null;

      const byEmp = new Map<
        string,
        {
          assigneeId: string;
          assigneeName: string;
          totalActive: number;
          pending: number;
          inProgress: number;
          overdue: number;
          dueThisWeek: number;
          awaitingQc: number;
          totalEstimatedHours: number;
        }
      >();

      for (const t of tasks) {
        if (targetAssignee && t.assigneeId !== targetAssignee) continue;
        const key = t.assigneeId || t.assigneeName;
        let row = byEmp.get(key);
        if (!row) {
          row = {
            assigneeId: t.assigneeId,
            assigneeName: t.assigneeName,
            totalActive: 0,
            pending: 0,
            inProgress: 0,
            overdue: 0,
            dueThisWeek: 0,
            awaitingQc: 0,
            totalEstimatedHours: 0,
          };
          byEmp.set(key, row);
        }
        if (isTaskAwaitingQc(t)) row.awaitingQc += 1;
        if (isTaskDone(t.status)) continue;

        row.totalActive += 1;
        if (isTaskWip(t.status)) row.inProgress += 1;
        else row.pending += 1;
        if (t.dueDateIso && t.dueDateIso < todayIso) row.overdue += 1;
        else if (t.dueDateIso && t.dueDateIso >= todayIso && t.dueDateIso <= weekEndIso) row.dueThisWeek += 1;
        row.totalEstimatedHours += t.estimatedMs / 3_600_000;
      }

      const employees = [...byEmp.values()]
        .map((e) => ({ ...e, totalEstimatedHours: Number(e.totalEstimatedHours.toFixed(2)) }))
        .sort((a, b) => b.totalActive - a.totalActive);

      return jsonResult({
        asOfDate: todayIso,
        timezone: tz,
        employeeCount: employees.length,
        employees,
      });
    },
  );

  // 4. get_qc_pending_tasks
  server.registerTool(
    "get_qc_pending_tasks",
    {
      title: "Get QC Pending Tasks",
      description:
        "Return tasks awaiting QC review (qcEnabled tasks that are completed and not yet QC-approved) scoped strictly to the employee's authorised clients.",
      inputSchema: {
        clientId: z.string().max(120).optional(),
        qcAssigneeId: z.union([z.string(), z.number()]).optional().describe("Optional QC reviewer ID or 'me'."),
        limit: z.number().int().min(1).max(100).optional(),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ clientId, qcAssigneeId, limit = 50 }) => {
      requireMcpScope(ctx, "pmt:tasks:read");
      const { tasks, error } = await loadAuthorisedTasks(reader, ctx, clientId);
      if (error) return jsonResult({ error, total: 0, tasks: [] });

      const targetQc =
        qcAssigneeId === "me" ? String(ctx.user.id) : qcAssigneeId !== undefined ? String(qcAssigneeId) : null;

      const qcPending = tasks
        .filter((t) => {
          if (!isTaskAwaitingQc(t)) return false;
          if (targetQc && t.qcAssigneeId !== targetQc) return false;
          return true;
        })
        .map((t) => ({
          id: t.id,
          clientId: t.clientId,
          clientName: t.clientName,
          name: t.name,
          category: t.category,
          assigneeName: t.assigneeName,
          qcAssigneeName: t.qcAssigneeName || "Unassigned",
          qcStatus: t.qcStatus || "sent",
          dueDate: t.dueDateIso,
        }));

      return jsonResult({
        total: qcPending.length,
        tasks: qcPending.slice(0, limit),
      });
    },
  );

  // 5. get_client_operational_summary
  server.registerTool(
    "get_client_operational_summary",
    {
      title: "Get Client Operational Summary",
      description:
        "Return deterministic per-client operational KPIs (active, completed, overdue, due this week, awaiting QC) scoped strictly to the employee's authorised clients.",
      inputSchema: {
        clientId: z.string().max(120).optional().describe("Optional authorised client ID."),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ clientId }) => {
      requireMcpScope(ctx, "pmt:tasks:read");
      const todayIso = getTodayIsoInTz(now(), tz);
      const weekEndIso = addDaysIso(todayIso, 6);
      const { tasks, error } = await loadAuthorisedTasks(reader, ctx, clientId);
      if (error) return jsonResult({ error, clients: [] });

      const byClient = new Map<
        string,
        {
          clientId: string;
          clientName: string;
          totalActive: number;
          completed: number;
          overdue: number;
          dueThisWeek: number;
          awaitingQc: number;
        }
      >();

      for (const t of tasks) {
        let row = byClient.get(t.clientId);
        if (!row) {
          row = {
            clientId: t.clientId,
            clientName: t.clientName,
            totalActive: 0,
            completed: 0,
            overdue: 0,
            dueThisWeek: 0,
            awaitingQc: 0,
          };
          byClient.set(t.clientId, row);
        }
        if (isTaskAwaitingQc(t)) row.awaitingQc += 1;
        if (isTaskDone(t.status)) {
          row.completed += 1;
        } else {
          row.totalActive += 1;
          if (t.dueDateIso && t.dueDateIso < todayIso) row.overdue += 1;
          else if (t.dueDateIso && t.dueDateIso >= todayIso && t.dueDateIso <= weekEndIso) row.dueThisWeek += 1;
        }
      }

      const clients = [...byClient.values()].sort((a, b) => b.overdue - a.overdue || b.totalActive - a.totalActive);
      return jsonResult({
        asOfDate: todayIso,
        timezone: tz,
        clientCount: clients.length,
        clients,
      });
    },
  );
}
