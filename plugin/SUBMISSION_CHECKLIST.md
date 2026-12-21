# Ethinos Flow Pro — OpenAI Plugin Directory Submission Checklist

> **Publication status:** Pre-submission ready. Do **not** claim OpenAI Plugin Directory approval until external OpenAI review completes.

## 1. Automated Pre-Submission Checks
- [x] Remote MCP Streamable HTTP endpoint exposed at `POST /mcp` (and `/api/mcp`)
- [x] OAuth 2.1 + PKCE discovery metadata at `/.well-known/oauth-protected-resource` and `/.well-known/oauth-authorization-server`
- [x] All tool annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`) set accurately
- [x] OpenAI Apps SDK / MCP Apps interactive task preview resource registered at `ui://widget/ethinos-task-preview.html` (`text/html;profile=mcp-app`) with Markdown text fallback
- [x] Packaged Skill `plugin/skills/create-task/SKILL.md` exposed via `pmt://skills/create-pmt-tasks` and MCP prompt `create-pmt-tasks`
- [x] Public legal & support pages live with zero auth required:
  - `/legal/privacy`
  - `/legal/terms`
  - `/legal/support`
- [x] Isolated synthetic reviewer environment (`reviewer.sandbox@ethinos.com`) verified with zero access to live Firebase client or employee data
- [x] Automated test suites passing (`mcp-foundation.test.ts`, `mcp-task-creation.test.ts`, `mcp-universal-access.test.ts`, `mcp-publication.test.ts`)

## 1b. Production Reverse-Proxy Requirements (`https://project.ethinos.com`)
Before running live ChatGPT / Claude verification against `https://project.ethinos.com`, ensure the Apache reverse proxy forwards these paths to the Express API server (in addition to `/api`) rather than falling back to the SPA `index.html`:
- `/mcp`
- `/.well-known/oauth-protected-resource`
- `/.well-known/oauth-authorization-server`
- `/oauth/`
- `/legal/`

## 2. Branding & Directory Listing Assets
- **Display Name:** Ethinos Flow Pro
- **Short Description:** Convert emails, notes, transcripts, and briefs into validated Ethinos Flow Pro PMT tasks.
- **Light Icon:** `artifacts/pmt-app/public/ethinos-logo.png`
- **Dark Icon:** `artifacts/pmt-app/public/ethinos-logo-yellow.png`
- **Support Email:** `pmt-support@ethinos.com`
- **Screenshots to capture in staging before uploading to OpenAI Developer Portal:**
  1. OAuth 2.1 Connect Account consent screen
  2. Clarification dialogue asking only for missing mandatory fields
  3. Interactive Apps SDK Task Preview component showing authorised dropdowns, duplicate warning, and **Create Selected Tasks**
  4. Confirmation result with created PMT task IDs

## 3. OpenAI Reviewer Test Script (Synthetic Sandbox)
1. Authenticate using the isolated reviewer sandbox account (`reviewer.sandbox@ethinos.com`).
2. Verify `get_current_user` returns **Maya Patel (Reviewer)** (Manager, Digital Strategy) and `search_clients` returns ONLY synthetic workspaces (**Northstar Outdoor Gear**, **Harborline Coffee Roasters**, Personal, Ethinos Internal).
3. Paste a sample client email referencing **Northstar Outdoor Gear** and asking for a *"Q1 Campaign Performance Report"* plus a *"Spring Trail Launch Brief"*.
4. Confirm the assistant calls `get_task_schema`, `prepare_task_draft`, and `validate_task_draft`:
   - Flags duplicate warning on *"Q1 Campaign Performance Report"* (matches seeded synthetic task `syn-task-1`).
   - Renders the interactive Apps SDK task preview component (or text fallback) with editable dropdowns populated strictly from synthetic records.
5. Confirm **Cancel** aborts without creating tasks, and **Create Selected Tasks** creates tasks atomically in the isolated synthetic store and returns created task IDs verifiable via `search_tasks`.
