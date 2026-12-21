import React, { useState, useMemo } from 'react';
import { ShieldCheck, CheckCircle2, AlertCircle, LogOut, Lock, Loader2 } from 'lucide-react';

const SCOPE_LABELS = {
  'pmt:profile:read': 'Read your Ethinos Flow Pro profile and role',
  'pmt:clients:read': 'View your authorized client workspaces',
  'pmt:users:read': 'Look up active staff assignees',
  'pmt:tasks:read': 'Read and search tasks you can access',
  'pmt:tasks:create': 'Create tasks after your explicit confirmation',
  'pmt:checklists:read': 'View checklists and group tasks',
  'pmt:checklists:create': 'Create checklists after your confirmation',
  'pmt:templates:read': 'View checklist templates',
  'pmt:templates:create': 'Create checklist templates after your confirmation',
};

const PENDING_OAUTH_KEY = 'pmt_mcp_oauth_pending';

export function savePendingMcpOAuth() {
  try {
    if (window.location.search.includes('mcp_oauth=1')) {
      sessionStorage.setItem(PENDING_OAUTH_KEY, window.location.search);
    }
  } catch {}
}

export function consumePendingMcpOAuth() {
  try {
    const saved = sessionStorage.getItem(PENDING_OAUTH_KEY);
    if (saved) {
      sessionStorage.removeItem(PENDING_OAUTH_KEY);
      return saved;
    }
  } catch {}
  return null;
}

const McpOAuthConsentScreen = ({
  firebaseUser,
  onLogin,
  onMicrosoftLogin,
  onSignOut,
  loginError,
  msLoginStatus,
}) => {
  const params = useMemo(() => {
    const sp = new URLSearchParams(window.location.search);
    const rawScopes = (sp.get('scope') || '').trim().split(/\s+/).filter(Boolean);
    return {
      clientId: sp.get('client_id') || '',
      clientName: sp.get('client_name') || 'MCP Client',
      redirectUri: sp.get('redirect_uri') || '',
      state: sp.get('state') || '',
      codeChallenge: sp.get('code_challenge') || '',
      codeChallengeMethod: sp.get('code_challenge_method') || 'S256',
      scope: rawScopes.join(' '),
      scopes: rawScopes,
      resource: sp.get('resource') || '',
    };
  }, []);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [signingIn, setSigningIn] = useState(false);
  const [approving, setApproving] = useState(false);
  const [error, setError] = useState('');

  const missingRequiredParams = !params.clientId || !params.redirectUri || !params.codeChallenge || params.scopes.length === 0;

  const handleEmailSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSigningIn(true);
    try {
      await onLogin(email.trim(), password);
    } finally {
      setSigningIn(false);
    }
  };

  const handleMsClick = async () => {
    setError('');
    savePendingMcpOAuth();
    await onMicrosoftLogin();
  };

  const handleApprove = async () => {
    if (!firebaseUser) return;
    setError('');
    setApproving(true);
    try {
      const idToken = await firebaseUser.getIdToken(true);
      const resp = await fetch('/oauth/authorize/approve', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          client_id: params.clientId,
          redirect_uri: params.redirectUri,
          code_challenge: params.codeChallenge,
          code_challenge_method: params.codeChallengeMethod,
          scope: params.scope,
          state: params.state || undefined,
          resource: params.resource || undefined,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.redirectTo) {
        throw new Error(data.error_description || data.error || `Authorization failed (HTTP ${resp.status})`);
      }
      try {
        sessionStorage.removeItem(PENDING_OAUTH_KEY);
      } catch {}
      window.location.href = data.redirectTo;
    } catch (err) {
      setError(err?.message || 'Could not complete authorization.');
      setApproving(false);
    }
  };

  const handleCancel = () => {
    try {
      sessionStorage.removeItem(PENDING_OAUTH_KEY);
    } catch {}
    if (params.redirectUri) {
      try {
        const cancelUrl = new URL(params.redirectUri);
        cancelUrl.searchParams.set('error', 'access_denied');
        cancelUrl.searchParams.set('error_description', 'User cancelled authorization.');
        if (params.state) cancelUrl.searchParams.set('state', params.state);
        window.location.href = cancelUrl.toString();
        return;
      } catch {}
    }
    window.location.href = '/';
  };

  const combinedError = error || loginError;

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#0D0D0D] text-slate-900 dark:text-slate-100 flex items-center justify-center p-4">
      <main className="w-full max-w-md bg-white dark:bg-[#171717] border border-slate-200 dark:border-[#2E2E2E] rounded-2xl shadow-lg p-7">
        <div className="flex items-center gap-3 mb-5">
          <img
            src="/ethinos-logo.png"
            alt="Ethinos Flow Pro"
            className="h-8 w-auto object-contain dark:hidden"
            onError={(e) => { e.currentTarget.style.display = 'none'; }}
          />
          <img
            src="/ethinos-logo-yellow.png"
            alt="Ethinos Flow Pro"
            className="h-8 w-auto object-contain hidden dark:block"
            onError={(e) => { e.currentTarget.style.display = 'none'; }}
          />
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-blue-600 dark:text-[#F1DD55]">
              Ethinos Flow Pro · OAuth 2.1
            </p>
            <h1 className="text-xl font-extrabold text-slate-900 dark:text-white leading-tight">
              Authorize {params.clientName}
            </h1>
          </div>
        </div>

        <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed mb-5">
          Connect your active <strong>@ethinos.com</strong> account so <strong>{params.clientName}</strong> can
          act strictly within your existing Ethinos Flow Pro permissions. Tasks are only created after your explicit confirmation.
        </p>

        {missingRequiredParams ? (
          <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 p-4 text-sm text-red-700 dark:text-red-300 flex items-start gap-2.5">
            <AlertCircle size={18} className="shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Invalid authorization request</p>
              <p className="text-xs mt-1 text-red-600 dark:text-red-400">
                Required OAuth 2.1 PKCE parameters are missing. Please restart the connection from {params.clientName}.
              </p>
            </div>
          </div>
        ) : (
          <>
            <div className="rounded-xl border border-slate-200 dark:border-[#2E2E2E] bg-slate-50 dark:bg-[#1F1F1F] p-3.5 mb-5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2 flex items-center gap-1.5">
                <ShieldCheck size={13} className="text-blue-600 dark:text-[#F1DD55]" />
                Requested Permissions ({params.scopes.length})
              </p>
              <ul className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                {params.scopes.map((s) => (
                  <li key={s} className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-200">
                    <CheckCircle2 size={13} className="text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                    <span>
                      <span className="font-medium text-slate-800 dark:text-slate-100">{SCOPE_LABELS[s] || s}</span>
                      <span className="ml-1.5 font-mono text-[10px] text-slate-400 dark:text-slate-500">{s}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            {combinedError && (
              <div className="mb-4 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
                <AlertCircle size={15} className="shrink-0 mt-0.5" />
                <span>{combinedError}</span>
              </div>
            )}

            {msLoginStatus && !firebaseUser && (
              <div className="mb-4 rounded-xl border border-blue-200 dark:border-blue-900/60 bg-blue-50 dark:bg-blue-950/40 px-3.5 py-2.5 text-xs text-blue-700 dark:text-blue-300 flex items-center gap-2">
                <Loader2 size={14} className="animate-spin shrink-0" />
                <span>{msLoginStatus}</span>
              </div>
            )}

            {firebaseUser ? (
              <div className="space-y-4">
                <div className="flex items-center justify-between rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 px-3.5 py-2.5">
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
                      Signed in as
                    </p>
                    <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
                      {firebaseUser.email}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onSignOut}
                    disabled={approving}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white px-2.5 py-1.5 rounded-lg hover:bg-white/80 dark:hover:bg-[#2A2A2A] transition-colors shrink-0"
                  >
                    <LogOut size={13} />
                    Switch
                  </button>
                </div>

                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={handleCancel}
                    disabled={approving}
                    className="flex-1 py-2.5 px-4 rounded-xl border border-slate-300 dark:border-[#3A3A3A] text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#262626] transition-colors disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleApprove}
                    disabled={approving}
                    className="flex-1 py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold shadow-sm transition-colors disabled:opacity-60 inline-flex items-center justify-center gap-2"
                  >
                    {approving ? (
                      <>
                        <Loader2 size={15} className="animate-spin" />
                        Authorizing…
                      </>
                    ) : (
                      'Approve & Connect'
                    )}
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <button
                  type="button"
                  onClick={handleMsClick}
                  className="w-full py-2.5 px-4 rounded-xl border border-slate-300 dark:border-[#3A3A3A] bg-white dark:bg-[#222222] hover:bg-slate-50 dark:hover:bg-[#2C2C2C] text-sm font-semibold text-slate-800 dark:text-slate-100 shadow-xs transition-colors flex items-center justify-center gap-2.5"
                >
                  <svg width="16" height="16" viewBox="0 0 21 21" aria-hidden="true">
                    <rect x="1" y="1" width="9" height="9" fill="#f25022" />
                    <rect x="11" y="1" width="9" height="9" fill="#7fba00" />
                    <rect x="1" y="11" width="9" height="9" fill="#00a4ef" />
                    <rect x="11" y="11" width="9" height="9" fill="#ffb900" />
                  </svg>
                  Sign in with Microsoft (@ethinos.com)
                </button>

                <div className="relative flex items-center">
                  <div className="flex-grow border-t border-slate-200 dark:border-[#2E2E2E]" />
                  <span className="px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                    or email &amp; password
                  </span>
                  <div className="flex-grow border-t border-slate-200 dark:border-[#2E2E2E]" />
                </div>

                <form onSubmit={handleEmailSubmit} className="space-y-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Work Email
                    </label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@ethinos.com"
                      autoComplete="email"
                      className="w-full rounded-xl border border-slate-300 dark:border-[#3A3A3A] bg-white dark:bg-[#1F1F1F] px-3.5 py-2 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Password
                    </label>
                    <input
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter your password"
                      autoComplete="current-password"
                      className="w-full rounded-xl border border-slate-300 dark:border-[#3A3A3A] bg-white dark:bg-[#1F1F1F] px-3.5 py-2 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                    />
                  </div>
                  <div className="flex items-center gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={handleCancel}
                      className="py-2.5 px-4 rounded-xl border border-slate-300 dark:border-[#3A3A3A] text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#262626] transition-colors"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={signingIn}
                      className="flex-1 py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold shadow-sm transition-colors disabled:opacity-60 inline-flex items-center justify-center gap-2"
                    >
                      {signingIn ? (
                        <>
                          <Loader2 size={15} className="animate-spin" />
                          Signing in…
                        </>
                      ) : (
                        'Sign In to Continue'
                      )}
                    </button>
                  </div>
                </form>
              </div>
            )}

            <p className="mt-5 pt-4 border-t border-slate-100 dark:border-[#2E2E2E] text-[11px] text-slate-400 dark:text-slate-500 flex items-center gap-1.5">
              <Lock size={12} className="shrink-0" />
              Protected by OAuth 2.1 + PKCE (S256). You can revoke access anytime from Ethinos Flow Pro.
            </p>
          </>
        )}
      </main>
    </div>
  );
};

export default McpOAuthConsentScreen;
