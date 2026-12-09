# Creative Studio API contract

Base: `/api/creative-studio`. Every request uses `Authorization: Bearer <Firebase ID token>`. JSON errors: `{error: string}`; 400 validation, 401 session, 403 scope, 404 missing, 409 stale revision. No direct Firebase access. Emails are suppressed unless explicitly enabled on the server.

## Bootstrap and settings
- `GET /bootstrap` → `{clients, configs, capabilities, owners, approvers, defaults}`. Clients are existing `{id,name}` records authorized for this identity; operational consumers must filter `configs[id]?.enabled === true`. Settings managers additionally see disabled authorized clients. `capabilities`: `{isClient, canManageSettings, canManageDefaults, canEdit, manageableClientIds, editableClientIds}`. `owners`: `{id,name,clientIds}[]`. `approvers`: `{uid,name,clientIds}[]` (verified active external memberships only; empty for external users). `configs` is a map by client ID.
- `PUT /clients/:clientId/config` body `{enabled, ownerIds: string[], editorIds: string[], timezone, automation: {enabled, sendTime, timezone, cadenceDays}}` → `{config}`. Owners/editors use existing staff IDs; editors still need ordinary `assignedProjects` membership for the master client's name.
- `PUT /defaults` body `{enabled,sendTime,timezone,cadenceDays}` → `{defaults}` (admin only).
- `GET /clients/:clientId/deliveries` → `{deliveries: []}` (settings managers only).
- `POST /clients/:clientId/preview` → `{subject,body,deliveryEnabled:false|true}`; no email sent.

## Deliverables
- `GET /clients/:clientId/deliverables` → `{deliverables: []}` (including archived staff records; external users see only shared, nonarchived records).
- `POST /clients/:clientId/deliverables` body editable fields below → `{deliverable}`.
- `GET /clients/:clientId/deliverables/:id` → `{deliverable}`.
- `PATCH /clients/:clientId/deliverables/:id` body `{revision,...editableFields}` → `{deliverable}`.
- `POST /clients/:clientId/deliverables/:id/actions` body `{revision,action,...}` → `{deliverable}`.

Editable fields: `title` (required), `type` (`Post|Reel|Story`), `ownerId`, `brief`, `caption`, `platforms` (Instagram/Facebook/LinkedIn/YouTube Shorts), `productionDueDate` (`YYYY-MM-DD` or null), `plannedAt` (ISO UTC instant or null), `timezone` (IANA, default Asia/Kolkata). Creation requires title/type/ownerId/brief; other fields default empty/null.

Deliverable includes `id,clientId`, editable fields, `revision` (optimistic concurrency integer), `stage` (`internal_draft|awaiting_reference|reference_changes|in_production|awaiting_final|final_changes|final_approved`), `shared`, `archived`, `scheduled` (null or `{at,actor,link}`), `assets` array, `approvals` map (`reference`/`final`), `createdAt,updatedAt`. External projection excludes brief, ownerId, productionDueDate and internal history. Client UI must not assume those exist.

Actions:
- `share` / `unshare`
- `archive` / `restore`
- `duplicate` (returns new internal draft)
- `request_approval` with `phase:reference|final`, `approverUid`
- `decide` with `phase`, `decision:approved|changes_requested`, `feedback` (required for changes). Assigned verified external approver only.
- `schedule` with optional HTTPS `link`; `unschedule`.
- `remind` (staff only; suppressed delivery still logged).

## Assets, messages and history
- `POST /clients/:clientId/deliverables/:id/assets` body `{revision, assetId?:string, phase:reference|final,kind:thumbnail|main|video|copy|file,label,url}` → `{deliverable}`. Omit assetId to create; supply stable ID to add a revision. HTTPS only. Assets have `id,phase,kind,label,url,revision,updatedAt,updatedBy,history[]`. Underlying SharePoint access is unchanged.
- `GET /clients/:clientId/deliverables/:id/messages/:thread` (`client|internal`) → `{messages:[]}`.
- `POST` same path body `{idempotencyKey,text}` → `{message}`. UUID-style key, stable on retry; server stamps identity/time. Internal thread denies all external identities.
- `GET /clients/:clientId/deliverables/:id/activity` → `{activity:[]}` staff only.

All write payloads reject unknown fields. Material edits invalidate approvals and schedule; obsolete revisions return 409. Request approval snapshots caption/assets; later revisions cannot silently inherit decisions. No endpoint publishes to social platforms or alters ordinary tasks.

Bootstrap additionally returns `staffCandidates: {id,name,clientIds}[]` for authorized settings managers to select existing project members before granting creative owner/editor roles. `owners` remains the currently authorized deliverable-owner selector. Configuration `ownerIds` grants creative editing only with existing project access; it does not confer Control Centre management authority.

Action responses may include `emailError` when the creative mutation was saved but its outbox enqueue failed. Display this warning without retrying the already-saved mutation.

Email policy: the effective Control Centre automation `enabled` switch covers every studio email kind, including approval requests, manual reminders, decisions, and escalations. Disabled-at-enqueue entries are logged as suppressed; disabling after queueing cancels delivery during the live pre-transport recheck. No suppressed/cancelled backlog is replayed. Missing Graph credentials prevents the worker from acquiring its shared job lock.

Deep links use `?deliverable=<itemId>`. External request/reminder links additionally use `client=1` for client sign-in. Staff decision/escalation links omit `client=1`; the staff app must select its Studio tab when a `deliverable` query parameter is present. Both workspaces resolve the item only through authorized API data after sign-in.

## Campaigns (staff-only)
Bootstrap additionally returns `campaigns: Record<clientId, Campaign[]>` for authorized staff (absent for external clients).

- `GET /clients/:clientId/campaigns` → `{campaigns: Campaign[]}` (staff with Studio read/edit or settings access).
- `POST /clients/:clientId/campaigns` body `{name}` → `201 {campaign}` (settings managers AND authorized Studio editors for inline quick-creation; editors do not gain settings-management rights). Case-insensitive duplicate names per client return `409`.
- `PATCH /clients/:clientId/campaigns/:campaignId` body `{revision, name?, archived?}` → `{campaign}` (settings managers only; stale revision returns `409 REVISION_CONFLICT`).

Campaign fields: `id, clientId, name, archived, archivedAt, revision, createdAt, createdBy, updatedAt, updatedBy`.
- Deliverables accept optional `campaignId: string | null` (validated against the same client; archived campaigns cannot be newly assigned — returns `409 CAMPAIGN_ARCHIVED` — while existing records retain their reference).
- Campaign-only metadata edits on a deliverable do **not** invalidate approvals or scheduling.
- Duplicating a deliverable preserves an active `campaignId` and clears an archived one.
- `campaignId` is excluded from external-client and `?preview=client` projections.

## Asset Repository (staff-only)
Repository entries, file bytes, and campaign directories are staff-only and return `403` for external clients.

- `GET /clients/:clientId/repository?campaignId=<id|unassigned>&q=<text>&includeTrashed=1` → `{entries: RepositoryEntry[]}`.
- `POST /clients/:clientId/repository/links` body `{title, url, description?, campaignId?}` → `201 {entry}` (HTTPS links only).
- `POST /clients/:clientId/repository/files` (`multipart/form-data`: `file` + `title`, optional `description`, `campaignId`, `idempotencyKey`) → `201 {entry}` (or `200` on idempotent retry).
  - Bounded streaming upload via `busboy` with a 20 MB limit (`413` if exceeded); global JSON body limit (`256kb`) is not raised.
  - Validates `.pdf` extension, PDF MIME type, and `%PDF-` magic header bytes on the first stream chunk.
  - Atomically reserves capacity before streaming; releases reservation and deletes orphan objects on failure so a failed upload never appears as a usable file.
  - Returns `507 APP_CAPACITY_EXCEEDED` when the app-level capacity cap is reached, or `503 STORAGE_UNAVAILABLE` / `PROVIDER_QUOTA_EXCEEDED` when cloud storage is unavailable or unprovisioned (saved HTTPS links remain usable in both cases).
- `PATCH /clients/:clientId/repository/:entryId` body `{revision, title?, description?, campaignId?, url?, retained?}` → `{entry}` (`409` on stale revision).
- `GET /clients/:clientId/repository/:entryId/download` → authenticated PDF byte stream (`Content-Type: application/pdf`, `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`, `Cache-Control: private, no-store`). Performs live authorization; never exposes storage object paths or persistent public download tokens.
- `DELETE /clients/:clientId/repository/:entryId?revision=<n>` → `{removed: true, trashed: boolean, entry?}`. Links are deleted immediately; PDFs are moved to recoverable trash (`trashedAt`, `scheduledPurgeAt` only if auto-purge is enabled).
- `POST /clients/:clientId/repository/:entryId/restore` body `{revision}` → `{entry}` (restores a trashed PDF to active).
- `POST /clients/:clientId/repository/:entryId/purge` body `{revision, confirm: true}` → `{purged: true}` (settings managers only; permanently deletes a trashed PDF from private cloud storage).

## Storage Health, Quotas & Retention (desktop Control Centre, settings managers / admins)
- `GET /storage/overview` → `{health, settings, usage, warnings, largestFiles, archivedCampaignReview, trashFiles}`.
  - Distinguishes `liveBytes`, `trashBytes`, `reservedBytes`, and `providerRetainedBytes: null` (with `providerRetainedNote` explaining soft-delete/versioning/backup limitations).
  - When storage is unavailable or unverified, `usage.state` is `"unknown"` and byte counts are `null` (never shown as `0`).
  - Emits warnings at the configurable target threshold (default 50%, `target_exceeded`), 80% (`capacity_warning`), 90% (`capacity_critical`), 100% (`capacity_blocked`), storage outage (`storage_unavailable`), stale reconciliation >24h (`usage_stale`), archived-campaign PDFs expiring within 7 days (`upcoming_expiry`), and trashed PDFs due for auto-purge within 7 days (`upcoming_purge`).
- `PUT /storage/settings` body `{capacityCapBytes?, targetThresholdPct?, archiveReviewMonths?, autoExpireArchivedEnabled?, confirmAutoExpire?, trashRetentionDays?, autoPurgeEnabled?, confirmAutoPurge?}` → `{settings}` (Admin / Super Admin only).
  - `autoExpireArchivedEnabled` and `autoPurgeEnabled` default to `false`; turning either on requires explicit confirmation (`confirmAutoExpire: true` / `confirmAutoPurge: true`) and enforces a minimum 7-day pre-deletion warning window (including when shortening a policy). Files marked `retained: true` (Authorized keep) are exempt from automatic deletion.
- `POST /storage/reconcile` → full overview refreshed against actual objects in the configured bucket (Admin / Super Admin only).
- `POST /storage/cleanup` body `{action: "trash"|"restore"|"purge"|"retain"|"unretain", confirmed?: boolean, items: [{clientId, id, revision}]}` → `{succeeded, failed}` (settings managers for their manageable clients; destructive `trash`/`purge` actions require `confirmed: true`).
