# Ethinos Flow Pro — ChatGPT Subscription Compatibility Matrix

This document records factual compatibility for the Ethinos Flow Pro ChatGPT Plugin / MCP Connector across ChatGPT plan tiers. Capabilities depend on OpenAI's current platform rollout and workspace admin policies; where OpenAI restricts custom MCP connectors or published plugins for a plan or region, employees always have the universal **Copy AI Task Prompt + Import AI Tasks** JSON fallback inside Ethinos Flow Pro.

| ChatGPT Plan Tier | Published OpenAI Directory Plugin (after external approval) | Private / Developer MCP Connector (`POST /mcp`) | Interactive Apps SDK Preview Component | Write Actions (Explicit Confirmation Required) | Universal PMT JSON Import Fallback (`Copy AI Task Prompt` + `Import AI Tasks`) |
|---|---|---|---|---|---|
| **Free** | Subject to OpenAI's current directory app eligibility & regional/rate limits | Not assumed available on Free accounts | Rendered where supported by OpenAI; automatic Markdown text preview fallback otherwise | Subject to OpenAI directory write-action eligibility | **Always supported** (no paid plan required) |
| **Go** | Subject to OpenAI's current directory app eligibility & regional availability | Not assumed available unless enabled by OpenAI for Go tier | Rendered where supported; automatic text fallback otherwise | Subject to OpenAI eligibility | **Always supported** |
| **Plus** | Supported once published & approved | Supported where Developer Mode / custom MCP connectors are enabled by OpenAI | Supported in ChatGPT web/app; text fallback on unsupported clients | Supported with explicit employee confirmation | **Always supported** |
| **Pro** | Supported once published & approved | Supported where Developer Mode / custom MCP connectors are enabled by OpenAI | Supported in ChatGPT web/app; text fallback on unsupported clients | Supported with explicit employee confirmation | **Always supported** |
| **Business (Team)** | Supported subject to workspace admin app allow-list | Supported subject to workspace admin MCP connector policy | Supported; text fallback otherwise | Supported with explicit employee confirmation | **Always supported** |
| **Enterprise** | Supported subject to Enterprise admin governance & compliance controls | Supported subject to Enterprise admin MCP connector policy | Supported; text fallback otherwise | Supported with explicit employee confirmation | **Always supported** |

## Important Notes & Non-Negotiable Safeguards
1. **No unverified claims:** OpenAI's plan-tier eligibility, regional restrictions (such as EEA/UK rollout timing), and interactive widget availability are controlled by OpenAI and may change independently of Ethinos Flow Pro.
2. **Text fallback guarantee:** Every `validate_task_draft` response includes a structured `textPreview` alongside `structuredContent` for `ui://widget/ethinos-task-preview.html`, ensuring full usability even when Apps SDK rendering is unavailable.
3. **Zero-cost universal workflow:** Any employee on any ChatGPT or Claude tier (including Free) can use **Copy AI Task Prompt** → paste into ChatGPT/Claude → **Import AI Tasks** inside Ethinos Flow Pro with the exact same live server-side validation, permission checks, duplicate detection, and atomic Firebase persistence.
