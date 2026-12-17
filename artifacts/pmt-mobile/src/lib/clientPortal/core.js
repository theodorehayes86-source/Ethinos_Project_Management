// Client portal shared logic. Pure helpers + an API client factory.
// This file is duplicated verbatim in artifacts/pmt-mobile/src/lib/clientPortal/core.js.
// Keep both copies in sync.

export const STAFF_DOMAIN = '@ethinos.com';
export const canManageClientPortal = (role) => ['Admin', 'Super Admin'].includes(role);
export const SYNTHETIC_CLIENT_IDS = ['__personal__', '__ethinos__'];

export const isStaffEmail = (email) =>
  typeof email === 'string' && email.trim().toLowerCase().endsWith(STAFF_DOMAIN);

/** True when an authenticated account must be routed into the isolated portal. */
export const isClientAccount = (user) => !!user && !isStaffEmail(user.email || '');

/** ?clientDemo=1 (honoured only by PortalGate in DEV builds). */
export const wantsClientDemo = (search) => {
  try { return new URLSearchParams(search || '').get('clientDemo') === '1'; } catch { return false; }
};

/** True when the URL explicitly requests the client sign-in entry (?client=1). */
export const wantsClientEntry = (search) => {
  try {
    const v = new URLSearchParams(search || '').get('client');
    return v === '1' || v === 'true';
  } catch { return false; }
};

export const isRealClientId = (id) =>
  id !== undefined && id !== null && id !== '' && !SYNTHETIC_CLIENT_IDS.includes(String(id));

export const normalizeVisibility = (v) => (v === 'client' ? 'client' : 'internal');

/**
 * Fields to persist on a task for the selected sharing state. clientDescription
 * is never derived from the internal comment; it is cleared when internal.
 */
export const sharingFields = (visibility, clientDescription) => {
  const v = normalizeVisibility(visibility);
  const desc = typeof clientDescription === 'string' ? clientDescription.trim() : '';
  return { visibility: v, clientDescription: v === 'client' && desc ? desc : null };
};

/** Copies, imports and template-created tasks always start internal. */
export const resetSharing = (task) => ({ ...task, visibility: 'internal', clientDescription: null });

/** Whether an edit transitions an existing task from internal to shared. */
export const isNewlyShared = (before, nextVisibility) =>
  normalizeVisibility(before?.visibility) !== 'client' && normalizeVisibility(nextVisibility) === 'client';

/** The exact fields disclosed to the client. Nothing else may be shown. */
export const clientSafeTask = (task, overrides = {}) => {
  const t = { ...task, ...overrides };
  return {
    id: t.id ?? null,
    title: t.name || t.title || 'Untitled task',
    category: typeof t.category === 'string' ? t.category : '',
    date: typeof t.date === 'string' ? t.date : null,
    status: t.status || 'Pending',
    dueDate: t.dueDate || null,
    description: (t.clientDescription ?? '') || '',
  };
};

export const sharingConfirmMessage = (task, overrides = {}) => {
  const s = clientSafeTask(task, overrides);
  return [
    'Share this task with the client?',
    '',
    'The client will see ONLY:',
    `  Title: ${s.title}`,
    `  Category: ${s.category || 'Uncategorised'}`,
    `  Status: ${s.status}`,
    `  Due date: ${s.dueDate || 'None'}`,
    `  Client description: ${s.description || '(empty)'}`,
    '',
    'Internal comments, assignees, time, QC and checklists stay internal.',
  ].join('\n');
};

/** Client-safe preview list for a staff client-detail "Client preview" mode. */
export const clientPreviewTasks = (logs) =>
  (Array.isArray(logs) ? logs : Object.values(logs || {}))
    .filter(t => t && !t.taskGroupId && t.taskType !== 'checklist' && !t.archived && normalizeVisibility(t.visibility) === 'client')
    .map(t => clientSafeTask(t));

/** Portal task stats from the API task shape. On Hold is its own bucket. */
export const portalStats = (tasks, now = new Date()) => {
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  const out = { pending: 0, wip: 0, done: 0, hold: 0, overdue: 0, dueToday: 0 };
  (tasks || []).forEach(t => {
    const b = portalStatusBucket(t.status);
    out[b] += 1;
    const d = parseLooseDate(t.dueDate);
    if (d && b !== 'done') {
      if (d.getTime() === today.getTime()) out.dueToday += 1;
      else if (d < today) out.overdue += 1;
    }
  });
  return out;
};

/** Status bucket used by KPIs, filters and badges. */
export const portalStatusBucket = (status) => {
  const v = String(status || 'Pending').toLowerCase();
  if (v === 'done' || v === 'completed') return 'done';
  if (v === 'wip' || v === 'in progress') return 'wip';
  if (v === 'on hold' || v === 'hold') return 'hold';
  return 'pending';
};

/** Free-text over title/category/description + status bucket (shared by list and calendar). */
export const filterPortalTasks = (tasks, { query = '', status = 'all' } = {}, now = new Date()) => {
  const q = query.trim().toLowerCase();
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  return (tasks || []).filter(t => {
    if (q && !`${t.title || ''} ${t.category || ''} ${t.description || ''}`.toLowerCase().includes(q)) return false;
    if (status === 'all') return true;
    const b = portalStatusBucket(t.status);
    if (status === 'overdue') { const d = parseLooseDate(t.dueDate); return b !== 'done' && !!d && d < today; }
    return b === status;
  });
};

/** The only statuses a client may set (PATCH contract). On Hold is legacy display-only. */
export const PORTAL_TASK_STATUSES = ['Pending', 'In Progress', 'Completed'];
const STATUS_FOR_BUCKET = { pending: 'Pending', wip: 'In Progress', done: 'Completed', hold: 'On Hold' };
/** Maps canonical/legacy values (WIP, Done, On Hold) onto the dropdown option. */
export const portalStatusValue = (status) => STATUS_FOR_BUCKET[portalStatusBucket(status)];
export const isPortalTaskStatus = (s) => PORTAL_TASK_STATUSES.includes(s);

/** Server may mark a task read-only; absent flag means editable. */
export const PREVIEW_NOTICE = 'Staff preview. Read-only: this is what the client sees. Decisions, status changes and replies can only be made by the client.';

/** Read-only task-list adapter for staff preview: server-projected tasks, no mutations. */
export const previewPortalApi = (api) => ({
  listTasks: (clientId) => api.previewTasks(clientId),
  // Existing staff-authorized collaboration GET: same client-visible entries/links/subtasks.
  getTaskCollaboration: (clientId, taskId) => api.getTaskCollaboration(clientId, taskId),
});

export const statusEditState = (task) => (task?.statusEditable === false
  ? { editable: false, reason: String(task.statusEditReason || 'Your agency is managing this status.') }
  : { editable: true, reason: '' });

export const PORTAL_CATEGORY_MAX = 100;
export const PORTAL_TIMEZONES = [
  { value: 'Asia/Kolkata', label: 'IST - India' },
  { value: 'Europe/London', label: 'GMT/BST - London' },
  { value: 'America/New_York', label: 'ET - New York' },
  { value: 'America/Chicago', label: 'CT - Chicago' },
  { value: 'America/Denver', label: 'MT - Denver' },
  { value: 'America/Los_Angeles', label: 'PT - Los Angeles' },
  { value: 'Europe/Berlin', label: 'CET/CEST - Berlin' },
  { value: 'Asia/Dubai', label: 'GST - Dubai' },
  { value: 'Asia/Singapore', label: 'SGT - Singapore' },
  { value: 'Asia/Tokyo', label: 'JST - Tokyo' },
  { value: 'Australia/Sydney', label: 'AET - Sydney' },
];
export const TASK_CREATE_LIMITS = { subtasks: 100, subtaskText: 300, links: 50, linkText: 4000, linkUrl: 2000 };
export const DEFAULT_REMINDER_TIME = '09:00';
export const DEFAULT_REMINDER_TZ = 'Asia/Kolkata';

const isRealDate = (v) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || ''));
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
};
const isRealTime = (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || ''));
export const isValidTimezone = (tz) => {
  if (typeof tz !== 'string' || !tz) return false;
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; }
};
/** http/https only, no credentials, no whitespace, <= 2000 chars. Returns href-ready string or null. */
export const safeLinkUrl = (raw) => {
  const v = String(raw || '').trim();
  if (!v || v.length > TASK_CREATE_LIMITS.linkUrl || /\s/.test(v)) return null;
  try {
    const u = new URL(v);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (u.username || u.password) return null;
    return v;
  } catch { return null; }
};

/** Returns { field: message }; subtasks/links errors are arrays indexed by row. Empty object = valid. */
export const validatePortalTask = ({ title, category, dueDate, reminderDate, reminderTime, reminderTimezone, subtasks, links, description } = {}) => {
  const e = {};
  if (!String(title || '').trim()) e.title = 'Title is required.';
  if (String(category || '').trim().length > PORTAL_CATEGORY_MAX) e.category = `Category must be ${PORTAL_CATEGORY_MAX} characters or fewer.`;
  if (String(description || '').length > 4000) e.description = 'Description must be 4000 characters or fewer.';
  if (dueDate && !isRealDate(dueDate)) e.dueDate = 'Enter a valid due date.';
  if (reminderDate) {
    if (!isRealDate(reminderDate)) e.reminderDate = 'Enter a valid reminder date.';
    else if (!dueDate) e.reminderDate = 'Set a due date to use a reminder.';
    else if (isRealDate(dueDate) && reminderDate > dueDate) e.reminderDate = 'Reminder must be on or before the due date.';
    if (reminderTime && !isRealTime(reminderTime)) e.reminderTime = 'Enter a valid time.';
    if (reminderTimezone && !isValidTimezone(reminderTimezone)) e.reminderTimezone = 'Choose a valid timezone.';
  }
  const rows = Array.isArray(subtasks) ? subtasks : [];
  const subErr = rows.map(r => {
    const t = String(r ?? '').trim();
    return t.length > TASK_CREATE_LIMITS.subtaskText ? `Keep it under ${TASK_CREATE_LIMITS.subtaskText} characters.` : '';
  });
  const filled = rows.filter(r => String(r ?? '').trim());
  if (filled.length > TASK_CREATE_LIMITS.subtasks) e.subtasksTotal = `Add at most ${TASK_CREATE_LIMITS.subtasks} subtasks.`;
  if (subErr.some(Boolean)) e.subtasks = subErr;
  const lrows = Array.isArray(links) ? links : [];
  const linkErr = lrows.map(r => {
    const url = String(r?.url ?? '').trim();
    const text = String(r?.text ?? '').trim();
    if (!url && !text) return {};
    const x = {};
    if (!safeLinkUrl(url)) x.url = 'Enter a full http:// or https:// link without spaces or credentials.';
    if (text.length > TASK_CREATE_LIMITS.linkText) x.text = `Keep it under ${TASK_CREATE_LIMITS.linkText} characters.`;
    return x;
  });
  if (lrows.filter(r => String(r?.url ?? '').trim() || String(r?.text ?? '').trim()).length > TASK_CREATE_LIMITS.links) e.linksTotal = `Add at most ${TASK_CREATE_LIMITS.links} links.`;
  if (linkErr.some(x => x.url || x.text)) e.links = linkErr;
  return e;
};

/** Reminder summary for detail view, or null when the task has no reminder. */
export const reminderSummary = (task) => {
  const d = task?.reminderDate;
  if (!d || !isRealDate(d)) return null;
  const [y, m, day] = d.split('-').map(Number);
  const date = new Date(y, m - 1, day).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  const time = isRealTime(task.reminderTime) ? task.reminderTime : DEFAULT_REMINDER_TIME;
  const tz = isValidTimezone(task.reminderTimezone) ? task.reminderTimezone : DEFAULT_REMINDER_TZ;
  const label = PORTAL_TIMEZONES.find(t => t.value === tz)?.label || tz;
  return { date, time, timezone: tz, text: `${date} at ${time} (${label})` };
};

/** Form state -> API payload. Blank rows dropped; link text defaults to its URL. */
export const buildCreateTaskPayload = (form) => {
  const subtasks = (form.subtasks || []).map(s => String(s ?? '').trim()).filter(Boolean);
  const links = (form.links || [])
    .map(l => ({ text: String(l?.text ?? '').trim(), url: String(l?.url ?? '').trim() }))
    .filter(l => l.url || l.text)
    .map(l => ({ text: l.text || l.url, url: l.url }));
  const hasReminder = !!(form.dueDate && form.reminderDate);
  return {
    title: String(form.title || '').trim(),
    category: String(form.category || '').trim() || undefined,
    description: String(form.description || '').trim(),
    dueDate: form.dueDate || undefined,
    ...(hasReminder ? {
      reminderDate: form.reminderDate,
      reminderTime: form.reminderTime || DEFAULT_REMINDER_TIME,
      reminderTimezone: form.reminderTimezone || DEFAULT_REMINDER_TZ,
    } : {}),
    ...(subtasks.length ? { subtasks } : {}),
    ...(links.length ? { links } : {}),
  };
};

/** Replace one task in a list by id with the server copy (no duplicates). */
export const mergeTask = (tasks, task) => {
  if (!task || task.id === undefined || task.id === null) return tasks;
  const list = Array.isArray(tasks) ? tasks : [];
  let found = false;
  const out = list.map(t => (String(t.id) === String(task.id) ? ((found = true), { ...t, ...task }) : t));
  return found ? out : [...out, task];
};

// ---- Calendar helpers: local calendar days only, never via toISOString (UTC shift).
const pad = (n) => String(n).padStart(2, '0');
export const localDateKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** 6x7 Monday-first grid of local days for a month. */
export const monthGrid = (year, month) => {
  const first = new Date(year, month, 1);
  const offset = (first.getDay() + 6) % 7;
  return Array.from({ length: 42 }, (_, i) => {
    const d = new Date(year, month, 1 - offset + i);
    return { date: d, key: localDateKey(d), inMonth: d.getMonth() === month };
  });
};

export const shiftMonth = ({ year, month }, delta) => {
  const d = new Date(year, month + delta, 1);
  return { year: d.getFullYear(), month: d.getMonth() };
};

/** Groups tasks by local due-date key; unparseable/missing dates go to undated. */
export const groupTasksByDue = (tasks) => {
  const byDate = {};
  const undated = [];
  (tasks || []).forEach(t => {
    const d = parseLooseDate(t.dueDate);
    if (!d) { undated.push(t); return; }
    const k = localDateKey(d);
    (byDate[k] = byDate[k] || []).push(t);
  });
  return { byDate, undated };
};

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
export function parseLooseDate(raw) {
  if (!raw) return null;
  const s = String(raw).trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  m = s.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3})[A-Za-z]*\s+(\d{4})$/);
  if (m && MONTHS[m[2].toLowerCase()] !== undefined) return new Date(Number(m[3]), MONTHS[m[2].toLowerCase()], Number(m[1]));
  return null;
}

export class PortalApiError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

/**
 * API client. getToken must return a Firebase ID token. All calls use Bearer.
 */
export function createPortalApi({ base, getToken, fetchImpl }) {
  const doFetch = fetchImpl || ((...a) => fetch(...a));
  const call = async (path, { method = 'GET', body } = {}) => {
    const token = await getToken();
    if (!token) throw new PortalApiError('Not signed in', 401);
    const resp = await doFetch(`${base}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new PortalApiError(data?.error || `Request failed (${resp.status})`, resp.status);
    return data;
  };
  const enc = encodeURIComponent;
  return {
    me: () => call('/client-portal/me'),
    listTasks: (clientId) => call(`/client-portal/clients/${enc(clientId)}/tasks`),
    // Staff-only: same projected task list the client portal receives.
    previewTasks: (clientId) => call(`/client-portal/clients/${enc(clientId)}/tasks?preview=client`),
    createTask: (clientId, { title, description, dueDate, category, reminderDate, reminderTime, reminderTimezone, subtasks, links }) =>
      call(`/client-portal/clients/${enc(clientId)}/tasks`, {
        method: 'POST',
        body: {
          title, description,
          ...(dueDate ? { dueDate } : {}), ...(category ? { category } : {}),
          ...(reminderDate ? { reminderDate, ...(reminderTime ? { reminderTime } : {}), ...(reminderTimezone ? { reminderTimezone } : {}) } : {}),
          ...(Array.isArray(subtasks) && subtasks.length ? { subtasks: subtasks.map(String) } : {}),
          ...(Array.isArray(links) && links.length ? { links: links.map(l => ({ text: l.text, url: l.url })) } : {}),
        },
      }),
    getTaskCollaboration: (clientId, taskId) =>
      call(`/client-portal/clients/${enc(clientId)}/tasks/${enc(taskId)}/collaboration`),
    addCollaborationEntry: (clientId, taskId, { type, text, url, requestId }) =>
      call(`/client-portal/clients/${enc(clientId)}/tasks/${enc(taskId)}/collaboration/entries`, {
        method: 'POST', body: { type, text, ...(url ? { url } : {}), requestId },
      }),
    addCollaborationSubtask: (clientId, taskId, { title, requestId }) =>
      call(`/client-portal/clients/${enc(clientId)}/tasks/${enc(taskId)}/collaboration/subtasks`, { method: 'POST', body: { title, requestId } }),
    setCollaborationSubtask: (clientId, taskId, subtaskId, { completed }) =>
      call(`/client-portal/clients/${enc(clientId)}/tasks/${enc(taskId)}/collaboration/subtasks/${enc(subtaskId)}`, { method: 'PATCH', body: { completed: !!completed } }),
    updateTaskStatus: (clientId, taskId, status) =>
      call(`/client-portal/clients/${enc(clientId)}/tasks/${enc(taskId)}`, { method: 'PATCH', body: { status } }),
    adminListUsers: () => call('/client-portal/admin/users'),
    adminCreateUser: (email, clientIds, names = {}) => call('/client-portal/admin/users', { method: 'POST', body: { email, clientIds, ...names } }),
    adminUpdateUser: (uid, patch) => call(`/client-portal/admin/users/${enc(uid)}`, { method: 'PATCH', body: patch }),
    adminInvite: (uid) => call(`/client-portal/admin/users/${enc(uid)}/invite`, { method: 'POST', body: {} }),
    adminRevokeInvite: (uid) => call(`/client-portal/admin/users/${enc(uid)}/invite/revoke`, { method: 'POST', body: {} }),
    adminDeleteUser: (uid) => call(`/client-portal/admin/users/${enc(uid)}`, { method: 'DELETE' }),
  };
}

/** Errors that mean access was revoked/invalid: private data must be cleared. */
export const isRevocationError = (err) => !!err && [401, 403, 404].includes(err.status);

// ---------------------------------------------------------------------------
// Single-link onboarding. Invite URL: <root>?client=1#invite=TOKEN.
// The token lives only in module memory: never in storage, URL history or logs.

const TOKEN_RE = /^[A-Za-z0-9._~-]{16,512}$/;
export const parseInviteFragment = (hash) => {
  const raw = String(hash || '').replace(/^#/, '');
  if (!raw) return null;
  let v = null;
  try { v = new URLSearchParams(raw).get('invite'); } catch { return null; }
  return v && TOKEN_RE.test(v) ? v : null;
};

let inviteTokenMemo = null;
/** Reads #invite=..., strips it from the address bar (keeping ?client=1) and caches it in memory. Idempotent. */
export function captureInviteToken(win = typeof window !== 'undefined' ? window : null) {
  if (!win?.location) return inviteTokenMemo;
  const token = parseInviteFragment(win.location.hash);
  if (token) {
    inviteTokenMemo = token;
    try {
      const url = new URL(win.location.href);
      url.hash = '';
      url.searchParams.set('client', '1');
      win.history.replaceState(null, '', url.pathname + url.search);
    } catch { /* address bar cleanup is best effort */ }
  }
  return inviteTokenMemo;
}
export const clearInviteToken = () => { inviteTokenMemo = null; };

export const MIN_PASSWORD = 12;
export function validateNewAccount({ displayName, firstName, lastName, password, confirm }) {
  const errors = {};
  if (firstName !== undefined || lastName !== undefined) {
    for (const [key, value] of Object.entries({ firstName, lastName })) {
      if (!String(value || '').trim()) errors[key] = `Enter your ${key === 'firstName' ? 'first' : 'last'} name.`;
      else if (String(value).trim().length > 50 || /[\u0000-\u001f\u007f]/.test(value)) errors[key] = 'Use up to 50 characters without line breaks.';
    }
  } else if (!String(displayName || '').trim()) errors.displayName = 'Enter your name.';
  else if (String(displayName).trim().length > 100) errors.displayName = 'Keep your name under 100 characters.';
  if (String(password || '').length < MIN_PASSWORD) errors.password = `Use at least ${MIN_PASSWORD} characters.`;
  else if (String(password).length > 128) errors.password = 'Use at most 128 characters.';
  if (password !== confirm) errors.confirm = 'Passwords do not match.';
  return errors;
}

/** Friendly copy for invite errors. Server message wins when it is specific. */
export function inviteErrorMessage(err) {
  const st = err?.status;
  if (st === 410) return err?.message && !/^Request failed/.test(err.message) ? err.message : 'This invitation has expired. Ask your agency to send a new link.';
  if (st === 404) return 'This invitation link is not valid. It may have been revoked or replaced by a newer link.';
  if (st === 409) return err?.message && !/^Request failed/.test(err.message) ? err.message : 'This invitation has already been used or revoked.';
  if (st === 403) return err?.message || 'This invitation belongs to a different email address.';
  if (st === 0) return 'Connection lost. Check your network and retry.';
  return err?.message || 'Something went wrong. Try again.';
}

/** Public invitation API. inspect is unauthenticated; accept optionally carries a Bearer token. */
export function createInviteApi({ base, fetchImpl }) {
  const doFetch = fetchImpl || ((...a) => fetch(...a));
  const post = async (path, body, bearer) => {
    let resp;
    try {
      resp = await doFetch(`${base}/client-portal/invitations/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
        body: JSON.stringify(body),
      });
    } catch { throw new PortalApiError('Connection lost', 0); }
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new PortalApiError(data?.error || `Request failed (${resp.status})`, resp.status);
    return data;
  };
  return {
    inspect: (token) => post('inspect', { token }),
    accept: (token, { displayName, firstName, lastName, password } = {}, bearer) => post('accept', {
      token, ...(displayName ? { displayName } : {}), ...(firstName !== undefined ? { firstName } : {}), ...(lastName !== undefined ? { lastName } : {}), ...(password ? { password } : {}),
    }, bearer),
  };
}

export const INVITE_STATUSES = ['pending', 'expired', 'revoked', 'accepted'];
/** Admin list status. Pending invites past expiry read as expired even before the server sweeps. */
export function inviteStatus(u, now = Date.now()) {
  const raw = u?.invitationStatus || u?.inviteStatus || null;
  const exp = Number(u?.invitationExpiresAt || u?.expiresAt || 0);
  if (raw === 'pending' && exp && exp < now) return 'expired';
  return INVITE_STATUSES.includes(raw) ? raw : null;
}

/** Studio clients a portal member can open: enabled ones from the authorized bootstrap. */
export const portalStudioClients = (bootstrap) =>
  (bootstrap?.clients || []).filter(c => c && bootstrap?.configs?.[c.id]?.enabled === true);

export const portalTaskTrackerDisabledClientIds = (bootstrap) =>
  new Set(
    portalStudioClients(bootstrap)
      .filter(c => bootstrap?.configs?.[c.id]?.portalTaskTrackerEnabled === false)
      .map(c => String(c.id))
  );

// ---- Staff bulk "Share with client" (Clients view). Only the selected rows
// change; repeat series / future occurrences are untouched.
export const SHARE_SKIP_REASONS = {
  missing: 'No longer exists',
  checklist: 'Checklist item',
  grouped: 'Part of a checklist group',
  archived: 'Archived',
  synthetic: 'Personal / internal workspace',
  permission: 'You cannot edit this task',
};

/** Why a task cannot be shared, or null when eligible. */
export const shareIneligibleReason = (task, { clientId, canEdit } = {}) => {
  if (!task) return 'missing';
  if (!isRealClientId(clientId)) return 'synthetic';
  if (task.taskType === 'checklist') return 'checklist';
  if (task.taskGroupId) return 'grouped';
  if (task.archived) return 'archived';
  if (typeof canEdit === 'function' && !canEdit(task)) return 'permission';
  return null;
};

/** Splits the current selection into eligible rows and skipped rows with reasons. */
export const planClientShare = (logs, selectedIds, opts = {}) => {
  const list = Array.isArray(logs) ? logs : Object.values(logs || {});
  const byId = new Map(list.filter(Boolean).map(t => [String(t.id), t]));
  const eligible = [];
  const skipped = [];
  [...(selectedIds || [])].map(String).forEach(id => {
    const task = byId.get(id);
    const reason = shareIneligibleReason(task, opts);
    if (reason) skipped.push({ id, title: task ? (task.name || task.title || 'Untitled task') : 'Removed task', reason, label: SHARE_SKIP_REASONS[reason] });
    else eligible.push({ id, task, alreadyShared: normalizeVisibility(task.visibility) === 'client', clientDescription: task.clientDescription || '' });
  });
  return { eligible, skipped };
};

/**
 * Applies drafts ({ [id]: clientDescription }) to the latest list, re-checking
 * existence and eligibility. Never reads internal comments. Already shared rows
 * keep their description when the draft is blank.
 */
export const applyClientShare = (logs, drafts, opts = {}) => {
  const list = Array.isArray(logs) ? logs : Object.values(logs || {});
  const ids = Object.keys(drafts || {});
  const shared = [];
  const skipped = [];
  const byId = new Map(list.filter(Boolean).map(t => [String(t.id), t]));
  ids.forEach(id => {
    const reason = shareIneligibleReason(byId.get(id), opts);
    if (reason) skipped.push({ id, reason, label: SHARE_SKIP_REASONS[reason] });
  });
  const skip = new Set(skipped.map(s => s.id));
  const updated = list.map(t => {
    const id = String(t?.id);
    if (!t || !(id in drafts) || skip.has(id)) return t;
    const draft = typeof drafts[id] === 'string' ? drafts[id].trim() : '';
    const keep = normalizeVisibility(t.visibility) === 'client' && !draft ? (t.clientDescription || '') : draft;
    shared.push(id);
    return { ...t, ...sharingFields('client', keep) };
  });
  return { updated, shared, skipped };
};

// ---- Shared task collaboration (client <-> staff). Separate from internal
// staff messages/steps, which are never sent to these endpoints.
export const COLLAB_LIMITS = { text: 4000, title: 200, url: 2048 };
export const COLLAB_ENTRY_TYPES = ['message', 'note', 'link'];

/** Returns a normalised http(s) URL, or null for anything else (javascript:, data:, relative...). */
export const safeExternalUrl = (raw) => {
  const v = String(raw || '').trim();
  if (!v || v.length > COLLAB_LIMITS.url) return null;
  try {
    const u = new URL(v);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch { return null; }
};

export const validateCollabEntry = ({ type, text, url } = {}) => {
  const e = {};
  const t = String(text || '').trim();
  if (!COLLAB_ENTRY_TYPES.includes(type)) e.type = 'Choose message, note or link.';
  if (t.length > COLLAB_LIMITS.text) e.text = `Keep it under ${COLLAB_LIMITS.text} characters.`;
  if (type === 'link') {
    if (!safeExternalUrl(url)) e.url = 'Enter a full http:// or https:// link.';
  } else if (!t) e.text = 'Write something first.';
  return e;
};

export const validateCollabSubtask = ({ title } = {}) => {
  const t = String(title || '').trim();
  if (!t) return { title: 'Subtask title is required.' };
  if (t.length > COLLAB_LIMITS.title) return { title: `Keep it under ${COLLAB_LIMITS.title} characters.` };
  return {};
};

export const newRequestId = () => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const h = () => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');
  return `${h()}${h()}-${h()}-4${h().slice(1)}-${(8 + Math.floor(Math.random() * 4)).toString(16)}${h().slice(1)}-${h()}${h()}${h()}`;
};

/** Keeps the same requestId while the payload is unchanged (safe retry); a changed payload gets a new id. */
export const requestIdFor = (prev, payload) => {
  const key = JSON.stringify(payload);
  return prev && prev.key === key ? prev : { key, id: newRequestId() };
};

/** 401/403/404 on collaboration = parent unshared/revoked: fail closed. */
export const isCollabClosedError = (err) => [401, 403, 404].includes(err?.status);

/** Staff side: only real-client, shared, ordinary, non-archived tasks get the shared section. */
export const isCollaborationEligible = (task, clientId) =>
  !!task && isRealClientId(clientId) && normalizeVisibility(task.visibility) === 'client'
  && task.taskType !== 'checklist' && !task.taskGroupId && !task.archived;

export const sortCollab = (list) => [...(list || [])].sort((a, b) => (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0));
export const mergeById = (list, item) => {
  if (!item || item.id == null) return list || [];
  const arr = list || [];
  return arr.some(x => String(x.id) === String(item.id)) ? arr.map(x => (String(x.id) === String(item.id) ? { ...x, ...item } : x)) : [...arr, item];
};

/**
 * Race guard between polling loads and mutations: a load may install its
 * payload only if no mutation started or finished since it began and none is
 * in flight. Prevents an older snapshot overwriting a newer mutation result.
 */
export const createMutationGate = () => {
  let epoch = 0;
  let inFlight = 0;
  return {
    begin: () => { inFlight += 1; epoch += 1; },
    end: () => { inFlight = Math.max(0, inFlight - 1); epoch += 1; },
    snapshot: () => epoch,
    canInstall: (snap) => snap === epoch && inFlight === 0,
    inFlight: () => inFlight,
  };
};
