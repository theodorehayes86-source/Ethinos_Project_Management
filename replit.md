# Ethinos PMT — Replit Workspace

## Overview

Ethinos Project Management Tool (PMT) — full-stack project tracking app for ~80 Ethinos staff.
pnpm monorepo using TypeScript. Each package manages its own dependencies.

## Artifacts

| Artifact | Kind | Path | Description |
|---|---|---|---|
| `artifacts/pmt-app` | web | `/` | Main React + Vite frontend app |
| `artifacts/api-server` | api | `/api` | Express + TypeScript backend (auth, email, export) |
| `artifacts/pmt-timer-widget` | web | `/pmt-timer-widget` | Electron timer widget dev preview |
| `artifacts/mockup-sandbox` | design | `/__mockup` | Component preview sandbox |
| `artifacts/pmt-mobile` | web | `/mobile/` | Mobile-first companion app (manager dashboard + employee task interface) |

## Stack

- **Monorepo**: pnpm workspaces
- **Frontend**: React 19 + Vite 7 + Tailwind CSS 4
- **Backend**: Express 5 + TypeScript + esbuild
- **Auth**: Firebase Auth (email/password) + Microsoft MSAL (Microsoft 365 login)
- **Database**: Firebase Realtime Database (primary app data) + PostgreSQL + Drizzle ORM
- **Email**: Microsoft Graph API (via app registration with Mail.Send permission)
- **Desktop widget**: Electron + React + Vite

## Authentication Flow

### Email / Password
Standard Firebase email+password auth. Restricted to `@ethinos.com` addresses.

### Microsoft 365 Login (primary path)
1. Frontend: MSAL.js calls `loginPopup` → gets Microsoft ID token
2. Frontend: POSTs ID token to `POST /api/auth/ms-token-exchange`
3. API server: validates ID token via Azure JWKS (verifies `iss`, `aud`, `tid` claims)
4. API server: issues Firebase custom token
5. Frontend: signs into Firebase with `signInWithCustomToken`

### Admin Creates a User
1. Super Admin / Admin fills CC → Users → Add User form
2. Frontend: POSTs to `POST /api/auth/create-user` with Firebase Bearer token
3. API server: verifies caller has Super Admin/Admin role via Firebase DB lookup
4. API server: creates Firebase Auth account with auto-generated password, sends welcome email via Graph

### Password Reset
1. User enters `@ethinos.com` email on login screen → "Forgot password?"
2. Frontend: POSTs to `POST /api/auth/reset-password`
3. API server: generates Firebase password-reset link, emails it via Microsoft Graph

## Required Secrets

### Backend (API server — all required for startup)
| Secret | Description |
|---|---|
| `AZURE_TENANT_ID` | Azure AD tenant GUID |
| `AZURE_CLIENT_ID` | App registration client ID |
| `AZURE_CLIENT_SECRET` | App registration client secret (client-credentials for Graph API) |
| `MS_SENDER_EMAIL` | Licensed M365 mailbox granted `Mail.Send` (e.g. `noreply@ethinos.com`) |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | Firebase Admin SDK service account JSON |
| `VITE_FIREBASE_DATABASE_URL` | Firebase Realtime DB URL (shared with frontend) |
| `PMT_EXPORT_API_KEY` | API key protecting the CSV export endpoint |
| `SESSION_SECRET` | Express session secret |
| `KEKA_API_KEY` | (Optional) Keka HR API key — alternative to setting it via Settings UI |
| `TEAMS_APP_ID` | (Optional) Teams app UUID from tenant catalog — enables @mention activity-feed pings. See `teams-app/README.md` for setup. |

### Frontend (pmt-app)
| Secret / Env Var | Description |
|---|---|
| `VITE_AZURE_TENANT_ID` | Same value as `AZURE_TENANT_ID` — used by MSAL |
| `VITE_AZURE_CLIENT_ID` | Same value as `AZURE_CLIENT_ID` — used by MSAL |
| `VITE_FIREBASE_API_KEY` | Firebase web SDK key |
| `VITE_FIREBASE_AUTH_DOMAIN` | Firebase auth domain |
| `VITE_FIREBASE_APP_ID` | Firebase app ID |
| `VITE_FIREBASE_PROJECT_ID` | Firebase project ID |
| `VITE_FIREBASE_STORAGE_BUCKET` | Firebase storage bucket |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Firebase messaging sender ID |

## Key API Endpoints

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/api/auth/ms-token-exchange` | None | Validates MS ID token → returns Firebase custom token |
| `POST` | `/api/auth/create-user` | Firebase Bearer (Super Admin / Admin only) | Creates Firebase user + sends welcome email |
| `POST` | `/api/auth/reset-password` | None (rate-limited) | Sends password-reset link via M365 email |
| `GET` | `/api/export/...` | `PMT_EXPORT_API_KEY` header | CSV data export |
| `GET` | `/api/keka/settings` | Firebase Bearer (Admin+) | Read Keka config (base URL, region, key status, last sync) |
| `POST` | `/api/keka/settings` | Firebase Bearer (Admin+) | Save Keka base URL, region, and API key |
| `POST` | `/api/keka/test-connection` | Firebase Bearer (Admin+) | Verify Keka credentials with a minimal API call |
| `POST` | `/api/keka/sync` | Firebase Bearer (Admin+) | Trigger full leave + holiday sync from Keka |

## Versioning & Commit Convention

- The primary versioned artifact is `artifacts/pmt-app` (`@workspace/pmt-app`).
- **Every task session that changes `pmt-app` must bump the version** in `artifacts/pmt-app/package.json` before committing (patch bump `1.0.x` for fixes/enhancements, minor bump `1.x.0` for significant features).
- Commit messages must include the version: `v1.0.30 — Short description of change`.
- The current version is tracked in `artifacts/pmt-app/package.json`.
- **The in-app version display updates automatically** — `vite.config.ts` reads `package.json` version at build time and injects it as `__APP_VERSION__`, which renders as "Flow Pro v1.0.x" in the sidebar footer. Bumping `package.json` is the only step required; the preview and production UI both pick it up automatically.
- After each GitHub push, confirm the sidebar shows the correct version number.

## Key Commands

- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- `pnpm --filter @workspace/api-server run dev` — run API server locally

## Widget Downloads (Ethinos Timer Pro)

GitHub releases tagged `v{version}` (e.g. `v1.0.19`):
- Windows: `Ethinos.Timer.Pro.Setup.{version}.exe`
- Mac: `Ethinos.Timer.Pro-{version}-universal.dmg`
- CI workflow (`build-widget.yml`) builds on push to `main` when `artifacts/pmt-timer-widget/**` changes

## Important Files

```
artifacts/pmt-app/src/App.jsx             — main app state, auth handlers, Firebase sync
artifacts/pmt-app/src/msalConfig.js       — MSAL instance + login request config
artifacts/pmt-app/src/PMT/LoginView.jsx   — login/register/reset UI (email + MS button)
artifacts/pmt-app/src/PMT/MasterDataView.jsx — Control Center (users, clients, etc.)
artifacts/pmt-app/src/PMT/HomeView.jsx    — Home task board
artifacts/pmt-app/src/PMT/Sidebar.jsx     — sidebar nav + widget download links
artifacts/api-server/src/index.ts         — server entry, Azure secret validation
artifacts/api-server/src/routes/auth.ts   — MS token exchange, create-user, reset-password
artifacts/api-server/src/lib/microsoft-graph.ts — Graph API email sender
artifacts/api-server/src/lib/keka-client.ts   — Keka API client, sync logic, connection test
artifacts/api-server/src/lib/keka-scheduler.ts — nightly cron (02:00 UTC) for Keka sync
artifacts/api-server/src/routes/keka.ts       — /api/keka/* routes (settings, test-connection, sync)
artifacts/pmt-app/src/PMT/SettingsView.jsx    — Admin settings including Keka Integration panel
artifacts/pmt-app/src/utils/leaveConflict.js  — Client-side Firebase reader for leave/holiday data
.github/workflows/build-widget.yml            — Electron widget CI/CD
```

## Keka HR Integration

Syncs employee leave records and public holidays from Keka into Firebase Realtime Database so PMT can warn about scheduling conflicts and suppress overdue notifications for absent employees.

### Setup
1. Admin opens Settings → Keka Integration
2. Enter Keka base URL (e.g. `https://yourcompany.keka.com`) and API key
3. Click **Save Settings** then **Test Connection** to verify credentials
4. Click **Sync Now** to do the first sync, or wait for the nightly 02:00 UTC cron

### Firebase Data Paths
- `leaveData/{userId}/{yyyy-MM-dd}` — leave records per user per date
- `publicHolidays/{region}/{yyyy-MM-dd}` — public holidays by region
- `settings/integrations/keka` — base URL, region, last sync result (API key NOT stored here)

### API Key Security
The Keka API key is stored server-side in `.secrets/keka-api-key` (mode 0o600) and never written to Firebase. Alternatively, set the `KEKA_API_KEY` env var in the Replit Secrets panel.

## Azure AD App Registration Requirements

- **Supported account types:** Single tenant (`@ethinos.com` directory only)
- **Redirect URI:** Set to the Replit app's origin (for MSAL popup)
- **Client secret:** Create under Certificates & secrets, store as `AZURE_CLIENT_SECRET`

### Required API permissions (all Application permissions — require admin consent)

| Permission | Used for |
|---|---|
| `Mail.Send` | Sending transactional emails (assignment, mention, digest, password reset) via Microsoft Graph |
| `TeamsActivity.Send` | Sending activity-feed pings to staff when they are @mentioned in task chat |
| `User.Read.All` | Resolving a user's Entra Object ID from their `@ethinos.com` email (required for Teams pings) |

All three are **Application permissions** (not Delegated). After adding them, click **Grant admin consent for [your tenant]** in the Azure Portal.

> **Teams pings are optional.** If `TeamsActivity.Send` and `User.Read.All` are not granted, the `TEAMS_APP_ID` secret should be left unset. The server will log a warning at startup and silently skip Teams notifications; all email notifications continue to work normally. See `teams-app/README.md` for full Teams setup instructions.

## Dual-Theme UI Rule (Light View & Black View)

Every UI, layout, or content change in `pmt-app` and `pmt-mobile` must be built and verified for **both** themes:
- **Light View** (default, untouched light styling — also always enforced on staff and Client Portal login screens).
- **Black View** (`[data-theme="dark"]`, Ethinos Sunrise Dark palette: `#101010` ink, `#262626` / `#333333` surfaces, `#E8E8E8` primary text, `#A5AECF` muted text, Sunrise Blue `#3C77F9`, Pink `#DF2B92`, Yellow `#F1DD55`, Green `#4EC32E`, Red `#E65144`, Purple `#8E63C5`, Plus Jakarta Sans typography).

Required checks on every UI/content change:
1. **No unguarded inline light styles**: Avoid inline `style={{ background: ... }}`, `backgroundColor: '#ffffff'`, or light CSS gradients without a matching `[data-theme="dark"]` override class in `artifacts/pmt-app/src/index.css`.
2. **Check Tailwind v4 dividers, rings, and gradients**: `divide-y` targets `:not(:last-child)` children, `bg-gradient-to-*` overrides `background-color`, and pastel `ring-*-100` outlines show bright white on dark backgrounds unless explicitly handled under `[data-theme="dark"]`.
3. **Maintain WCAG contrast in both modes**: Never place dark text or red text on dark-amber/dark-blue backgrounds in Black View; keep pill backgrounds and text pairs legible in both Light View and Black View.
4. **Match brand logos to the active theme**: Standard Ethinos logo in Light View; yellow Ethinos logo (`ethinos-logo-yellow.png`), cropped yellow "e" icon (`ethinos-icon-yellow.png`), or white logo (`ethinos-logo-white.png`) in Black View.
5. **Verify both views before finishing**: Confirm new or modified screens render cleanly in both Light View and Black View (including Test Mode and Client Portal).
