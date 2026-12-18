import type { Request, Response } from "express";
import {
  resolveMcpResourceUrl,
  resolvePublicOrigin,
  sha256Hex,
  type McpOAuthStore,
} from "./oauth";
import { isActiveStaff, normalizeCollection } from "./services/permissionService";
import {
  REVIEWER_SANDBOX_EMAIL,
  REVIEWER_SANDBOX_UID,
  type ReviewerSandboxRuntime,
} from "./services/reviewerSandbox";
import type { AuthenticatedMcpContext, McpDataReader, McpScope, PmtUser } from "./types";

export class McpAuthError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "McpAuthError";
  }
}

export function sendMcpAuthChallenge(req: Request, res: Response, err: McpAuthError): void {
  if (err.status === 401) {
    const origin = resolvePublicOrigin(req);
    res.setHeader(
      "WWW-Authenticate",
      `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource", error="${err.code}"`,
    );
  }
  res.status(err.status).json({
    error: err.code,
    error_description: err.message,
  });
}

export interface AuthenticateMcpOptions {
  store: McpOAuthStore;
  reader: McpDataReader;
  reviewerSandbox?: ReviewerSandboxRuntime;
  expectedResource?: string;
  now?: () => number;
}

/**
 * Validate an OAuth 2.1 Bearer access token, verify audience/resource binding,
 * confirm the employee's live PMT staff account is active, and derive authoritative
 * identity & scopes strictly from the server-side token record.
 */
export async function authenticateMcpRequest(
  req: Request,
  options: AuthenticateMcpOptions,
): Promise<AuthenticatedMcpContext> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    throw new McpAuthError(401, "invalid_token", "OAuth 2.1 Bearer token is required.");
  }

  const rawToken = authHeader.slice("Bearer ".length).trim();
  if (!rawToken) {
    throw new McpAuthError(401, "invalid_token", "Empty Bearer token.");
  }

  const tokenHash = sha256Hex(rawToken);
  const stored = await options.store.getAccessToken(tokenHash);
  const currentTime = (options.now ?? (() => Date.now()))();

  if (!stored) {
    throw new McpAuthError(401, "invalid_token", "Access token is invalid.");
  }
  if (stored.revoked) {
    throw new McpAuthError(401, "invalid_token", "Access token has been revoked.");
  }
  if (stored.expiresAt <= currentTime) {
    throw new McpAuthError(401, "invalid_token", "Access token has expired.");
  }

  const expectedResource = (options.expectedResource || resolveMcpResourceUrl(req)).replace(/\/$/, "");
  const tokenResource = String(stored.resource || "").replace(/\/$/, "");
  if (tokenResource && expectedResource && tokenResource !== expectedResource) {
    throw new McpAuthError(403, "invalid_audience", "Token audience does not match this MCP resource.");
  }

  // Fail-closed isolation for the synthetic reviewer account: ANY token matching
  // REVIEWER_SANDBOX_EMAIL or REVIEWER_SANDBOX_UID MUST route strictly to reviewerSandbox
  // and can NEVER fall through to live Firebase users/clients.
  const isReviewerToken =
    stored.email.toLowerCase() === REVIEWER_SANDBOX_EMAIL ||
    stored.uid === REVIEWER_SANDBOX_UID;
  if (isReviewerToken) {
    if (!options.reviewerSandbox) {
      throw new McpAuthError(403, "sandbox_unavailable", "Reviewer sandbox is not configured.");
    }
    return {
      uid: REVIEWER_SANDBOX_UID,
      email: REVIEWER_SANDBOX_EMAIL,
      user: options.reviewerSandbox.reviewerUser,
      scopes: new Set(stored.scopes as McpScope[]),
      tokenId: tokenHash.slice(0, 16),
      clientId: stored.clientId,
      audience: expectedResource,
    };
  }

  // Re-check live staff status and ensure account is not an external Client Portal user.
  const [rawUsers, portalUser] = await Promise.all([
    options.reader.read("users"),
    options.reader.read(`clientPortalUsers/${stored.uid}`),
  ]);
  if (portalUser) {
    throw new McpAuthError(403, "access_denied", "External client accounts cannot access staff MCP tools.");
  }

  const users = normalizeCollection<PmtUser>(rawUsers);
  const staff = users.find(
    (u) => String(u.email || "").toLowerCase() === stored.email.toLowerCase(),
  );
  if (!isActiveStaff(staff)) {
    throw new McpAuthError(403, "access_denied", "Active Ethinos staff account required.");
  }

  return {
    uid: stored.uid,
    email: stored.email,
    user: staff,
    scopes: new Set<McpScope>(stored.scopes),
    tokenId: tokenHash.slice(0, 12),
    clientId: stored.clientId,
    audience: tokenResource || expectedResource,
  };
}

export function requireMcpScope(ctx: AuthenticatedMcpContext, scope: McpScope): void {
  if (!ctx.scopes.has(scope)) {
    throw new McpAuthError(403, "insufficient_scope", `Missing required scope: ${scope}`);
  }
}
