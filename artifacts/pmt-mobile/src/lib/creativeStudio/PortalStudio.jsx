// External client creative section: shared items, assigned decisions and client chat only.
// Server projects external data. Duplicated in pmt-mobile; keep in sync.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, CalendarDays, LayoutList, ExternalLink, CheckCircle2, MessageSquare, Palette, RefreshCw, Minimize2, Maximize2, Eye, EyeOff, AlertCircle, X } from 'lucide-react';
import { createStudioApi, peekStudioLink, writeStudioLink, isHttps, fmtInstant, tzShort, relativeDay, ASSET_KINDS, fmtStamp, utcToLocal, monthKey, formatBytes } from './core.js';
import StudioCalendar from './StudioCalendar.jsx';
import StudioCreativePreview from './StudioCreativePreview.jsx';
import StudioReviewPanel from './StudioReviewPanel.jsx';
import StudioFeedbackList from './StudioFeedbackList.jsx';
import { CTA_LABELS } from './previewSpecs.js';
import { isStudioLayout } from './calendar.js';

const LAYOUT_KEY = 'flowpro_portal_studio_layout';
const viewerTz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata'; } catch { return 'Asia/Kolkata'; } };
export const portalTodayKey = (now = Date.now(), tz = viewerTz()) => utcToLocal(new Date(now).toISOString(), tz).date;
const shiftMonth = (m, d) => { const [y, mo] = m.split('-').map(Number); const t = new Date(Date.UTC(y, mo - 1 + d, 1)); return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}`; };
const monthTitle = (m) => { const [y, mo] = m.split('-').map(Number); return new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, mo - 1, 1))); };
import { inputCls, btnPrimary, btnGhost, btnAccent, StageBadge, StageStepper, ErrorBanner, SkeletonList, EmptyState, ThreadPanel, Field } from './StudioUI.jsx';

export function pendingActionPhase(item, uid, readOnly = false) {
  return ['reference', 'final'].find(
    p => item?.approvals?.[p]?.status === 'pending' && (readOnly || item.approvals[p].approverUid === uid) && item.stage === `awaiting_${p}`
  ) || null;
}

// injectedApi: dev-only demo dependency (never selectable from a URL in production).
/** Read-only staff preview adapter: server-projected list only; no actions or posts. */
export const studioPreviewApi = (api, clients) => ({
  bootstrap: async () => ({ clients }),
  list: (clientId) => api.previewList(clientId),
  messages: (clientId, id, thread) => api.messages(clientId, id, thread),
  fetchDeliverableAssetBlob: (clientId, id, assetId, opts) => api.fetchDeliverableAssetBlob(clientId, id, assetId, opts),
});

// readOnly: staff preview. Same rendering as the client; approvals/replies are suppressed.
export default function PortalStudio({ auth, apiBase, onRevoked, api: injectedApi, readOnly = false }) {
  const realApi = useMemo(() => (injectedApi ? null : createStudioApi({ base: apiBase, getToken: async () => (auth.currentUser ? auth.currentUser.getIdToken() : null) })), [auth, apiBase, injectedApi]);
  const api = injectedApi || realApi;
  const [items, setItems] = useState(null);
  const [clients, setClients] = useState([]);
  const [error, setError] = useState('');
  const [openId, setOpenIdRaw] = useState(() => peekStudioLink()?.item || null);
  const [previewMinimised, setPreviewMinimised] = useState(false);
  const [actionFilter, setActionFilter] = useState('all'); // 'all' | 'action'
  const setOpenId = useCallback((id) => {
    setOpenIdRaw(id);
    if (id) setPreviewMinimised(false);
  }, []);
  useEffect(() => {
    if (!items) return;
    const it = items.find(i => i.id === openId);
    writeStudioLink(openId ? { item: openId, client: it?.clientId || peekStudioLink()?.client } : null);
  }, [openId, items]);
  const [layout, setLayoutRaw] = useState(() => { try { const v = sessionStorage.getItem(LAYOUT_KEY); return isStudioLayout(v) ? v : 'list'; } catch { return 'list'; } });
  const setLayout = (v) => { setLayoutRaw(v); try { sessionStorage.setItem(LAYOUT_KEY, v); } catch { /* ignore */ } };
  const [month, setMonth] = useState(() => portalTodayKey().slice(0, 7));
  const seq = useRef(0);
  const uid = readOnly ? null : auth.currentUser?.uid;

  const load = useCallback(async () => {
    const s = ++seq.current;
    try {
      const b = await api.bootstrap();
      const cl = b.clients || [];
      const lists = await Promise.all(cl.map(c => api.list(c.id).then(d => d.deliverables || [])));
      if (s !== seq.current) return;
      setClients(cl); setItems(lists.flat()); setError('');
    } catch (e) {
      if (s !== seq.current) return;
      setItems(null); setError(e.message);
      if (e.status === 401 || e.status === 403) onRevoked?.();
    }
  }, [api, onRevoked]);
  useEffect(() => {
    load();
    const t = setInterval(load, 30000);
    return () => { seq.current += 1; clearInterval(t); };
  }, [load]);

  const phaseFor = useCallback((i) => pendingActionPhase(i, uid, readOnly), [uid, readOnly]);
  const mine = useCallback((i) => Boolean(phaseFor(i)), [phaseFor]);
  const open = items?.find(i => i.id === openId);
  const name = (id) => clients.find(c => c.id === id)?.name || '';

  if (error) return <ErrorBanner message={error} onRetry={load} />;
  if (!items) return <SkeletonList rows={3} />;

  const waiting = items.filter(mine);
  const linkMissing = openId && !open;
  const rest = items.filter(i => !mine(i));
  const showSplitDetail = Boolean(open && !previewMinimised);
  const openPhase = open ? phaseFor(open) : null;

  return (
    <div className="cs-root space-y-4 text-left text-slate-900">
      {readOnly && <PreviewNotice />}
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-[10px] font-black uppercase tracking-[0.2em] text-indigo-600">Creative</p>
          <h2 className="cs-display text-3xl leading-none mt-1">Shared content</h2>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {items.length > 0 && (
            <div className="flex p-0.5 rounded-lg bg-slate-100" role="tablist" aria-label="Filter by action needed">
              <button
                type="button"
                role="tab"
                aria-selected={actionFilter === 'all'}
                data-testid="button-portal-filter-all"
                onClick={() => setActionFilter('all')}
                className={`px-2.5 py-1 rounded-md text-xs font-bold ${actionFilter === 'all' ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
              >
                All ({items.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={actionFilter === 'action'}
                data-testid="button-portal-filter-action"
                onClick={() => setActionFilter('action')}
                className={`px-2.5 py-1 rounded-md text-xs font-bold inline-flex items-center gap-1 ${actionFilter === 'action' ? 'bg-white text-amber-800 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
              >
                <AlertCircle size={12} className={waiting.length > 0 ? 'text-amber-600' : 'text-slate-400'} />
                Needs action ({waiting.length})
              </button>
            </div>
          )}
          <button data-testid="button-portal-studio-refresh" onClick={load} className={btnGhost}><RefreshCw size={13} /> Refresh</button>
        </div>
      </div>

      {/* Minimised preview bar — lets client pick another asset or restore the preview */}
      {open && previewMinimised && (
        <div data-testid="bar-portal-preview-minimised" className="rounded-2xl border border-indigo-200 bg-indigo-50 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <EyeOff size={14} className="text-indigo-600 shrink-0" />
            <span className="text-xs font-bold text-slate-800 truncate">Preview minimised: {open.title}</span>
            {openPhase && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 border border-amber-200 text-[10px] font-bold text-amber-800 whitespace-nowrap">
                <AlertCircle size={10} /> Action needed
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button data-testid="button-portal-restore-preview" onClick={() => setPreviewMinimised(false)} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-[11px] font-bold hover:bg-indigo-700">
              <Maximize2 size={11} /> Restore preview
            </button>
            <button data-testid="button-portal-close-minimised" onClick={() => { setOpenId(null); setPreviewMinimised(false); }} className="p-1 rounded-lg hover:bg-indigo-100 text-slate-600" aria-label="Close preview">
              <X size={14} />
            </button>
          </div>
        </div>
      )}

      {linkMissing && <ErrorBanner message="That item is not shared with you or is no longer available." onRetry={() => setOpenId(null)} />}
      {items.length === 0 ? (
        <EmptyState icon={<Palette size={20} />} title="Nothing shared yet" body="Your agency will share creative content here when it is ready for review." />
      ) : (
        <div className={showSplitDetail ? '@4xl:grid @4xl:grid-cols-[minmax(320px,40%)_minmax(0,60%)] gap-4 items-start' : ''}>
          <div className={showSplitDetail ? 'hidden @4xl:block space-y-5' : 'space-y-5'}>
            <section>
              <div className="flex items-center gap-2 mb-2">
                <h3 className="cs-display text-xl">{readOnly ? 'Waiting on a client decision' : 'Waiting on your decision'} <span className="text-sm text-slate-400">({waiting.length})</span></h3>
                {waiting.length > 0 && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 border border-amber-200 text-[10px] font-bold uppercase tracking-wide text-amber-800">
                    <AlertCircle size={10} /> Action needed
                  </span>
                )}
              </div>
              {waiting.length === 0 ? (
                <p className="text-xs text-slate-400">{readOnly ? 'No client approvals pending.' : 'No approvals assigned to you right now.'}</p>
              ) : (
                <List list={waiting} name={name} phaseFor={phaseFor} selectedId={openId} onOpen={setOpenId} accent compact={showSplitDetail} />
              )}
            </section>
            {actionFilter === 'all' && (
              <section aria-label="All shared content">
                <div className="flex flex-wrap items-center gap-2 mb-3">
                  <h3 className="cs-display text-xl mr-auto">All shared</h3>
                  <div className="flex p-0.5 rounded-lg bg-slate-100" role="tablist" aria-label="Shared content layout">
                    {[['list', 'List', LayoutList], ['calendar', 'Calendar', CalendarDays]].map(([id, label, Icon]) => (
                      <button key={id} type="button" role="tab" aria-selected={layout === id} data-testid={`button-portal-layout-${id}`} onClick={() => setLayout(id)}
                        className={`px-2.5 py-1 rounded-md text-xs font-bold flex items-center gap-1 ${layout === id ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>
                        <Icon size={12} /> {label}
                      </button>
                    ))}
                  </div>
                </div>
                {layout === 'calendar' ? (
                  <>
                    <div className="flex flex-wrap items-center gap-2 mb-3">
                      <button data-testid="button-portal-month-prev" onClick={() => setMonth(m => shiftMonth(m, -1))} className="p-1.5 rounded-lg hover:bg-slate-100" aria-label="Previous month"><ChevronLeft size={16} /></button>
                      <h4 data-testid="text-portal-month" className="text-lg font-bold">{monthTitle(month)}</h4>
                      <button data-testid="button-portal-month-next" onClick={() => setMonth(m => shiftMonth(m, 1))} className="p-1.5 rounded-lg hover:bg-slate-100" aria-label="Next month"><ChevronRight size={16} /></button>
                      <span data-testid="text-portal-month-count" className="text-xs text-slate-400">{items.filter(i => i.plannedAt && monthKey(i.plannedAt, i.timezone) === month).length} this month</span>
                      <button data-testid="button-portal-month-today" onClick={() => setMonth(portalTodayKey().slice(0, 7))} className="text-xs font-semibold text-indigo-600 hover:underline">Today</button>
                    </div>
                    <StudioCalendar items={items} month={month} todayKey={portalTodayKey()} selectedId={openId} onOpen={setOpenId} clientName={name} />
                  </>
                ) : rest.length === 0 ? <p className="text-xs text-slate-400">Everything shared is waiting on your decision above.</p> : <List list={rest} name={name} phaseFor={phaseFor} selectedId={openId} onOpen={setOpenId} compact={showSplitDetail} />}
              </section>
            )}
          </div>

          {showSplitDetail && (
            <div className="@4xl:sticky @4xl:top-3">
              <PortalDetail
                key={open.id}
                item={open}
                api={api}
                uid={uid}
                readOnly={readOnly}
                clientName={name(open.clientId)}
                onBack={() => { setOpenId(null); setPreviewMinimised(false); }}
                onMinimise={() => setPreviewMinimised(true)}
                onChange={(d) => setItems(l => l.map(i => (i.id === d.id ? d : i)))}
                onReload={load}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function List({ list, name, phaseFor, selectedId, onOpen, accent, compact = false }) {
  return (
    <div className={`grid gap-2 ${compact ? 'grid-cols-1' : '@xl:grid-cols-2'}`}>
      {list.map(i => {
        const pending = phaseFor?.(i);
        const isSelected = selectedId === i.id;
        return (
          <div
            key={i.id}
            role="button"
            tabIndex={0}
            data-testid={`card-portal-deliverable-${i.id}`}
            onClick={() => onOpen(i.id)}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(i.id); } }}
            className={`text-left cursor-pointer rounded-2xl border p-3 transition-all hover:-translate-y-px ${
              isSelected
                ? 'border-indigo-600 bg-indigo-50 ring-1 ring-indigo-200'
                : accent || pending
                  ? 'border-amber-300 bg-white hover:border-indigo-400'
                  : 'border-slate-200 bg-white/80 hover:border-slate-300'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-[10px] font-black uppercase tracking-wider text-slate-400 truncate">{name(i.clientId)} · {i.type}</p>
              {pending ? (
                <span data-testid={`badge-action-needed-${i.id}`} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 border border-amber-200 text-[10px] font-bold text-amber-800 whitespace-nowrap shrink-0">
                  <AlertCircle size={10} /> Action needed · {pending === 'reference' ? 'Ref' : 'Final'}
                </span>
              ) : (
                <span className="text-[10px] font-semibold text-slate-400 whitespace-nowrap shrink-0">
                  {i.plannedAt ? relativeDay(i.plannedAt, i.timezone) : 'Date TBC'}
                </span>
              )}
            </div>
            <p className="text-sm font-bold truncate mt-0.5">{i.title}</p>
            <div className="flex items-center justify-between mt-2 gap-2 flex-wrap">
              <StageStepper item={i} compact onSelectStage={() => onOpen(i.id)} />
              <span className="text-[11px] font-semibold text-indigo-600 inline-flex items-center gap-1">
                <Eye size={11} /> {isSelected ? 'Previewing' : 'Preview'}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function PreviewNotice() {
  return <p data-testid="notice-client-preview" role="note" className="text-[11px] font-semibold text-indigo-700 bg-indigo-50 border border-indigo-100 rounded-xl px-3 py-2">Staff preview. Read-only: this is what the client sees. Decisions and replies can only be made by the assigned client approver.</p>;
}

function PortalDetail({ item, api, uid, readOnly, clientName, onBack, onMinimise, onChange, onReload }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [previewCollapsed, setPreviewCollapsed] = useState(false);
  const [selectedAssetId, setSelectedAssetId] = useState(null);
  const [pendingAnnotation, setPendingAnnotation] = useState(null);
  const [draftPins, setDraftPins] = useState([]);
  const [seekRequest, setSeekRequest] = useState(null);
  const [activeSlideInfo, setActiveSlideInfo] = useState({ assetId: null, slideNumber: null, totalSlides: 1, isVideo: false });
  const decisionRef = useRef(null);
  const handleJumpToAnnotation = useCallback((target) => {
    setPreviewCollapsed(false);
    setSeekRequest({ ...target, seq: Date.now() });
  }, []);
  const phase = pendingActionPhase(item, uid, readOnly);
  const submitReview = async ({ decision, feedback, structuredReview, idempotencyKey }) => {
    if (readOnly) return;
    setBusy(true); setError('');
    try {
      const d = await api.action(item.clientId, item.id, {
        revision: item.revision,
        action: 'decide',
        phase,
        decision,
        ...(feedback ? { feedback } : {}),
        ...(structuredReview ? { structuredReview } : {}),
        ...(idempotencyKey ? { idempotencyKey } : {}),
      });
      onChange(d.deliverable);
      const label = decision === 'approved'
        ? 'Approved. Thank you.'
        : decision === 'approved_with_minor_changes'
          ? 'Approved with minor changes noted.'
          : decision === 'rework_requested'
            ? 'Creative rework request sent.'
            : 'Structured feedback sent.';
      setDone(`${label}${d.emailError ? ' Your decision was saved; the team notification could not be queued.' : ''}`);
      return true;
    } catch (e) {
      setError(e.message);
      if (e.status === 409) onReload();
      return false;
    } finally { setBusy(false); }
  };
  const snapshot = phase ? item.approvals[phase].snapshot : null;
  // Submitted approval snapshots are immutable: missing fields in older snapshots stay empty
  // rather than falling back to newer internal draft edits.
  const previewItem = useMemo(() => {
    if (!snapshot) {
      return {
        ...item,
        caption: item.caption ?? '',
        description: item.description ?? '',
        hashtags: Array.isArray(item.hashtags) ? item.hashtags : [],
        placements: Array.isArray(item.placements) ? item.placements : [],
        assets: Array.isArray(item.assets) ? item.assets : [],
      };
    }
    return {
      ...item,
      caption: snapshot.caption ?? '',
      description: snapshot.description ?? '',
      hashtags: Array.isArray(snapshot.hashtags) ? snapshot.hashtags : [],
      platforms: Array.isArray(snapshot.platforms) ? snapshot.platforms : (item.platforms || []),
      placements: Array.isArray(snapshot.placements) ? snapshot.placements : [],
      previewSpecId: snapshot.previewSpecId ?? null,
      profileHandle: snapshot.profileHandle ?? null,
      profileName: snapshot.profileName ?? null,
      adHeadline: snapshot.adHeadline ?? null,
      adCta: snapshot.adCta ?? null,
      destinationUrl: snapshot.destinationUrl ?? null,
      displayUrl: snapshot.displayUrl ?? null,
      assets: Array.isArray(snapshot.assets) ? snapshot.assets : [],
    };
  }, [item, snapshot]);
  const handleSelectAsset = (assetId) => {
    setSelectedAssetId(assetId);
    setPreviewCollapsed(false);
  };
  return (
    <div className="cs-root space-y-4 text-left text-slate-900">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button data-testid="button-portal-studio-back" onClick={onBack} className={btnGhost}><ChevronLeft size={14} /> Shared content</button>
        {onMinimise && (
          <button data-testid="button-portal-minimise-preview" onClick={onMinimise} className={btnGhost}>
            <Minimize2 size={13} /> Minimise preview
          </button>
        )}
      </div>
      <div className="rounded-3xl border border-slate-200 bg-white p-4 @xl:p-5 space-y-4">
        <div className="space-y-2">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[10px] font-black uppercase tracking-[0.16em] text-slate-400">{clientName} · {item.type} · revision {item.revision}</p>
              <h2 data-testid="text-portal-deliverable-title" className="cs-display text-2xl leading-tight break-words">{item.title}</h2>
            </div>
            {phase && (
              <button
                type="button"
                data-testid="button-portal-jump-decision"
                onClick={() => decisionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-100 border border-amber-200 text-[11px] font-bold text-amber-800 hover:bg-amber-200 transition-colors shrink-0"
              >
                <AlertCircle size={12} /> Action needed: {phase === 'reference' ? 'Reference' : 'Final'} approval
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-2 items-center">
            <StageBadge stage={item.stage} />
            <span className="text-xs text-slate-500">{item.plannedAt ? `${fmtInstant(item.plannedAt, item.timezone, { weekday: 'short' })} ${tzShort(item.timezone)}` : 'Posting date to be confirmed'}</span>
            <span className="text-xs text-slate-500">{(previewItem.platforms || []).join(', ')}</span>
          </div>
          <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2">
            <StageStepper item={item} testid="stage-stepper-portal-detail" />
          </div>
        </div>

        {/* Minimisable asset preview */}
        <div className="rounded-2xl border border-slate-200 bg-slate-50 overflow-hidden">
          <div className="flex items-center justify-between gap-2 px-3 py-2 bg-white border-b border-slate-200">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
              <Eye size={12} className="text-indigo-600" /> Creative preview
            </span>
            <button
              type="button"
              data-testid="button-portal-toggle-asset-preview"
              onClick={() => setPreviewCollapsed(v => !v)}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 bg-white text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
            >
              {previewCollapsed ? <><Maximize2 size={11} /> Show preview</> : <><Minimize2 size={11} /> Minimise</>}
            </button>
          </div>
          {previewCollapsed ? (
            <p data-testid="status-portal-preview-collapsed" className="px-3 py-2.5 text-xs text-slate-500">
              Preview minimised. Select any asset below or click <span className="font-semibold text-indigo-700">Show preview</span> to view it.
            </p>
          ) : (
            <div className="p-2">
              <StudioCreativePreview
                item={previewItem}
                api={api}
                clientName={clientName}
                isClientView={true}
                isSubmittedSnapshot={Boolean(snapshot)}
                snapshotPhase={phase || null}
                selectedAssetId={selectedAssetId}
                canAnnotate={Boolean(phase && !readOnly)}
                draftPins={draftPins}
                onAddAnnotation={(ann) => {
                  setPendingAnnotation(ann);
                  decisionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                }}
                seekRequest={seekRequest}
                onActiveAssetChange={setActiveSlideInfo}
              />
            </div>
          )}
        </div>

        <div><p className="text-[10px] font-black uppercase tracking-[0.14em] text-slate-400 mb-1">Caption</p><p className="text-sm whitespace-pre-wrap break-words">{previewItem.caption || 'No caption.'}</p></div>
        {previewItem.description && (
          <div><p className="text-[10px] font-black uppercase tracking-[0.14em] text-slate-400 mb-1">Description</p><p className="text-sm text-slate-700 whitespace-pre-wrap break-words">{previewItem.description}</p></div>
        )}
        {(previewItem.adHeadline || previewItem.adCta || previewItem.displayUrl) && (
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-1 text-xs">
            <p className="text-[10px] font-black uppercase tracking-[0.14em] text-slate-400">Ad &amp; CTA details</p>
            {previewItem.adHeadline && <p><span className="font-semibold text-slate-500">Headline:</span> {previewItem.adHeadline}</p>}
            {previewItem.adCta && <p><span className="font-semibold text-slate-500">CTA:</span> {CTA_LABELS[previewItem.adCta] || previewItem.adCta}</p>}
            {previewItem.displayUrl && <p><span className="font-semibold text-slate-500">Display URL:</span> {previewItem.displayUrl}</p>}
          </div>
        )}
        {previewItem.hashtags?.length > 0 && (
          <div>
            <p className="text-[10px] font-black uppercase tracking-[0.14em] text-slate-400 mb-1">Hashtags ({previewItem.hashtags.length})</p>
            <div className="flex flex-wrap gap-1">
              {previewItem.hashtags.map((tag, idx) => (
                <span key={idx} className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 text-[11px] font-semibold">{tag}</span>
              ))}
            </div>
          </div>
        )}
        <div>
          <p className="text-[10px] font-black uppercase tracking-[0.14em] text-slate-400 mb-1">{snapshot ? 'Submitted assets (click to preview)' : 'Assets (click to preview)'}</p>
          <ul className="space-y-1.5">
            {previewItem.assets.map((a, idx) => {
              const isActive = selectedAssetId && a.id === selectedAssetId;
              return (
                <li key={a.id || idx} className={`flex items-center gap-2 rounded-xl border px-3 py-2 transition-colors ${isActive ? 'border-indigo-500 bg-indigo-50' : 'border-slate-200 bg-white'}`}>
                  <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">{ASSET_KINDS.find(k => k.id === a.kind)?.label || a.kind}</span>
                  {typeof a.slideOrder === 'number' && <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700">#{a.slideOrder}</span>}
                  <button
                    type="button"
                    data-testid={`button-portal-select-asset-${a.id || idx}`}
                    onClick={() => handleSelectAsset(a.id)}
                    className="text-sm font-semibold flex-1 truncate text-left hover:text-indigo-700"
                  >
                    {a.label}
                  </button>
                  {a.source === 'upload' && a.sizeBytes && <span className="text-[10px] text-slate-400">{formatBytes(a.sizeBytes)}</span>}
                  <button
                    type="button"
                    onClick={() => handleSelectAsset(a.id)}
                    className={`text-[11px] font-bold inline-flex items-center gap-1 px-2 py-0.5 rounded-lg ${isActive ? 'bg-indigo-600 text-white' : 'bg-indigo-50 text-indigo-700 hover:bg-indigo-100'}`}
                  >
                    <Eye size={11} /> {isActive ? 'Viewing' : 'Preview'}
                  </button>
                  {isHttps(a.url) && <a data-testid={`link-portal-asset-${a.id || idx}`} href={a.url} target="_blank" rel="noopener noreferrer" className="text-xs font-bold inline-flex items-center gap-1 underline">Open <ExternalLink size={11} /></a>}
                </li>
              );
            })}
            {!previewItem.assets.length && <li className="text-xs text-slate-400">No assets shared.</li>}
          </ul>
          <p className="text-[11px] text-slate-400 mt-1">Uploaded creatives stream securely from private storage; external link access depends on the linked file's permissions.</p>
        </div>

        <div ref={decisionRef}>
        {phase && readOnly ? (
          <div data-testid="panel-portal-decision-preview" className="rounded-2xl bg-slate-50 border border-slate-200 p-4 space-y-1">
            <p className="cs-display text-xl">{phase === 'reference' ? 'Reference approval' : 'Final post approval'}</p>
            <p className="text-xs text-slate-500">Requested {fmtStamp(item.approvals[phase].requestedAt)}. Awaiting the assigned client approver; structured review and approval controls are shown only to them.</p>
          </div>
        ) : phase ? (
          <StudioReviewPanel
            item={item}
            phase={phase}
            busy={busy}
            error={error}
            onSubmit={submitReview}
            pendingAnnotation={pendingAnnotation}
            onAnnotationConsumed={() => setPendingAnnotation(null)}
            onDraftPinsChange={setDraftPins}
            activeAssetId={activeSlideInfo.assetId}
            activeSlideNumber={activeSlideInfo.slideNumber}
            totalSlides={activeSlideInfo.totalSlides}
            onJumpToAnnotation={handleJumpToAnnotation}
          />
        ) : (
          <>
            {done && <p data-testid="status-portal-decision" className="text-sm font-bold text-emerald-700">{done}</p>}
            {error && <ErrorBanner message={error} />}
          </>
        )}
        </div>

        {/* Previous structured feedback & agency resolution notes */}
        <StudioFeedbackList item={item} api={api} canEdit={false} onJumpToAnnotation={handleJumpToAnnotation} />
      </div>
      <div>
        <p className="cs-display text-xl mb-2 flex items-center gap-2"><MessageSquare size={16} /> Conversation</p>
        <ThreadPanel api={api} clientId={item.clientId} itemId={item.id} thread="client" readOnly={readOnly} />
      </div>
    </div>
  );
}
