---
name: MCP client write scope
description: Only Super Admins may create or update tasks on unassigned clients; all other roles are limited to their own assigned or owned clients.
---

In the AI / MCP connector (ChatGPT, Claude, and JSON Import), users may only create or update tasks on clients assigned to them (or owned by them as Business Head / CSM), plus Personal and Ethinos Internal — unless their role is `Super Admin`.

**Why:** The user explicitly required that non-Super Admin roles (including Director and Admin) must not be able to modify unassigned client workspaces through AI tools.

**How to apply:** Keep read visibility (`canUserAccessClient`) separate from write authorization (`canUserUpdateClient` / `getWritableClients`). Every write, draft validation, task preview dropdown, and task-creation schema check must use `canUserUpdateClient` / `getWritableClients`, never `EXECUTIVE_ALL_CLIENT_ROLES`.
