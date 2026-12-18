// Creative Studio client: API wrapper + timezone/urgency helpers.
// Contract: docs/creative-studio-api.md. Duplicated in pmt-mobile; keep in sync.

export class StudioApiError extends Error {
  constructor(message, status, code = null) { super(message); this.status = status; this.code = code; }
}

export const MAX_PDF_BYTES = 20 * 1024 * 1024;
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 100 * 1024 * 1024;
export const MAX_CAROUSEL_SLIDES = 20;
export const MAX_HASHTAGS = 30;
export const CREATIVE_ACCEPT = '.png,.jpg,.jpeg,.mp4,.webm,.pdf,image/png,image/jpeg,video/mp4,video/webm,application/pdf';

export function validateCreativeFile(file) {
  if (!file) return { ok: false, error: 'Choose a file to upload.' };
  const name = String(file.name || '').toLowerCase();
  const mime = String(file.type || '').toLowerCase();
  let mediaKind = null;
  let maxBytes = MAX_IMAGE_BYTES;
  if (name.endsWith('.pdf') || mime === 'application/pdf') {
    mediaKind = 'pdf'; maxBytes = MAX_PDF_BYTES;
  } else if (name.endsWith('.png') || mime === 'image/png' || name.endsWith('.jpg') || name.endsWith('.jpeg') || mime === 'image/jpeg') {
    mediaKind = 'image'; maxBytes = MAX_IMAGE_BYTES;
  } else if (name.endsWith('.mp4') || mime === 'video/mp4' || name.endsWith('.webm') || mime === 'video/webm') {
    mediaKind = 'video'; maxBytes = MAX_VIDEO_BYTES;
  } else {
    return { ok: false, error: 'Unsupported format. Upload PNG, JPG, MP4, WebM, or PDF files.' };
  }
  if (file.size === 0) return { ok: false, error: 'The selected file is empty.' };
  if (file.size > maxBytes) {
    return { ok: false, error: `File exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB limit (${formatBytes(file.size)} selected).` };
  }
  return { ok: true, mediaKind, maxBytes };
}

export function formatBytes(bytes) {
  if (bytes === null || bytes === undefined || !Number.isFinite(Number(bytes))) return 'Unknown';
  const n = Number(bytes);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/** Measure natural pixel dimensions of an image or video File in the browser. Returns { width, height } or null. */
export async function measureMediaFile(file) {
  if (!file || typeof window === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return null;
  const name = String(file.name || '').toLowerCase();
  const mime = String(file.type || '').toLowerCase();
  const isImg = mime.startsWith('image/') || name.endsWith('.png') || name.endsWith('.jpg') || name.endsWith('.jpeg');
  const isVid = mime.startsWith('video/') || name.endsWith('.mp4') || name.endsWith('.webm');
  if (!isImg && !isVid) return null;

  const objectUrl = URL.createObjectURL(file);
  try {
    return await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), 3000);
      const done = (val) => { clearTimeout(timer); resolve(val); };
      if (isImg) {
        const img = new Image();
        img.onload = () => done(img.naturalWidth > 0 && img.naturalHeight > 0 ? { width: img.naturalWidth, height: img.naturalHeight } : null);
        img.onerror = () => done(null);
        img.src = objectUrl;
      } else {
        const vid = document.createElement('video');
        vid.preload = 'metadata';
        vid.onloadedmetadata = () => done(vid.videoWidth > 0 && vid.videoHeight > 0 ? { width: vid.videoWidth, height: vid.videoHeight } : null);
        vid.onerror = () => done(null);
        vid.src = objectUrl;
      }
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export const ALWAYS_ON_CAMPAIGN_ID = '__always_on__';
export const ALWAYS_ON_CAMPAIGN_LABEL = 'Always-on / Brand-wide';

export function campaignFor(boot, clientId, campaignId) {
  if (!campaignId) return null;
  if (campaignId === ALWAYS_ON_CAMPAIGN_ID) {
    return { id: ALWAYS_ON_CAMPAIGN_ID, clientId, name: ALWAYS_ON_CAMPAIGN_LABEL, archived: false, isAlwaysOn: true, defaults: null };
  }
  const list = boot?.campaigns?.[clientId] || [];
  return list.find(c => c.id === campaignId) || null;
}

export function applyCampaignDefaultsToForm(form, defaults, { overwrite = false } = {}) {
  if (!defaults || typeof defaults !== 'object') return form;
  const next = { ...form };
  if (Array.isArray(defaults.platforms) && defaults.platforms.length > 0 && (overwrite || !form.platforms?.length)) {
    next.platforms = [...defaults.platforms];
  }
  if (Array.isArray(defaults.hashtags) && defaults.hashtags.length > 0 && (overwrite || !String(form.hashtagsText || '').trim())) {
    next.hashtagsText = defaults.hashtags.join(' ');
  }
  if (defaults.previewSpecId && (overwrite || !form.previewSpecId)) {
    next.previewSpecId = defaults.previewSpecId;
  }
  if (defaults.profileHandle && (overwrite || !String(form.profileHandle || '').trim())) {
    next.profileHandle = defaults.profileHandle;
  }
  if (defaults.profileName && (overwrite || !String(form.profileName || '').trim())) {
    next.profileName = defaults.profileName;
  }
  return next;
}

export function groupDeliverablesByCampaign(items, boot, clientNames) {
  const map = new Map();
  for (const item of items || []) {
    const isAlwaysOn = item.campaignId === ALWAYS_ON_CAMPAIGN_ID;
    const camp = !isAlwaysOn && item.campaignId ? campaignFor(boot, item.clientId, item.campaignId) : null;
    const campaignId = isAlwaysOn ? ALWAYS_ON_CAMPAIGN_ID : (camp ? camp.id : null);
    const key = `${item.clientId}::${campaignId || 'unassigned'}`;
    if (!map.has(key)) {
      map.set(key, {
        key,
        clientId: item.clientId,
        clientName: clientNames?.[item.clientId] || item.clientId,
        campaignId,
        campaignName: isAlwaysOn ? ALWAYS_ON_CAMPAIGN_LABEL : (camp ? camp.name : 'Unassigned'),
        workflowType: camp?.workflowType || (isAlwaysOn ? 'bau' : 'campaign'),
        color: camp?.color || null,
        stage: camp?.stage || null,
        approvals: camp?.approvals || null,
        mergedIntoCalendar: camp?.mergedIntoCalendar || null,
        isAlwaysOn,
        archived: camp?.archived === true,
        defaults: camp?.defaults || null,
        items: [],
        counts: { total: 0, draft: 0, review: 0, approved: 0, scheduled: 0, shared: 0, archived: 0 },
      });
    }
    const g = map.get(key);
    g.items.push(item);
    g.counts.total += 1;
    if (item.archived) {
      g.counts.archived += 1;
    } else {
      if (item.shared) g.counts.shared += 1;
      if (item.scheduled) g.counts.scheduled += 1;
      if (item.stage === 'final_approved') g.counts.approved += 1;
      else if (['awaiting_reference', 'awaiting_final', 'reference_review', 'final_review'].includes(item.stage)) g.counts.review += 1;
      else g.counts.draft += 1;
    }
  }
  const rank = (g) => (g.campaignId === null ? 3 : g.isAlwaysOn ? 1 : g.archived ? 2 : 0);
  return [...map.values()].sort((a, b) => {
    const r = rank(a) - rank(b);
    if (r !== 0) return r;
    return a.campaignName.localeCompare(b.campaignName, undefined, { sensitivity: 'base' });
  });
}

export function createStudioApi({ base, getToken }) {
  const root = `${base}/creative-studio`;
  const enc = encodeURIComponent;
  const call = async (path, { method = 'GET', body } = {}) => {
    const token = await getToken();
    if (!token) throw new StudioApiError('Your session has ended. Sign in again.', 401);
    let resp;
    try {
      resp = await fetch(`${root}${path}`, {
        method,
        credentials: 'include',
        headers: { Authorization: `Bearer ${token}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    } catch {
      throw new StudioApiError('Connection lost. Check your network and retry.', 0);
    }
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new StudioApiError(data?.error || `Request failed (${resp.status})`, resp.status, data?.code || null);
    return data;
  };
  const item = (c, id) => `/clients/${enc(c)}/deliverables/${enc(id)}`;
  return {
    bootstrap: () => call('/bootstrap'),
    saveConfig: async (clientId, body) => {
      const result = await call(`/clients/${enc(clientId)}/config`, { method: 'PUT', body });
      if (typeof window !== 'undefined') window.dispatchEvent(new Event('flow-pro:studio-config-changed'));
      return result;
    },
    saveDefaults: (body) => call('/defaults', { method: 'PUT', body }),
    saveTaxonomy: (body) => call('/taxonomy', { method: 'PUT', body }),
    deliveries: (clientId) => call(`/clients/${enc(clientId)}/deliveries`),
    preview: (clientId, opts = {}) => call(`/clients/${enc(clientId)}/preview`, { method: 'POST', body: opts.phase ? { phase: opts.phase } : {} }),
    list: (clientId) => call(`/clients/${enc(clientId)}/deliverables`),
    // Staff-only: server-projected client view (shared, non-archived, external projection).
    previewList: (clientId) => call(`/clients/${enc(clientId)}/deliverables?preview=client`),
    get: (clientId, id) => call(item(clientId, id)),
    create: (clientId, body) => call(`/clients/${enc(clientId)}/deliverables`, { method: 'POST', body }),
    update: (clientId, id, body) => call(item(clientId, id), { method: 'PATCH', body }),
    action: (clientId, id, body) => call(`${item(clientId, id)}/actions`, { method: 'POST', body }),
    updateFeedbackItem: (clientId, id, roundId, itemId, body) => call(`${item(clientId, id)}/feedback/${enc(roundId)}/items/${enc(itemId)}`, { method: 'PATCH', body }),
    asset: (clientId, id, body) => call(`${item(clientId, id)}/assets`, { method: 'POST', body }),
    reorderAssets: (clientId, id, body) => call(`${item(clientId, id)}/assets/reorder`, { method: 'PATCH', body }),
    uploadDeliverableAsset: async (clientId, id, { file, revision, phase, kind, label, assetId, slideOrder, altText, slideNote, width, height }, onProgress) => {
      const token = await getToken();
      if (!token) throw new StudioApiError('Your session has ended. Sign in again.', 401);
      const fd = new FormData();
      fd.append('revision', String(revision));
      fd.append('phase', phase);
      if (kind) fd.append('kind', kind);
      if (label) fd.append('label', label);
      if (assetId) fd.append('assetId', assetId);
      if (slideOrder !== undefined && slideOrder !== null && slideOrder !== '') fd.append('slideOrder', String(slideOrder));
      if (altText !== undefined && altText !== null) fd.append('altText', String(altText));
      if (slideNote !== undefined && slideNote !== null) fd.append('slideNote', String(slideNote));
      if (width) fd.append('width', String(width));
      if (height) fd.append('height', String(height));
      fd.append('file', file, file.name);
      return await new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', `${root}${item(clientId, id)}/assets/upload`);
        xhr.withCredentials = true;
        xhr.setRequestHeader('Authorization', `Bearer ${token}`);
        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable && typeof onProgress === 'function') {
            onProgress(Math.min(100, Math.round((ev.loaded / ev.total) * 100)));
          }
        };
        xhr.onerror = () => reject(new StudioApiError('Upload failed due to a network error. You can retry safely.', 0));
        xhr.onabort = () => reject(new StudioApiError('Upload was cancelled.', 0));
        xhr.onload = () => {
          let data = {};
          try { data = JSON.parse(xhr.responseText || '{}'); } catch { /* ignore */ }
          if (xhr.status >= 200 && xhr.status < 300) resolve(data);
          else reject(new StudioApiError(data?.error || `Upload failed (${xhr.status})`, xhr.status, data?.code || null));
        };
        xhr.send(fd);
      });
    },
    fetchDeliverableAssetBlob: async (clientId, id, assetId, { download = false } = {}) => {
      const token = await getToken();
      if (!token) throw new StudioApiError('Your session has ended. Sign in again.', 401);
      let resp;
      try {
        resp = await fetch(`${root}${item(clientId, id)}/assets/${enc(assetId)}/content${download ? '?download=1' : ''}`, {
          method: 'GET',
          credentials: 'include',
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch {
        throw new StudioApiError('Connection lost while loading creative media.', 0);
      }
      if (!resp.ok) {
        const data = await resp.json().catch(() => ({}));
        throw new StudioApiError(data?.error || `Failed to load creative (${resp.status})`, resp.status, data?.code || null);
      }
      const blob = await resp.blob();
      const cd = resp.headers.get('content-disposition') || '';
      const match = cd.match(/filename="([^"]+)"/i);
      return { blob, mimeType: resp.headers.get('content-type') || blob.type || '', fileName: match?.[1] || 'creative' };
    },
    messages: (clientId, id, thread) => call(`${item(clientId, id)}/messages/${thread}`),
    send: (clientId, id, thread, body) => call(`${item(clientId, id)}/messages/${thread}`, { method: 'POST', body }),
    activity: (clientId, id) => call(`${item(clientId, id)}/activity`),
    deliverableTracker: (clientId, id) => call(`${item(clientId, id)}/tracker`),
    // Campaigns (staff-only)
    campaigns: (clientId) => call(`/clients/${enc(clientId)}/campaigns`),
    createCampaign: (clientId, body) => call(`/clients/${enc(clientId)}/campaigns`, { method: 'POST', body }),
    updateCampaign: (clientId, campaignId, body) => call(`/clients/${enc(clientId)}/campaigns/${enc(campaignId)}`, { method: 'PATCH', body }),
    campaignBulkAction: (clientId, campaignId, body) => call(`/clients/${enc(clientId)}/campaigns/${enc(campaignId)}/bulk-action`, { method: 'POST', body }),
    // BAU & Campaign Workflows (staff & authorized external clients)
    workflows: (clientId, { previewClient = false } = {}) => call(`/clients/${enc(clientId)}/workflows${previewClient ? '?preview=client' : ''}`),
    ensureBauWorkflow: (clientId) => call(`/clients/${enc(clientId)}/workflows/ensure-bau`, { method: 'POST', body: {} }),
    getWorkflow: (clientId, workflowId, { previewClient = false } = {}) => call(`/clients/${enc(clientId)}/workflows/${enc(workflowId)}${previewClient ? '?preview=client' : ''}`),
    workflowTracker: (clientId, workflowId, { previewClient = false } = {}) => call(`/clients/${enc(clientId)}/workflows/${enc(workflowId)}/tracker${previewClient ? '?preview=client' : ''}`),
    clientChangelog: (clientId, { previewClient = false } = {}) => call(`/clients/${enc(clientId)}/changelog${previewClient ? '?preview=client' : ''}`),
    archiveChangelogEvents: (clientId, eventIds, archived = true) => call(`/clients/${enc(clientId)}/changelog/archive`, { method: 'POST', body: { eventIds, archived } }),
    workflowAction: (clientId, workflowId, body) => call(`/clients/${enc(clientId)}/workflows/${enc(workflowId)}/actions`, { method: 'POST', body }),
    deleteWorkflow: (clientId, workflowId, { deleteAssets = false } = {}) => call(`/clients/${enc(clientId)}/workflows/${enc(workflowId)}`, { method: 'DELETE', body: { deleteAssets: !!deleteAssets } }),
    addWorkflowInputLink: (clientId, workflowId, body) => call(`/clients/${enc(clientId)}/workflows/${enc(workflowId)}/inputs/links`, { method: 'POST', body }),
    uploadWorkflowInput: async (clientId, workflowId, { file, title, category, description }, onProgress) => {
      const token = await getToken();
      if (!token) throw new StudioApiError('Your session has ended. Sign in again.', 401);
      const fd = new FormData();
      if (title) fd.append('title', title);
      if (category) fd.append('category', category);
      if (description) fd.append('description', description);
      fd.append('file', file, file.name);
      return await new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', `${root}/clients/${enc(clientId)}/workflows/${enc(workflowId)}/inputs/upload`);
        xhr.withCredentials = true;
        xhr.setRequestHeader('Authorization', `Bearer ${token}`);
        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable && typeof onProgress === 'function') onProgress(Math.min(100, Math.round((ev.loaded / ev.total) * 100)));
        };
        xhr.onerror = () => reject(new StudioApiError('Upload failed due to a network error. You can retry safely.', 0));
        xhr.onabort = () => reject(new StudioApiError('Upload was cancelled.', 0));
        xhr.onload = () => {
          let data = {};
          try { data = JSON.parse(xhr.responseText || '{}'); } catch { /* ignore */ }
          if (xhr.status >= 200 && xhr.status < 300) resolve(data);
          else reject(new StudioApiError(data?.error || `Upload failed (${xhr.status})`, xhr.status, data?.code || null));
        };
        xhr.send(fd);
      });
    },
    addWorkflowDeckLink: (clientId, workflowId, body) => call(`/clients/${enc(clientId)}/workflows/${enc(workflowId)}/decks/links`, { method: 'POST', body }),
    uploadWorkflowDeck: async (clientId, workflowId, { file, title, description, shared }, onProgress) => {
      const token = await getToken();
      if (!token) throw new StudioApiError('Your session has ended. Sign in again.', 401);
      const fd = new FormData();
      if (title) fd.append('title', title);
      if (description) fd.append('description', description);
      if (shared !== undefined) fd.append('shared', shared ? 'true' : 'false');
      fd.append('file', file, file.name);
      return await new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', `${root}/clients/${enc(clientId)}/workflows/${enc(workflowId)}/decks/upload`);
        xhr.withCredentials = true;
        xhr.setRequestHeader('Authorization', `Bearer ${token}`);
        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable && typeof onProgress === 'function') onProgress(Math.min(100, Math.round((ev.loaded / ev.total) * 100)));
        };
        xhr.onerror = () => reject(new StudioApiError('Upload failed due to a network error. You can retry safely.', 0));
        xhr.onabort = () => reject(new StudioApiError('Upload was cancelled.', 0));
        xhr.onload = () => {
          let data = {};
          try { data = JSON.parse(xhr.responseText || '{}'); } catch { /* ignore */ }
          if (xhr.status >= 200 && xhr.status < 300) resolve(data);
          else reject(new StudioApiError(data?.error || `Upload failed (${xhr.status})`, xhr.status, data?.code || null));
        };
        xhr.send(fd);
      });
    },
    updateWorkflowDeck: (clientId, workflowId, deckId, body) => call(`/clients/${enc(clientId)}/workflows/${enc(workflowId)}/decks/${enc(deckId)}`, { method: 'PATCH', body }),
    addInfluencerPlanLink: (clientId, workflowId, body) => call(`/clients/${enc(clientId)}/workflows/${enc(workflowId)}/influencer-plans/links`, { method: 'POST', body }),
    uploadInfluencerPlan: async (clientId, workflowId, { file, title, planKind, description, shared }, onProgress) => {
      const token = await getToken();
      if (!token) throw new StudioApiError('Your session has ended. Sign in again.', 401);
      const fd = new FormData();
      if (title) fd.append('title', title);
      if (planKind) fd.append('planKind', planKind);
      if (description) fd.append('description', description);
      if (shared !== undefined) fd.append('shared', shared ? 'true' : 'false');
      fd.append('file', file, file.name);
      return await new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', `${root}/clients/${enc(clientId)}/workflows/${enc(workflowId)}/influencer-plans/upload`);
        xhr.withCredentials = true;
        xhr.setRequestHeader('Authorization', `Bearer ${token}`);
        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable && typeof onProgress === 'function') onProgress(Math.min(100, Math.round((ev.loaded / ev.total) * 100)));
        };
        xhr.onerror = () => reject(new StudioApiError('Upload failed due to a network error. You can retry safely.', 0));
        xhr.onabort = () => reject(new StudioApiError('Upload was cancelled.', 0));
        xhr.onload = () => {
          let data = {};
          try { data = JSON.parse(xhr.responseText || '{}'); } catch { /* ignore */ }
          if (xhr.status >= 200 && xhr.status < 300) resolve(data);
          else reject(new StudioApiError(data?.error || `Upload failed (${xhr.status})`, xhr.status, data?.code || null));
        };
        xhr.send(fd);
      });
    },
    updateInfluencerPlan: (clientId, workflowId, planId, body) => call(`/clients/${enc(clientId)}/workflows/${enc(workflowId)}/influencer-plans/${enc(planId)}`, { method: 'PATCH', body }),
    downloadWorkflowFile: async (clientId, workflowId, section, fileId, fallbackName = 'file', { inline = false } = {}) => {
      const token = await getToken();
      if (!token) throw new StudioApiError('Your session has ended. Sign in again.', 401);
      let resp;
      try {
        resp = await fetch(`${root}/clients/${enc(clientId)}/workflows/${enc(workflowId)}/files/${enc(section)}/${enc(fileId)}/download${inline ? '?inline=1' : ''}`, {
          method: 'GET',
          credentials: 'include',
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch {
        throw new StudioApiError('Connection lost while downloading file.', 0);
      }
      if (!resp.ok) {
        const data = await resp.json().catch(() => ({}));
        throw new StudioApiError(data?.error || `Download failed (${resp.status})`, resp.status, data?.code || null);
      }
      const blob = await resp.blob();
      const cd = resp.headers.get('content-disposition') || '';
      const match = cd.match(/filename="([^"]+)"/i);
      return { blob, fileName: match?.[1] || fallbackName, mimeType: resp.headers.get('content-type') || blob.type || '' };
    },
    // Schema-based Calendar Import (staff-only)
    calendarImportSchema: (clientId) => call(`/clients/${enc(clientId)}/calendar-import/template?format=json`),
    downloadCalendarTemplate: async (clientId, format = 'xlsx') => {
      const token = await getToken();
      if (!token) throw new StudioApiError('Your session has ended. Sign in again.', 401);
      let resp;
      try {
        resp = await fetch(`${root}/clients/${enc(clientId)}/calendar-import/template?format=${enc(format)}`, {
          method: 'GET',
          credentials: 'include',
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch {
        throw new StudioApiError('Connection lost while downloading template.', 0);
      }
      if (!resp.ok) {
        const data = await resp.json().catch(() => ({}));
        throw new StudioApiError(data?.error || `Template download failed (${resp.status})`, resp.status, data?.code || null);
      }
      const blob = await resp.blob();
      const cd = resp.headers.get('content-disposition') || '';
      const match = cd.match(/filename="([^"]+)"/i);
      return { blob, fileName: match?.[1] || `creative-studio-calendar-template.${format}` };
    },
    previewCalendarImport: async (clientId, { file, workflowId, defaultOwnerId, defaultTimezone, columnMapping }) => {
      const token = await getToken();
      if (!token) throw new StudioApiError('Your session has ended. Sign in again.', 401);
      const fd = new FormData();
      if (workflowId) fd.append('workflowId', workflowId);
      if (defaultOwnerId) fd.append('defaultOwnerId', defaultOwnerId);
      if (defaultTimezone) fd.append('defaultTimezone', defaultTimezone);
      if (columnMapping) fd.append('columnMapping', JSON.stringify(columnMapping));
      fd.append('file', file, file.name);
      let resp;
      try {
        resp = await fetch(`${root}/clients/${enc(clientId)}/calendar-import/preview`, {
          method: 'POST',
          credentials: 'include',
          headers: { Authorization: `Bearer ${token}` },
          body: fd,
        });
      } catch {
        throw new StudioApiError('Connection lost while previewing import.', 0);
      }
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new StudioApiError(data?.error || `Import preview failed (${resp.status})`, resp.status, data?.code || null);
      return data;
    },
    commitCalendarImport: async (clientId, { file, workflowId, defaultOwnerId, defaultTimezone, columnMapping, skipInvalid = true }) => {
      const token = await getToken();
      if (!token) throw new StudioApiError('Your session has ended. Sign in again.', 401);
      const fd = new FormData();
      if (workflowId) fd.append('workflowId', workflowId);
      if (defaultOwnerId) fd.append('defaultOwnerId', defaultOwnerId);
      if (defaultTimezone) fd.append('defaultTimezone', defaultTimezone);
      if (columnMapping) fd.append('columnMapping', JSON.stringify(columnMapping));
      fd.append('skipInvalid', skipInvalid ? 'true' : 'false');
      fd.append('file', file, file.name);
      let resp;
      try {
        resp = await fetch(`${root}/clients/${enc(clientId)}/calendar-import/commit`, {
          method: 'POST',
          credentials: 'include',
          headers: { Authorization: `Bearer ${token}` },
          body: fd,
        });
      } catch {
        throw new StudioApiError('Connection lost while importing calendar.', 0);
      }
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new StudioApiError(data?.error || `Calendar import failed (${resp.status})`, resp.status, data?.code || null);
      return data;
    },
    // Repository (staff-only)
    repository: (clientId, opts = {}) => call(`/clients/${enc(clientId)}/repository${opts.includeTrashed ? '?includeTrashed=1' : ''}`),
    createRepoLink: (clientId, body) => call(`/clients/${enc(clientId)}/repository/links`, { method: 'POST', body }),
    uploadRepoPdf: async (clientId, { file, title, description, campaignId, idempotencyKey }, onProgress) => {
      const token = await getToken();
      if (!token) throw new StudioApiError('Your session has ended. Sign in again.', 401);
      const fd = new FormData();
      fd.append('title', title || '');
      if (description) fd.append('description', description);
      if (campaignId) fd.append('campaignId', campaignId);
      if (idempotencyKey) fd.append('idempotencyKey', idempotencyKey);
      fd.append('file', file, file.name);
      return await new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', `${root}/clients/${enc(clientId)}/repository/files`);
        xhr.withCredentials = true;
        xhr.setRequestHeader('Authorization', `Bearer ${token}`);
        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable && typeof onProgress === 'function') {
            onProgress(Math.min(100, Math.round((ev.loaded / ev.total) * 100)));
          }
        };
        xhr.onerror = () => reject(new StudioApiError('Upload failed due to a network error. You can retry safely.', 0));
        xhr.onabort = () => reject(new StudioApiError('Upload was cancelled.', 0));
        xhr.onload = () => {
          let data = {};
          try { data = JSON.parse(xhr.responseText || '{}'); } catch { /* ignore */ }
          if (xhr.status >= 200 && xhr.status < 300) resolve(data);
          else reject(new StudioApiError(data?.error || `Upload failed (${xhr.status})`, xhr.status, data?.code || null));
        };
        xhr.send(fd);
      });
    },
    updateRepoEntry: (clientId, id, body) => call(`/clients/${enc(clientId)}/repository/${enc(id)}`, { method: 'PATCH', body }),
    removeRepoEntry: (clientId, id, revision) => call(`/clients/${enc(clientId)}/repository/${enc(id)}?revision=${enc(revision)}`, { method: 'DELETE' }),
    restoreRepoEntry: (clientId, id, revision) => call(`/clients/${enc(clientId)}/repository/${enc(id)}/restore`, { method: 'POST', body: { revision } }),
    purgeRepoEntry: (clientId, id, revision) => call(`/clients/${enc(clientId)}/repository/${enc(id)}/purge`, { method: 'POST', body: { revision, confirmed: true } }),
    downloadRepoPdf: async (clientId, id, fallbackName = 'document.pdf', { inline = false } = {}) => {
      const token = await getToken();
      if (!token) throw new StudioApiError('Your session has ended. Sign in again.', 401);
      let resp;
      try {
        resp = await fetch(`${root}/clients/${enc(clientId)}/repository/${enc(id)}/download${inline ? '?inline=1' : ''}`, {
          method: 'GET',
          credentials: 'include',
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch {
        throw new StudioApiError('Connection lost while downloading file.', 0);
      }
      if (!resp.ok) {
        const data = await resp.json().catch(() => ({}));
        throw new StudioApiError(data?.error || `Download failed (${resp.status})`, resp.status, data?.code || null);
      }
      const blob = await resp.blob();
      const cd = resp.headers.get('content-disposition') || '';
      const match = cd.match(/filename="([^"]+)"/i);
      const fileName = match?.[1] || fallbackName;
      return { blob, fileName, mimeType: resp.headers.get('content-type') || blob.type || '' };
    },
    // Storage controls (settings managers / admins)
    storageOverview: () => call('/storage/overview'),
    saveStorageSettings: (body) => call('/storage/settings', { method: 'PUT', body }),
    reconcileStorage: () => call('/storage/reconcile', { method: 'POST' }),
    storageCleanup: (body) => call('/storage/cleanup', { method: 'POST', body }),
  };
}

export const TYPES = ['Post', 'Carousel', 'Reel', 'Story', 'Video', 'Document', 'Banner'];
export const PLATFORMS = [
  'Instagram', 'Facebook', 'Google Display', 'YouTube', 'YouTube Shorts', 'LinkedIn',
  'X', 'Pinterest', 'Snapchat', 'Threads', 'TikTok',
];
export const ASSET_KINDS = [
  { id: 'main', label: 'Main post' },
  { id: 'slide', label: 'Carousel slide' },
  { id: 'cover', label: 'Reel cover' },
  { id: 'banner', label: 'Banner' },
  { id: 'video', label: 'Video' },
  { id: 'image', label: 'Image' },
  { id: 'document', label: 'PDF document' },
  { id: 'profile_photo', label: 'Profile photo' },
  { id: 'thumbnail', label: 'Thumbnail' },
  { id: 'copy', label: 'Copy' },
  { id: 'file', label: 'File' },
];
export const TIMEZONES = [
  'Asia/Kolkata', 'Asia/Dubai', 'Asia/Singapore', 'Asia/Tokyo', 'Australia/Sydney',
  'Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Chicago', 'America/Los_Angeles', 'UTC',
];
export const STAGES = {
  internal_draft: { label: 'Internal draft', tone: 'bg-slate-100 text-slate-600 border-slate-200' },
  awaiting_reference: { label: 'Awaiting reference approval', tone: 'bg-amber-50 text-amber-800 border-amber-200' },
  reference_changes: { label: 'Reference changes requested', tone: 'bg-red-50 text-red-700 border-red-200' },
  in_production: { label: 'In production', tone: 'bg-blue-50 text-blue-800 border-blue-200' },
  awaiting_final: { label: 'Awaiting final approval', tone: 'bg-amber-50 text-amber-800 border-amber-200' },
  final_changes: { label: 'Final changes requested', tone: 'bg-red-50 text-red-700 border-red-200' },
  final_approved: { label: 'Final approved', tone: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
};
export const stageLabel = (s) => STAGES[s]?.label || s || 'Unknown';

export const STAGE_PIPELINE = [
  { id: 'draft', label: 'Internal draft', shortLabel: 'Draft', targetTab: 'overview' },
  { id: 'reference', label: 'Reference review', shortLabel: 'Ref', targetTab: 'approvals' },
  { id: 'production', label: 'In production', shortLabel: 'Prod', targetTab: 'assets' },
  { id: 'final', label: 'Final approval', shortLabel: 'Final', targetTab: 'preview' },
  { id: 'scheduled', label: 'Scheduled', shortLabel: 'Sched', targetTab: 'overview' },
];

/**
 * Map a deliverable's current stage & schedule flag into 5 clickable pipeline nodes
 * (done | active | waiting | changes | upcoming) plus remaining step count.
 */
export function computeStageSteps(item) {
  const stage = item?.stage || 'internal_draft';
  const isScheduled = Boolean(item?.scheduled);
  let statuses;
  if (stage === 'final_approved' && isScheduled) {
    statuses = ['done', 'done', 'done', 'done', 'done'];
  } else if (stage === 'final_approved') {
    statuses = ['done', 'done', 'done', 'done', 'active'];
  } else if (stage === 'final_changes') {
    statuses = ['done', 'done', 'done', 'changes', 'upcoming'];
  } else if (stage === 'awaiting_final' || stage === 'final_review') {
    statuses = ['done', 'done', 'done', 'waiting', 'upcoming'];
  } else if (stage === 'in_production') {
    statuses = ['done', 'done', 'active', 'upcoming', 'upcoming'];
  } else if (stage === 'reference_changes') {
    statuses = ['done', 'changes', 'upcoming', 'upcoming', 'upcoming'];
  } else if (stage === 'awaiting_reference' || stage === 'reference_review') {
    statuses = ['done', 'waiting', 'upcoming', 'upcoming', 'upcoming'];
  } else {
    statuses = ['active', 'upcoming', 'upcoming', 'upcoming', 'upcoming'];
  }

  const statusTextFor = (status) => {
    if (status === 'done') return 'Completed';
    if (status === 'waiting') return 'Awaiting client approval';
    if (status === 'changes') return 'Changes requested';
    if (status === 'active') return 'Current stage';
    return 'Remaining';
  };

  const steps = STAGE_PIPELINE.map((step, idx) => ({
    ...step,
    status: statuses[idx],
    statusText: `${step.label}: ${statusTextFor(statuses[idx])}`,
  }));
  const remainingCount = steps.filter(s => s.status === 'upcoming').length;
  const activeStep = steps.find(s => ['changes', 'waiting', 'active'].includes(s.status)) || steps[steps.length - 1];
  return { steps, remainingCount, activeStep, allDone: steps.every(s => s.status === 'done') };
}

export const newKey = () => (globalThis.crypto?.randomUUID ? crypto.randomUUID()
  : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);

export const isHttps = (u) => { try { return new URL(String(u)).protocol === 'https:'; } catch { return false; } };

// ---- Timezones (DST-safe via Intl) ----
function parts(ms, tz) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const o = {};
  for (const p of f.formatToParts(new Date(ms))) o[p.type] = p.value;
  return { y: +o.year, m: +o.month, d: +o.day, h: +o.hour % 24, mi: +o.minute };
}
const offset = (ms, tz) => { const p = parts(ms, tz); return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi) - Math.floor(ms / 60000) * 60000; };
export function localToUtc(date, time, tz) {
  if (!date) return null;
  const [y, m, d] = date.split('-').map(Number);
  const [h, mi] = (time || '09:00').split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, h, mi);
  let t = guess - offset(guess, tz);
  t = guess - offset(t, tz);
  return new Date(t).toISOString();
}
export function utcToLocal(iso, tz) {
  if (!iso) return { date: '', time: '' };
  const p = parts(Date.parse(iso), tz);
  const z = (n) => String(n).padStart(2, '0');
  return { date: `${p.y}-${z(p.m)}-${z(p.d)}`, time: `${z(p.h)}:${z(p.mi)}` };
}
export const dayKey = (iso, tz) => utcToLocal(iso, tz).date;
export const monthKey = (iso, tz) => dayKey(iso, tz).slice(0, 7);
const dayNum = (key) => { const [y, m, d] = key.split('-').map(Number); return Date.UTC(y, m - 1, d) / 86400000; };

export function urgency(item, now = Date.now()) {
  if (!item || item.archived || item.scheduled) return null;
  if (!item.plannedAt) return 'unplanned';
  const t = Date.parse(item.plannedAt);
  if (t < now) return 'overdue';
  const tz = item.timezone || 'Asia/Kolkata';
  const diff = dayNum(dayKey(item.plannedAt, tz)) - dayNum(utcToLocal(new Date(now).toISOString(), tz).date);
  return diff <= 3 ? 'soon' : null;
}
export function relativeDay(iso, tz, now = Date.now()) {
  if (!iso) return 'No posting date';
  const diff = dayNum(dayKey(iso, tz)) - dayNum(utcToLocal(new Date(now).toISOString(), tz).date);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  return diff > 0 ? `In ${diff} days` : `${-diff} days ago`;
}
export function fmtInstant(iso, tz, opts = {}) {
  if (!iso) return '';
  return new Intl.DateTimeFormat('en-IN', { timeZone: tz || 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', ...opts }).format(new Date(iso));
}
export const fmtStamp = (ms) => (ms ? new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(ms)) : '');
export const tzShort = (tz) => (tz === 'Asia/Kolkata' ? 'IST' : (tz || '').split('/').pop().replace('_', ' '));

export function summarize(items) {
  const s = { approved: 0, wip: 0, soon: 0, scheduled: 0, approvedNotScheduled: 0, overdue: 0 };
  for (const i of items) {
    if (i.archived) continue;
    const approved = i.stage === 'final_approved';
    if (approved) s.approved += 1; else s.wip += 1;
    if (i.scheduled) s.scheduled += 1;
    if (approved && !i.scheduled) s.approvedNotScheduled += 1;
    const u = urgency(i);
    if (u === 'soon') s.soon += 1;
    if (u === 'overdue') s.overdue += 1;
  }
  return s;
}

// What an external member could see for a record (mirrors server filter).
// Explicit sharing is the only gate: shared drafts are visible to the client (server projects the fields).
export const clientVisible = (i) => !!i && i.shared === true && !i.archived;

// ---- Deep links ----
// Email links: /?client=1&studioClient=<id>&studioItem=<id>. Captured before any
// sign-in redirect (Microsoft OAuth drops query params) and consumed after login.
// The link only selects a record; the API still authorizes every read.
const LINK_KEY = 'flowpro_studio_link';
const SAFE_ID = /^[A-Za-z0-9_-]{1,128}$/;
export function parseStudioLink(search) {
  const p = new URLSearchParams(search || '');
  const item = p.get('studioItem') || p.get('deliverable');
  const client = p.get('studioClient');
  if (!item || !SAFE_ID.test(item) || (client && !SAFE_ID.test(client))) return null;
  return { item, client: client || null };
}
export function captureStudioLink(search = typeof window !== 'undefined' ? window.location.search : '') {
  const link = parseStudioLink(search);
  try { if (link) sessionStorage.setItem(LINK_KEY, JSON.stringify(link)); } catch { /* storage unavailable */ }
  return link;
}
export function peekStudioLink() {
  if (typeof window === 'undefined') return null;
  const fromUrl = parseStudioLink(window.location.search);
  if (fromUrl) return fromUrl;
  try { const v = JSON.parse(sessionStorage.getItem(LINK_KEY) || 'null'); return v && SAFE_ID.test(v.item) ? v : null; } catch { return null; }
}
export function writeStudioLink(link) {
  if (typeof window === 'undefined') return;
  try { sessionStorage.removeItem(LINK_KEY); } catch { /* ignore */ }
  const url = new URL(window.location.href);
  url.searchParams.delete('deliverable');
  if (link?.item) { url.searchParams.set('studioItem', link.item); if (link.client) url.searchParams.set('studioClient', link.client); }
  else { url.searchParams.delete('studioItem'); url.searchParams.delete('studioClient'); }
  window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
}
