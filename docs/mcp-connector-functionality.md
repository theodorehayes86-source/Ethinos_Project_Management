# Ethinos Flow Pro MCP Connector — Shared Functionality Reference (ChatGPT & Claude)

The Ethinos Flow Pro MCP server (`https://project.ethinos.com/mcp`) is a single Streamable HTTP MCP endpoint used identically by **ChatGPT** (Custom MCP Plugin / OpenAI Apps SDK) and **Claude** (Custom Connector / Claude Desktop). Every capability, permission rule, validation check, and audit trail below applies identically on both platforms.

## 1. Authentication & Live Data
- **Protocol:** OAuth 2.1 + PKCE with Dynamic Client Registration (`/oauth/register`, `/oauth/authorize`, `/oauth/token`, `/.well-known/oauth-protected-resource`, `/.well-known/oauth-authorization-server`).
- **Identity:** Every request resolves the authenticated `@ethinos.com` employee from their OAuth token on the server.
- **Zero-reconnect live options:** `validate_task_draft` and `validate_task_edit_draft` read live `users`, `clients`, `departments`, and `taskCategories` from Firebase on every call (`Cache-Control: no-store`). Changes in Ethinos Flow Pro (such as adding/removing QC reviewers, client assignments, or categories) appear immediately without employees reconnecting or refreshing.

## 2. Task Creation Workflow (Single & Bulk)
Default mandatory flow for all authenticated employees (from natural language, emails, transcripts, documents, or messages):
1. `get_task_schema` → resolve records via `search_clients`, `search_users`, `get_departments`, `get_task_categories`, `search_tasks`.
2. `prepare_task_draft` → immediately call `validate_task_draft`.
3. Interactive preview widget (`ui://widget/ethinos-task-preview.html`, `text/html;profile=mcp-app`) opens automatically in ChatGPT; Claude and non-widget hosts display the structured `textPreview` Markdown fallback.
4. Defaults: assignee defaults to the authenticated employee when unspecified; start date defaults to today in the employee's timezone (`Asia/Kolkata`); due date stays blank unless provided.
5. Date rules: native calendar `<input type="date">` pickers with `DD MMM YYYY` display, Clear buttons for optional dates, zero timezone shift, and server + client validation enforcing `dueDate >= startDate` and `repeatEnd >= startDate`.
6. Bulk editing: multi-task drafts include a 9-field bulk-edit panel (Client, Assignee, Start Date, Due Date, Department, Category, Billable, QC Requirement + live per-client QC Reviewer, Recurrence + Recurrence End Date) while keeping individual tasks independently editable.
7. Any edit or selection change invalidates confirmation and requires revalidation before `create_tasks` (revision-bound `confirmationToken`, `employeeConfirmed: true`, durable idempotency, atomic multi-path Firebase write).

**Task Creation Permissions:**
- Only `Super Admin` can create tasks on unassigned clients. All other roles (including `Director` and `Admin`) are restricted to their assigned/owned clients plus `Personal` (`__personal__`) and `Ethinos Internal` (`__ethinos__`).
- Non-management roles (`Executive`, `Snr Executive`, `Employee`, `Intern`) can only assign tasks to themselves.
- Available QC reviewers per client mirror `ClientView.jsx`: active management-role staff assigned to that client, falling back to all active management-role staff.

## 3. Existing Task Editing Workflow (Individual & Bulk)
Default mandatory flow for editing existing tasks (never creating duplicates):
1. Look up existing tasks via `search_tasks`, `get_overdue_tasks`, or `get_due_tasks` to retrieve exact `(clientId, taskId)` pairs.
2. `prepare_task_edit_draft` → immediately call `validate_task_edit_draft`.
3. Interactive edit preview widget (`ui://widget/ethinos-task-edit-preview.html`, `text/html;profile=mcp-app`) opens automatically (with structured `textPreview` fallback for Claude/non-widget clients), showing selection checkboxes, existing vs proposed field diffs, calendar date pickers, individual + bulk editing controls, authorisation warnings, **Update Selected Tasks**, and **Cancel**.
4. **Editable fields (11):** Task name, Description, Start date, Due date, Assignee, Status, Category, Department, Billable status, QC requirements (+ live QC reviewer), Recurrence settings (`repeatFrequency`, `repeatEnd`). All unmodified fields on the existing Firebase task record are strictly preserved.
5. **Role-based Editing Permissions (server-enforced at preview AND rechecked immediately before commit):**
   - **Standard employees:** Can edit only their own tasks in their `Personal` workspace (`__personal__`). Cannot edit another employee's personal tasks or any existing client tasks (even if assigned to them).
   - **Client leadership** (`MANAGEMENT_ROLES` with authorised client assignment or `ownerIds` ownership): Can edit existing tasks (including tasks assigned to other staff) within their authorised leadership clients, plus their own personal tasks. Cannot edit tasks outside their leadership clients or another employee's personal tasks.
   - **Super Admin:** Can edit all existing tasks across all clients, departments, and employees, including personal tasks.
6. **Security, Concurrency & Audit Trail:**
   - Unauthorised tasks never expose confidential details; mixed bulk edits flag unauthorised tasks with warnings and skip them.
   - Optimistic concurrency (`snapshotHash`) blocks conflicting concurrent updates between preview and commit.
   - Revision-bound `confirmationToken` + `employeeConfirmed: true` + durable idempotency (`mcpEditIdempotency`).
   - Every successful modification writes an audit entry to `mcpTaskAudit/{auditId}` recording `taskId`, `clientId`, `clientName`, authenticated employee, `previousValues`, `updatedValues`, `timestamp`, and `source: "ChatGPT MCP"`, plus an event in `mcpActivity`.

## 4. Read-Only, Operational Query, Checklist & Template Tools
- **Read-only:** `get_current_user`, `get_integration_version`, `get_task_schema`, `search_clients`, `search_users`, `get_departments`, `get_task_categories`, `search_tasks`.
- **Operational queries:** `get_overdue_tasks`, `get_due_tasks`, `get_workload_summary`, `get_qc_pending_tasks`, `get_client_operational_summary`.
- **Checklists & Templates:** `get_checklist_schema`, `prepare_checklist_draft`, `validate_checklist_draft`, `create_checklist`, `get_template_schema`, `prepare_template_draft`, `validate_template_draft`, `create_template`.
- **MCP Prompts & Resources (Claude & ChatGPT):** `create-pmt-tasks`, `create-pmt-checklists`, `create-pmt-templates`, `query-pmt`.

## 5. Update Architecture, Versioning & Tool Discovery
- **Centralised Version Tracking (`artifacts/api-server/src/mcp/version.ts`):**
  - `MCP_SERVER_VERSION` (`1.3.0`), `MCP_TOOL_SCHEMA_VERSION` (`2026-12-21.3`), and `MCP_WIDGET_VERSIONS` (`taskPreview: 1.2.0`, `taskEditPreview: 1.0.0`) are tracked independently and exposed via HTTP headers (`X-MCP-Server-Version`, `X-MCP-Tool-Schema-Version`) and the read-only `get_integration_version` diagnostic tool.
- **Discovery Logging:** Every `tools/list` and `resources/read` request is logged via Pino and recorded in `mcpActivity` (`tool: "tools/list"`) so administrators can observe exactly when ChatGPT or Claude clients refresh their catalog.
- **Advertised Capabilities & Transport Reality:**
  - `McpServer` advertises `tools.listChanged: true`, `resources.listChanged: true`, and `prompts.listChanged: true`, and `emitCatalogChangeNotifications` calls the official SDK `sendToolListChanged()` / `sendResourceListChanged()`.
  - Because production runs **stateless Streamable HTTP** (`sessionIdGenerator: undefined`, `enableJsonResponse: true`) behind Apache so OAuth sessions survive deployments without dropping, unsolicited push notifications cannot reach idle clients without an open SSE stream. Automatic client-side refresh on ChatGPT **must not be assumed** until verified live on both ChatGPT Free and Paid accounts.
- **Future Development Discipline:**
  - Preserve existing OAuth tokens and existing tool names/input schemas across deployments.
  - Implement new business logic, permissions, validation, and live options inside existing stable tools wherever possible; never introduce unrestricted generic execution tools.
  - When a new tool is added, guide users via the in-app **Connect ChatGPT** modal (**Plugins → Ethinos Flow Pro → Refresh**, no reconnect required) or refresh once at the Workspace level on ChatGPT Business/Enterprise.
