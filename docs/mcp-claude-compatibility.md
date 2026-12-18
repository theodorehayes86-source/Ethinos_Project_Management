# Ethinos Flow Pro — Claude & Cross-Platform MCP Compatibility Guide

The Ethinos Flow Pro MCP server (`POST /mcp`) is built on the official `@modelcontextprotocol/sdk` Streamable HTTP transport and RFC-compliant OAuth 2.1 + PKCE discovery, ensuring first-class interoperability across **ChatGPT**, **Claude** (Claude.ai Custom Connectors & Claude Desktop), and other standards-compliant MCP clients.

## Verified Cross-Platform Capabilities

| Capability | ChatGPT (Plugin / Apps SDK) | Claude / Standard MCP Clients |
|---|---|---|
| **Transport** | Streamable HTTP (`POST /mcp`) | Streamable HTTP (`POST /mcp`) |
| **Authentication** | OAuth 2.1 + PKCE (`/.well-known/oauth-protected-resource`, `/.well-known/oauth-authorization-server`, Dynamic Client Registration `/oauth/register`) | Identical OAuth 2.1 + PKCE flow |
| **Tool Annotations** | `readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint` | Identical MCP tool annotations |
| **Workflow Skills** | Packaged OpenAI Skills (`plugin/skills/*/SKILL.md`) | Exposed natively as MCP Resources (`pmt://skills/*`) & MCP Prompts (`create-pmt-tasks`, `create-pmt-checklists`, `create-pmt-templates`, `query-pmt`) + MCP Server `instructions` |
| **Task Preview UI** | Interactive Apps SDK widget (`ui://widget/ethinos-task-preview.html`) | Clean structured Markdown `textPreview` fallback returned on every `validate_task_draft` call |
| **Confirmation Safety** | Revision-bound `confirmationToken` + `employeeConfirmed: true` | Identical server-enforced revision-bound confirmation + PMT review fallback (`/api/mcp/drafts/:draftId/review`) |
| **Universal Zero-Cost Fallback** | `Copy AI Task Prompt` + `Import AI Tasks` in PMT | Identical `Copy AI Task Prompt` + `Import AI Tasks` in PMT |

## Connecting from Claude (Custom Connector)
1. In Claude Settings → **Connectors** → **Add custom connector**, enter `https://<production-pmt-domain>/mcp`.
2. Claude automatically discovers `/.well-known/oauth-protected-resource` and completes OAuth 2.1 + PKCE with your `@ethinos.com` account.
3. All 30+ read, draft, checklist, template, and operational query tools — plus all 4 MCP Prompts (`create-pmt-tasks`, `create-pmt-checklists`, `create-pmt-templates`, `query-pmt`) — become immediately available.
