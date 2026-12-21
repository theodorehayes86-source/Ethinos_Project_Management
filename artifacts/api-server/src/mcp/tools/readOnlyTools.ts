import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { requireMcpScope } from "../authentication";
import {
  DEFAULT_TIMEZONE,
  PMT_TASK_STATUSES,
  toIsoDateKey,
} from "../schemas/taskSchema";
import {
  canUserAccessClient,
  filterCategoriesForDepartment,
  getAssignableUsers,
  getAuthorisedClients,
  isManagementRole,
  isTaskVisibleToUser,
  normalizeCategories,
  normalizeCollection,
} from "../services/permissionService";
import { getEffectiveTaskSchema } from "../services/schemaService";
import {
  MCP_SERVER_NAME,
  MCP_SERVER_VERSION,
  MCP_TOOL_SCHEMA_VERSION,
  MCP_WIDGET_VERSIONS,
  getClientDiscoveryRecord,
} from "../version";
import type { AiConnectorConfig } from "../services/configService";
import type {
  AuthenticatedMcpContext,
  McpDataReader,
  PmtClient,
  PmtUser,
} from "../types";

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

function jsonToolResult(payload: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
  };
}

export function registerReadOnlyTools(
  server: McpServer,
  ctx: AuthenticatedMcpContext,
  reader: McpDataReader,
  config?: AiConnectorConfig,
): void {
  // 1. get_current_user
  server.registerTool(
    "get_current_user",
    {
      title: "Get Current User",
      description:
        "Return the authenticated Ethinos employee's PMT identity, role, department, timezone, and permissions.",
      inputSchema: {},
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async () => {
      requireMcpScope(ctx, "pmt:profile:read");
      return jsonToolResult({
        userId: ctx.user.id,
        displayName: ctx.user.name,
        email: ctx.user.email,
        role: ctx.user.role,
        department: ctx.user.department ?? null,
        region: ctx.user.region ?? null,
        timezone: ctx.user.timezone || DEFAULT_TIMEZONE,
        permissions: {
          canAssignOthers: isManagementRole(ctx.user.role),
          grantedScopes: [...ctx.scopes],
        },
      });
    },
  );

  // 2. search_clients
  server.registerTool(
    "search_clients",
    {
      title: "Search Authorised Clients",
      description:
        "Search active Ethinos PMT clients and workspaces that the authenticated employee is authorised to access.",
      inputSchema: {
        query: z.string().max(120).optional().describe("Full or partial client name."),
        includeSynthetic: z
          .boolean()
          .optional()
          .describe("Include Personal and Ethinos Internal workspaces (default true)."),
        limit: z.number().int().min(1).max(50).optional().describe("Maximum results (default 20)."),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ query, includeSynthetic = true, limit = 20 }) => {
      requireMcpScope(ctx, "pmt:clients:read");
      const rawClients = await reader.read("clients");
      const allClients = normalizeCollection<PmtClient>(rawClients);
      const authorised = getAuthorisedClients(ctx.user, allClients, includeSynthetic);
      const q = (query || "").trim().toLowerCase();
      const filtered = q
        ? authorised.filter(
            (c) =>
              c.name.toLowerCase().includes(q) ||
              (c.entityName || "").toLowerCase().includes(q),
          )
        : authorised;
      const exactMatch = q
        ? filtered.find((c) => c.name.toLowerCase() === q) ?? null
        : null;
      const page = filtered.slice(0, limit).map((c) => ({
        id: c.id,
        name: c.name,
        entityName: c.entityName ?? null,
        synthetic: Boolean(c.synthetic),
      }));
      return jsonToolResult({
        query: query ?? "",
        total: filtered.length,
        exactMatch: exactMatch ? { id: exactMatch.id, name: exactMatch.name } : null,
        ambiguous: Boolean(q && !exactMatch && filtered.length > 1),
        notFound: Boolean(q && filtered.length === 0),
        clients: page,
      });
    },
  );

  // 3. search_users
  server.registerTool(
    "search_users",
    {
      title: "Search Assignable Employees",
      description:
        "Search active Ethinos employees eligible for task assignment by the authenticated user (optionally scoped to a client).",
      inputSchema: {
        query: z.string().max(120).optional().describe("Full or partial employee name or email."),
        clientId: z
          .string()
          .max(120)
          .optional()
          .describe("Optional client ID to filter assignees eligible for that client."),
        limit: z.number().int().min(1).max(50).optional().describe("Maximum results (default 20)."),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ query, clientId, limit = 20 }) => {
      requireMcpScope(ctx, "pmt:users:read");
      const [rawUsers, rawClients] = await Promise.all([
        reader.read("users"),
        clientId ? reader.read("clients") : Promise.resolve(null),
      ]);
      const allUsers = normalizeCollection<PmtUser>(rawUsers);
      let targetClient: PmtClient | null = null;
      if (clientId) {
        if (clientId === "__personal__" || clientId === "__ethinos__") {
          targetClient = { id: clientId, name: clientId, synthetic: true };
        } else {
          const allClients = normalizeCollection<PmtClient>(rawClients);
          const found = allClients.find((c) => String(c.id) === String(clientId));
          if (!found || !canUserAccessClient(ctx.user, found)) {
            return jsonToolResult({
              error: "Requested client is unavailable or not authorised for this employee.",
              users: [],
              total: 0,
            });
          }
          targetClient = found;
        }
      }

      const eligible = getAssignableUsers(ctx.user, allUsers, targetClient);
      const q = (query || "").trim().toLowerCase();
      const filtered = q
        ? eligible.filter(
            (u) =>
              (u.name || "").toLowerCase().includes(q) ||
              (u.email || "").toLowerCase().includes(q),
          )
        : eligible;
      const exactMatch = q
        ? filtered.find((u) => (u.name || "").toLowerCase() === q) ?? null
        : null;
      const page = filtered.slice(0, limit).map((u) => ({
        id: u.id,
        name: u.name,
        role: u.role,
        department: u.department ?? null,
      }));
      return jsonToolResult({
        query: query ?? "",
        clientId: clientId ?? null,
        total: filtered.length,
        exactMatch: exactMatch ? { id: exactMatch.id, name: exactMatch.name } : null,
        ambiguous: Boolean(q && !exactMatch && filtered.length > 1),
        notFound: Boolean(q && filtered.length === 0),
        users: page,
      });
    },
  );

  // 4. get_departments
  server.registerTool(
    "get_departments",
    {
      title: "Get Departments",
      description: "Return the live list of Ethinos PMT departments.",
      inputSchema: {},
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async () => {
      requireMcpScope(ctx, "pmt:profile:read");
      const raw = await reader.read("departments");
      const departments = Array.isArray(raw)
        ? raw.map((d) => String(d).trim()).filter(Boolean)
        : raw && typeof raw === "object"
          ? Object.values(raw as Record<string, unknown>)
              .map((d) => String(d).trim())
              .filter(Boolean)
          : [];
      return jsonToolResult({
        employeeDepartment: ctx.user.department ?? null,
        departments,
      });
    },
  );

  // 5. get_task_categories
  server.registerTool(
    "get_task_categories",
    {
      title: "Get Task Categories",
      description:
        "Return valid PMT task categories for the given department (or the employee's own department).",
      inputSchema: {
        department: z.string().max(120).optional().describe("Optional department name to filter categories."),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ department }) => {
      requireMcpScope(ctx, "pmt:tasks:read");
      const raw = await reader.read("taskCategories");
      const all = normalizeCategories(raw);
      const effectiveDept = department?.trim() || ctx.user.department || null;
      const filtered = filterCategoriesForDepartment(all, effectiveDept);
      return jsonToolResult({
        department: effectiveDept,
        categories: filtered.map((c) => ({
          name: c.name,
          universal: c.departments.length === 0,
          departments: c.departments,
        })),
      });
    },
  );

  // 6. get_task_schema
  server.registerTool(
    "get_task_schema",
    {
      title: "Get Live Task Schema",
      description:
        "Return the authoritative current PMT task schema, required/conditional fields, defaults, allowed values, and permissions for the authenticated employee.",
      inputSchema: {
        clientId: z.string().max(120).optional().describe("Optional client ID for client-specific rules."),
        department: z.string().max(120).optional().describe("Optional department name for category filtering."),
        taskType: z.enum(["task", "recurring"]).optional().describe("Task type context."),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ clientId, department, taskType }) => {
      requireMcpScope(ctx, "pmt:tasks:read");
      const schema = await getEffectiveTaskSchema(reader, ctx.user, {
        clientId,
        department,
        taskType,
        config,
      });
      return jsonToolResult(schema);
    },
  );

  // 7. search_tasks
  server.registerTool(
    "search_tasks",
    {
      title: "Search Authorised Tasks",
      description:
        "Search existing non-archived PMT tasks strictly within clients and departments the authenticated employee is authorised to access.",
      inputSchema: {
        clientId: z.string().max(120).optional().describe("Filter by authorised client ID."),
        assigneeId: z.union([z.string(), z.number()]).optional().describe("Filter by assignee user ID."),
        status: z.enum(PMT_TASK_STATUSES).optional().describe("Filter by task status."),
        query: z.string().max(120).optional().describe("Search substring in task name."),
        category: z.string().max(120).optional().describe("Filter by task category."),
        dueDateFrom: z.string().max(32).optional().describe("Filter dueDate >= YYYY-MM-DD."),
        dueDateTo: z.string().max(32).optional().describe("Filter dueDate <= YYYY-MM-DD."),
        limit: z.number().int().min(1).max(50).optional().describe("Page size (default 20, max 50)."),
        offset: z.number().int().min(0).max(500).optional().describe("Pagination offset (default 0)."),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({
      clientId,
      assigneeId,
      status,
      query,
      category,
      dueDateFrom,
      dueDateTo,
      limit = 20,
      offset = 0,
    }) => {
      requireMcpScope(ctx, "pmt:tasks:read");
      const rawClients = await reader.read("clients");
      const allClients = normalizeCollection<PmtClient>(rawClients);
      const authorised = getAuthorisedClients(ctx.user, allClients, true);
      const clientMap = new Map(authorised.map((c) => [c.id, c]));

      let targetIds: string[];
      if (clientId) {
        if (!clientMap.has(clientId)) {
          return jsonToolResult({
            error: "Requested client is unavailable or not authorised for this employee.",
            total: 0,
            tasks: [],
          });
        }
        targetIds = [clientId];
      } else {
        targetIds = authorised.map((c) => c.id);
      }

      const fromIso = dueDateFrom ? toIsoDateKey(dueDateFrom) : null;
      const toIso = dueDateTo ? toIsoDateKey(dueDateTo) : null;
      const q = (query || "").trim().toLowerCase();
      const catQ = (category || "").trim().toLowerCase();

      const buckets = await Promise.all(
        targetIds.map(async (cid) => ({
          cid,
          raw: await reader.read<Record<string, unknown> | null>(`clientLogs/${cid}`),
        })),
      );

      const matched: Array<Record<string, unknown>> = [];
      for (const { cid, raw } of buckets) {
        if (!raw || typeof raw !== "object") continue;
        const clientName = clientMap.get(cid)?.name ?? cid;
        for (const [key, val] of Object.entries(raw)) {
          if (!val || typeof val !== "object") continue;
          const task = val as Record<string, unknown>;
          if (!isTaskVisibleToUser(task, cid, ctx.user)) continue;
          if (assigneeId !== undefined && String(task.assigneeId ?? "") !== String(assigneeId)) continue;
          if (status && String(task.status ?? "Pending") !== status) continue;
          if (catQ && String(task.category ?? "").toLowerCase() !== catQ) continue;
          if (q && !String(task.name ?? "").toLowerCase().includes(q)) continue;
          const dueIso = toIsoDateKey(task.dueDate);
          if (fromIso && (!dueIso || dueIso < fromIso)) continue;
          if (toIso && (!dueIso || dueIso > toIso)) continue;

          matched.push({
            id: String(task.id ?? key),
            clientId: cid,
            clientName,
            name: String(task.name ?? ""),
            category: String(task.category ?? ""),
            status: String(task.status ?? "Pending"),
            assigneeId: task.assigneeId ?? null,
            assigneeName: task.assigneeName ?? null,
            date: task.date ?? null,
            dueDate: task.dueDate ?? null,
            repeatFrequency: task.repeatFrequency ?? "Once",
            visibility: task.visibility ?? "internal",
          });
        }
      }

      const page = matched.slice(offset, offset + limit);
      return jsonToolResult({
        total: matched.length,
        offset,
        limit,
        hasMore: offset + page.length < matched.length,
        tasks: page,
      });
    },
  );

  // 8. get_integration_version (read-only diagnostic tool for version & capability tracking)
  server.registerTool(
    "get_integration_version",
    {
      title: "Get Integration Version & Capabilities",
      description:
        "Return read-only version diagnostics for the Ethinos Flow Pro MCP integration, including server version, tool schema version, widget versions, advertised MCP capabilities, and last tools/list discovery state for the authenticated employee.",
      inputSchema: {},
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async () => {
      requireMcpScope(ctx, "pmt:profile:read");
      const discovery = getClientDiscoveryRecord(ctx.uid, ctx.clientId);
      return jsonToolResult({
        serverName: MCP_SERVER_NAME,
        serverVersion: MCP_SERVER_VERSION,
        toolSchemaVersion: MCP_TOOL_SCHEMA_VERSION,
        widgetVersions: MCP_WIDGET_VERSIONS,
        capabilities: {
          toolsListChangedAdvertised: true,
          resourcesListChangedAdvertised: true,
          promptsListChangedAdvertised: true,
          transportMode: "stateless-streamable-http",
          liveDataCacheControl: "no-store",
        },
        clientDiscovery: discovery
          ? {
              lastToolsListAt: discovery.lastToolsListAt,
              lastToolsListSchemaVersion: discovery.lastToolsListSchemaVersion,
              lastToolsListServerVersion: discovery.lastToolsListServerVersion,
              toolsListCount: discovery.toolsListCount,
              upToDate: discovery.lastToolsListSchemaVersion === MCP_TOOL_SCHEMA_VERSION,
            }
          : null,
        authenticatedEmployee: {
          id: ctx.user.id,
          name: ctx.user.name,
          email: ctx.email,
          role: ctx.user.role,
          department: ctx.user.department ?? null,
        },
      });
    },
  );
}
