// External client creative section: shared items, assigned decisions and client chat only.
// Server projects external data. Duplicated in pmt-mobile; keep in sync.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, CalendarDays, LayoutList, ExternalLink, CheckCircle2, MessageSquare, Palette, RefreshCw, Minimize2, Maximize2, Eye, EyeOff, AlertCircle, X, Layers } from 'lucide-react';
import { createStudioApi, peekStudioLink, writeStudioLink, isHttps, fmtInstant, tzShort, relativeDay, ASSET_KINDS, fmtStamp, utcToLocal, monthKey, formatBytes, newKey } from './core.js';
import StudioCalendar from './StudioCalendar.jsx';
import StudioCreativePreview from './StudioCreativePreview.jsx';
import StudioReviewPanel from './StudioReviewPanel.jsx';
import StudioFeedbackList from './StudioFeedbackList.jsx';
import { CTA_LABELS } from './previewSpecs.js';
import { isStudioLayout } from './calendar.js';
import { StampMeta, TrackerTable } from './StudioTracker.jsx';
import {
  WorkflowColorDot, WorkflowTypeBadge, PendingApprovalBadge, WorkflowStepper, WorkflowDetailPanel,
} from './WorkflowComponents.jsx';
import { resolveWorkflowColor, countWorkflowPendingApprovals, fmtDateTime, formatFlightRange } from './workflows.js';
import CampaignsPlaceholderPanel from './CampaignsPlaceholderPanel.jsx';
import ClientSharedInputsSection from './ClientSharedInputsSection.jsx';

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
  workflows: (clientId) => (api.workflows ? api.workflows(clientId, { previewClient: true }) : Promise.resolve({ workflows: [] })),
  workflowTracker: (clientId, workflowId) => (api.workflowTracker ? api.workflowTracker(clientId, workflowId, { previewClient: true }) : Promise.resolve({ tracker: [] })),
  deliverableTracker: (clientId, id) => (api.deliverableTracker ? api.deliverableTracker(clientId, id) : Promise.resolve({ tracker: [] })),
  downloadWorkflowFile: (clientId, workflowId, section, fileId, fallbackName, opts) => api.downloadWorkflowFile(clientId, workflowId, section, fileId, fallbackName, opts),
  messages: (clientId, id, thread) => api.messages(clientId, id, thread),
  fetchDeliverableAssetBlob: (clientId, id, assetId, opts) => api.fetchDeliverableAssetBlob(clientId, id, assetId, opts),
});

// readOnly: staff preview. Same rendering as the client; approvals/replies are suppressed.
export default function PortalStudio({ auth, apiBase, onRevoked, api: injectedApi, readOnly = false, scopedClientId = null }) {
  const realApi = useMemo(() => (injectedApi ? null : createStudioApi({ base: apiBase, getToken: async () => (auth.currentUser ? auth.currentUser.getIdToken() : null) })), [auth, apiBase, injectedApi]);
  const api = injectedApi || realApi;
  const [items, setItems] = useState(null);
  const [workflows, setWorkflows] = useState([]);
  const [selectedWorkflowId, setSelectedWorkflowId] = useState(null);
  const [clients, setClients] = useState([]);
  const [feedbackTaxonomy, setFeedbackTaxonomy] = useState(null);
  const [error, setError] = useState('');
  const [openId, setOpenIdRaw] = useState(() => peekStudioLink()?.item || null);
  const [previewMinimised, setPreviewMinimised] = useState(false);
  const [actionFilter, setActionFilter] = useState('all'); // 'all' | 'action'
  const [portalWorkstream, setPortalWorkstream] = useState('bau'); // 'bau' | 'campaigns'
  const [bulkIds, setBulkIds] = useState(() => new Set());
  const [bulkNote, setBulkNote] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkStatus, setBulkStatus] = useState('');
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
      const rawCl = b.clients || [];
      const cl = scopedClientId ? rawCl.filter(c => String(c.id) === String(scopedClientId)) : rawCl;
      const [lists, wfResults] = await Promise.all([
        Promise.all(cl.map(c => api.list(c.id).then(d => d.deliverables || []))),
        Promise.allSettled(cl.map(c => (api.workflows ? api.workflows(c.id).then(d => d.workflows || []) : Promise.resolve([])))),
      ]);
      if (s !== seq.current) return;
      const flatWfs = wfResults
        .filter(r => r.status === 'fulfilled')
        .flatMap(r => r.value)
        .filter(w => !w.archived);
      setClients(cl);
      setFeedbackTaxonomy(b.feedbackTaxonomy || null);
      setItems(lists.flat());
      setWorkflows(flatWfs);
      setError('');
    } catch (e) {
      if (s !== seq.current) return;
      setItems(null); setError(e.message);
      if (e.status === 401 || e.status === 403) onRevoked?.();
    }
  }, [api, onRevoked, scopedClientId]);
  useEffect(() => {
    load();
    const t = setInterval(load, 30000);
    return () => { seq.current += 1; clearInterval(t); };
  }, [load]);

  const phaseFor = useCallback((i) => pendingActionPhase(i, uid, readOnly), [uid, readOnly]);
  const mine = useCallback((i) => Boolean(phaseFor(i)), [phaseFor]);
  const open = items?.find(i => i.id === openId);
  const activeWorkflow = workflows.find(w => w.id === selectedWorkflowId) || null;
  const name = (id) => clients.find(c => c.id === id)?.name || '';
  const campaignColorFor = (clientId, campaignId) => {
    const wf = workflows.find(w => w.clientId === clientId && w.id === campaignId);
    return wf?.color ? resolveWorkflowColor(wf.color) : null;
  };
  const upsertWorkflow = (wf) => setWorkflows(prev => (prev.some(w => w.id === wf.id) ? prev.map(w => (w.id === wf.id ? wf : w)) : [...prev, wf]));

  if (error) return <ErrorBanner message={error} onRetry={load} />;
  if (!items) return <SkeletonList rows={3} />;

  const waiting = items.filter(mine);
  const linkMissing = openId && !open;
  const rest = items.filter(i => !mine(i));
  const showSplitDetail = Boolean(open && !previewMinimised);
  const openPhase = open ? phaseFor(open) : null;
  const taxonomyFor = (clientId) => feedbackTaxonomy
    ? { global: feedbackTaxonomy.global || null, client: feedbackTaxonomy.clients?.[clientId] || null }
    : null;

  const selectedPending = waiting.filter(w => bulkIds.has(w.id));
  const toggleBulkId = (id) => setBulkIds(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const handleBulkApprove = async () => {
    if (readOnly || !selectedPending.length || bulkBusy) return;
    setBulkBusy(true);
    setBulkStatus('');
    let okCount = 0;
    let failCount = 0;
    const updatedMap = new Map();
    for (const target of selectedPending) {
      const ph = phaseFor(target);
      if (!ph) continue;
      try {
        const res = await api.action(target.clientId, target.id, {
          revision: target.revision,
          action: 'decide',
          phase: ph,
          decision: 'approved',
          idempotencyKey: newKey(),
          ...(bulkNote.trim() ? { feedback: bulkNote.trim() } : {}),
          structuredReview: {
            reviewAction: 'approved',
            requiresReReview: false,
            comment: bulkNote.trim(),
            items: [],
            elementsToRetain: [],
          },
        });
        if (res?.deliverable) updatedMap.set(res.deliverable.id, res.deliverable);
        okCount += 1;
      } catch {
        failCount += 1;
      }
    }
    if (updatedMap.size > 0) {
      setItems(prev => (prev || []).map(i => updatedMap.get(i.id) || i));
    }
    setBulkIds(new Set());
    setBulkNote('');
    setBulkBusy(false);
    setBulkStatus(
      failCount > 0
        ? `Approved ${okCount} item${okCount === 1 ? '' : 's'}. ${failCount} could not be approved (please refresh and review individually).`
        : `Bulk approved ${okCount} deliverable${okCount === 1 ? '' : 's'}.`
    );
    if (failCount > 0) load();
  };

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

      {/* Workstream Split: BAU | Campaigns */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5" role="tablist" aria-label="Client portal workstreams">
        <button
          type="button"
          role="tab"
          aria-selected={portalWorkstream === 'bau'}
          data-testid="button-portal-workstream-bau"
          onClick={() => setPortalWorkstream('bau')}
          className={`text-left rounded-2xl border px-3.5 py-2.5 transition-all flex items-center justify-between gap-2 ${
            portalWorkstream === 'bau'
              ? 'border-indigo-600 bg-indigo-50/70 ring-1 ring-indigo-200'
              : 'border-slate-200 bg-white hover:bg-slate-50'
          }`}
        >
          <div>
            <p className="text-xs font-extrabold text-slate-900">BAU</p>
            <p className="text-[11px] text-slate-500">Content calendar, deck preview & final approvals</p>
          </div>
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-100 text-indigo-700 shrink-0">
            {items.length} shared
          </span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={portalWorkstream === 'campaigns'}
          data-testid="button-portal-workstream-campaigns"
          onClick={() => setPortalWorkstream('campaigns')}
          className={`text-left rounded-2xl border px-3.5 py-2.5 transition-all flex items-center justify-between gap-2 ${
            portalWorkstream === 'campaigns'
              ? 'border-indigo-600 bg-indigo-50/70 ring-1 ring-indigo-200'
              : 'border-slate-200 bg-white hover:bg-slate-50'
          }`}
        >
          <div>
            <p className="text-xs font-extrabold text-slate-900">Campaigns</p>
            <p className="text-[11px] text-slate-500">Campaign decks, brief uploads, merged calendar &amp; influencer plans</p>
          </div>
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-100 text-indigo-700 shrink-0">
            {workflows.filter(w => w.workflowType !== 'bau').length} campaign{workflows.filter(w => w.workflowType !== 'bau').length === 1 ? '' : 's'}
          </span>
        </button>
      </div>

      {portalWorkstream === 'campaigns' ? (
        <div data-testid="section-portal-campaigns" className="space-y-4">
          {workflows.filter(w => w.workflowType !== 'bau').length === 0 ? (
            <EmptyState
              icon={<Layers size={20} />}
              title="No active campaigns yet"
              body="When your Ethinos team creates a campaign, you will see campaign briefs, decks, merged calendars, and influencer plans here."
            />
          ) : (
            <section className="rounded-2xl border border-slate-200 bg-white p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
                  <Layers size={14} className="text-indigo-600 shrink-0" />
                  <span>Campaigns ({workflows.filter(w => w.workflowType !== 'bau').length})</span>
                </div>
                {activeWorkflow && activeWorkflow.workflowType !== 'bau' && (
                  <button
                    type="button"
                    onClick={() => setSelectedWorkflowId(null)}
                    className={`${btnGhost} !py-1 !px-2.5 text-[11px]`}
                  >
                    All campaigns
                  </button>
                )}
              </div>

              <ul className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white overflow-hidden" data-testid="list-portal-campaigns">
                {workflows.filter(w => w.workflowType !== 'bau').map(wf => {
                  const wfItems = (items || []).filter(i => i.clientId === wf.clientId && i.campaignId === wf.id);
                  const pending = countWorkflowPendingApprovals(wf, wfItems, { uid, external: true, readOnly });
                  const wfColor = resolveWorkflowColor(wf.color);
                  const isSelected = selectedWorkflowId === wf.id;
                  const infCount = (wf.influencerPlans || []).length;
                  return (
                    <li key={wf.id} style={{ borderLeftWidth: '4px', borderLeftColor: wfColor }}>
                      <button
                        type="button"
                        data-testid={`card-portal-campaign-${wf.id}`}
                        onClick={() => setSelectedWorkflowId(isSelected ? null : wf.id)}
                        className={`w-full text-left px-3.5 py-3 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                          isSelected
                            ? 'bg-indigo-50'
                            : pending.total > 0
                              ? 'bg-amber-50 hover:bg-amber-100/60'
                              : 'bg-white hover:bg-slate-50'
                        }`}
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <WorkflowColorDot color={wfColor} />
                            <WorkflowTypeBadge workflowType="campaign" />
                            <p className="text-sm font-bold text-slate-900 truncate">{wf.name}</p>
                            {(wf.startDate || wf.endDate) && (
                              <span className="text-[11px] font-semibold text-slate-500">{formatFlightRange(wf.startDate, wf.endDate)}</span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 flex-wrap pl-4 text-[10px] font-semibold text-slate-500">
                            <WorkflowStepper workflow={wf} deliverables={wfItems} compact />
                            <span>
                              {wfItems.length} post{wfItems.length === 1 ? '' : 's'}
                              {infCount > 0 ? ` · ${infCount} influencer plan${infCount === 1 ? '' : 's'}` : ''}
                            </span>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0 self-start sm:self-center">
                          <PendingApprovalBadge count={pending.total} label="Action" />
                          <ChevronRight size={14} className="text-slate-400" />
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>

              {activeWorkflow && activeWorkflow.workflowType !== 'bau' && (
                <div className="pt-2 space-y-3">
                  <ClientSharedInputsSection
                    api={api}
                    clientId={activeWorkflow.clientId}
                    clientName={name(activeWorkflow.clientId)}
                    workflow={activeWorkflow}
                    workflows={[activeWorkflow]}
                    canUpload={!readOnly}
                    isClientPortal={true}
                    readOnly={readOnly}
                    onWorkflowUpdated={upsertWorkflow}
                  />
                  <WorkflowDetailPanel
                    api={api}
                    boot={{ clients, approvers: [], configs: {} }}
                    workflow={activeWorkflow}
                    deliverables={(items || []).filter(i => i.clientId === activeWorkflow.clientId && i.campaignId === activeWorkflow.id)}
                    allWorkflows={workflows}
                    editable={false}
                    clientName={name(activeWorkflow.clientId)}
                    isClientView={true}
                    readOnly={readOnly}
                    uid={uid}
                    selectedDeliverableId={openId}
                    onWorkflowUpdated={upsertWorkflow}
                    onReloadDeliverables={load}
                    onOpenDeliverable={setOpenId}
                  />
                </div>
              )}
            </section>
          )}
        </div>
      ) : (
      <>
      {/* Client -> Campaign / BAU -> Assets Hierarchy Section */}
      {workflows.length > 0 && (
        <section data-testid="section-portal-workflow-hierarchy" aria-label="Campaign and BAU tracks" className="rounded-2xl border border-slate-200 bg-white p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700 flex-wrap">
              <Layers size={14} className="text-indigo-600 shrink-0" />
              <span>{clients.length === 1 ? clients[0].name : `Your brands (${clients.length})`}</span>
              <span className="text-slate-300">-&gt;</span>
              <span className={activeWorkflow ? 'text-indigo-700' : 'text-slate-500'}>
                {activeWorkflow ? `${activeWorkflow.workflowType === 'bau' ? 'BAU' : 'Campaign'}: ${activeWorkflow.name}` : 'BAU & Campaign tracks'}
              </span>
              {activeWorkflow && (
                <>
                  <span className="text-slate-300">-&gt;</span>
                  <span className="text-slate-600">Assets</span>
                </>
              )}
            </div>
            {activeWorkflow && (
              <button
                type="button"
                data-testid="button-portal-back-tracks"
                onClick={() => setSelectedWorkflowId(null)}
                className={`${btnGhost} !py-1 !px-2.5 text-[11px]`}
              >
                All tracks
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 @xl:grid-cols-2 @4xl:grid-cols-3 gap-2">
            {workflows.map(wf => {
              const wfItems = (items || []).filter(i => i.clientId === wf.clientId && i.campaignId === wf.id);
              const pending = countWorkflowPendingApprovals(wf, wfItems, { uid, external: true, readOnly });
              const wfColor = resolveWorkflowColor(wf.color);
              const isSelected = selectedWorkflowId === wf.id;
              return (
                <button
                  key={wf.id}
                  type="button"
                  data-testid={`card-portal-workflow-${wf.id}`}
                  onClick={() => setSelectedWorkflowId(isSelected ? null : wf.id)}
                  className={`text-left rounded-xl border p-2.5 transition-all space-y-2 ${
                    isSelected
                      ? 'border-indigo-600 bg-indigo-50 ring-1 ring-indigo-200'
                      : pending.total > 0
                        ? 'border-amber-300 bg-amber-50 hover:border-amber-400'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                  style={{ borderLeftWidth: '4px', borderLeftColor: wfColor }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <WorkflowColorDot color={wfColor} />
                        <WorkflowTypeBadge workflowType={wf.workflowType} />
                        {clients.length > 1 && <span className="text-[10px] font-semibold text-slate-500 truncate">{name(wf.clientId)}</span>}
                      </div>
                      <p className="text-sm font-bold text-slate-900 truncate mt-1">{wf.name}</p>
                      {(wf.startDate || wf.endDate) && (
                        <p className="text-[10px] font-semibold text-slate-500 mt-0.5">{formatFlightRange(wf.startDate, wf.endDate)}</p>
                      )}
                    </div>
                    <PendingApprovalBadge count={pending.total} label="Action" testid={`badge-portal-track-pending-${wf.id}`} />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <WorkflowStepper workflow={wf} deliverables={wfItems} compact />
                    <span className="text-[10px] font-semibold text-slate-500 shrink-0">{wfItems.length} asset{wfItems.length === 1 ? '' : 's'}</span>
                  </div>
                </button>
              );
            })}
          </div>

          {activeWorkflow && (
            <div className="pt-2">
              <WorkflowDetailPanel
                api={api}
                boot={{ clients, approvers: [], configs: {} }}
                workflow={activeWorkflow}
                deliverables={(items || []).filter(i => i.clientId === activeWorkflow.clientId && i.campaignId === activeWorkflow.id)}
                allWorkflows={workflows}
                editable={false}
                clientName={name(activeWorkflow.clientId)}
                isClientView={true}
                readOnly={readOnly}
                uid={uid}
                selectedDeliverableId={openId}
                onWorkflowUpdated={upsertWorkflow}
                onReloadDeliverables={load}
                onOpenDeliverable={setOpenId}
              />
            </div>
          )}
        </section>
      )}

      {items.length === 0 && workflows.length === 0 ? (
        <EmptyState icon={<Palette size={20} />} title="Nothing shared yet" body="Your agency will share creative content here when it is ready for review." />
      ) : items.length > 0 && (
        <div className={showSplitDetail ? '@4xl:grid @4xl:grid-cols-[minmax(320px,40%)_minmax(0,60%)] gap-4 items-start' : ''}>
          <div className={showSplitDetail ? 'hidden @4xl:block space-y-5' : 'space-y-5'}>
            <section>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <div className="flex items-center gap-2">
                  <h3 className="cs-display text-xl">{readOnly ? 'Waiting on a client decision' : 'Waiting on your decision'} <span className="text-sm text-slate-400">({waiting.length})</span></h3>
                  {waiting.length > 0 && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 border border-amber-200 text-[10px] font-bold uppercase tracking-wide text-amber-800">
                      <AlertCircle size={10} /> Action needed
                    </span>
                  )}
                </div>
                {!readOnly && waiting.length > 1 && (
                  <div className="flex items-center gap-2 text-xs">
                    <button
                      type="button"
                      data-testid="button-portal-select-all-pending"
                      onClick={() => setBulkIds(selectedPending.length === waiting.length ? new Set() : new Set(waiting.map(w => w.id)))}
                      className="text-indigo-600 font-semibold hover:underline"
                    >
                      {selectedPending.length === waiting.length ? 'Clear selection' : `Select all (${waiting.length})`}
                    </button>
                  </div>
                )}
              </div>
              {bulkStatus && (
                <p data-testid="status-portal-bulk-approve" className="mb-2 text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
                  {bulkStatus}
                </p>
              )}
              {!readOnly && selectedPending.length > 0 && (
                <div data-testid="bar-portal-bulk-approve" className="mb-2.5 rounded-2xl border border-emerald-200 bg-emerald-50 p-3 flex flex-wrap items-center gap-2">
                  <span className="text-xs font-bold text-emerald-900">{selectedPending.length} selected for approval</span>
                  <input
                    type="text"
                    data-testid="input-portal-bulk-note"
                    value={bulkNote}
                    onChange={e => setBulkNote(e.target.value)}
                    placeholder="Optional note for all selected..."
                    className="flex-1 min-w-[160px] rounded-lg border border-emerald-200 bg-white px-2.5 py-1 text-xs text-slate-800 outline-none focus:border-emerald-500"
                  />
                  <button
                    type="button"
                    data-testid="button-portal-bulk-approve"
                    disabled={bulkBusy}
                    onClick={handleBulkApprove}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-50"
                  >
                    <CheckCircle2 size={13} /> {bulkBusy ? 'Approving...' : `Approve ${selectedPending.length}`}
                  </button>
                </div>
              )}
              {waiting.length === 0 ? (
                <p className="text-xs text-slate-400">{readOnly ? 'No client approvals pending.' : 'No approvals assigned to you right now.'}</p>
              ) : (
                <List
                  list={waiting}
                  name={name}
                  phaseFor={phaseFor}
                  selectedId={openId}
                  onOpen={setOpenId}
                  accent
                  compact={showSplitDetail}
                  bulkIds={!readOnly && waiting.length > 1 ? bulkIds : null}
                  onToggleBulk={!readOnly && waiting.length > 1 ? toggleBulkId : null}
                />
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
                    <StudioCalendar items={items} month={month} todayKey={portalTodayKey()} selectedId={openId} onOpen={setOpenId} clientName={name} campaignColorFor={campaignColorFor} />
                  </>
                ) : rest.length === 0 ? <p className="text-xs text-slate-400">Everything shared is waiting on your decision above.</p> : <List list={rest} name={name} phaseFor={phaseFor} selectedId={openId} onOpen={setOpenId} compact={showSplitDetail} />}
              </section>
            )}
          </div>
        </div>
      )}
      </>
      )}

      {/* Full-screen Deliverable Preview & Approval Overlay (works from both BAU and Campaigns) */}
      {showSplitDetail && (
        <div data-testid="overlay-portal-fullscreen-preview" className="fixed inset-0 z-[120] bg-slate-50 overflow-y-auto p-3 sm:p-6">
          <div className="max-w-6xl mx-auto">
            <PortalDetail
              key={open.id}
              item={open}
              api={api}
              uid={uid}
              readOnly={readOnly}
              clientName={name(open.clientId)}
              taxonomy={taxonomyFor(open.clientId)}
              onBack={() => { setOpenId(null); setPreviewMinimised(false); }}
              onMinimise={() => setPreviewMinimised(true)}
              onChange={(d) => setItems(l => l.map(i => (i.id === d.id ? d : i)))}
              onReload={load}
            />
          </div>
        </div>
      )}
    </div>
  );
}

function List({ list, name, phaseFor, selectedId, onOpen, accent, compact = false, bulkIds = null, onToggleBulk = null }) {
  return (
    <div className={`grid gap-2 ${compact ? 'grid-cols-1' : '@xl:grid-cols-2'}`}>
      {list.map(i => {
        const pending = phaseFor?.(i);
        const isSelected = selectedId === i.id;
        const checked = bulkIds?.has(i.id) || false;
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
              <div className="flex items-center gap-2 min-w-0">
                {onToggleBulk && pending && (
                  <input
                    type="checkbox"
                    data-testid={`checkbox-bulk-approve-${i.id}`}
                    aria-label={`Select ${i.title} for bulk approval`}
                    checked={checked}
                    onClick={e => e.stopPropagation()}
                    onChange={() => onToggleBulk(i.id)}
                    className="rounded border-slate-300 text-emerald-600 shrink-0"
                  />
                )}
                <p className="text-[10px] font-black uppercase tracking-wider text-slate-400 truncate">{name(i.clientId)} · {i.type}</p>
              </div>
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
              <div className="flex items-center gap-2">
                {(() => {
                  const extLink = (i.assetLink && isHttps(i.assetLink))
                    ? i.assetLink
                    : (i.assets || []).find(a => a.source === 'link' && a.url && isHttps(a.url))?.url;
                  if (!extLink) return null;
                  return (
                    <a
                      href={extLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={e => e.stopPropagation()}
                      className="text-[11px] font-semibold text-slate-600 hover:text-indigo-700 inline-flex items-center gap-1"
                    >
                      <ExternalLink size={11} /> Link
                    </a>
                  );
                })()}
                <span className="text-[11px] font-semibold text-indigo-600 inline-flex items-center gap-1">
                  <Eye size={11} /> {isSelected ? 'Previewing' : 'Preview'}
                </span>
              </div>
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

function PortalDetail({ item, api, uid, readOnly, clientName, taxonomy = null, onBack, onMinimise, onChange, onReload }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [previewCollapsed, setPreviewCollapsed] = useState(false);
  const [selectedAssetId, setSelectedAssetId] = useState(null);
  const [pendingAnnotation, setPendingAnnotation] = useState(null);
  const [draftPins, setDraftPins] = useState([]);
  const [seekRequest, setSeekRequest] = useState(null);
  const [activeSlideInfo, setActiveSlideInfo] = useState({ assetId: null, slideNumber: null, totalSlides: 1, isVideo: false });
  const [trackerEvents, setTrackerEvents] = useState(null);
  const [showTracker, setShowTracker] = useState(false);
  const [targetingItem, setTargetingItem] = useState(null); // { optionId, index, seq }
  const previewRef = useRef(null);
  const decisionRef = useRef(null);

  useEffect(() => {
    if (!showTracker || !api?.deliverableTracker) return;
    let alive = true;
    api.deliverableTracker(item.clientId, item.id)
      .then(d => { if (alive) setTrackerEvents(d?.tracker || []); })
      .catch(() => { if (alive) setTrackerEvents([]); });
    return () => { alive = false; };
  }, [showTracker, api, item.clientId, item.id, item.revision]);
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
            <div ref={previewRef} className="p-2 space-y-2">
              {targetingItem && (
                <div data-testid="banner-asset-targeting" className="rounded-xl border border-indigo-300 bg-indigo-50 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-indigo-800">
                  <span className="font-bold">
                    Selecting location for Change #{targetingItem.index}: {activeSlideInfo.isVideo ? 'pause the video and click "Feedback at timestamp" below' : 'click anywhere on the asset below to drop a pin'}.
                  </span>
                  <button type="button" onClick={() => setTargetingItem(null)} className="text-[11px] font-bold text-indigo-700 hover:underline">
                    Cancel
                  </button>
                </div>
              )}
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
                externalPinRequest={targetingItem}
                onAddAnnotation={(ann) => {
                  setPendingAnnotation(targetingItem ? { ...ann, targetOptionId: targetingItem.optionId } : ann);
                  setTargetingItem(null);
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
                <li key={a.id || idx} className={`rounded-xl border px-3 py-2 transition-colors space-y-1 ${isActive ? 'border-indigo-500 bg-indigo-50' : 'border-slate-200 bg-white'}`}>
                  <div className="flex items-center gap-2">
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
                  </div>
                  {(a.uploadedAt || a.updatedAt || a.uploadedByName) && (
                    <StampMeta
                      prefix={a.source === 'upload' ? 'Uploaded' : 'Added'}
                      at={a.uploadedAt || a.updatedAt}
                      actorName={a.uploadedByName}
                      actorSide={a.uploadedBySide || 'agency'}
                      tz={item.timezone}
                    />
                  )}
                </li>
              );
            })}
            {!previewItem.assets.length && <li className="text-xs text-slate-400">No assets shared.</li>}
          </ul>
          <p className="text-[11px] text-slate-400 mt-1">Uploaded creatives stream securely from private storage; external link access depends on the linked file's permissions.</p>
        </div>

        <div ref={decisionRef}>
        {phase && readOnly ? (
          <div data-testid="panel-portal-decision-preview" className="rounded-2xl bg-amber-50 border border-amber-300 p-4 space-y-1.5">
            <p className="cs-display text-xl">{phase === 'reference' ? 'Reference approval' : 'Final post approval'}</p>
            <StampMeta
              prefix="Requested"
              at={item.approvals[phase].requestedAt}
              actorName={item.approvals[phase].requestedByName}
              actorSide={item.approvals[phase].requestedBySide || 'agency'}
              tz={item.timezone}
            />
            <p className="text-xs text-slate-600">Awaiting the assigned client approver; structured review and approval controls are shown only to them.</p>
          </div>
        ) : phase ? (
          <StudioReviewPanel
            item={item}
            phase={phase}
            busy={busy}
            error={error}
            onSubmit={submitReview}
            taxonomy={taxonomy}
            pendingAnnotation={pendingAnnotation}
            onAnnotationConsumed={() => setPendingAnnotation(null)}
            onDraftPinsChange={setDraftPins}
            activeAssetId={activeSlideInfo.assetId}
            activeSlideNumber={activeSlideInfo.slideNumber}
            totalSlides={activeSlideInfo.totalSlides}
            isVideoAsset={Boolean(activeSlideInfo.isVideo)}
            onJumpToAnnotation={handleJumpToAnnotation}
            targetingOptionId={targetingItem?.optionId || null}
            onRequestAssetLocation={(optionId, index) => {
              setPreviewCollapsed(false);
              setTargetingItem({ optionId, index, seq: Date.now() });
              setTimeout(() => previewRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
            }}
          />
        ) : (
          <div className="space-y-2.5">
            {done && <p data-testid="status-portal-decision" className="text-sm font-bold text-emerald-700">{done}</p>}
            {error && <ErrorBanner message={error} />}
            {['reference', 'final'].some(p => item.approvals?.[p]?.status && item.approvals[p].status !== 'pending') && (
              <div data-testid="panel-portal-recorded-approvals" className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
                <p className="text-[10px] font-black uppercase tracking-[0.14em] text-slate-400">Recorded approval decisions</p>
                {['reference', 'final'].map(p => {
                  const rec = item.approvals?.[p];
                  if (!rec?.status || rec.status === 'pending') return null;
                  const approved = rec.status === 'approved' || rec.status === 'approved_with_minor_changes';
                  const tone = approved
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : 'border-amber-200 bg-amber-50 text-amber-800';
                  const label = rec.status === 'approved'
                    ? 'Approved'
                    : rec.status === 'approved_with_minor_changes'
                      ? 'Approved with minor changes'
                      : rec.status === 'rework_requested'
                        ? 'Rework requested'
                        : 'Changes requested';
                  return (
                    <div key={p} className={`rounded-xl border px-3 py-2 text-xs space-y-1 ${tone}`}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold">
                          {p === 'reference' ? 'Reference approval' : 'Final post approval'}: {label}
                        </span>
                        {rec.decidedAt && (
                          <span className="text-[11px] opacity-80">
                            {rec.decidedByName ? `${rec.decidedByName} · ` : ''}{fmtStamp(rec.decidedAt)}
                          </span>
                        )}
                      </div>
                      {rec.feedback && <p className="text-slate-700 whitespace-pre-wrap">{rec.feedback}</p>}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
        </div>

        {/* Previous structured feedback & agency resolution notes */}
        <StudioFeedbackList item={item} api={api} canEdit={false} onJumpToAnnotation={handleJumpToAnnotation} />

        {/* Upload & approval timestamp tracker */}
        {api?.deliverableTracker && (
          <div className="pt-1">
            <button
              type="button"
              data-testid="button-portal-toggle-tracker"
              onClick={() => setShowTracker(v => !v)}
              className="text-xs font-bold text-indigo-700 hover:underline"
            >
              {showTracker ? 'Hide upload & approval tracker' : 'View upload & approval timestamp tracker'}
            </button>
            {showTracker && (
              <div className="mt-2">
                <TrackerTable
                  events={trackerEvents}
                  loading={trackerEvents === null}
                  title="Upload & approval tracker"
                  tz={item.timezone}
                  testid="table-portal-deliverable-tracker"
                />
              </div>
            )}
          </div>
        )}
      </div>
      <div>
        <p className="cs-display text-xl mb-2 flex items-center gap-2"><MessageSquare size={16} /> Conversation</p>
        <ThreadPanel api={api} clientId={item.clientId} itemId={item.id} thread="client" readOnly={readOnly} />
      </div>
    </div>
  );
}
