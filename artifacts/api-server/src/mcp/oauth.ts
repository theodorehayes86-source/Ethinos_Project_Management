import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { Router, type IRouter, type Request, type Response } from "express";
import { getAdminAuth, getAdminDatabase } from "../lib/firebase-admin";
import { ALL_MCP_SCOPES, DEFAULT_MCP_SCOPES, type McpScope, type PmtUser } from "./types";
import { isActiveStaff, normalizeCollection } from "./services/permissionService";
import { REVIEWER_SANDBOX_EMAIL, REVIEWER_SANDBOX_UID } from "./services/reviewerSandbox";

export const ACCESS_TOKEN_TTL_MS = 60 * 60 * 1000; // 1 hour
export const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
export const AUTH_CODE_TTL_MS = 5 * 60 * 1000; // 5 minutes

export interface RegisteredOAuthClient {
  clientId: string;
  clientName: string;
  redirectUris: string[];
  createdAt: number;
}

export interface StoredAuthCode {
  codeHash: string;
  uid: string;
  email: string;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  resource: string;
  scopes: McpScope[];
  expiresAt: number;
  used: boolean;
}

export interface StoredAccessToken {
  tokenHash: string;
  uid: string;
  email: string;
  clientId: string;
  resource: string;
  scopes: McpScope[];
  createdAt: number;
  expiresAt: number;
  revoked: boolean;
}

export interface StoredRefreshToken {
  refreshHash: string;
  accessTokenHash: string;
  uid: string;
  email: string;
  clientId: string;
  resource: string;
  scopes: McpScope[];
  createdAt: number;
  expiresAt: number;
  revoked: boolean;
}

export interface McpOAuthStore {
  getClient(clientId: string): Promise<RegisteredOAuthClient | null>;
  saveClient(client: RegisteredOAuthClient): Promise<void>;
  saveAuthCode(code: StoredAuthCode): Promise<void>;
  getAuthCode(codeHash: string): Promise<StoredAuthCode | null>;
  markAuthCodeUsed(codeHash: string): Promise<void>;
  saveAccessToken(token: StoredAccessToken): Promise<void>;
  getAccessToken(tokenHash: string): Promise<StoredAccessToken | null>;
  revokeAccessToken(tokenHash: string): Promise<void>;
  saveRefreshToken(token: StoredRefreshToken): Promise<void>;
  getRefreshToken(refreshHash: string): Promise<StoredRefreshToken | null>;
  revokeRefreshToken(refreshHash: string): Promise<void>;
  listUserAccessTokens(uid: string): Promise<StoredAccessToken[]>;
  revokeAllUserTokens(uid: string): Promise<number>;
}

export function sha256Base64Url(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("base64url");
}

export function sha256Hex(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex");
}

export function verifyPkceS256(codeVerifier: string, codeChallenge: string): boolean {
  if (!codeVerifier || codeVerifier.length < 43 || codeVerifier.length > 128) return false;
  const computed = sha256Base64Url(codeVerifier);
  const a = Buffer.from(computed, "utf8");
  const b = Buffer.from(codeChallenge, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function parseRequestedScopes(rawScope?: string): { valid: McpScope[]; invalid: string[] } {
  const allowed = new Set<string>(ALL_MCP_SCOPES);
  if (!rawScope || !rawScope.trim()) {
    return { valid: [...DEFAULT_MCP_SCOPES], invalid: [] };
  }
  const parts = rawScope.trim().split(/\s+/).filter(Boolean);
  const valid: McpScope[] = [];
  const invalid: string[] = [];
  for (const p of parts) {
    if (allowed.has(p)) {
      if (!valid.includes(p as McpScope)) valid.push(p as McpScope);
    } else {
      invalid.push(p);
    }
  }
  return { valid, invalid };
}

export function isAllowedRedirectUri(uri: string): boolean {
  try {
    const parsed = new URL(uri);
    if (parsed.protocol === "https:") return true;
    if (
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function resolvePublicOrigin(req: Request): string {
  const configured = (process.env.MCP_PUBLIC_BASE_URL || "").trim().replace(/\/$/, "");
  if (configured) return configured;
  const proto = (req.headers["x-forwarded-proto"] as string | undefined)?.split(",")[0]?.trim() || req.protocol || "https";
  const host = (req.headers["x-forwarded-host"] as string | undefined)?.split(",")[0]?.trim() || req.get("host") || "localhost";
  return `${proto}://${host}`;
}

export function resolveMcpResourceUrl(req: Request): string {
  return `${resolvePublicOrigin(req)}/mcp`;
}

export function createFirebaseOAuthStore(): McpOAuthStore {
  const db = () => getAdminDatabase();
  return {
    async getClient(clientId) {
      const snap = await db().ref(`mcpOAuth/clients/${clientId}`).once("value");
      return (snap.val() as RegisteredOAuthClient | null) ?? null;
    },
    async saveClient(client) {
      await db().ref(`mcpOAuth/clients/${client.clientId}`).set(client);
    },
    async saveAuthCode(code) {
      await db().ref(`mcpOAuth/codes/${code.codeHash}`).set(code);
    },
    async getAuthCode(codeHash) {
      const snap = await db().ref(`mcpOAuth/codes/${codeHash}`).once("value");
      return (snap.val() as StoredAuthCode | null) ?? null;
    },
    async markAuthCodeUsed(codeHash) {
      await db().ref(`mcpOAuth/codes/${codeHash}/used`).set(true);
    },
    async saveAccessToken(token) {
      await db().ref().update({
        [`mcpOAuth/tokens/${token.tokenHash}`]: token,
        [`mcpOAuth/userTokens/${token.uid}/${token.tokenHash}`]: true,
      });
    },
    async getAccessToken(tokenHash) {
      const snap = await db().ref(`mcpOAuth/tokens/${tokenHash}`).once("value");
      return (snap.val() as StoredAccessToken | null) ?? null;
    },
    async revokeAccessToken(tokenHash) {
      const snap = await db().ref(`mcpOAuth/tokens/${tokenHash}`).once("value");
      if (snap.exists()) {
        await db().ref(`mcpOAuth/tokens/${tokenHash}/revoked`).set(true);
      }
    },
    async saveRefreshToken(token) {
      await db().ref().update({
        [`mcpOAuth/refreshTokens/${token.refreshHash}`]: token,
        [`mcpOAuth/userRefreshTokens/${token.uid}/${token.refreshHash}`]: true,
      });
    },
    async getRefreshToken(refreshHash) {
      const snap = await db().ref(`mcpOAuth/refreshTokens/${refreshHash}`).once("value");
      return (snap.val() as StoredRefreshToken | null) ?? null;
    },
    async revokeRefreshToken(refreshHash) {
      const snap = await db().ref(`mcpOAuth/refreshTokens/${refreshHash}`).once("value");
      if (snap.exists()) {
        await db().ref(`mcpOAuth/refreshTokens/${refreshHash}/revoked`).set(true);
      }
    },
    async listUserAccessTokens(uid) {
      const idxSnap = await db().ref(`mcpOAuth/userTokens/${uid}`).once("value");
      const hashes = Object.keys((idxSnap.val() as Record<string, unknown> | null) ?? {});
      const tokens = await Promise.all(
        hashes.map(async (h) => {
          const s = await db().ref(`mcpOAuth/tokens/${h}`).once("value");
          return (s.val() as StoredAccessToken | null) ?? null;
        }),
      );
      return tokens.filter((t): t is StoredAccessToken => Boolean(t));
    },
    async revokeAllUserTokens(uid) {
      const [tIdx, rIdx] = await Promise.all([
        db().ref(`mcpOAuth/userTokens/${uid}`).once("value"),
        db().ref(`mcpOAuth/userRefreshTokens/${uid}`).once("value"),
      ]);
      const tHashes = Object.keys((tIdx.val() as Record<string, unknown> | null) ?? {});
      const rHashes = Object.keys((rIdx.val() as Record<string, unknown> | null) ?? {});
      const updates: Record<string, unknown> = {};
      for (const h of tHashes) updates[`mcpOAuth/tokens/${h}/revoked`] = true;
      for (const h of rHashes) updates[`mcpOAuth/refreshTokens/${h}/revoked`] = true;
      if (Object.keys(updates).length > 0) {
        await db().ref().update(updates);
      }
      return tHashes.length;
    },
  };
}

export function createInMemoryOAuthStore(): McpOAuthStore {
  const clients = new Map<string, RegisteredOAuthClient>();
  const codes = new Map<string, StoredAuthCode>();
  const tokens = new Map<string, StoredAccessToken>();
  const refreshes = new Map<string, StoredRefreshToken>();
  return {
    async getClient(id) { return clients.get(id) ?? null; },
    async saveClient(c) { clients.set(c.clientId, c); },
    async saveAuthCode(c) { codes.set(c.codeHash, { ...c }); },
    async getAuthCode(h) { return codes.get(h) ?? null; },
    async markAuthCodeUsed(h) { const c = codes.get(h); if (c) c.used = true; },
    async saveAccessToken(t) { tokens.set(t.tokenHash, { ...t }); },
    async getAccessToken(h) { return tokens.get(h) ?? null; },
    async revokeAccessToken(h) { const t = tokens.get(h); if (t) t.revoked = true; },
    async saveRefreshToken(t) { refreshes.set(t.refreshHash, { ...t }); },
    async getRefreshToken(h) { return refreshes.get(h) ?? null; },
    async revokeRefreshToken(h) { const t = refreshes.get(h); if (t) t.revoked = true; },
    async listUserAccessTokens(uid) {
      return [...tokens.values()].filter((t) => t.uid === uid);
    },
    async revokeAllUserTokens(uid) {
      let count = 0;
      for (const t of tokens.values()) {
        if (t.uid === uid && !t.revoked) { t.revoked = true; count += 1; }
      }
      for (const r of refreshes.values()) {
        if (r.uid === uid) r.revoked = true;
      }
      return count;
    },
  };
}

export interface OAuthRouterDeps {
  store: McpOAuthStore;
  verifyFirebaseIdToken?: (idToken: string) => Promise<{ uid: string; email?: string }>;
  findActiveStaffByEmail?: (email: string, uid: string) => Promise<PmtUser | null>;
  now?: () => number;
}

async function defaultFindActiveStaffByEmail(email: string, uid: string): Promise<PmtUser | null> {
  const db = getAdminDatabase();
  const [usersSnap, portalSnap] = await Promise.all([
    db.ref("users").once("value"),
    db.ref(`clientPortalUsers/${uid}`).once("value"),
  ]);
  if (portalSnap.exists()) return null;
  const users = normalizeCollection<PmtUser>(usersSnap.val());
  const match = users.find((u) => String(u.email || "").toLowerCase() === email.toLowerCase());
  return isActiveStaff(match) ? match : null;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderConsentPage(params: {
  clientName: string;
  scopes: McpScope[];
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  resource: string;
}): string {
  const scopeList = params.scopes
    .map((s) => `<li style="margin:4px 0;font-size:13px;color:#334155;"><code>${escapeHtml(s)}</code></li>`)
    .join("");
  const spaParams = new URLSearchParams({
    mcp_oauth: "1",
    client_id: params.clientId,
    client_name: params.clientName,
    redirect_uri: params.redirectUri,
    code_challenge: params.codeChallenge,
    code_challenge_method: "S256",
    scope: params.scopes.join(" "),
    resource: params.resource,
  });
  if (params.state) spaParams.set("state", params.state);
  const spaUrl = `/?${spaParams.toString()}`;
  const safeJsUrl = JSON.stringify(spaUrl).replace(/</g, "\\u003c");
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Connect Ethinos Flow Pro</title>
</head>
<body style="font-family:system-ui,-apple-system,sans-serif;background:#f8fafc;color:#0f172a;margin:0;padding:32px 16px;">
  <main style="max-width:460px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;padding:28px;box-shadow:0 4px 20px rgba(15,23,42,0.06);">
    <p style="margin:0 0 6px;font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#2563eb;">Ethinos Flow Pro · OAuth 2.1</p>
    <h1 style="margin:0 0 8px;font-size:20px;font-weight:800;">Authorize ${escapeHtml(params.clientName)}</h1>
    <p style="margin:0 0 16px;font-size:13px;color:#475569;line-height:1.5;">
      Sign in with your active <strong>@ethinos.com</strong> account to allow this MCP client to act strictly within your existing Ethinos Flow Pro permissions.
    </p>
    <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:12px 14px;margin-bottom:18px;">
      <p style="margin:0 0 6px;font-size:11px;font-weight:700;text-transform:uppercase;color:#64748b;">Requested Scopes</p>
      <ul style="margin:0;padding-left:18px;">${scopeList}</ul>
    </div>
    <a href="${escapeHtml(spaUrl)}" style="display:block;text-align:center;background:#2563eb;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:11px 16px;border-radius:10px;">
      Continue to Ethinos Flow Pro Sign-In
    </a>
    <p style="margin:12px 0 0;font-size:12px;color:#64748b;text-align:center;">
      Redirecting to Ethinos Flow Pro sign-in…
    </p>
  </main>
  <script>window.location.replace(${safeJsUrl});</script>
</body>
</html>`;
}

export function createMcpOAuthRouter(deps: OAuthRouterDeps): IRouter {
  const router: IRouter = Router();
  const now = deps.now ?? (() => Date.now());
  const verifyToken =
    deps.verifyFirebaseIdToken ??
    (async (idToken: string) => getAdminAuth().verifyIdToken(idToken, true));
  const findStaff = deps.findActiveStaffByEmail ?? defaultFindActiveStaffByEmail;

  router.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });

  // RFC 9728 — OAuth 2.0 Protected Resource Metadata
  router.get("/.well-known/oauth-protected-resource", (req: Request, res: Response) => {
    const origin = resolvePublicOrigin(req);
    res.json({
      resource: resolveMcpResourceUrl(req),
      authorization_servers: [origin],
      scopes_supported: [...ALL_MCP_SCOPES],
      bearer_methods_supported: ["header"],
    });
  });

  // RFC 8414 — OAuth 2.0 Authorization Server Metadata
  router.get("/.well-known/oauth-authorization-server", (req: Request, res: Response) => {
    const origin = resolvePublicOrigin(req);
    res.json({
      issuer: origin,
      authorization_endpoint: `${origin}/oauth/authorize`,
      token_endpoint: `${origin}/oauth/token`,
      registration_endpoint: `${origin}/oauth/register`,
      revocation_endpoint: `${origin}/oauth/revoke`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      scopes_supported: [...ALL_MCP_SCOPES],
    });
  });

  // RFC 7591 — Dynamic Client Registration
  router.post("/oauth/register", async (req: Request, res: Response) => {
    const body = (req.body || {}) as { client_name?: unknown; redirect_uris?: unknown };
    const redirectUris = Array.isArray(body.redirect_uris)
      ? body.redirect_uris.map((u) => String(u).trim()).filter(Boolean)
      : [];
    if (redirectUris.length === 0 || !redirectUris.every(isAllowedRedirectUri)) {
      res.status(400).json({
        error: "invalid_redirect_uri",
        error_description: "Provide one or more valid HTTPS (or localhost) redirect_uris.",
      });
      return;
    }
    const clientName =
      typeof body.client_name === "string" && body.client_name.trim()
        ? body.client_name.trim().slice(0, 120)
        : "MCP Client";
    const clientId = `mcp_client_${randomBytes(12).toString("hex")}`;
    await deps.store.saveClient({
      clientId,
      clientName,
      redirectUris,
      createdAt: now(),
    });
    res.status(201).json({
      client_id: clientId,
      client_name: clientName,
      redirect_uris: redirectUris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    });
  });

  // OAuth 2.1 Authorization Endpoint (PKCE S256 required)
  router.get("/oauth/authorize", async (req: Request, res: Response) => {
    const responseType = String(req.query.response_type || "");
    const clientId = String(req.query.client_id || "");
    const redirectUri = String(req.query.redirect_uri || "");
    const codeChallenge = String(req.query.code_challenge || "");
    const codeChallengeMethod = String(req.query.code_challenge_method || "");
    const state = String(req.query.state || "");
    const resource = String(req.query.resource || resolveMcpResourceUrl(req));
    const rawScope = typeof req.query.scope === "string" ? req.query.scope : "";

    if (responseType !== "code") {
      res.status(400).json({ error: "unsupported_response_type" });
      return;
    }
    const client = await deps.store.getClient(clientId);
    if (!client || !client.redirectUris.includes(redirectUri)) {
      res.status(400).json({ error: "invalid_client", error_description: "Unknown client_id or redirect_uri." });
      return;
    }
    if (codeChallengeMethod !== "S256" || codeChallenge.length < 43) {
      res.status(400).json({ error: "invalid_request", error_description: "PKCE S256 code_challenge is required." });
      return;
    }
    const { valid, invalid } = parseRequestedScopes(rawScope);
    if (invalid.length > 0 || valid.length === 0) {
      res.status(400).json({ error: "invalid_scope", error_description: `Unsupported scope(s): ${invalid.join(", ")}` });
      return;
    }

    res.status(200).type("html").send(
      renderConsentPage({
        clientName: client.clientName,
        scopes: valid,
        clientId,
        redirectUri,
        state,
        codeChallenge,
        resource,
      }),
    );
  });

  // Employee-authenticated consent approval endpoint (exchanges Firebase ID token -> OAuth 2.1 auth code)
  router.post("/oauth/authorize/approve", async (req: Request, res: Response) => {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith("Bearer ")) {
      res.status(401).json({ error: "unauthorized", error_description: "Firebase staff ID token required." });
      return;
    }
    const body = (req.body || {}) as {
      client_id?: string;
      redirect_uri?: string;
      code_challenge?: string;
      code_challenge_method?: string;
      scope?: string;
      state?: string;
      resource?: string;
    };

    const client = body.client_id ? await deps.store.getClient(body.client_id) : null;
    if (!client || !body.redirect_uri || !client.redirectUris.includes(body.redirect_uri)) {
      res.status(400).json({ error: "invalid_client" });
      return;
    }
    if (body.code_challenge_method !== "S256" || !body.code_challenge || body.code_challenge.length < 43) {
      res.status(400).json({ error: "invalid_request", error_description: "PKCE S256 required." });
      return;
    }
    const { valid: scopes, invalid } = parseRequestedScopes(body.scope);
    if (invalid.length > 0 || scopes.length === 0) {
      res.status(400).json({ error: "invalid_scope" });
      return;
    }

    let decoded: { uid: string; email?: string };
    try {
      decoded = await verifyToken(authHeader.slice(7).trim());
    } catch {
      res.status(401).json({ error: "invalid_token", error_description: "Invalid or expired Firebase session." });
      return;
    }
    const email = (decoded.email || "").toLowerCase();
    if (!email.endsWith("@ethinos.com")) {
      res.status(403).json({ error: "access_denied", error_description: "Active @ethinos.com staff account required." });
      return;
    }

    // Isolated synthetic reviewer account: never touches live Firebase `users`
    // and always normalizes the issued auth code's UID to REVIEWER_SANDBOX_UID.
    const isReviewer = email === REVIEWER_SANDBOX_EMAIL;
    if (!isReviewer) {
      const staff = await findStaff(email, decoded.uid);
      if (!staff) {
        res.status(403).json({ error: "access_denied", error_description: "Active PMT staff account not found." });
        return;
      }
    }

    const rawCode = randomBytes(32).toString("base64url");
    const codeHash = sha256Hex(rawCode);
    const resource = (body.resource || resolveMcpResourceUrl(req)).trim();
    await deps.store.saveAuthCode({
      codeHash,
      uid: isReviewer ? REVIEWER_SANDBOX_UID : decoded.uid,
      email,
      clientId: client.clientId,
      redirectUri: body.redirect_uri,
      codeChallenge: body.code_challenge,
      resource,
      scopes,
      expiresAt: now() + AUTH_CODE_TTL_MS,
      used: false,
    });

    const redirect = new URL(body.redirect_uri);
    redirect.searchParams.set("code", rawCode);
    if (body.state) redirect.searchParams.set("state", body.state);

    res.json({ code: rawCode, state: body.state || null, redirectTo: redirect.toString() });
  });

  // OAuth 2.1 Token Endpoint (authorization_code with PKCE S256 + refresh_token rotation)
  router.post("/oauth/token", async (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      grant_type?: string;
      code?: string;
      code_verifier?: string;
      redirect_uri?: string;
      client_id?: string;
      refresh_token?: string;
      resource?: string;
    };

    const currentTime = now();

    if (body.grant_type === "authorization_code") {
      if (!body.code || !body.code_verifier || !body.client_id || !body.redirect_uri) {
        res.status(400).json({ error: "invalid_request", error_description: "code, code_verifier, client_id, and redirect_uri are required." });
        return;
      }
      const codeHash = sha256Hex(body.code);
      const stored = await deps.store.getAuthCode(codeHash);
      if (!stored || stored.used || stored.expiresAt <= currentTime) {
        res.status(400).json({ error: "invalid_grant", error_description: "Authorization code is invalid or expired." });
        return;
      }
      if (stored.clientId !== body.client_id || stored.redirectUri !== body.redirect_uri) {
        res.status(400).json({ error: "invalid_grant", error_description: "Client or redirect URI mismatch." });
        return;
      }
      if (!verifyPkceS256(body.code_verifier, stored.codeChallenge)) {
        res.status(400).json({ error: "invalid_grant", error_description: "PKCE verification failed." });
        return;
      }
      await deps.store.markAuthCodeUsed(codeHash);

      const accessToken = `pmt_at_${randomBytes(32).toString("base64url")}`;
      const refreshToken = `pmt_rt_${randomBytes(32).toString("base64url")}`;
      const tokenHash = sha256Hex(accessToken);
      const refreshHash = sha256Hex(refreshToken);

      await Promise.all([
        deps.store.saveAccessToken({
          tokenHash,
          uid: stored.uid,
          email: stored.email,
          clientId: stored.clientId,
          resource: stored.resource,
          scopes: stored.scopes,
          createdAt: currentTime,
          expiresAt: currentTime + ACCESS_TOKEN_TTL_MS,
          revoked: false,
        }),
        deps.store.saveRefreshToken({
          refreshHash,
          accessTokenHash: tokenHash,
          uid: stored.uid,
          email: stored.email,
          clientId: stored.clientId,
          resource: stored.resource,
          scopes: stored.scopes,
          createdAt: currentTime,
          expiresAt: currentTime + REFRESH_TOKEN_TTL_MS,
          revoked: false,
        }),
      ]);

      res.json({
        access_token: accessToken,
        token_type: "Bearer",
        expires_in: Math.floor(ACCESS_TOKEN_TTL_MS / 1000),
        refresh_token: refreshToken,
        scope: stored.scopes.join(" "),
      });
      return;
    }

    if (body.grant_type === "refresh_token") {
      if (!body.refresh_token || !body.client_id) {
        res.status(400).json({ error: "invalid_request" });
        return;
      }
      const refreshHash = sha256Hex(body.refresh_token);
      const stored = await deps.store.getRefreshToken(refreshHash);
      if (!stored || stored.revoked || stored.expiresAt <= currentTime || stored.clientId !== body.client_id) {
        res.status(400).json({ error: "invalid_grant", error_description: "Refresh token is invalid, expired, or revoked." });
        return;
      }
      // Rotate refresh token and revoke the previous access token.
      await Promise.all([
        deps.store.revokeRefreshToken(refreshHash),
        deps.store.revokeAccessToken(stored.accessTokenHash),
      ]);

      const nextAccess = `pmt_at_${randomBytes(32).toString("base64url")}`;
      const nextRefresh = `pmt_rt_${randomBytes(32).toString("base64url")}`;
      const nextAccessHash = sha256Hex(nextAccess);
      const nextRefreshHash = sha256Hex(nextRefresh);

      await Promise.all([
        deps.store.saveAccessToken({
          tokenHash: nextAccessHash,
          uid: stored.uid,
          email: stored.email,
          clientId: stored.clientId,
          resource: stored.resource,
          scopes: stored.scopes,
          createdAt: currentTime,
          expiresAt: currentTime + ACCESS_TOKEN_TTL_MS,
          revoked: false,
        }),
        deps.store.saveRefreshToken({
          refreshHash: nextRefreshHash,
          accessTokenHash: nextAccessHash,
          uid: stored.uid,
          email: stored.email,
          clientId: stored.clientId,
          resource: stored.resource,
          scopes: stored.scopes,
          createdAt: currentTime,
          expiresAt: currentTime + REFRESH_TOKEN_TTL_MS,
          revoked: false,
        }),
      ]);

      res.json({
        access_token: nextAccess,
        token_type: "Bearer",
        expires_in: Math.floor(ACCESS_TOKEN_TTL_MS / 1000),
        refresh_token: nextRefresh,
        scope: stored.scopes.join(" "),
      });
      return;
    }

    res.status(400).json({ error: "unsupported_grant_type" });
  });

  // RFC 7009 — Token Revocation
  router.post("/oauth/revoke", async (req: Request, res: Response) => {
    const token = typeof req.body?.token === "string" ? req.body.token.trim() : "";
    if (token) {
      const hash = sha256Hex(token);
      await Promise.all([
        deps.store.revokeAccessToken(hash),
        deps.store.revokeRefreshToken(hash),
      ]);
    }
    res.status(200).json({ revoked: true });
  });

  // Signed-in employee connection listing & account disconnection
  router.get("/api/mcp/connections", async (req: Request, res: Response) => {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith("Bearer ")) {
      res.status(401).json({ error: "Sign in required." });
      return;
    }
    try {
      const decoded = await verifyToken(authHeader.slice(7).trim());
      const tokens = await deps.store.listUserAccessTokens(decoded.uid);
      const active = tokens
        .filter((t) => !t.revoked && t.expiresAt > now())
        .map((t) => ({
          tokenId: t.tokenHash.slice(0, 12),
          clientId: t.clientId,
          scopes: t.scopes,
          createdAt: t.createdAt,
          expiresAt: t.expiresAt,
        }));
      res.json({ connections: active });
    } catch {
      res.status(401).json({ error: "Invalid or expired session." });
    }
  });

  router.delete("/api/mcp/connections", async (req: Request, res: Response) => {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith("Bearer ")) {
      res.status(401).json({ error: "Sign in required." });
      return;
    }
    try {
      const decoded = await verifyToken(authHeader.slice(7).trim());
      const revokedCount = await deps.store.revokeAllUserTokens(decoded.uid);
      res.json({ disconnected: true, revokedCount });
    } catch {
      res.status(401).json({ error: "Invalid or expired session." });
    }
  });

  return router;
}
