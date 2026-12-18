# Ethinos Flow Pro — Phase 1 Schema Discovery Report

## 1. Existing Application Architecture Summary

- **Monorepo**: pnpm workspace (`artifacts/pmt-app`, `artifacts/pmt-mobile`, `artifacts/api-server`, `artifacts/pmt-timer-widget`, `lib/api-zod`).
- **Backend**: Express 5 + TypeScript (`artifacts/api-server/src/app.ts`), bundled with esbuild (`dist/index.mjs`). API routes live under `/api` (`artifacts/api-server/src/routes/index.ts`).
- **Authentication**:
  - Primary staff login: Microsoft 365 OAuth PKCE → `POST /api/auth/ms-code-exchange` / `ms-token-exchange` → Firebase Custom Token (`@ethinos.com` only).
  - Email/password login: Firebase Auth (`@ethinos.com` for staff; invited external accounts under `clientPortalUsers/{uid}` for Client Portal).
  - Firebase Admin SDK (`artifacts/api-server/src/lib/firebase-admin.ts`) verifies ID tokens and accesses Firebase Realtime Database.
- **Authoritative Data Store**: Firebase Realtime Database.
  - `users`: staff directory (`id`, `name`, `email`, `role`, `department`, `region`, `managerId`, `assignedProjects[]`, `active`, `disabled`, `archived`).
  - `clients`: client directory (`id`, `name`, `entityName`, `ownerIds[]`, `deleted`, `archived`).
  - `clientLogs/{clientId}/{taskKey}`: canonical task storage (`id === taskKey === Firebase push key`). Synthetic workspaces: `__personal__` and `__ethinos__`.
  - `taskCategories`: array of `{ name: string, departments: string[] }` (`departments: []` = universal).
  - `departments`: array of department strings.
  - `taskGroups`: checklist group headers; child items live in `clientLogs/{clientId}/{taskKey}` with `taskGroupId` and `taskType: 'checklist'`.
  - `taskTemplates` and `checklistTemplates`: reusable task and checklist templates.
- **Atomic Persistence**: `artifacts/pmt-app/src/lib/persistClientLogsDiff.js` (`computeClientLogsDiff`) collects creates, field-level updates, and deletes into a single `multiPathUpdate` committed via one Firebase `update()` call. Push keys are generated synchronously; collections are never overwritten with `set()`.

---

## 2. Roles, Hierarchy & Client Visibility Permissions

| Role | Rank | Cross-Dept Visibility | Management Role | Client Access |
|---|---|---|---|---|
| `Super Admin` | 100 | Yes | Yes | All active clients |
| `Director` | 90 | No (own dept unless executive override) | Yes | All active clients |
| `Admin` | 85 | Yes | Yes | All active clients |
| `Business Head` | 80 | Yes | Yes | Owned (`ownerIds`) + `assignedProjects` |
| `Snr Manager` | 70 | No | Yes | `assignedProjects` |
| `Manager` | 60 | No | Yes | `assignedProjects` |
| `Project Manager` | 55 | No | Yes | `assignedProjects` |
| `CSM` | 55 | No | Yes | Owned (`ownerIds`) + `assignedProjects` |
| `Snr Executive` | 40 | No | No | `assignedProjects` |
| `Executive` | 30 | No | No | `assignedProjects` |
| `Employee` | 25 | No | No | `assignedProjects` |
| `Intern` | 20 | No | No | `assignedProjects` |

- **Synthetic workspaces**: `__personal__` (Personal) and `__ethinos__` (Ethinos Internal) are available to all active staff.
- **Assignee eligibility**:
  - Management roles can assign tasks to active staff who are assigned to the target real client (or any active staff on synthetic workspaces).
  - Execution roles (`Employee`, `Snr Executive`, `Executive`, `Intern`) default to self-assignment in `HomeView`.

---

## 3. Authoritative PMT Task Schema (`clientLogs/{clientId}/{taskKey}`)

| Field name | Data type | Required | Conditional | Default | Allowed values | Source | Validation | Dependencies |
|---|---|---|---|---|---|---|---|---|
| `id` | string | Yes | — | Firebase push key | Valid RTDB push key | System | Must equal `taskKey` | `taskKey` |
| `taskKey` | string | Yes | — | Firebase push key | Valid RTDB push key | System | Must equal `id` | `id` |
| `clientId` | string (bucket key) | Yes | — | — | Active authorised client ID, `__personal__`, or `__ethinos__` | PMT lookup | Must be authorised for employee | `assigneeId`, `visibility`, `billable` |
| `name` | string | Yes | — | — | Non-empty string (1–200 chars) | AI extraction / Employee | Trimmed non-empty | — |
| `comment` | string | Yes | — | — | Non-empty string (1–4000 chars) | AI extraction / Employee | Trimmed non-empty | — |
| `category` | string | Yes | — | — | Live `taskCategories` (universal or matching department) | PMT lookup / AI suggestion | Must exist in live categories | `departments` |
| `assigneeId` | string \| number | Yes | — | Self for execution roles | Active authorised staff user ID | PMT lookup / Employee | Must exist & be assignable to client | `clientId`, employee role |
| `assigneeName` | string | Yes | — | Resolved from `assigneeId` | Staff display name | System (resolved) | Matches `assigneeId` | `assigneeId` |
| `date` | string (`do MMM yyyy`) | Yes | — | Today (`Asia/Kolkata`) | Valid calendar date | System / Employee | Valid date; normalized to `do MMM yyyy` | `repeatEnd` |
| `dueDate` | string (`do MMM yyyy`) \| null | No | Required if `reminderOffsets` set | `null` | Valid calendar date or `null` | AI extraction / Employee | Valid date when provided | `reminderOffsets` |
| `status` | string | Yes | — | `'Pending'` | `'Pending'`, `'WIP'`, `'Done'`, `'On Hold'` | Approved default | Enum check | — |
| `repeatFrequency` | string | Yes | — | `'Once'` | `'Once'`, `'Daily'`, `'Weekly'`, `'Monthly'` | Approved default / Employee | Enum check | `repeatEnd`, `repeatDays`, `repeatMonthly*`, `repeatDayOfMonth` |
| `repeatEnd` | string (`do MMM yyyy`) \| null | No | Optional when `repeatFrequency !== 'Once'` | `null` | Valid date `>= date` or `null` | Employee | Must be on or after `date` | `repeatFrequency`, `date` |
| `repeatDays` | number[] \| null | No | Applies when `repeatFrequency === 'Weekly'` | `[0,1,2,3,4]` when Weekly, else `null` | Integers `0..6` (Mon–Sun) | Employee / default | Non-empty array of `0..6` when Weekly | `repeatFrequency` |
| `repeatMonthlyWeek` | number \| null | No | Applies when `Monthly` (`nth-weekday`) | `1` when nth-weekday, else `null` | `1, 2, 3, 4, -1` | Employee / default | Valid ordinal week | `repeatFrequency` |
| `repeatMonthlyDay` | number \| null | No | Applies when `Monthly` (`nth-weekday`) | `0` when nth-weekday, else `null` | `0..6` (Mon–Sun) | Employee / default | Valid weekday | `repeatFrequency` |
| `repeatDayOfMonth` | number \| null | No | Required when `Monthly` (`specific-date`) | `null` | Integer `1..28` | Employee | Required `1..28` for specific-date | `repeatFrequency` |
| `repeatWeekendRule` | string \| null | No | Applies when `Monthly` (`specific-date`) | `'none'` when specific-date, else `null` | `'none'`, `'previous-friday'`, `'next-monday'` | Employee / default | Enum check | `repeatDayOfMonth` |
| `repeatGroupId` | string | No | Generated when `repeatFrequency !== 'Once'` | `rg-<ts>-<rand>` | String | System | Generated on recurring series | `repeatFrequency` |
| `departments` | string[] \| null | No | — | `[currentUser.department]` | Live `departments` | PMT lookup / default | Must match live departments | `category` |
| `billable` | boolean | Yes | Forced `false` when `clientId === '__ethinos__'` | `true` (or `false` on `__ethinos__`) | `true`, `false` | Approved default | Boolean; forced `false` on `__ethinos__` | `clientId` |
| `estimatedMs` | number \| null | No | — | `null` | Positive integer ms or `null` | Employee / AI extraction | `> 0` when provided | — |
| `qcEnabled` | boolean | Yes | — | `false` (standardized for MCP) | `true`, `false` | Approved default | Boolean | `qcAssigneeId` |
| `qcAssigneeId` | string \| number \| null | No | Only when `qcEnabled === true` | `null` | Active staff ID or `null` | PMT lookup / Employee | Must exist when provided | `qcEnabled` |
| `qcAssigneeName` | string \| null | No | Derived from `qcAssigneeId` | `null` | Staff display name or `null` | System | Matches `qcAssigneeId` | `qcAssigneeId` |
| `reminderOffsets` | string[] \| null | No | Requires `dueDate` | `null` | Offset day strings (e.g. `'-7'`, `'-2'`, `'-1'`, `'0'`) | Employee | Requires `dueDate` | `dueDate`, `reminderTime`, `reminderTimezone` |
| `reminderTime` | string \| null | No | Set when `reminderOffsets` non-empty | `'09:00'` when reminders set, else `null` | `HH:mm` (24-hour) | Approved default / Employee | Valid 24h time | `reminderOffsets` |
| `reminderTimezone` | string \| null | No | Set when `reminderOffsets` non-empty | `'Asia/Kolkata'` when reminders set, else `null` | Valid IANA timezone | Approved default / Employee | Valid IANA timezone | `reminderOffsets` |
| `visibility` | string | Yes | Forced `'internal'` on synthetic clients | `'internal'` | `'internal'`, `'client'` | Approved default | Only `'client'` on real clients | `clientId`, `clientDescription` |
| `clientDescription` | string \| null | No | Only when `visibility === 'client'` | `null` | String (max 4000 chars) or `null` | Employee / AI extraction | Never copied from internal `comment` | `visibility` |
| `steps` | Array<{ id, label, checked }> | No | — | `[]` | Subtask objects | AI extraction / Employee | Non-empty labels | — |
| `creatorId` | string \| number | Yes | — | Authenticated employee ID | Staff user ID | System | Derived strictly from OAuth token | — |
| `creatorName` | string | Yes | — | Authenticated employee name | Staff display name | System | Derived strictly from OAuth token | — |
| `creatorRole` | string | Yes | — | Authenticated employee role | Staff role | System | Derived strictly from OAuth token | — |
| `result` | string | Yes | — | `''` | String | System | Empty string on creation | — |
| `timerState` | string | Yes | — | `'idle'` | `'idle'`, `'running'`, `'paused'`, `'stopped'` | System | Always `'idle'` on creation | — |
| `timerStartedAt` | number \| null | Yes | — | `null` | Timestamp ms or `null` | System | Always `null` on creation | — |
| `elapsedMs` | number | Yes | — | `0` | Non-negative integer | System | Always `0` on creation | — |
| `timeTaken` | string \| null | Yes | — | `null` | `HH:mm:ss` or `null` | System | Always `null` on creation | — |
| `qcStatus` / `qcRating` / `qcFeedback` / `qcReviewedAt` | null | Yes | — | `null` | `null` on creation | System | Always `null` on creation | — |

---

## 4. Checklist & Template Schemas (Audited for Release 5 Compatibility)

- **Checklist Template (`checklistTemplates`)**: `{ id, name, departmentId, cadence ('Daily'|'Weekly'|'Monthly'), applicability ('all'|'real_clients'|'internal'), questions: Array<{ id, text, requiresInput, inputLabel, order }> }`.
- **Checklist Group (`taskGroups`)**: `{ id ('tg-...'), name, templateId, templateName, questions[], clientId, clientName, date, dueDate, repeatFrequency, repeatEnd, assigneeId, assigneeName, creatorId, creatorName, creatorRole, status, archived, repeatGroupId? }` + child tasks in `clientLogs/{clientId}` with `taskGroupId`, `taskType: 'checklist'`.
- **Task Template (`taskTemplates`)**: `{ id, name, description, isPrebuilt, isHomeTemplate, targetRoles[], createdBy, tasks: Array<{ name?, comment, category, repeatFrequency, steps[]? }> }`.

---

## 5. Discovered Inconsistencies & Gaps Between Frontend Validation and Persistence

1. **No `priority` field in PMT**: Existing PMT tasks have no `priority` field. The MCP schema must not invent one; only authentic PMT fields are exposed.
2. **`qcEnabled` default mismatch**: `ClientView.jsx` defaults `qcEnabled` to `true`, while `HomeView.jsx` defaults it to `false`. The shared MCP schema standardizes the default to `false` unless explicitly requested (or overridden by admin configuration in Release 3).
3. **Date format heterogeneity**: PMT task records store `'do MMM yyyy'` (e.g. `'18th Dec 2026'`), whereas the Client Portal API uses ISO `'yyyy-MM-dd'`. The shared validation service accepts both `'yyyy-MM-dd'` and `'do MMM yyyy'` and normalizes to `'do MMM yyyy'` for persistence.
4. **No server-side staff task creation endpoint yet**: Staff UI currently writes directly to RTDB via `computeClientLogsDiff` in `App.jsx`, while Client Portal writes via Express + Admin SDK. Release 2 will introduce a canonical server-side atomic persistence service using Firebase Admin SDK push keys and `multiPathUpdate`.
5. **Assignee eligibility checked only in UI**: `HomeView.jsx` restricts non-management users to self-assignment, and `ClientView.jsx` filters assignees by `assignedProjects`. The MCP `permissionService` enforces both rules server-side.
