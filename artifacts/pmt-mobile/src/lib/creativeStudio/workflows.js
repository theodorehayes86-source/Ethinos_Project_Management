// Desktop Creative Studio BAU & Campaign workflow helpers, palette, validators, and explicit date/time formatting.

export const WORKFLOW_TYPES = [
  { id: 'bau', label: 'BAU', fullLabel: 'BAU (Business as Usual)', description: 'Calendar approval -> Deck approval -> Final content approval -> Schedule' },
  { id: 'campaign', label: 'Campaign', fullLabel: 'Campaign', description: 'Deck approval -> Build & merge into calendar -> Calendar approval -> Final content -> Schedule' },
];

export const WORKFLOW_COLOR_PALETTE = [
  { hex: '#2563EB', name: 'Royal Blue' },
  { hex: '#7C3AED', name: 'Violet' },
  { hex: '#0D9488', name: 'Teal' },
  { hex: '#D97706', name: 'Amber' },
  { hex: '#DB2777', name: 'Pink' },
  { hex: '#059669', name: 'Emerald' },
  { hex: '#EA580C', name: 'Orange' },
  { hex: '#4F46E5', name: 'Indigo' },
  { hex: '#0284C7', name: 'Sky' },
  { hex: '#BE123C', name: 'Rose' },
];

export const WORKFLOW_COLOR_HEXES = WORKFLOW_COLOR_PALETTE.map(c => c.hex);

export function resolveWorkflowColor(raw) {
  const upper = String(raw || '').trim().toUpperCase();
  if (WORKFLOW_COLOR_HEXES.includes(upper)) return upper;
  return WORKFLOW_COLOR_HEXES[0];
}

export function suggestNextFlightColor(existingFlights = []) {
  const used = new Set((existingFlights || []).map(f => String(f?.color || '').trim().toUpperCase()));
  return WORKFLOW_COLOR_HEXES.find(hex => !used.has(hex)) || WORKFLOW_COLOR_HEXES[(existingFlights?.length || 0) % WORKFLOW_COLOR_HEXES.length];
}

export function formatFlightRange(startDate, endDate) {
  if (!startDate && !endDate) return '';
  const fmt = (iso, withYear = false) => {
    if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
    const [y, m, d] = iso.split('-').map(Number);
    return new Intl.DateTimeFormat('en-IN', {
      day: 'numeric',
      month: 'short',
      ...(withYear ? { year: 'numeric' } : {}),
      timeZone: 'UTC',
    }).format(new Date(Date.UTC(y, m - 1, d)));
  };
  if (startDate && endDate) {
    const sameYear = startDate.slice(0, 4) === endDate.slice(0, 4);
    return `${fmt(startDate, !sameYear)} – ${fmt(endDate, true)}`;
  }
  return startDate ? `From ${fmt(startDate, true)}` : `Until ${fmt(endDate, true)}`;
}

export const WORKFLOW_INPUT_CATEGORIES = [
  { id: 'assets', label: 'Assets (Images / Videos / Brand Kit)' },
  { id: 'brief', label: 'Brief (Word / PDF)' },
  { id: 'ppt', label: 'PPT / Presentation' },
  { id: 'content_sheet', label: 'Content Sheet (Excel / CSV)' },
  { id: 'timeline', label: 'Timeline (PPT / PDF)' },
  { id: 'range_board', label: 'Range Board' },
  { id: 'other', label: 'Other' },
];

export const INFLUENCER_PLAN_KINDS = [
  { id: 'sheet', label: 'Influencer sheet (Excel / CSV)' },
  { id: 'deck', label: 'Influencer deck (PPT / PDF)' },
  { id: 'other', label: 'Other' },
];

export const WORKFLOW_STAGE_META = {
  calendar_draft: { label: 'Calendar draft', tone: 'bg-slate-100 text-slate-700 border-slate-200', pending: false },
  awaiting_calendar_approval: { label: 'Calendar awaiting approval', tone: 'bg-amber-100 text-amber-900 border-amber-300', pending: true },
  calendar_changes: { label: 'Calendar changes requested', tone: 'bg-red-50 text-red-700 border-red-200', pending: false },
  calendar_approved: { label: 'Calendar approved', tone: 'bg-emerald-50 text-emerald-700 border-emerald-200', pending: false },
  deck_draft: { label: 'Deck draft', tone: 'bg-slate-100 text-slate-700 border-slate-200', pending: false },
  awaiting_deck_approval: { label: 'Deck awaiting approval', tone: 'bg-amber-100 text-amber-900 border-amber-300', pending: true },
  deck_changes: { label: 'Deck changes requested', tone: 'bg-red-50 text-red-700 border-red-200', pending: false },
  deck_approved: { label: 'Deck approved', tone: 'bg-emerald-50 text-emerald-700 border-emerald-200', pending: false },
  merged_into_calendar: { label: 'Merged into calendar', tone: 'bg-blue-50 text-blue-800 border-blue-200', pending: false },
  ready_for_final_content: { label: 'Ready for final content', tone: 'bg-emerald-50 text-emerald-800 border-emerald-200', pending: false },
};

export function workflowStageLabel(stage) {
  return WORKFLOW_STAGE_META[stage]?.label || String(stage || 'Draft').replace(/_/g, ' ');
}

export function workflowStageTone(stage) {
  return WORKFLOW_STAGE_META[stage]?.tone || 'bg-slate-100 text-slate-600 border-slate-200';
}

/**
 * Compute visual pipeline steps for a BAU or Campaign workflow track.
 * BAU: Inputs -> Calendar approval -> Deck approval -> Final content & Schedule
 * Campaign: Inputs -> Deck approval -> Merge to calendar -> Calendar approval -> Final content & Schedule
 */
export function computeWorkflowSteps(workflow, deliverables = []) {
  const wfType = workflow?.workflowType === 'bau' ? 'bau' : 'campaign';
  const calStatus = workflow?.approvals?.calendar?.status || null;
  const deckStatus = workflow?.approvals?.deck?.status || null;
  const merged = Boolean(workflow?.mergedIntoCalendar);
  const activeItems = (deliverables || []).filter(d => !d.archived);
  const anyAwaitingFinal = activeItems.some(d => d.stage === 'awaiting_final' || d.stage === 'final_review');
  const anyFinalChanges = activeItems.some(d => d.stage === 'final_changes');
  const allScheduled = activeItems.length > 0 && activeItems.every(d => d.stage === 'final_approved' && d.scheduled);
  const hasInputs = (workflow?.inputs || []).length > 0;

  const finalStatus = (ready) => {
    if (!ready) return 'upcoming';
    if (allScheduled) return 'done';
    if (anyFinalChanges) return 'changes';
    if (anyAwaitingFinal) return 'waiting';
    return 'active';
  };

  if (wfType === 'bau') {
    const calStepStatus = calStatus === 'approved'
      ? 'done'
      : calStatus === 'pending'
        ? 'waiting'
        : calStatus === 'changes_requested'
          ? 'changes'
          : 'active';
    const deckStepStatus = deckStatus === 'approved'
      ? 'done'
      : deckStatus === 'pending'
        ? 'waiting'
        : deckStatus === 'changes_requested'
          ? 'changes'
          : calStatus === 'approved'
            ? 'active'
            : 'upcoming';
    const readyForFinal = calStatus === 'approved' && deckStatus === 'approved';
    return [
      { id: 'inputs', label: 'Inputs', shortLabel: 'Inputs', status: hasInputs || calStatus ? 'done' : 'active' },
      { id: 'calendar', label: 'Calendar approval', shortLabel: 'Calendar', status: calStepStatus },
      { id: 'deck', label: 'BAU deck approval', shortLabel: 'Deck', status: deckStepStatus },
      { id: 'final', label: 'Final content', shortLabel: 'Final', status: finalStatus(readyForFinal) },
    ];
  }

  const deckStepStatus = deckStatus === 'approved'
    ? 'done'
    : deckStatus === 'pending'
      ? 'waiting'
      : deckStatus === 'changes_requested'
        ? 'changes'
        : 'active';
  const mergeStepStatus = merged
    ? 'done'
    : deckStatus === 'approved'
      ? 'active'
      : 'upcoming';
  const calStepStatus = calStatus === 'approved'
    ? 'done'
    : calStatus === 'pending'
      ? 'waiting'
      : calStatus === 'changes_requested'
        ? 'changes'
        : merged
          ? 'active'
          : 'upcoming';
  const readyForFinal = deckStatus === 'approved' && merged && calStatus === 'approved';
  return [
    { id: 'inputs', label: 'Inputs', shortLabel: 'Inputs', status: hasInputs || deckStatus ? 'done' : 'active' },
    { id: 'deck', label: 'Campaign deck', shortLabel: 'Deck', status: deckStepStatus },
    { id: 'merge', label: 'Merge to calendar', shortLabel: 'Merge', status: mergeStepStatus },
    { id: 'calendar', label: 'Calendar approval', shortLabel: 'Calendar', status: calStepStatus },
    { id: 'final', label: 'Final content', shortLabel: 'Final', status: finalStatus(readyForFinal) },
  ];
}

/**
 * Count items needing approval within a workflow track (Calendar, Deck, and Deliverables).
 * When external && !readOnly, counts only items assigned to uid.
 */
export function countWorkflowPendingApprovals(workflow, deliverables = [], { uid = null, external = false, readOnly = false } = {}) {
  const matchApprover = (approval) => {
    if (!approval || approval.status !== 'pending') return false;
    if (!external || readOnly) return true;
    return Boolean(uid && approval.approverUid === uid);
  };
  const calendarPending = matchApprover(workflow?.approvals?.calendar);
  const deckPending = matchApprover(workflow?.approvals?.deck);
  const activeItems = (deliverables || []).filter(d => !d.archived);
  const pendingDeliverables = activeItems.filter(d => {
    if (d.stage === 'awaiting_reference' || d.stage === 'reference_review') {
      return matchApprover(d.approvals?.reference);
    }
    if (d.stage === 'awaiting_final' || d.stage === 'final_review') {
      return matchApprover(d.approvals?.final);
    }
    return false;
  });

  const reasons = [];
  if (calendarPending) reasons.push('Content Calendar');
  if (deckPending) reasons.push(workflow?.workflowType === 'bau' ? 'BAU Deck' : 'Campaign Deck');
  if (pendingDeliverables.length > 0) {
    reasons.push(`${pendingDeliverables.length} asset${pendingDeliverables.length === 1 ? '' : 's'}`);
  }
  const total = (calendarPending ? 1 : 0) + (deckPending ? 1 : 0) + pendingDeliverables.length;
  return {
    total,
    calendarPending,
    deckPending,
    deliverablePending: pendingDeliverables.length,
    pendingDeliverableIds: new Set(pendingDeliverables.map(d => d.id)),
    reasons,
  };
}

/**
 * Explicit formatted date AND time (e.g. "17 Dec 2026, 2:35 PM").
 * Never returns relative-only text or hides timestamps in tooltips.
 */
export function fmtDateTime(value, tz) {
  if (value === null || value === undefined || value === '') return '';
  const date = typeof value === 'number' ? new Date(value) : new Date(String(value));
  if (!Number.isFinite(date.getTime())) return '';
  try {
    const opts = {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    };
    if (tz) opts.timeZone = tz;
    return new Intl.DateTimeFormat('en-IN', opts).format(date);
  } catch {
    return date.toISOString().replace('T', ' ').slice(0, 16);
  }
}

export const TRACKER_ACTION_LABELS = {
  input_uploaded: 'Uploaded input file',
  input_linked: 'Added input link',
  deck_uploaded: 'Uploaded deck',
  deck_linked: 'Linked deck',
  deck_shared: 'Shared deck with client',
  deck_unshared: 'Unshared deck',
  deck_submitted: 'Submitted deck for approval',
  deck_approved: 'Approved deck',
  deck_approved_offline: 'Approved deck offline (email)',
  deck_changes_requested: 'Rejected / requested deck changes',
  calendar_shared: 'Shared content calendar with client',
  calendar_submitted: 'Submitted calendar for approval',
  calendar_approved: 'Approved content calendar',
  calendar_changes_requested: 'Rejected / requested calendar changes',
  merged_into_calendar: 'Merged campaign into calendar',
  influencer_plan_uploaded: 'Uploaded influencer plan',
  influencer_plan_linked: 'Linked influencer plan',
  influencer_plan_shared: 'Shared influencer plan with client',
  influencer_plan_unshared: 'Unshared influencer plan',
  calendar_imported: 'Imported calendar from spreadsheet',
  asset_uploaded: 'Uploaded asset',
  asset_linked: 'Linked asset',
  shared_with_client: 'Shared post with client',
  unshared_from_client: 'Unshared post from client',
  approval_requested: 'Requested client approval',
  approved: 'Approved',
  changes_requested: 'Rejected / requested changes',
  reference_submitted: 'Submitted reference for approval',
  final_submitted: 'Submitted final for approval',
  reference_approved: 'Approved reference',
  final_approved: 'Approved final content',
  reference_changes_requested: 'Rejected / requested reference changes',
  final_changes_requested: 'Rejected / requested final changes',
  approved_with_minor_changes: 'Approved with minor changes',
  rework_requested: 'Rejected / requested rework',
  scheduled: 'Marked scheduled',
  unscheduled: 'Removed scheduled status',
  archived: 'Archived',
  restored: 'Restored',
};

export function formatTrackerAction(action) {
  if (!action) return 'Updated';
  if (TRACKER_ACTION_LABELS[action]) return TRACKER_ACTION_LABELS[action];
  return String(action).replace(/_/g, ' ').replace(/^\w/, c => c.toUpperCase());
}

// ---- Office + Media Upload Validation ----
export const MAX_OFFICE_BYTES = 25 * 1024 * 1024;
export const MAX_CSV_BYTES = 10 * 1024 * 1024;
export const MAX_PDF_BYTES = 20 * 1024 * 1024;
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 100 * 1024 * 1024;

export const WORKFLOW_FILE_ACCEPT = [
  '.xlsx', '.xls', '.csv', '.docx', '.doc', '.pptx', '.ppt',
  '.pdf', '.png', '.jpg', '.jpeg', '.mp4', '.webm',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'text/csv',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.ms-powerpoint',
  'application/pdf',
  'image/png', 'image/jpeg', 'video/mp4', 'video/webm',
].join(',');

export const CALENDAR_IMPORT_ACCEPT = '.xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export function validateWorkflowFile(file) {
  if (!file) return { ok: false, error: 'Choose a file to upload.' };
  const name = String(file.name || '').toLowerCase();
  const mime = String(file.type || '').toLowerCase();
  let mediaKind = null;
  let maxBytes = MAX_OFFICE_BYTES;

  if (name.endsWith('.xlsx') || name.endsWith('.xls')) {
    mediaKind = 'spreadsheet'; maxBytes = MAX_OFFICE_BYTES;
  } else if (name.endsWith('.csv') || mime === 'text/csv') {
    mediaKind = 'spreadsheet'; maxBytes = MAX_CSV_BYTES;
  } else if (name.endsWith('.docx') || name.endsWith('.doc')) {
    mediaKind = 'document'; maxBytes = MAX_OFFICE_BYTES;
  } else if (name.endsWith('.pptx') || name.endsWith('.ppt')) {
    mediaKind = 'presentation'; maxBytes = MAX_OFFICE_BYTES;
  } else if (name.endsWith('.pdf') || mime === 'application/pdf') {
    mediaKind = 'pdf'; maxBytes = MAX_PDF_BYTES;
  } else if (name.endsWith('.png') || name.endsWith('.jpg') || name.endsWith('.jpeg') || mime === 'image/png' || mime === 'image/jpeg') {
    mediaKind = 'image'; maxBytes = MAX_IMAGE_BYTES;
  } else if (name.endsWith('.mp4') || name.endsWith('.webm') || mime === 'video/mp4' || mime === 'video/webm') {
    mediaKind = 'video'; maxBytes = MAX_VIDEO_BYTES;
  } else {
    return {
      ok: false,
      error: 'Unsupported format. Upload Excel (.xlsx/.xls/.csv), Word (.docx/.doc), PowerPoint (.pptx/.ppt), PDF, PNG, JPG, MP4, or WebM.',
    };
  }

  if (file.size === 0) return { ok: false, error: 'The selected file is empty.' };
  if (file.size > maxBytes) {
    return { ok: false, error: `File exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB limit.` };
  }
  return { ok: true, mediaKind, maxBytes };
}

export function validateSpreadsheetImportFile(file) {
  if (!file) return { ok: false, error: 'Choose an Excel (.xlsx) or CSV (.csv) spreadsheet.' };
  const name = String(file.name || '').toLowerCase();
  if (!name.endsWith('.xlsx') && !name.endsWith('.csv')) {
    return { ok: false, error: 'Calendar import supports .xlsx and .csv spreadsheets.' };
  }
  if (file.size === 0) return { ok: false, error: 'The selected spreadsheet is empty.' };
  if (file.size > MAX_CSV_BYTES) {
    return { ok: false, error: 'Spreadsheet exceeds the 10 MB import size limit.' };
  }
  return { ok: true, formatKey: name.endsWith('.xlsx') ? 'xlsx' : 'csv' };
}

export function isDeliverablePendingApproval(item) {
  return Boolean(
    item && !item.archived && (
      item.stage === 'awaiting_reference' ||
      item.stage === 'reference_review' ||
      item.stage === 'awaiting_final' ||
      item.stage === 'final_review'
    )
  );
}

// ---- Filename Auto-Mapping (Excel -> Uploaded Assets) ----
export function normalizeAssetFileKey(name) {
  const base = String(name || '').trim().split(/[\\/]/).pop() || '';
  const exact = base.toLowerCase();
  const stem = exact.replace(/\.[^.]+$/, '');
  return { exact, stem };
}

export function matchAssetFileName(uploadedName, expectedNames) {
  if (!uploadedName || !Array.isArray(expectedNames) || !expectedNames.length) return false;
  const up = normalizeAssetFileKey(uploadedName);
  if (!up.exact) return false;
  for (const raw of expectedNames) {
    const exp = normalizeAssetFileKey(raw);
    if (!exp.exact) continue;
    if (up.exact === exp.exact) return true;
    if (up.stem && exp.stem && up.stem === exp.stem) return true;
  }
  return false;
}

export function autoMatchFilesToDeliverables(files, deliverables) {
  const list = Array.from(files || []);
  const items = (deliverables || []).filter(d => !d.archived);
  return list.map((file, idx) => {
    const byExpected = items.find(d => matchAssetFileName(file.name, d.expectedAssetFileNames));
    const byTitle = !byExpected
      ? items.find(d => {
          const stem = normalizeAssetFileKey(file.name).stem.replace(/[_-]+/g, ' ').trim();
          const title = String(d.title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
          return stem.length >= 4 && title && (title === stem || title.includes(stem) || stem.includes(title));
        })
      : null;
    const match = byExpected || byTitle || null;
    return {
      key: `${file.name}-${file.size}-${idx}`,
      file,
      deliverableId: match ? match.id : '',
      matchReason: byExpected ? 'excel_filename' : byTitle ? 'title_match' : 'unmatched',
    };
  });
}

// ---- Social Auto-Publishing Readiness Metadata (Phase 2) ----
export const PUBLISHING_STATUS_META = {
  draft: { label: 'Draft', cls: 'bg-slate-100 text-slate-600 border-slate-200' },
  ready_to_publish: { label: 'Ready to Publish', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  scheduled: { label: 'Scheduled', cls: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  published: { label: 'Published', cls: 'bg-emerald-100 text-emerald-800 border-emerald-300' },
  failed: { label: 'Publish Failed', cls: 'bg-red-50 text-red-700 border-red-200' },
};

export const BAU_CALENDAR_SCHEMA_GUIDE = [
  { col: 'Title', req: true, example: 'Diwali Launch Hero Post', notes: 'Post / deliverable title' },
  { col: 'Content Type', req: true, example: 'Post', notes: 'Post, Reel, Story, Carousel, Video, Banner, Static, Ad' },
  { col: 'Platforms', req: false, example: 'Instagram, Facebook', notes: 'Comma-separated channels (Instagram, Facebook, X, LinkedIn, YouTube, etc.)' },
  { col: 'Planned Date', req: false, example: '2026-11-01', notes: 'YYYY-MM-DD publish date' },
  { col: 'Planned Time', req: false, example: '10:00', notes: 'HH:MM 24-hour time' },
  { col: 'Asset File Name(s)', req: false, example: 'diwali_01.png, diwali_02.png', notes: 'Auto-matches files uploaded in Bulk Asset Upload' },
  { col: 'Asset / Reference Link', req: false, example: 'https://drive.google.com/...', notes: 'Clickable external Drive / Figma / Canva link' },
  { col: 'Caption', req: false, example: 'Celebrate the festive season!', notes: 'Social post copy (used in preview & future auto-publish)' },
  { col: 'Hashtags', req: false, example: '#Diwali2026, #Brand', notes: 'Comma-separated hashtags' },
  { col: 'First Comment', req: false, example: 'Link in bio!', notes: 'Saved for Phase 2 social auto-publishing' },
  { col: 'Account Handle', req: false, example: '@brandhandle', notes: 'Target social handle for preview & Phase 2 auto-publish' },
  { col: 'Destination URL', req: false, example: 'https://example.com/offer', notes: 'Optional HTTPS landing page link' },
];

/** True when a deliverable has an attached asset (file/link) or an asset idea (caption, concept, or brief). */
export function hasAssetOrIdea(item) {
  if (!item || typeof item !== 'object') return false;
  const assets = Array.isArray(item.assets) ? item.assets : Object.values(item.assets || {});
  if (assets.length > 0) return true;
  if (String(item.assetLink || '').trim()) return true;
  if (String(item.caption || '').trim()) return true;
  if (String(item.description || '').trim()) return true;
  if (String(item.brief || '').trim()) return true;
  return false;
}

/**
 * BAU calendar readiness check before sending/sharing with the client:
 * requires an attached calendar (>= 1 active post) AND at least 1 post with an attached asset or asset idea.
 */
export function bauCalendarReadiness(deliverables = []) {
  const active = (deliverables || []).filter(d => d && !d.archived);
  const withAssetOrIdea = active.filter(hasAssetOrIdea);
  if (active.length === 0) {
    return {
      ready: false,
      postCount: 0,
      readyPostCount: 0,
      reason: 'Attach a content calendar (import Excel or add at least one post) with an asset or asset idea before sending to the client.',
    };
  }
  if (withAssetOrIdea.length === 0) {
    return {
      ready: false,
      postCount: active.length,
      readyPostCount: 0,
      reason: 'Attach at least one asset (file/link) or asset idea (caption/brief) to a calendar post before sending to the client.',
    };
  }
  return {
    ready: true,
    postCount: active.length,
    readyPostCount: withAssetOrIdea.length,
    reason: '',
  };
}
