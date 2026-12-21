---
name: MCP task editing & ChatGPT/Claude parity
description: Shared MCP connector architecture, strict role-based edit permissions vs creation permissions, and ChatGPT/Claude parity rules
---

The Ethinos Flow Pro MCP server (`/mcp`) serves **both ChatGPT and Claude** identically — any tool, permission rule, date validation, live option loading, or audit requirement added for ChatGPT automatically applies to Claude (with ChatGPT rendering `ui://widget/*` MCP Apps HTML and Claude using the structured `textPreview` Markdown fallback).

**Why:** The user confirmed this MCP functionality will be identical on Claude and requested an internal doc (`docs/mcp-connector-functionality.md`) and durable memory so future changes keep both platforms aligned without drifting.

**How to apply:**
- Keep all MCP business logic, validation, and permissions server-side in `artifacts/api-server/src/mcp/` (never widget-only) and always return a clean `textPreview` fallback alongside `structuredContent` so Claude and ChatGPT stay in lockstep.
- Preserve the distinct permission boundary between **task creation** (employees can create on assigned clients) and **editing existing tasks** (standard employees: own Personal tasks only; client leadership: authorised leadership clients + own Personal tasks; Super Admin: all tasks).
- Always recheck live permissions and optimistic concurrency (`snapshotHash`) immediately before committing task edits, preserve unmodified fields via field-level multi-path updates, and write audit records to `mcpTaskAudit` + `mcpActivity`.
- Reuse existing OAuth scopes (`pmt:tasks:create`, `pmt:tasks:read`) and `Cache-Control: no-store` live Firebase reads so PMT changes (e.g. QC reviewers, client assignments) appear live without requiring employees to reconnect or refresh.
