// Staff Creative Studio workspace: content plan, deliverables tracker and detail.
// All data via /api/creative-studio. Duplicated in pmt-mobile; keep in sync.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Plus, ChevronLeft, ChevronRight, CalendarDays, LayoutList, Eye, Users, Copy, Archive, ArchiveRestore,
  Pencil, Share2, EyeOff, CalendarCheck, Undo2, BellRing, ExternalLink, Link2, CheckCircle2,
  AlertTriangle, Sparkles, X, Clock, RefreshCw, Lock, Settings2, Upload, ArrowUp, ArrowDown, Film, FileText, Image as ImageIcon, Tag,
  Maximize2, Minimize2, BarChart3, FileSpreadsheet, Layers, AlertCircle, Building2, Megaphone, ArrowLeft, ArrowRight,
} from 'lucide-react';
import {
  createStudioApi, TYPES, PLATFORMS, ASSET_KINDS, TIMEZONES, stageLabel, isHttps, localToUtc, utcToLocal,
  dayKey, monthKey, urgency, relativeDay, fmtInstant, fmtStamp, tzShort, clientVisible, STAGES, peekStudioLink, writeStudioLink,
  campaignFor, CREATIVE_ACCEPT, MAX_CAROUSEL_SLIDES, MAX_HASHTAGS, validateCreativeFile, formatBytes, measureMediaFile,
  ALWAYS_ON_CAMPAIGN_ID, ALWAYS_ON_CAMPAIGN_LABEL, applyCampaignDefaultsToForm, groupDeliverablesByCampaign,
} from './core.js';
import { STUDIO_CONFIG_CHANGED } from './access.js';
import ClientSelect from './ClientSelect.jsx';
import StudioCalendar, { StudioDeadlineLegend } from './StudioCalendar.jsx';
import PortalStudio, { studioPreviewApi } from './PortalStudio.jsx';
import StudioCreativePreview from './StudioCreativePreview.jsx';
import StudioFeedbackList from './StudioFeedbackList.jsx';
import { computeReviewAnalytics, REVIEW_ACTION_META, RESOLUTION_STATUSES } from './feedbackTaxonomy.js';
import { CTA_LABELS, CTA_OPTIONS, PLACEMENT_BY_ID, PLACEMENT_GROUPS, PREVIEW_PLATFORMS, placementsForGroup, specsForPlatform, evaluateAssetSizingForDeliverable } from './previewSpecs.js';
import { isStudioLayout, DEADLINE_TONES, mostUrgentStudioTone } from './calendar.js';
import { isStudioCard, matchesStudioCard, studioCardCounts } from './summary.js';
import StudioSummaryCards from './StudioSummaryCards.jsx';
import StudioReminderLog, { canSeeReminderLog } from './StudioReminderLog.jsx';
import StudioRepository from './StudioRepository.jsx';
import CampaignPicker from './CampaignPicker.jsx';
import CalendarImportModal from './CalendarImportModal.jsx';
import BauWorkstreamPanel from './BauWorkstreamPanel.jsx';
import CampaignsWorkstreamPanel from './CampaignsWorkstreamPanel.jsx';
import ClientSharedInputsSection from './ClientSharedInputsSection.jsx';
import { StampMeta, TrackerTable, ClientChangeLog } from './StudioTracker.jsx';
import {
  WorkflowColorDot, WorkflowTypeBadge, PendingApprovalBadge, WorkflowStepper,
  WorkflowCreateModal, WorkflowEditModal, WorkflowDetailPanel,
} from './WorkflowComponents.jsx';
import {
  resolveWorkflowColor, countWorkflowPendingApprovals, isDeliverablePendingApproval, fmtDateTime,
} from './workflows.js';
import {
  inputCls, btnPrimary, btnAccent, btnGhost, StageBadge, StageStepper, UrgencyTag, Field, Sheet, ErrorBanner,
  SkeletonList, EmptyState, ThreadPanel,
} from './StudioUI.jsx';

const nowMonth = () => utcToLocal(new Date().toISOString(), 'Asia/Kolkata').date.slice(0, 7);
const shiftMonth = (m, d) => { const [y, mo] = m.split('-').map(Number); const t = new Date(Date.UTC(y, mo - 1 + d, 1)); return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}`; };
const monthTitle = (m) => { const [y, mo] = m.split('-').map(Number); return new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, mo - 1, 1))); };
const dayTitle = (k) => { const [y, m, d] = k.split('-').map(Number); return new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d))); };
const PREF_KEY = 'flowpro_creative_studio_view_v2';
// In-memory stale-while-revalidate snapshot per signed-in user so returning to Creative Studio renders instantly.
const STUDIO_SNAPSHOT_CACHE = new Map();

function loadPrefs() { try { return JSON.parse(sessionStorage.getItem(PREF_KEY) || '{}'); } catch { return {}; } }

export default function StudioWorkspace({ auth, apiBase, currentUser, api: injectedApi }) {
  const realApi = useMemo(() => (injectedApi ? null : createStudioApi({ base: apiBase, getToken: async () => (auth.currentUser ? auth.currentUser.getIdToken() : null) })), [auth, apiBase, injectedApi]);
  const api = injectedApi || realApi;
  const cacheKey = `${currentUser?.id || 'anon'}:${injectedApi ? 'dev' : 'live'}`;
  const initialSnap = STUDIO_SNAPSHOT_CACHE.get(cacheKey);
  const prefs = useRef(loadPrefs()).current;
  const [boot, setBoot] = useState(() => initialSnap?.boot ?? null);
  const [bootError, setBootError] = useState('');
  const [items, setItems] = useState(() => initialSnap?.items ?? null);
  const [loadError, setLoadError] = useState('');
  const [view, setView] = useState(prefs.view || 'client_page');
  const [workstream, setWorkstream] = useState(prefs.workstream === 'campaigns' ? 'campaigns' : 'bau');
  const [mode, setMode] = useState('team');
  const [month, setMonth] = useState(prefs.month || nowMonth());
  const [planLayout, setPlanLayout] = useState(isStudioLayout(prefs.planLayout) ? prefs.planLayout : 'list');
  const [type, setType] = useState(prefs.type || 'All');
  const [clientF, setClientF] = useState(prefs.clientF || 'all');
  const [campaignF, setCampaignF] = useState(prefs.campaignF || 'all');
  const [stageF, setStageF] = useState(prefs.stageF || 'all');
  const [ownerF, setOwnerF] = useState(prefs.ownerF || 'all');
  const [deadlineF, setDeadlineF] = useState(prefs.deadlineF || 'all');
  const [cardF, setCardF] = useState(isStudioCard(prefs.cardF) ? prefs.cardF : 'all');
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(t);
  }, []);
  const [showArchived, setShowArchived] = useState(false);
  const initialLink = useRef(peekStudioLink()).current;
  const [selectedId, setSelectedId] = useState(() => initialLink?.item || null);
  const [detailExpanded, setDetailExpanded] = useState(true);
  const [stageNav, setStageNav] = useState(null); // { tab, stepId, seq }
  const [editing, setEditing] = useState(null); // {} for create, item for edit
  const [workflowsByClient, setWorkflowsByClient] = useState({});
  const [selectedWorkflowId, setSelectedWorkflowId] = useState(null);
  const [selectedBauFlightId, setSelectedBauFlightId] = useState(null);
  const [selectedCampaignWorkstreamId, setSelectedCampaignWorkstreamId] = useState(null);
  const [creatingWorkflowClientId, setCreatingWorkflowClientId] = useState(null);
  const [editingWorkflow, setEditingWorkflow] = useState(null);
  const [importingCalendar, setImportingCalendar] = useState(null); // { clientId, workflowId } | null
  const openAtStage = useCallback((item, step) => {
    setSelectedId(item.id);
    if (step?.targetTab) setStageNav({ tab: step.targetTab, stepId: step.id, seq: Date.now() });
  }, []);

  // Reveal a deep-linked record: no saved filter, month or preview mode may hide it.
  const linkRevealed = useRef(!initialLink);
  useEffect(() => {
    if (linkRevealed.current || !items) return;
    const it = items.find(i => i.id === initialLink.item);
    linkRevealed.current = true;
    if (!it) return;
    setMode('team');
    setType('All'); setCampaignF('all'); setStageF('all'); setOwnerF('all'); setDeadlineF('all'); setCardF('all');
    setClientF(c => (c === 'all' || c === it.clientId ? c : 'all'));
    if (it.archived) setShowArchived(true);
    if (it.plannedAt) { setView('plan'); setMonth(monthKey(it.plannedAt, it.timezone)); } else setView('tracker');
  }, [items, initialLink]);
  useEffect(() => {
    if (!items) return; // keep a pending deep link until records load
    const sel = items.find(i => i.id === selectedId);
    writeStudioLink(selectedId ? { item: selectedId, client: sel?.clientId || initialLink?.client } : null);
  }, [selectedId, items, initialLink]);
  useEffect(() => () => writeStudioLink(null), []);
  useEffect(() => {
    sessionStorage.setItem(PREF_KEY, JSON.stringify({ view, month, planLayout, workstream, type, clientF, campaignF, stageF, ownerF, deadlineF, cardF }));
  }, [view, month, planLayout, workstream, type, clientF, campaignF, stageF, ownerF, deadlineF, cardF]);

  const enabledClients = useMemo(() => (boot?.clients || []).filter(c => boot.configs?.[c.id]?.enabled === true), [boot]);
  const editable = useMemo(() => new Set(boot?.capabilities?.editableClientIds || []), [boot]);
  const visibleCampaigns = useMemo(() => {
    const scopeClients = clientF === 'all' ? enabledClients : enabledClients.filter(c => c.id === clientF);
    const out = [];
    for (const c of scopeClients) {
      for (const camp of boot?.campaigns?.[c.id] || []) out.push({ ...camp, clientName: c.name });
    }
    return out;
  }, [boot, enabledClients, clientF]);
  useEffect(() => {
    if (boot && clientF !== 'all' && !enabledClients.some(c => c.id === clientF)) {
      setClientF('all');
      setCampaignF('all');
      setSelectedId(null);
    }
  }, [boot, enabledClients, clientF]);
  useEffect(() => {
    if (campaignF !== 'all' && campaignF !== 'unassigned' && campaignF !== ALWAYS_ON_CAMPAIGN_ID && !visibleCampaigns.some(c => c.id === campaignF)) {
      setCampaignF('all');
    }
  }, [campaignF, visibleCampaigns]);
  const selectClient = value => { setClientF(value); setCampaignF('all'); setSelectedId(null); setSelectedWorkflowId(null); };
  const handleCampaignCreated = useCallback((clientId, campaign) => {
    setBoot(prev => {
      if (!prev) return prev;
      const existing = prev.campaigns?.[clientId] || [];
      const nextList = existing.some(c => c.id === campaign.id)
        ? existing.map(c => (c.id === campaign.id ? campaign : c))
        : [...existing, campaign].sort((a, b) => {
            if (a.archived !== b.archived) return a.archived ? 1 : -1;
            return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
          });
      return { ...prev, campaigns: { ...(prev.campaigns || {}), [clientId]: nextList } };
    });
    setWorkflowsByClient(prev => {
      const existing = prev[clientId] || [];
      const nextList = existing.some(w => w.id === campaign.id)
        ? existing.map(w => (w.id === campaign.id ? campaign : w))
        : [...existing, campaign];
      return { ...prev, [clientId]: nextList };
    });
  }, []);

  const loadWorkflows = useCallback(async () => {
    if (!boot) return;
    const results = await Promise.allSettled(
      enabledClients.map(c => api.workflows(c.id).then(d => ({ id: c.id, list: d.workflows || [] })))
    );
    setWorkflowsByClient(prev => {
      const next = { ...prev };
      for (const r of results) {
        if (r.status === 'fulfilled') next[r.value.id] = r.value.list;
      }
      return next;
    });
  }, [api, boot, enabledClients]);

  useEffect(() => {
    if (!boot) return;
    loadWorkflows();
  }, [boot, loadWorkflows]);

  const ensureBauWorkflow = useCallback(async (client) => {
    const existing = (workflowsByClient[client.id] || boot?.campaigns?.[client.id] || [])
      .find(w => !w.archived && w.workflowType === 'bau');
    if (existing) return existing;
    const res = await api.createCampaign(client.id, {
      name: `${client.name} BAU`,
      workflowType: 'bau',
    });
    const wf = res.workflow || res.campaign;
    if (wf) {
      setWorkflowsByClient(prev => ({
        ...prev,
        [client.id]: [...(prev[client.id] || []), wf],
      }));
    }
    return wf;
  }, [api, workflowsByClient, boot]);

  const scopedWorkflows = useMemo(() => {
    const scopeClients = clientF === 'all' ? enabledClients : enabledClients.filter(c => c.id === clientF);
    const out = [];
    for (const c of scopeClients) {
      const list = workflowsByClient[c.id] || boot?.campaigns?.[c.id] || [];
      for (const wf of list) {
        if (!showArchived && wf.archived) continue;
        out.push({ ...wf, clientId: wf.clientId || c.id, clientName: c.name });
      }
    }
    return out;
  }, [clientF, enabledClients, workflowsByClient, boot, showArchived]);

  const activeWorkflow = useMemo(
    () => scopedWorkflows.find(w => w.id === selectedWorkflowId) || null,
    [scopedWorkflows, selectedWorkflowId]
  );

  const campaignColorFor = useCallback((clientId, campaignId) => {
    if (!campaignId || campaignId === ALWAYS_ON_CAMPAIGN_ID) return null;
    const wf = (workflowsByClient[clientId] || boot?.campaigns?.[clientId] || []).find(c => c.id === campaignId);
    return wf?.color ? resolveWorkflowColor(wf.color) : null;
  }, [workflowsByClient, boot]);

  // Keep bootstrap fresh: enablement/revocation must reach a mounted workspace.
  const bootSeq = useRef(0);
  const loadBoot = useCallback(async () => {
    const seq = ++bootSeq.current;
    try {
      const b = await api.bootstrap();
      if (seq !== bootSeq.current) return;
      setBoot(b); setBootError('');
      const prev = STUDIO_SNAPSHOT_CACHE.get(cacheKey) || {};
      STUDIO_SNAPSHOT_CACHE.set(cacheKey, { ...prev, boot: b });
    } catch (e) {
      if (seq !== bootSeq.current) return;
      setBootError(e.message);
      // Scope lost: drop every cached record rather than showing stale private data.
      if (e.status === 401 || e.status === 403) { STUDIO_SNAPSHOT_CACHE.delete(cacheKey); setBoot(null); setItems(null); setSelectedId(null); }
    }
  }, [api, cacheKey]);
  useEffect(() => {
    loadBoot();
    const t = setInterval(loadBoot, 45000);
    const onFocus = () => loadBoot();
    window.addEventListener('focus', onFocus);
    window.addEventListener(STUDIO_CONFIG_CHANGED, onFocus);
    return () => { bootSeq.current += 1; clearInterval(t); window.removeEventListener('focus', onFocus); window.removeEventListener(STUDIO_CONFIG_CHANGED, onFocus); };
  }, [loadBoot]);

  const loadItems = useCallback(async () => {
    if (!boot) return;
    const seq = ++itemsSeq.current;
    const results = await Promise.allSettled(enabledClients.map(c => api.list(c.id).then(d => ({ id: c.id, list: d.deliverables || [] }))));
    if (seq !== itemsSeq.current) return;
    const failed = results.filter(r => r.status === 'rejected');
    const okIds = new Set(results.filter(r => r.status === 'fulfilled').map(r => r.value.id));
    const fresh = results.filter(r => r.status === 'fulfilled').flatMap(r => r.value.list);
    setItems(prev => {
      // Keep previous rows only for clients whose failure was a transient network error.
      const transient = new Set(enabledClients.filter((c, idx) => results[idx].status === 'rejected' && results[idx].reason?.status === 0).map(c => c.id));
      const kept = (prev || []).filter(i => transient.has(i.clientId) && !okIds.has(i.clientId));
      const merged = [...fresh, ...kept];
      const snap = STUDIO_SNAPSHOT_CACHE.get(cacheKey) || {};
      STUDIO_SNAPSHOT_CACHE.set(cacheKey, { ...snap, items: merged });
      return merged;
    });
    setLoadError(failed.length ? failed[0].reason?.message || 'Some clients could not be loaded.' : '');
    if (failed.some(r => r.reason?.status === 401 || r.reason?.status === 403)) loadBoot();
  }, [api, boot, enabledClients, loadBoot]);
  const itemsSeq = useRef(0);
  useEffect(() => {
    if (!boot) return undefined;
    loadItems();
    const t = setInterval(loadItems, 45000);
    const onFocus = () => loadItems();
    window.addEventListener('focus', onFocus);
    return () => { itemsSeq.current += 1; clearInterval(t); window.removeEventListener('focus', onFocus); };
  }, [loadItems, boot]);

  const upsert = useCallback((d) => setItems(list => {
    const l = list || [];
    return l.some(i => i.id === d.id) ? l.map(i => (i.id === d.id ? d : i)) : [...l, d];
  }), []);

  const clientName = useCallback((id) => boot?.clients?.find(c => c.id === id)?.name || 'Client', [boot]);
  const ownerName = useCallback((id) => boot?.owners?.find(o => o.id === id)?.name || (id ? 'Unassigned staff' : 'Unassigned'), [boot]);
  const campaignInfo = useCallback((clientId, campaignId) => campaignFor(boot, clientId, campaignId), [boot]);

  // Keep counts independent of the card filter, within the same authorized scope.
  const scoped = useMemo(() => (items || []).filter(i => {
    if (!enabledClients.some(c => c.id === i.clientId)) return false;
    if (mode === 'client' && !clientVisible(i)) return false;
    if (!showArchived && i.archived) return false;
    if (type !== 'All' && i.type !== type) return false;
    if (clientF !== 'all' && i.clientId !== clientF) return false;
    if (campaignF === 'unassigned' && i.campaignId) return false;
    if (campaignF !== 'all' && campaignF !== 'unassigned' && i.campaignId !== campaignF) return false;
    if (stageF !== 'all' && i.stage !== stageF) return false;
    if (ownerF !== 'all' && i.ownerId !== ownerF) return false;
    if (deadlineF !== 'all') {
      const today = utcToLocal(new Date().toISOString(), 'Asia/Kolkata').date;
      if (deadlineF === 'none' && i.productionDueDate) return false;
      if (deadlineF === 'overdue' && !(i.productionDueDate && i.productionDueDate < today && i.stage !== 'final_approved')) return false;
      if (deadlineF === 'week') {
        const wk = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
        if (!(i.productionDueDate && i.productionDueDate >= today && i.productionDueDate <= wk)) return false;
      }
    }
    return true;
  }), [items, enabledClients, mode, showArchived, type, clientF, campaignF, stageF, ownerF, deadlineF, now]);

  const filtered = useMemo(() => scoped.filter(i => matchesStudioCard(i, cardF, now)), [scoped, cardF, now]);
  const counts = useMemo(() => ({ ...studioCardCounts(scoped, now), overdue: scoped.filter(i => urgency(i, now) === 'overdue').length }), [scoped, now]);
  // Client preview renders the real PortalStudio over the server's client projection (read-only).
  const previewClients = useMemo(() => enabledClients.filter(c => clientF === 'all' || c.id === clientF).map(c => ({ id: c.id, name: c.name })), [enabledClients, clientF]);
  const previewApi = useMemo(() => studioPreviewApi(api, previewClients), [api, previewClients]);
  const monthItems = useMemo(() => filtered.filter(i => i.plannedAt && monthKey(i.plannedAt, i.timezone) === month)
    .sort((a, b) => Date.parse(a.plannedAt) - Date.parse(b.plannedAt)), [filtered, month]);
  const groups = useMemo(() => {
    const g = new Map();
    for (const i of monthItems) { const k = dayKey(i.plannedAt, i.timezone); if (!g.has(k)) g.set(k, []); g.get(k).push(i); }
    return [...g.entries()];
  }, [monthItems]);
  const unscheduled = useMemo(() => filtered.filter(i => !i.plannedAt), [filtered]);
  const selected = (items || []).find(i => i.id === selectedId) || null;
  const missingLink = !!(selectedId && items && !selected && !loadError);

  const upsertWorkflow = useCallback((wf) => {
    if (!wf?.clientId || !wf?.id) return;
    setWorkflowsByClient(prev => {
      const list = prev[wf.clientId] || [];
      const exists = list.some(w => w.id === wf.id);
      return { ...prev, [wf.clientId]: exists ? list.map(w => (w.id === wf.id ? wf : w)) : [...list, wf] };
    });
  }, []);

  const createBauFlight = useCallback(async (client, { name, startDate, endDate, color }) => {
    const res = await api.createCampaign(client.id, {
      name,
      workflowType: 'bau',
      color,
      startDate: startDate || null,
      endDate: endDate || null,
    });
    const created = res?.campaign || res?.workflow;
    if (created) {
      upsertWorkflow(created);
      setSelectedBauFlightId(created.id);
      await loadWorkflows();
    }
    return created;
  }, [api, upsertWorkflow, loadWorkflows]);

  const createCampaignTrack = useCallback(async (client, { name, startDate, endDate, color }) => {
    const res = await api.createCampaign(client.id, {
      name,
      workflowType: 'campaign',
      color,
      startDate: startDate || null,
      endDate: endDate || null,
    });
    const created = res?.campaign || res?.workflow;
    if (created) {
      upsertWorkflow(created);
      setSelectedCampaignWorkstreamId(created.id);
      await loadWorkflows();
    }
    return created;
  }, [api, upsertWorkflow, loadWorkflows]);

  if (bootError && !boot) return <div className="p-6 max-w-lg"><ErrorBanner message={bootError} onRetry={loadBoot} /></div>;
  if (!boot) return <div className="p-4 @3xl:p-6 space-y-4"><div className="h-24 rounded-3xl bg-slate-100 animate-pulse" /><SkeletonList /></div>;
  if (enabledClients.length === 0) {
    return (
      <div className="p-6 max-w-xl mx-auto">
        <div className="mb-4 space-y-3">
          <h2 className="text-lg font-black tracking-tight text-slate-900 uppercase">Creative Studio</h2>
          <ClientSelect clients={enabledClients} value={clientF} onChange={selectClient} />
        </div>
        {boot.capabilities?.canManageSettings ? (
          <EmptyState icon={<Settings2 size={20} />} title="Creative Studio is not enabled for any client yet"
            body="You manage studio settings for existing clients. Open Control Center, then the Creative Studio tab, select a client and switch on Studio enabled. Assign creative owners or editors from that client's project members, then return here to plan content. Enabling does not create clients, send invitations or change project membership." />
        ) : (
          <EmptyState icon={<Lock size={20} />} title="No studio clients available"
            body="Creative Studio has not been enabled for any client you can access. Ask the client's Business Head, CSM or an administrator to enable it in Control Center." />
        )}
      </div>
    );
  }

  const canCreate = enabledClients.some(c => editable.has(c.id));
  const showLog = mode === 'team' && canSeeReminderLog(boot);
  const activeView = view === 'log' && !showLog ? 'client_page' : view;
  const activeClientPageClient = clientF !== 'all'
    ? enabledClients.find(c => c.id === clientF) || null
    : enabledClients.length === 1
      ? enabledClients[0]
      : null;
  const activeClientBauFlights = activeClientPageClient
    ? (workflowsByClient[activeClientPageClient.id] || boot?.campaigns?.[activeClientPageClient.id] || [])
        .filter(w => !w.archived && w.workflowType === 'bau')
    : [];
  const activeClientCampaignTracks = activeClientPageClient
    ? (workflowsByClient[activeClientPageClient.id] || boot?.campaigns?.[activeClientPageClient.id] || [])
        .filter(w => !w.archived && w.workflowType !== 'bau')
    : [];
  const activeClientBauWorkflow = (selectedBauFlightId && selectedBauFlightId !== 'all'
    ? activeClientBauFlights.find(w => w.id === selectedBauFlightId)
    : null) || activeClientBauFlights[0] || null;
  const seg = (on) => `flex-1 @3xl:flex-none whitespace-nowrap px-3 @3xl:px-3.5 py-2 @3xl:py-1.5 rounded-lg text-xs font-semibold transition-colors ${on ? 'bg-indigo-50 text-indigo-700' : 'text-slate-500 hover:text-slate-800'}`;

  return (
    <div className="cs-root min-h-full p-3 text-left text-slate-900 font-sans">
      <div className="flex flex-col @3xl:flex-row @3xl:flex-wrap @3xl:items-center gap-2.5 @3xl:gap-3 @3xl:justify-between mb-4 @3xl:mb-5">
        <div className="flex items-baseline gap-2 min-w-0 flex-wrap">
          <h2 className="text-lg font-black tracking-tight uppercase">Creative Studio</h2>
          <span className="text-xs text-slate-400">
            / {activeView === 'client_page'
              ? (activeClientPageClient ? `${activeClientPageClient.name} — ${workstream === 'bau' ? 'BAU' : 'Campaigns'}` : 'Client Page')
              : activeView === 'plan' ? 'Content calendar' : activeView === 'campaigns' ? 'Campaigns overview' : activeView === 'analytics' ? 'Review analytics' : activeView === 'repository' ? 'Asset repository' : activeView === 'log' ? 'Reminder log' : 'Deliverables tracker'}
          </span>
        </div>
        <ClientSelect clients={enabledClients} value={clientF} onChange={selectClient} />
        <div role="tablist" aria-label="Viewing as" className="flex items-center gap-1 p-1 rounded-xl bg-white border border-slate-200 w-full @3xl:w-auto">
          <span className="text-[11px] text-slate-400 px-2 shrink-0">Viewing as</span>
          {[['team', 'Ethinos team'], ['client', 'Client']].map(([id, label]) => (
            <button key={id} role="tab" aria-selected={mode === id} data-testid={`button-mode-${id}`} onClick={() => setMode(id)} className={seg(mode === id)}>{label}</button>
          ))}
        </div>
      </div>

      {mode === 'client' ? (
        <div
          data-testid="panel-studio-client-preview"
          className="fixed inset-0 z-[115] bg-slate-50 overflow-y-auto"
        >
          <div className="sticky top-0 z-20 bg-white/95 backdrop-blur border-b border-slate-200 px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3">
            <div data-testid="status-client-preview" className="flex items-center gap-2 text-xs text-indigo-700 font-semibold min-w-0">
              <Eye size={14} className="shrink-0" />
              <span className="truncate">Full-Screen Client Preview — Preview only (your identity and permissions are unchanged).</span>
            </div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <ClientSelect clients={enabledClients} value={clientF} onChange={selectClient} />
              <button
                type="button"
                data-testid="button-exit-client-preview"
                onClick={() => setMode('team')}
                className={btnPrimary}
              >
                Exit Client Preview
              </button>
            </div>
          </div>
          <div className="max-w-7xl mx-auto p-4 sm:p-6">
            <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-6 shadow-xs">
              {previewClients.length === 0
                ? <EmptyState icon={<Eye size={20} />} title="No client to preview" body="Select a client with Creative Studio enabled." />
                : <PortalStudio key={previewClients.map(c => c.id).join('|')} auth={auth} api={previewApi} readOnly />}
            </div>
          </div>
        </div>
      ) : (<>

      {activeView !== 'client_page' && (
        <>
      <StudioSummaryCards counts={counts} active={cardF} onSelect={key => {
        setCardF(key); setSelectedId(null);
        if (activeView === 'log' || activeView === 'repository') setView('tracker');
      }} />

      {/* Client -> Campaign / BAU -> Assets Hierarchy Selector */}
      <section data-testid="section-client-workflow-hierarchy" aria-label="Client, Campaign and BAU hierarchy" className="mb-4 rounded-2xl border border-slate-200 bg-white p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700 min-w-0 flex-wrap">
            <Layers size={14} className="text-indigo-600 shrink-0" />
            <span>{clientF === 'all' ? `All clients (${enabledClients.length})` : clientName(clientF)}</span>
            <span className="text-slate-300">-&gt;</span>
            <span className={activeWorkflow ? 'text-indigo-700' : 'text-slate-500'}>
              {activeWorkflow ? `${activeWorkflow.workflowType === 'bau' ? 'BAU' : 'Campaign'}: ${activeWorkflow.name}` : 'Campaign / BAU tracks'}
            </span>
            {activeWorkflow && (
              <>
                <span className="text-slate-300">-&gt;</span>
                <span className="text-slate-600">Assets</span>
              </>
            )}
          </div>
          <div className="flex items-center gap-1.5 flex-wrap">
            {activeWorkflow && (
              <button
                type="button"
                data-testid="button-clear-selected-workflow"
                onClick={() => { setSelectedWorkflowId(null); if (activeView === 'workflows') setView('plan'); }}
                className={`${btnGhost} !py-1.5 !px-2.5 text-[11px]`}
              >
                All tracks
              </button>
            )}
            {canCreate && (
              <>
                <button
                  type="button"
                  data-testid="button-open-calendar-import"
                  onClick={() => {
                    const cid = clientF !== 'all' && editable.has(clientF)
                      ? clientF
                      : enabledClients.find(c => editable.has(c.id))?.id;
                    if (cid) setImportingCalendar({ clientId: cid, workflowId: activeWorkflow?.clientId === cid ? activeWorkflow.id : '' });
                  }}
                  className={`${btnGhost} !py-1.5 !px-2.5 text-[11px]`}
                >
                  <FileSpreadsheet size={12} /> Import Excel/CSV
                </button>
                <button
                  type="button"
                  data-testid="button-new-workflow-track"
                  onClick={() => {
                    const cid = clientF !== 'all' && editable.has(clientF)
                      ? clientF
                      : enabledClients.find(c => editable.has(c.id))?.id;
                    if (cid) setCreatingWorkflowClientId(cid);
                  }}
                  className={`${btnPrimary} !py-1.5 !px-2.5 text-[11px]`}
                >
                  <Plus size={12} /> New BAU / Campaign
                </button>
              </>
            )}
          </div>
        </div>

        {scopedWorkflows.length === 0 ? (
          <p className="text-xs text-slate-400">
            No BAU or Campaign tracks yet. Create a colour-coded track to manage inputs, decks, calendar approvals, and assets in one place.
          </p>
        ) : (
          <div className="grid grid-cols-1 @xl:grid-cols-2 @4xl:grid-cols-3 gap-2">
            {scopedWorkflows.map(wf => {
              const wfItems = (items || []).filter(i => i.clientId === wf.clientId && i.campaignId === wf.id && !i.archived);
              const pending = countWorkflowPendingApprovals(wf, wfItems);
              const isSelected = selectedWorkflowId === wf.id && activeView === 'workflows';
              const wfColor = resolveWorkflowColor(wf.color);
              return (
                <button
                  key={wf.id}
                  type="button"
                  data-testid={`card-workflow-track-${wf.id}`}
                  onClick={() => {
                    setSelectedWorkflowId(wf.id);
                    setView('workflows');
                  }}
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
                        {clientF === 'all' && enabledClients.length > 1 && (
                          <span className="text-[10px] font-semibold text-slate-500 truncate">{wf.clientName}</span>
                        )}
                      </div>
                      <p className="text-sm font-bold text-slate-900 truncate mt-1">{wf.name}</p>
                    </div>
                    <PendingApprovalBadge count={pending.total} label="Approval" testid={`badge-track-pending-${wf.id}`} />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <WorkflowStepper workflow={wf} deliverables={wfItems} compact />
                    <span className="text-[10px] font-semibold text-slate-500 shrink-0">{wfItems.length} asset{wfItems.length === 1 ? '' : 's'}</span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>
        </>
      )}

      <div className="grid grid-cols-2 @3xl:flex @3xl:flex-wrap items-center gap-2 mb-4">
        <div className="col-span-2 flex p-1 rounded-xl bg-white border border-slate-200 overflow-x-auto">
          {[['client_page', 'Client Page'], ['plan', 'Content plan'], ['tracker', 'Deliverables'], ['analytics', 'Analytics'], ['repository', 'Repository'], ...(showLog ? [['log', 'Reminder log']] : [])].map(([id, label]) => (
            <button key={id} data-testid={`button-view-${id}`} onClick={() => setView(id)} className={seg(activeView === id)}>{label}</button>
          ))}
        </div>
        {activeView !== 'repository' && activeView !== 'client_page' && (<>
        <div className="col-span-2 flex p-1 rounded-xl bg-white border border-slate-200 overflow-x-auto">
          {['All', ...TYPES].map(t => (
            <button key={t} data-testid={`filter-type-${t}`} onClick={() => setType(t)} className={seg(type === t)}>{t === 'All' ? 'All' : `${t}s`}</button>
          ))}
        </div>
        <select data-testid="select-filter-campaign" value={campaignF} onChange={e => setCampaignF(e.target.value)} className={`${inputCls} @3xl:!w-auto !py-2 min-w-0`} aria-label="Campaign filter">
          <option value="all">All campaigns</option>
          <option value={ALWAYS_ON_CAMPAIGN_ID}>{ALWAYS_ON_CAMPAIGN_LABEL}</option>
          <option value="unassigned">Unassigned</option>
          {visibleCampaigns.map(c => (
            <option key={c.id} value={c.id}>
              {clientF === 'all' && enabledClients.length > 1 ? `${c.clientName} · ` : ''}{c.name}{c.archived ? ' (Archived)' : ''}
            </option>
          ))}
        </select>
        <select data-testid="select-filter-stage" value={stageF} onChange={e => setStageF(e.target.value)} className={`${inputCls} @3xl:!w-auto !py-2 min-w-0`} aria-label="Stage filter">
          <option value="all">All stages</option>
          {Object.keys(STAGES).map(s => <option key={s} value={s}>{stageLabel(s)}</option>)}
        </select>
        {mode === 'team' && (
          <>
            <select data-testid="select-filter-owner" value={ownerF} onChange={e => setOwnerF(e.target.value)} className={`${inputCls} @3xl:!w-auto !py-2 min-w-0`} aria-label="Owner filter">
              <option value="all">All owners</option>
              {(boot.owners || []).map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
            <select data-testid="select-filter-deadline" value={deadlineF} onChange={e => setDeadlineF(e.target.value)} className={`${inputCls} @3xl:!w-auto !py-2 min-w-0`} aria-label="Deadline filter">
              <option value="all">Any deadline</option>
              <option value="week">Due within 7 days</option>
              <option value="overdue">Production overdue</option>
              <option value="none">No deadline</option>
            </select>
            <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 min-h-[40px]">
              <input data-testid="checkbox-show-archived" type="checkbox" checked={showArchived} onChange={e => setShowArchived(e.target.checked)} /> Archived
            </label>
          </>
        )}
        <button data-testid="button-refresh-studio" onClick={loadItems} className={`${btnGhost} justify-center`} aria-label="Refresh"><RefreshCw size={13} /></button>
        {mode === 'team' && canCreate && (
          <button data-testid="button-add-content" onClick={() => setEditing({})} className={`${btnPrimary} justify-center col-span-2 @3xl:col-span-1 @3xl:ml-auto`}><Plus size={14} /> Add content</button>
        )}
        </>)}
      </div>

      {missingLink && (
        <div className="mb-3"><ErrorBanner message="That deliverable is not available. It may be archived elsewhere, disabled, or outside your access." onRetry={() => setSelectedId(null)} /></div>
      )}
      {bootError && <div className="mb-3"><ErrorBanner message={`Could not refresh access: ${bootError}`} onRetry={loadBoot} /></div>}
      {loadError && <div className="mb-3"><ErrorBanner message={loadError} onRetry={loadItems} /></div>}

      {activeView === 'client_page' ? (
        <div data-testid="view-client-page" className={
          selected
            ? (detailExpanded ? 'grid grid-cols-1 gap-4 items-start' : '@4xl:grid @4xl:grid-cols-[minmax(380px,50%)_minmax(0,50%)] gap-4 items-start')
            : 'space-y-4'
        }>
          <div className={`min-w-0 space-y-4 ${selected && detailExpanded ? 'hidden' : ''}`}>
            {!activeClientPageClient ? (
              <section data-testid="section-client-directory" className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
                <div>
                  <h3 className="text-base font-extrabold text-slate-900">Select a Client Page</h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Choose a client to open their workspace split into <strong className="text-slate-700">BAU</strong> and <strong className="text-slate-700">Campaigns</strong>.
                  </p>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {enabledClients.map(c => {
                    const cItems = (items || []).filter(i => i.clientId === c.id && !i.archived);
                    const cBau = (workflowsByClient[c.id] || boot?.campaigns?.[c.id] || []).find(w => !w.archived && w.workflowType === 'bau');
                    const deckSt = cBau?.approvals?.deck?.status || 'draft';
                    return (
                      <button
                        key={c.id}
                        type="button"
                        data-testid={`card-client-page-${c.id}`}
                        onClick={() => { selectClient(c.id); setSelectedId(null); setSelectedBauFlightId(null); setSelectedCampaignWorkstreamId(null); }}
                        className="text-left rounded-2xl border border-slate-200 bg-white hover:border-indigo-500 hover:bg-indigo-50/30 p-4 transition-all space-y-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="h-9 w-9 rounded-xl bg-indigo-50 border border-indigo-100 flex items-center justify-center shrink-0">
                              <Building2 size={16} className="text-indigo-600" />
                            </div>
                            <div className="min-w-0">
                              <p className="text-sm font-extrabold text-slate-900 truncate">{c.name}</p>
                              <p className="text-[11px] text-slate-400">{boot?.configs?.[c.id]?.timezone || 'Asia/Kolkata'}</p>
                            </div>
                          </div>
                          <ArrowRight size={15} className="text-slate-400 shrink-0 mt-1" />
                        </div>
                        <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
                          <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-bold">
                            BAU: {cItems.length} item{cItems.length === 1 ? '' : 's'}
                          </span>
                          <span className={`px-2 py-0.5 rounded-full font-bold ${
                            deckSt === 'approved'
                              ? 'bg-emerald-50 text-emerald-700'
                              : deckSt === 'pending'
                                ? 'bg-amber-50 text-amber-700'
                                : 'bg-slate-100 text-slate-500'
                          }`}>
                            Deck: {deckSt === 'approved' ? 'Approved' : deckSt === 'pending' ? 'In Review' : 'Draft'}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>
            ) : (
              <>
                {/* Client Page Header + 2-Workstream Split (BAU | Campaigns) */}
                <section data-testid="section-client-page-header" className="rounded-2xl border border-slate-200 bg-white p-4 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      {enabledClients.length > 1 && (
                        <button
                          type="button"
                          data-testid="button-back-all-clients"
                          onClick={() => { selectClient('all'); setSelectedId(null); setSelectedBauFlightId(null); setSelectedCampaignWorkstreamId(null); }}
                          className={`${btnGhost} !py-1.5 !px-2.5 text-xs`}
                        >
                          <ArrowLeft size={13} /> Clients
                        </button>
                      )}
                      <div className="min-w-0">
                        <h3 className="text-base font-extrabold text-slate-900 truncate">{activeClientPageClient.name}</h3>
                        <p className="text-[11px] text-slate-400">
                          Client Page · {boot?.configs?.[activeClientPageClient.id]?.timezone || 'Asia/Kolkata'}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => { loadItems(); loadWorkflows(); }}
                      className={`${btnGhost} !py-1.5 !px-2.5 text-xs`}
                      aria-label="Refresh client page"
                    >
                      <RefreshCw size={13} /> Refresh
                    </button>
                  </div>

                  {/* Three Workstream Split Cards: BAU | Campaigns | Change Log */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3" role="tablist" aria-label="Client workstreams">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={workstream === 'bau'}
                      data-testid="button-workstream-bau"
                      onClick={() => setWorkstream('bau')}
                      className={`text-left rounded-2xl border p-4 transition-all ${
                        workstream === 'bau'
                          ? 'border-indigo-600 bg-indigo-50 ring-1 ring-indigo-200 shadow-xs'
                          : 'border-slate-200 bg-white hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <div className={`h-8 w-8 rounded-xl flex items-center justify-center ${workstream === 'bau' ? 'bg-indigo-600 text-white' : 'bg-indigo-50 text-indigo-600'}`}>
                            <CalendarDays size={16} />
                          </div>
                          <div>
                            <p className="text-sm font-extrabold text-slate-900">BAU</p>
                            <p className="text-[11px] text-slate-500">Excel calendar, mapped assets, deck &amp; final approvals</p>
                          </div>
                        </div>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-100 text-indigo-700 shrink-0">
                          {(items || []).filter(i => i.clientId === activeClientPageClient.id && !i.archived).length} posts
                        </span>
                      </div>
                    </button>

                    <button
                      type="button"
                      role="tab"
                      aria-selected={workstream === 'campaigns'}
                      data-testid="button-workstream-campaigns"
                      onClick={() => setWorkstream('campaigns')}
                      className={`text-left rounded-2xl border p-4 transition-all ${
                        workstream === 'campaigns'
                          ? 'border-indigo-600 bg-indigo-50 ring-1 ring-indigo-200 shadow-xs'
                          : 'border-slate-200 bg-white hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <div className={`h-8 w-8 rounded-xl flex items-center justify-center ${workstream === 'campaigns' ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600'}`}>
                            <Megaphone size={16} />
                          </div>
                          <div>
                            <p className="text-sm font-extrabold text-slate-900">Campaigns</p>
                            <p className="text-[11px] text-slate-500">Deck first -&gt; content -&gt; calendar merge &amp; influencer plans</p>
                          </div>
                        </div>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-100 text-indigo-700 shrink-0">
                          {activeClientCampaignTracks.length} campaign{activeClientCampaignTracks.length === 1 ? '' : 's'}
                        </span>
                      </div>
                    </button>

                    <button
                      type="button"
                      role="tab"
                      aria-selected={workstream === 'changelog'}
                      data-testid="button-workstream-changelog"
                      onClick={() => setWorkstream('changelog')}
                      className={`text-left rounded-2xl border p-4 transition-all ${
                        workstream === 'changelog'
                          ? 'border-indigo-600 bg-indigo-50 ring-1 ring-indigo-200 shadow-xs'
                          : 'border-slate-200 bg-white hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <div className={`h-8 w-8 rounded-xl flex items-center justify-center ${workstream === 'changelog' ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600'}`}>
                            <Clock size={16} />
                          </div>
                          <div>
                            <p className="text-sm font-extrabold text-slate-900">Change Log</p>
                            <p className="text-[11px] text-slate-500">Timeline of all approvals, rejections, uploads &amp; shares</p>
                          </div>
                        </div>
                      </div>
                    </button>
                  </div>
                </section>

                {/* Assets / Brief / PPT Shared by Client (uploaded via Client Portal or added by team) */}
                <ClientSharedInputsSection
                  api={api}
                  clientId={activeClientPageClient.id}
                  clientName={activeClientPageClient.name}
                  workflow={activeClientBauWorkflow}
                  workflows={workflowsByClient[activeClientPageClient.id] || boot?.campaigns?.[activeClientPageClient.id] || []}
                  canUpload={editable.has(activeClientPageClient.id)}
                  isClientPortal={false}
                  readOnly={false}
                  onEnsureWorkflow={() => ensureBauWorkflow(activeClientPageClient)}
                  onWorkflowUpdated={(wf) => { upsertWorkflow(wf); loadWorkflows(); }}
                />

                {workstream === 'changelog' ? (
                  <ClientChangeLog
                    api={api}
                    clientId={activeClientPageClient.id}
                    clientName={activeClientPageClient.name}
                    tz={boot?.configs?.[activeClientPageClient.id]?.timezone || 'Asia/Kolkata'}
                    canArchive={editable.has(activeClientPageClient.id)}
                  />
                ) : workstream === 'bau' ? (
                  <BauWorkstreamPanel
                    api={api}
                    boot={boot}
                    client={activeClientPageClient}
                    canEdit={editable.has(activeClientPageClient.id)}
                    items={(items || []).filter(i => i.clientId === activeClientPageClient.id && !i.archived)}
                    bauWorkflow={activeClientBauWorkflow}
                    bauFlights={activeClientBauFlights}
                    selectedFlightId={selectedBauFlightId}
                    onSelectFlight={setSelectedBauFlightId}
                    onCreateFlight={createBauFlight}
                    month={month}
                    onChangeMonth={setMonth}
                    onEnsureBauWorkflow={ensureBauWorkflow}
                    onRefresh={async () => { await Promise.all([loadItems(), loadWorkflows()]); }}
                    onSelectDeliverable={(item) => setSelectedId(item.id)}
                    onOpenNewDeliverable={async () => {
                      const wf = activeClientBauWorkflow || await ensureBauWorkflow(activeClientPageClient);
                      setEditing({ clientId: activeClientPageClient.id, campaignId: wf?.id || '' });
                    }}
                  />
                ) : (
                  <CampaignsWorkstreamPanel
                    api={api}
                    boot={boot}
                    client={activeClientPageClient}
                    canEdit={editable.has(activeClientPageClient.id)}
                    items={(items || []).filter(i => i.clientId === activeClientPageClient.id && !i.archived)}
                    campaigns={activeClientCampaignTracks}
                    bauFlights={activeClientBauFlights}
                    selectedCampaignId={selectedCampaignWorkstreamId}
                    onSelectCampaign={setSelectedCampaignWorkstreamId}
                    onCreateCampaign={createCampaignTrack}
                    month={month}
                    onChangeMonth={setMonth}
                    onWorkflowUpdated={(wf) => { upsertWorkflow(wf); loadWorkflows(); }}
                    onRefresh={async () => { await Promise.all([loadItems(), loadWorkflows()]); }}
                    onSelectDeliverable={(item) => setSelectedId(item.id)}
                    onOpenNewDeliverable={(cp) => {
                      setEditing({ clientId: activeClientPageClient.id, campaignId: cp?.id || '' });
                    }}
                    onOpenExcelImport={(cid, wfId) => setImportingCalendar({ clientId: cid, workflowId: wfId })}
                  />
                )}
              </>
            )}
          </div>

          {selected && (
            <div className={detailExpanded
              ? 'fixed inset-0 z-[120] bg-slate-50 overflow-y-auto p-3 sm:p-6'
              : 'fixed inset-0 z-[110] bg-white overflow-y-auto @4xl:static @4xl:z-auto @4xl:bg-transparent @4xl:overflow-visible @4xl:sticky @4xl:top-3'
            }>
              <div className={detailExpanded ? 'max-w-7xl mx-auto' : ''}>
                <Detail
                  key={selected.id}
                  item={selected}
                  api={api}
                  boot={boot}
                  mode={mode}
                  editable={editable.has(selected.clientId)}
                  clientName={clientName(selected.clientId)}
                  ownerName={ownerName}
                  campaign={campaignInfo(selected.clientId, selected.campaignId)}
                  currentUser={currentUser}
                  stageNav={stageNav}
                  expanded={detailExpanded}
                  onToggleExpand={() => setDetailExpanded(v => !v)}
                  onClose={() => { setSelectedId(null); setDetailExpanded(true); }}
                  onChange={upsert}
                  onEdit={() => setEditing(selected)}
                  onDuplicated={(d) => { upsert(d); setSelectedId(d.id); }}
                  onReload={loadItems}
                />
              </div>
            </div>
          )}
        </div>
      ) : activeView === 'repository' ? (
        <div className="min-w-0 bg-white rounded-2xl border border-slate-200 p-3 @3xl:p-5">
          <StudioRepository
            api={api}
            boot={boot}
            enabledClients={enabledClients}
            editable={editable}
            clientFilter={clientF}
            onCampaignCreated={handleCampaignCreated}
          />
        </div>
      ) : activeView === 'analytics' ? (
        <div className="min-w-0 bg-white rounded-2xl border border-slate-200 p-4 @3xl:p-5">
          <ReviewAnalyticsView items={filtered} />
        </div>
      ) : (
      <div className={
        selected
          ? (detailExpanded ? 'grid grid-cols-1 gap-4 items-start' : '@4xl:grid @4xl:grid-cols-[minmax(340px,42%)_minmax(0,58%)] gap-4 items-start')
          : '@4xl:grid @4xl:grid-cols-[minmax(0,1fr)_280px] gap-4 items-start'
      }>
        <div className={`min-w-0 bg-white rounded-2xl border border-slate-200 p-2.5 @3xl:p-4 ${selected && detailExpanded ? 'hidden' : ''}`}>
          {activeView === 'log' ? <StudioReminderLog api={api} boot={boot} clientFilter={clientF} /> : items === null ? <SkeletonList /> : activeView === 'workflows' ? (
            activeWorkflow ? (
              <WorkflowDetailPanel
                api={api}
                boot={boot}
                workflow={activeWorkflow}
                deliverables={(items || []).filter(i => i.clientId === activeWorkflow.clientId && i.campaignId === activeWorkflow.id && (showArchived || !i.archived))}
                allWorkflows={scopedWorkflows}
                editable={editable.has(activeWorkflow.clientId)}
                clientName={clientName(activeWorkflow.clientId)}
                isClientView={false}
                selectedDeliverableId={selectedId}
                onWorkflowUpdated={(wf) => handleCampaignCreated(wf.clientId || activeWorkflow.clientId, wf)}
                onReloadDeliverables={() => { loadItems(); loadWorkflows(); }}
                onOpenDeliverable={setSelectedId}
                onCreateDeliverable={(wf) => setEditing({ clientId: wf.clientId, campaignId: wf.id })}
                onOpenCalendarImport={(wf) => setImportingCalendar({ clientId: wf.clientId, workflowId: wf.id })}
                onEditWorkflow={(wf) => setEditingWorkflow(wf)}
              />
            ) : (
              <EmptyState
                icon={<Layers size={20} />}
                title="Select a BAU or Campaign track above"
                body="Click any colour-coded track card above to manage its inputs, calendar and deck approvals, influencer plans, deliverable assets, and timestamp tracker."
              />
            )
          ) : activeView === 'campaigns' ? (
            <CampaignsOverview
              api={api}
              boot={boot}
              items={filtered}
              enabledClients={enabledClients}
              editable={editable}
              clientName={clientName}
              selectedId={selectedId}
              onOpen={setSelectedId}
              onFilterCampaign={(cid) => { setCampaignF(cid || 'unassigned'); setView('tracker'); }}
              onItemsUpdated={(updatedList) => {
                if (updatedList?.length) {
                  setItems(prev => {
                    const byId = new Map(updatedList.map(u => [u.id, u]));
                    return (prev || []).map(x => byId.get(x.id) || x);
                  });
                }
              }}
            />
          ) : activeView === 'plan' ? (
            <section aria-label="Content calendar">
              <div className="flex flex-wrap items-center gap-x-1 gap-y-2 mb-4">
                <button data-testid="button-month-prev" onClick={() => setMonth(m => shiftMonth(m, -1))} className="p-2.5 @3xl:p-1.5 rounded-lg hover:bg-slate-100" aria-label="Previous month"><ChevronLeft size={16} /></button>
                <h3 data-testid="text-month" className="text-lg @3xl:text-xl font-bold mx-1">{monthTitle(month)}</h3>
                <button data-testid="button-month-next" onClick={() => setMonth(m => shiftMonth(m, 1))} className="p-2.5 @3xl:p-1.5 rounded-lg hover:bg-slate-100" aria-label="Next month"><ChevronRight size={16} /></button>
                <span data-testid="text-month-count" className="text-xs text-slate-400 ml-1">{monthItems.length} item{monthItems.length === 1 ? '' : 's'}</span>
                <button data-testid="button-month-today" onClick={() => setMonth(nowMonth())} className="text-xs font-semibold text-indigo-600 hover:underline px-2 py-2">Today</button>
                <div className="flex p-0.5 rounded-lg bg-slate-100 w-full @3xl:w-auto @3xl:ml-2" role="tablist" aria-label="Content plan layout">
                  {[['list', 'List', LayoutList], ['calendar', 'Calendar', CalendarDays]].map(([id, label, Icon]) => (
                    <button key={id} type="button" role="tab" aria-selected={planLayout === id} data-testid={`button-plan-layout-${id}`} onClick={() => setPlanLayout(id)}
                      className={`flex-1 justify-center px-2.5 py-2 @3xl:py-1 rounded-md text-xs font-bold flex items-center gap-1 ${planLayout === id ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>
                      <Icon size={12} /> {label}
                    </button>
                  ))}
                </div>
              </div>
              {planLayout === 'list' && <div className="mb-4"><StudioDeadlineLegend /></div>}
              {planLayout === 'calendar' ? (
                <StudioCalendar items={filtered} month={month} todayKey={utcToLocal(new Date().toISOString(), 'Asia/Kolkata').date}
                  selectedId={selectedId} onOpen={setSelectedId} clientName={clientName} campaignColorFor={campaignColorFor} />
              ) : groups.length === 0 ? (
                <EmptyState icon={<CalendarDays size={20} />} title="Nothing planned this month" body={unscheduled.length ? `${unscheduled.length} deliverable(s) still need a posting date. See the Deliverables view.` : 'Adjust filters or add content.'} />
              ) : (
                <>
                  <div className="hidden @3xl:grid grid-cols-[120px_minmax(0,1fr)_160px_150px] gap-3 px-2 mb-2 text-[10px] font-bold uppercase tracking-widest text-slate-400">
                    <span /><span className="pl-3">Content · Stage</span><span>Platform · Time</span><span>Status · Schedule</span>
                  </div>
                  <div className="space-y-3">
                    {groups.map(([k, list]) => (
                      <div key={k} className="@3xl:grid @3xl:grid-cols-[120px_minmax(0,1fr)] gap-3">
                        <DateBadge dayKeyStr={k} item={list[0]} items={list} count={list.length} now={now} />
                        <div className="space-y-2 mt-2 @3xl:mt-0">
                          {list.map(i => <Row key={i.id} i={i} active={i.id === selectedId} onOpen={() => setSelectedId(i.id)} clientName={clientName(i.clientId)} campaign={campaignInfo(i.clientId, i.campaignId)} />)}
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </section>
          ) : (
            <section aria-label="Deliverables tracker" className="space-y-4">
              {filtered.length === 0 ? (
                <EmptyState icon={<LayoutList size={20} />} title="No deliverables match" body="Change filters, or add content to start tracking." />
              ) : (
                <div className="rounded-2xl border border-slate-200 bg-white/70 overflow-hidden">
                  <div className={`hidden @3xl:grid gap-2 px-3 py-2 text-[10px] font-black uppercase tracking-widest text-slate-400 border-b border-slate-200 ${
                    selected ? 'grid-cols-[minmax(0,1.2fr)_minmax(150px,1fr)]' : 'grid-cols-[1.8fr_0.9fr_0.9fr_1fr_1.4fr]'
                  }`}>
                    <span>Deliverable</span>
                    {!selected && <><span>Owner</span><span>Production due</span><span>Posting</span></>}
                    <span>Stage pipeline</span>
                  </div>
                  {[...filtered].sort((a, b) => String(a.productionDueDate || '9').localeCompare(String(b.productionDueDate || '9'))).map(i => {
                    const camp = campaignInfo(i.clientId, i.campaignId);
                    return (
                    <div
                      key={i.id}
                      role="button"
                      tabIndex={0}
                      data-testid={`row-deliverable-${i.id}`}
                      onClick={() => setSelectedId(i.id)}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelectedId(i.id); } }}
                      className={`w-full text-left cursor-pointer grid grid-cols-1 gap-1.5 @3xl:gap-2 px-3 py-2.5 border-b border-slate-100 last:border-0 hover:bg-indigo-50 transition-colors items-center ${
                        selected ? '@3xl:grid-cols-[minmax(0,1.2fr)_minmax(150px,1fr)]' : '@3xl:grid-cols-[1.8fr_0.9fr_0.9fr_1fr_1.4fr]'
                      } ${i.id === selectedId ? 'bg-indigo-50' : ''} ${i.archived ? 'opacity-60' : ''}`}
                    >
                      <span className="min-w-0">
                        <span className="block text-sm font-bold truncate">{i.title}</span>
                        <span className="block text-[11px] text-slate-500 truncate">
                          {clientName(i.clientId)} · {i.type}{camp ? ` · ${camp.name}${camp.archived ? ' (Archived)' : ''}` : ''}
                        </span>
                        {selected && (
                          <span className="block text-[10px] text-slate-400 truncate mt-0.5">
                            {mode === 'team' ? `${ownerName(i.ownerId)} · ` : ''}{i.plannedAt ? `${fmtInstant(i.plannedAt, i.timezone)} ${tzShort(i.timezone)}` : 'Unscheduled'}
                          </span>
                        )}
                      </span>
                      {!selected && (
                        <>
                          <span className="text-xs text-slate-600 truncate">{mode === 'team' ? ownerName(i.ownerId) : ''}</span>
                          <span className="text-xs text-slate-600">{mode === 'team' ? (i.productionDueDate || 'Not set') : ''}</span>
                          <span className="text-xs text-slate-600">{i.plannedAt ? `${fmtInstant(i.plannedAt, i.timezone)} ${tzShort(i.timezone)}` : 'Unscheduled'}</span>
                        </>
                      )}
                      <span className="flex items-center justify-between gap-2 flex-wrap">
                        <StageStepper item={i} compact onSelectStage={(step) => openAtStage(i, step)} />
                        <UrgencyTag u={urgency(i)} />
                      </span>
                    </div>
                  ); })}
                </div>
              )}
              <div>
                <h3 className="cs-display text-xl mb-2">Without a posting date <span className="text-sm text-slate-400">({unscheduled.length})</span></h3>
                {unscheduled.length === 0 ? <p className="text-xs text-slate-400">Every deliverable has a planned post time.</p> : (
                  <div className="space-y-1.5">{unscheduled.map(i => <Row key={i.id} i={i} active={i.id === selectedId} onOpen={() => setSelectedId(i.id)} onSelectStage={(step) => openAtStage(i, step)} clientName={clientName(i.clientId)} campaign={campaignInfo(i.clientId, i.campaignId)} />)}</div>
                )}
              </div>
            </section>
          )}
        </div>

        {selected ? (
          <div className={detailExpanded
            ? 'fixed inset-0 z-[120] bg-slate-50 overflow-y-auto p-3 sm:p-6'
            : 'fixed inset-0 z-[110] bg-white overflow-y-auto @4xl:static @4xl:z-auto @4xl:bg-transparent @4xl:overflow-visible @4xl:sticky @4xl:top-3'
          }>
            <div className={detailExpanded ? 'max-w-7xl mx-auto' : ''}>
              <Detail
                key={selected.id}
                item={selected}
                api={api}
                boot={boot}
                mode={mode}
                editable={editable.has(selected.clientId)}
                clientName={clientName(selected.clientId)}
                ownerName={ownerName}
                campaign={campaignInfo(selected.clientId, selected.campaignId)}
                currentUser={currentUser}
                stageNav={stageNav}
                expanded={detailExpanded}
                onToggleExpand={() => setDetailExpanded(v => !v)}
                onClose={() => { setSelectedId(null); setDetailExpanded(true); }}
                onChange={upsert}
                onEdit={() => setEditing(selected)}
                onDuplicated={(d) => { upsert(d); setSelectedId(d.id); }}
                onReload={loadItems}
              />
            </div>
          </div>
        ) : (
          <div className="hidden @4xl:block rounded-3xl border border-dashed border-slate-200 p-8 text-center text-xs text-slate-400">
            <Sparkles size={18} className="mx-auto mb-2 text-indigo-600" /> Select a deliverable to see assets, approvals and conversations.
          </div>
        )}
      </div>
      )}

      {editing && (
        <Editor api={api} boot={boot} item={editing.id ? editing : null}
          clients={enabledClients.filter(c => editable.has(c.id))}
          defaultClient={editing.clientId || (clientF !== 'all' && editable.has(clientF) ? clientF : null)}
          defaultCampaignId={editing.campaignId || ''}
          onCampaignCreated={handleCampaignCreated}
          onClose={() => setEditing(null)}
          onSaved={(d) => { upsert(d); setEditing(null); setSelectedId(d.id); }} />
      )}
      {creatingWorkflowClientId && (
        <WorkflowCreateModal
          api={api}
          clientId={creatingWorkflowClientId}
          onClose={() => setCreatingWorkflowClientId(null)}
          onCreated={(cid, wf) => {
            handleCampaignCreated(cid, wf);
            setSelectedWorkflowId(wf.id);
            setView('workflows');
          }}
        />
      )}
      {editingWorkflow && (
        <WorkflowEditModal
          api={api}
          clientId={editingWorkflow.clientId}
          workflow={editingWorkflow}
          onClose={() => setEditingWorkflow(null)}
          onUpdated={(wf) => handleCampaignCreated(wf.clientId || editingWorkflow.clientId, wf)}
        />
      )}
      {importingCalendar && (
        <CalendarImportModal
          api={api}
          boot={boot}
          clientId={importingCalendar.clientId}
          defaultWorkflowId={importingCalendar.workflowId}
          workflows={workflowsByClient[importingCalendar.clientId] || boot?.campaigns?.[importingCalendar.clientId] || []}
          onClose={() => setImportingCalendar(null)}
          onImported={() => { loadItems(); loadWorkflows(); }}
        />
      )}
      </>)}
    </div>
  );
}

const rowTone = (i) => {
  const u = urgency(i);
  // Rows stay neutral; urgency is a thin left accent only.
  if (u === 'overdue' || u === 'soon') return 'bg-white border-slate-200 border-l-4 border-l-red-400';
  return 'bg-white border-slate-200';
};
const typeChip = { Post: 'bg-indigo-50 text-indigo-600', Reel: 'bg-slate-100 text-slate-600', Story: 'bg-slate-100 text-slate-600' };

function DateBadge({ dayKeyStr, item, items, count, now }) {
  const [y, m, d] = dayKeyStr.split('-').map(Number);
  const wd = new Intl.DateTimeFormat('en-IN', { weekday: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d))).toUpperCase();
  const tone = DEADLINE_TONES[mostUrgentStudioTone(items, now)];
  return (
    <div className="flex items-start gap-2">
      <div title={tone.label} className={`w-11 shrink-0 rounded-xl border text-center py-1 ${tone.badge}`}>
        <p className="text-[9px] font-bold">{wd}</p>
        <p className="text-lg font-bold leading-tight">{d}</p>
      </div>
      <div className="pt-1">
        <p className="text-xs font-semibold text-slate-800">{relativeDay(item.plannedAt, item.timezone)}</p>
        <p className="text-[10px] text-slate-400">{count} item{count === 1 ? '' : 's'}</p>
      </div>
    </div>
  );
}

function StatusPill({ i }) {
  const u = urgency(i);
  if (u === 'overdue') return <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-red-200 bg-white text-[10px] font-semibold text-red-600"><i className="w-1.5 h-1.5 rounded-full bg-red-500" />Overdue</span>;
  if (u === 'soon') return <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-red-200 bg-white text-[10px] font-semibold text-red-600"><i className="w-1.5 h-1.5 rounded-full bg-red-500" />Close to post date</span>;
  if (i.stage === 'final_approved') return <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-emerald-200 bg-white text-[10px] font-semibold text-emerald-600"><i className="w-1.5 h-1.5 rounded-full bg-emerald-500" />Approved</span>;
  if (i.stage === 'internal_draft') return <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-slate-200 bg-white text-[10px] font-semibold text-slate-500"><i className="w-1.5 h-1.5 rounded-full bg-slate-400" />Draft</span>;
  return <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-amber-200 bg-white text-[10px] font-semibold text-amber-600"><i className="w-1.5 h-1.5 rounded-full bg-amber-500" />WIP / Awaiting</span>;
}

function CampaignsOverview({ api, boot, items, enabledClients, editable, clientName, selectedId, onOpen, onFilterCampaign, onItemsUpdated }) {
  const [busyKey, setBusyKey] = useState(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState(null); // { key, clientId, campaignId, campaignName, action }

  const clientNames = useMemo(() => Object.fromEntries((enabledClients || []).map(c => [c.id, c.name])), [enabledClients]);
  const groups = useMemo(() => groupDeliverablesByCampaign(items, boot, clientNames), [items, boot, clientNames]);
  const multiClient = enabledClients.length > 1;

  const hasDefaults = (d) => !!(d && ((d.platforms?.length) || (d.hashtags?.length) || d.previewSpecId || d.profileHandle || d.profileName));

  const runBulk = async (group, action) => {
    if (!group.campaignId) return;
    setBusyKey(`${group.key}:${action}`);
    setError('');
    setNotice('');
    setConfirming(null);
    try {
      const res = await api.campaignBulkAction(group.clientId, group.campaignId, { action });
      if (res.updated?.length) onItemsUpdated?.(res.updated);
      const label = action === 'share' ? 'Shared' : action === 'unshare' ? 'Unshared' : action === 'archive' ? 'Archived' : action === 'restore' ? 'Restored' : 'Applied defaults to';
      setNotice(`${label} ${res.updatedCount} deliverable${res.updatedCount === 1 ? '' : 's'} in ${group.campaignName}${res.skippedCount ? ` (${res.skippedCount} skipped)` : ''}.`);
    } catch (err) {
      setError(err.message || 'Bulk action failed.');
    } finally {
      setBusyKey(null);
    }
  };

  if (groups.length === 0) {
    return <EmptyState icon={<Tag size={20} />} title="No campaigns match" body="Adjust filters or add content to see deliverables grouped by campaign." />;
  }

  return (
    <section aria-label="Campaigns overview" data-testid="panel-campaigns-overview" className="space-y-4">
      {notice && (
        <div data-testid="status-campaign-bulk-notice" className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 flex items-center justify-between gap-2">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice('')} className="text-emerald-700 hover:underline">Dismiss</button>
        </div>
      )}
      {error && <ErrorBanner message={error} />}

      {groups.map(g => {
        const canEditGroup = !!g.campaignId && editable.has(g.clientId);
        const defs = g.defaults;
        const showDefaultsBtn = canEditGroup && !g.isAlwaysOn && hasDefaults(defs);
        const isConfirm = confirming?.key === g.key;
        return (
          <div key={g.key} data-testid={`card-campaign-group-${g.campaignId || 'unassigned'}`} className="rounded-2xl border border-slate-200 bg-slate-50/50 p-3.5 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <Tag size={14} className={g.campaignId ? 'text-indigo-600 shrink-0' : 'text-slate-400 shrink-0'} />
                  <h3 className="text-sm font-black text-slate-900 truncate">
                    {multiClient ? `${g.clientName} · ` : ''}{g.campaignName}
                  </h3>
                  {g.archived && <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-slate-200 text-slate-600">Archived</span>}
                  {g.isAlwaysOn && <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-indigo-100 text-indigo-700">Brand-wide</span>}
                </div>
                <div className="flex flex-wrap items-center gap-1.5 mt-1.5 text-[11px] font-semibold">
                  <span className="px-2 py-0.5 rounded-full bg-white border border-slate-200 text-slate-700">{g.counts.total} total</span>
                  {g.counts.draft > 0 && <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">{g.counts.draft} draft</span>}
                  {g.counts.review > 0 && <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800">{g.counts.review} in review</span>}
                  {g.counts.approved > 0 && <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700">{g.counts.approved} approved</span>}
                  {g.counts.scheduled > 0 && <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700">{g.counts.scheduled} scheduled</span>}
                  {g.counts.shared > 0 && <span className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-700">{g.counts.shared} shared</span>}
                  {g.counts.archived > 0 && <span className="px-2 py-0.5 rounded-full bg-slate-200 text-slate-600">{g.counts.archived} archived</span>}
                </div>
                {hasDefaults(defs) && (
                  <div className="flex flex-wrap items-center gap-1.5 mt-1.5 text-[11px] text-slate-500">
                    <span className="font-bold text-slate-600">Defaults:</span>
                    {defs.platforms?.length > 0 && <span>{defs.platforms.join(', ')}</span>}
                    {defs.profileHandle && <span>· {defs.profileHandle}</span>}
                    {defs.hashtags?.length > 0 && <span>· {defs.hashtags.slice(0, 4).join(' ')}{defs.hashtags.length > 4 ? ` +${defs.hashtags.length - 4}` : ''}</span>}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  data-testid={`button-filter-campaign-${g.campaignId || 'unassigned'}`}
                  onClick={() => onFilterCampaign(g.campaignId)}
                  className={`${btnGhost} !py-1 !px-2 text-[11px]`}
                >
                  Open in tracker
                </button>
                {canEditGroup && (
                  <>
                    <button
                      type="button"
                      data-testid={`button-bulk-share-${g.campaignId}`}
                      disabled={!!busyKey}
                      onClick={() => runBulk(g, 'share')}
                      className={`${btnGhost} !py-1 !px-2 text-[11px]`}
                    >
                      <Share2 size={11} /> Share all
                    </button>
                    <button
                      type="button"
                      data-testid={`button-bulk-unshare-${g.campaignId}`}
                      disabled={!!busyKey}
                      onClick={() => setConfirming({ key: g.key, group: g, action: 'unshare' })}
                      className={`${btnGhost} !py-1 !px-2 text-[11px]`}
                    >
                      <EyeOff size={11} /> Unshare
                    </button>
                    {showDefaultsBtn && (
                      <button
                        type="button"
                        data-testid={`button-bulk-defaults-${g.campaignId}`}
                        disabled={!!busyKey}
                        onClick={() => runBulk(g, 'apply_defaults')}
                        className={`${btnGhost} !py-1 !px-2 text-[11px]`}
                      >
                        <Sparkles size={11} /> Apply defaults
                      </button>
                    )}
                    <button
                      type="button"
                      data-testid={`button-bulk-archive-${g.campaignId}`}
                      disabled={!!busyKey}
                      onClick={() => setConfirming({ key: g.key, group: g, action: 'archive' })}
                      className={`${btnGhost} !py-1 !px-2 text-[11px]`}
                    >
                      <Archive size={11} /> Archive all
                    </button>
                    {g.counts.archived > 0 && (
                      <button
                        type="button"
                        data-testid={`button-bulk-restore-${g.campaignId}`}
                        disabled={!!busyKey}
                        onClick={() => runBulk(g, 'restore')}
                        className={`${btnGhost} !py-1 !px-2 text-[11px]`}
                      >
                        <ArchiveRestore size={11} /> Restore
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>

            {isConfirm && (
              <div data-testid={`confirm-bulk-${g.campaignId}`} className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
                <span>
                  {confirming.action === 'archive'
                    ? `Archive all active deliverables in "${g.campaignName}"?`
                    : `Unshare all shared deliverables in "${g.campaignName}" and reset pending approvals?`}
                </span>
                <div className="flex items-center gap-1.5">
                  <button type="button" onClick={() => setConfirming(null)} className={`${btnGhost} !py-1 !px-2 text-[11px]`}>Cancel</button>
                  <button
                    type="button"
                    data-testid={`button-confirm-bulk-${g.campaignId}`}
                    disabled={!!busyKey}
                    onClick={() => runBulk(g, confirming.action)}
                    className={`${btnPrimary} !py-1 !px-2.5 text-[11px]`}
                  >
                    Confirm
                  </button>
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              {g.items.map(i => (
                <Row key={i.id} i={i} active={i.id === selectedId} onOpen={() => onOpen(i.id)} clientName={clientName(i.clientId)} campaign={null} />
              ))}
            </div>
          </div>
        );
      })}
    </section>
  );
}

function Row({ i, active, onOpen, onSelectStage, clientName, campaign }) {
  const needsApproval = isDeliverablePendingApproval(i);
  const campColor = campaign?.color ? resolveWorkflowColor(campaign.color) : null;
  return (
    <div
      role="button"
      tabIndex={0}
      data-testid={`card-content-${i.id}`}
      onClick={onOpen}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen?.(); } }}
      className={`w-full text-left cursor-pointer grid grid-cols-[auto_minmax(0,1fr)] @3xl:grid-cols-[auto_minmax(0,1fr)_140px_150px] items-center gap-x-3 gap-y-1 rounded-xl border px-3 py-2.5 transition-colors ${rowTone(i)} ${needsApproval ? 'border-amber-300 bg-amber-50' : ''} ${active ? '!bg-indigo-50 border-indigo-200' : 'hover:bg-slate-50'} ${i.archived ? 'opacity-60' : ''}`}
      style={campColor ? { borderLeftWidth: '4px', borderLeftColor: campColor } : undefined}
    >
      <span className={`w-6 h-6 rounded-md text-[10px] font-bold flex items-center justify-center ${typeChip[i.type] || 'bg-slate-100 text-slate-600'}`}>{(i.type || '?')[0]}</span>
      <span className="min-w-0">
        <span className="flex items-center gap-1.5 text-sm font-semibold truncate">
          {campColor && <WorkflowColorDot color={campColor} size="w-2 h-2" />}
          <span className="truncate">{i.title}</span>
          {needsApproval && (
            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-amber-100 border border-amber-300 text-[9px] font-black uppercase text-amber-900 shrink-0">
              <AlertCircle size={9} /> Approval
            </span>
          )}
        </span>
        <span className="block text-[11px] text-slate-500 truncate">{clientName} · {stageLabel(i.stage)}{campaign ? ` · ${campaign.name}${campaign.archived ? ' (Archived)' : ''}` : ''}</span>
      </span>
      <span className="col-start-2 @3xl:col-start-auto min-w-0">
        <span className="block text-xs text-slate-700 truncate">{(i.platforms || []).join(' · ') || 'No platforms'}</span>
        <span className="block text-[11px] text-slate-400">{i.plannedAt ? `${fmtInstant(i.plannedAt, i.timezone, { day: undefined, month: undefined })} ${tzShort(i.timezone)}` : 'No posting date'}</span>
      </span>
      <span className="col-start-2 @3xl:col-start-auto flex items-center justify-between gap-1.5">
        <StageStepper item={i} compact onSelectStage={(step) => (onSelectStage ? onSelectStage(step) : onOpen?.())} />
      </span>
    </div>
  );
}

function Detail({ item, api, boot, mode, editable, clientName, ownerName, campaign, currentUser, stageNav, expanded, onToggleExpand, onClose, onChange, onEdit, onDuplicated, onReload }) {
  const [tab, setTab] = useState(() => stageNav?.tab || 'preview');
  const [activeStepId, setActiveStepId] = useState(() => stageNav?.stepId || null);
  const [seekRequest, setSeekRequest] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [warning, setWarning] = useState('');
  const [dialog, setDialog] = useState(null);
  const preview = mode === 'client';
  const canAct = editable && !preview;
  const visibleToClient = clientVisible(item);

  useEffect(() => {
    if (stageNav?.tab) {
      setTab(stageNav.tab);
      setActiveStepId(stageNav.stepId || null);
    }
  }, [stageNav?.seq, stageNav?.tab, stageNav?.stepId]);

  const run = async (label, body, after) => {
    setBusy(label); setError(''); setNotice(''); setWarning('');
    try {
      const d = await api.action(item.clientId, item.id, { revision: item.revision, ...body });
      if (body.action === 'duplicate') onDuplicated(d.deliverable); else onChange(d.deliverable);
      after?.(d.deliverable);
      // Saved, but notification enqueue failed: warn; never retry the saved mutation.
      if (d.emailError) setWarning(d.emailError);
      return true;
    } catch (e) {
      setError(e.message);
      if (e.status === 409) onReload();
      return false;
    } finally { setBusy(''); }
  };

  const tabs = preview
    ? [['overview', 'Overview'], ['preview', 'Preview'], ['assets', 'Assets'], ['approvals', 'Approvals'], ['chat', 'Client chat']]
    : [['overview', 'Overview'], ['preview', 'Preview'], ['assets', 'Assets'], ['approvals', 'Approvals'], ['chat', 'Chat'], ['history', 'History']];

  const compactActionCls = 'inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 bg-white text-slate-700 text-[11px] font-semibold hover:bg-slate-50 disabled:opacity-50 transition-colors';

  return (
    <article data-testid="panel-deliverable-detail" className="cs-rise @4xl:rounded-2xl @4xl:border border-slate-200 bg-white @4xl:shadow-sm min-h-full @4xl:min-h-0">
      <header className="px-4 py-3 border-b border-slate-200 space-y-2.5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex items-start gap-2 min-w-0 flex-1">
            <button data-testid="button-close-detail" onClick={onClose} className="p-1 -ml-1 mt-0.5 rounded-full hover:bg-slate-100 shrink-0" aria-label="Close detail"><X size={15} /></button>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 flex-wrap text-[10px] font-black uppercase tracking-[0.14em] text-slate-400">
                <span>{item.type} · {clientName} · rev {item.revision}</span>
                {item.archived && <span className="text-slate-500">· Archived</span>}
                <span className={item.shared ? 'text-slate-800' : 'text-slate-400'}>· {item.shared ? 'Shared' : 'Not shared'}</span>
                <UrgencyTag u={urgency(item)} />
              </div>
              <h3 data-testid="text-detail-title" className="cs-display text-lg leading-snug break-words mt-0.5">{item.title}</h3>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1 shrink-0">
            {canAct && (
              <>
                {!item.archived && <button data-testid="button-edit-deliverable" onClick={onEdit} className={compactActionCls}><Pencil size={11} /> Edit</button>}
                <button data-testid="button-duplicate-deliverable" disabled={!!busy} onClick={() => run('dup', { action: 'duplicate' })} className={compactActionCls}><Copy size={11} /> Duplicate</button>
                {!item.archived && (item.shared
                  ? <button data-testid="button-unshare" disabled={!!busy} onClick={() => setDialog('unshare')} className={compactActionCls}><EyeOff size={11} /> Unshare</button>
                  : <button data-testid="button-share" disabled={!!busy} onClick={() => run('share', { action: 'share' })} className={compactActionCls}><Share2 size={11} /> Share</button>)}
                {item.archived
                  ? <button data-testid="button-restore" disabled={!!busy} onClick={() => run('restore', { action: 'restore' })} className={compactActionCls}><ArchiveRestore size={11} /> Restore</button>
                  : <button data-testid="button-archive" disabled={!!busy} onClick={() => setDialog('archive')} className={compactActionCls}><Archive size={11} /> Archive</button>}
              </>
            )}
            <button
              type="button"
              data-testid="button-toggle-detail-expand"
              onClick={onToggleExpand}
              title={expanded ? 'Return to split view' : 'Expand viewer to full width'}
              aria-label={expanded ? 'Return to split view' : 'Expand viewer to full width'}
              className={`hidden @4xl:inline-flex ${compactActionCls}`}
            >
              {expanded ? <Minimize2 size={11} /> : <Maximize2 size={11} />}
            </button>
          </div>
        </div>

        {/* Clickable Stage Pipeline */}
        <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <StageBadge stage={item.stage} testid="status-detail-stage" />
            <span className="text-[10px] font-semibold text-slate-400">Click any stage to inspect</span>
          </div>
          <StageStepper
            item={item}
            activeStepId={activeStepId}
            testid="stage-stepper-detail"
            onSelectStage={(step) => {
              setActiveStepId(step.id);
              setTab(step.targetTab);
            }}
          />
        </div>

        {preview && !visibleToClient && (
          <p data-testid="status-hidden-from-client" className="text-xs rounded-xl bg-slate-100 text-slate-600 px-3 py-2 flex gap-2 items-center"><EyeOff size={13} /> Client members cannot see this record.</p>
        )}
        {error && <ErrorBanner message={error} />}
        {warning && <p data-testid="status-email-warning" role="status" className="text-xs font-semibold text-amber-800 rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 flex gap-2"><AlertTriangle size={13} className="mt-0.5 shrink-0" />{warning} Do not repeat the action; check the delivery log in Control Center.</p>}
        {notice && !warning && <p data-testid="status-detail-notice" className="text-xs font-semibold text-emerald-700">{notice}</p>}
      </header>

      <nav className="flex items-center gap-1 px-3 pt-2.5 pb-1 border-b border-slate-100 overflow-x-auto" role="tablist">
        {tabs.map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} data-testid={`tab-detail-${id}`} onClick={() => setTab(id)}
            className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold whitespace-nowrap transition-colors ${tab === id ? 'bg-indigo-50 text-indigo-700' : 'text-slate-500 hover:bg-slate-100'}`}>{label}</button>
        ))}
      </nav>

      <div className="p-3.5 space-y-4">
        {tab === 'overview' && (
          <div className="space-y-4">
            <dl className="grid grid-cols-2 gap-3 text-xs">
              <Info label="Planned post" value={item.plannedAt ? `${fmtInstant(item.plannedAt, item.timezone, { weekday: 'short' })} ${tzShort(item.timezone)}` : 'Not set'} />
              <Info label="When" value={relativeDay(item.plannedAt, item.timezone)} />
              <Info label="Platforms" value={(item.platforms || []).join(', ') || 'None'} />
              <Info label="Placements" value={(item.placements || []).map(id => PLACEMENT_BY_ID[id]?.shortLabel || id).join(', ') || 'Auto from platform & type'} />
              <Info label="Timezone" value={item.timezone || 'Asia/Kolkata'} />
              {!preview && <Info label="Owner" value={ownerName(item.ownerId)} />}
              {!preview && <Info label="Campaign" value={campaign ? `${campaign.name}${campaign.archived ? ' (Archived)' : ''}` : 'Unassigned'} />}
              {!preview && <Info label="Production due" value={item.productionDueDate ? `${item.productionDueDate}${item.productionDueTime ? ` at ${item.productionDueTime} (${item.timezone})` : ' (time not set)'}` : 'Not set'} />}
            </dl>
            {!preview && item.brief && <Block label="Internal brief" text={item.brief} />}
            <Block label="Client-facing caption" text={item.caption || 'No caption yet.'} />
            {item.description && <Block label="Client-facing description" text={item.description} />}
            {(item.adHeadline || item.adCta || item.displayUrl || item.destinationUrl) && (
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-1 text-xs">
                <p className="text-[10px] font-black uppercase tracking-[0.14em] text-slate-400">Ad &amp; CTA fields</p>
                {item.adHeadline && <p><span className="font-semibold text-slate-500">Headline:</span> {item.adHeadline}</p>}
                {item.adCta && <p><span className="font-semibold text-slate-500">CTA:</span> {CTA_LABELS[item.adCta] || item.adCta}</p>}
                {item.displayUrl && <p><span className="font-semibold text-slate-500">Display URL:</span> {item.displayUrl}</p>}
                {item.destinationUrl && isHttps(item.destinationUrl) && (
                  <p className="truncate"><span className="font-semibold text-slate-500">Destination:</span> <a href={item.destinationUrl} target="_blank" rel="noopener noreferrer" className="text-indigo-600 underline">{item.destinationUrl}</a></p>
                )}
              </div>
            )}
            {Array.isArray(item.hashtags) && item.hashtags.length > 0 && (
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.14em] text-slate-400 mb-1">Hashtags ({item.hashtags.length})</p>
                <div className="flex flex-wrap gap-1">
                  {item.hashtags.map((tag, idx) => (
                    <span key={idx} className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 text-[11px] font-semibold">{tag}</span>
                  ))}
                </div>
              </div>
            )}

            <div className="rounded-2xl border border-slate-200 p-3 bg-white/70">
              <p className="text-[10px] font-black uppercase tracking-[0.14em] text-slate-500 mb-2">Scheduling</p>
              {item.scheduled ? (
                <div className="space-y-2">
                  <p data-testid="status-scheduled" className="text-sm font-bold text-emerald-700 flex items-center gap-1.5"><CalendarCheck size={14} /> Marked scheduled {fmtStamp(item.scheduled.at)}</p>
                  {item.scheduled.link && isHttps(item.scheduled.link) && <a data-testid="link-schedule" href={item.scheduled.link} target="_blank" rel="noopener noreferrer" className="text-xs text-slate-900 underline inline-flex items-center gap-1">Scheduling link <ExternalLink size={11} /></a>}
                  {canAct && <button data-testid="button-unschedule" disabled={!!busy} onClick={() => run('unsch', { action: 'unschedule' })} className={btnGhost}><Undo2 size={12} /> Undo scheduled</button>}
                </div>
              ) : (
                <div className="space-y-2">
                  <p className="text-xs text-slate-500">Tracking only. Flow Pro never publishes to social platforms.</p>
                  {canAct && (
                    <button data-testid="button-mark-scheduled" disabled={!!busy || item.stage !== 'final_approved' || !item.plannedAt || !(item.platforms || []).length} onClick={() => setDialog('schedule')} className={btnPrimary}>
                      <CalendarCheck size={12} /> Mark scheduled
                    </button>
                  )}
                  {canAct && item.stage !== 'final_approved' && <p className="text-[11px] text-slate-400">Requires current final approval, a posting time and platforms.</p>}
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'preview' && <StudioCreativePreview item={item} api={api} clientName={clientName} isClientView={preview} seekRequest={seekRequest} />}

        {tab === 'assets' && <Assets item={item} api={api} canAct={canAct && !item.archived} onChange={onChange} onReload={onReload} ownerName={ownerName} preview={preview} />}

        {tab === 'approvals' && (
          <div className="space-y-3">
            {['reference', 'final'].map(phase => {
              const a = item.approvals?.[phase];
              const approver = boot.approvers?.find(x => x.uid === a?.approverUid);
              const isPending = a?.status === 'pending';
              return (
                <div key={phase} data-testid={`card-approval-${phase}`} className={`rounded-2xl border p-3 ${isPending ? 'border-amber-300 bg-amber-50' : 'border-slate-200 bg-white'}`}>
                  <div className="flex items-center justify-between gap-2">
                    <p className="cs-display text-lg capitalize">{phase === 'reference' ? 'Reference approval' : 'Final post approval'}</p>
                    <span className={`text-[10px] font-black uppercase tracking-wider ${a?.status === 'approved' ? 'text-emerald-700' : a?.status === 'changes_requested' ? 'text-red-600' : a ? 'text-amber-800' : 'text-slate-400'}`}>
                      {a ? (a.status === 'changes_requested' ? 'Changes requested' : a.status) : 'Not requested'}
                    </span>
                  </div>
                  {a && (
                    <div className="mt-2 text-xs text-slate-600 space-y-1.5">
                      <p>Approver: <b>{approver?.name || 'Designated client member'}</b> · revision {a.revision}</p>
                      {a.requestedAt && (
                        <div>
                          <StampMeta
                            prefix="Requested"
                            at={a.requestedAt}
                            actorName={a.requestedByName || ownerName(a.requestedBy)}
                            actorSide={a.requestedBySide || 'agency'}
                            tz={item.timezone}
                          />
                        </div>
                      )}
                      {a.decidedAt && (
                        <div>
                          <StampMeta
                            prefix={a.status === 'approved' ? 'Approved' : 'Decided'}
                            at={a.decidedAt}
                            actorName={a.decidedByName || approver?.name}
                            actorSide={a.decidedBySide || 'client'}
                            tz={item.timezone}
                          />
                        </div>
                      )}
                      {a.feedback && <p className="rounded-xl bg-red-50 text-red-800 px-2.5 py-1.5 whitespace-pre-wrap">{a.feedback}</p>}
                      {a.snapshot?.assets?.length > 0 && <p className="text-slate-400">Snapshot: {a.snapshot.assets.map(s => `${s.label} r${s.revision}`).join(', ')}</p>}
                    </div>
                  )}
                  {canAct && !item.archived && (
                    <div className="flex flex-wrap gap-1.5 mt-3">
                      <button data-testid={`button-request-${phase}`} disabled={!!busy || (phase === 'final' && item.approvals?.reference?.status !== 'approved')} onClick={() => setDialog(`request:${phase}`)} className={btnPrimary}>
                        <Share2 size={12} /> {a ? 'Resubmit for approval' : 'Share and request approval'}
                      </button>
                      {a?.status === 'pending' && item.stage === `awaiting_${phase}` && (
                        <button data-testid={`button-remind-${phase}`} disabled={!!busy} onClick={() => run('remind', { action: 'remind' }, () => setNotice('Reminder queued. Recipient, cooldown and delivery rules are enforced by the server.'))} className={btnGhost}>
                          <BellRing size={12} /> Send reminder
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
            <StudioFeedbackList
              item={item}
              api={api}
              canEdit={canAct && !item.archived}
              owners={boot.owners || []}
              onChange={onChange}
              onReload={onReload}
              onJumpToAnnotation={(target) => {
                setSeekRequest({ ...target, seq: Date.now() });
                setTab('preview');
              }}
            />
            <p className="text-[11px] text-slate-400 flex items-center gap-1.5"><Clock size={11} /> Automatic reminders follow Control Center settings (default daily 9:00 AM IST). Only the assigned approver can decide.</p>
          </div>
        )}

        {tab === 'chat' && (
          <div className="space-y-3">
            {(!preview || visibleToClient) && <ThreadPanel api={api} clientId={item.clientId} itemId={item.id} thread="client" readOnly={preview || !editable} myName={currentUser?.name} />}
            {!preview && <ThreadPanel api={api} clientId={item.clientId} itemId={item.id} thread="internal" readOnly={!editable} myName={currentUser?.name} />}
          </div>
        )}

        {tab === 'history' && !preview && <ActivityList api={api} item={item} ownerName={ownerName} boot={boot} />}
      </div>

      {dialog === 'archive' && (
        <Confirm title="Archive deliverable?" body="Archived items leave the plan and stop pending reminders. You can restore it later." cta="Archive" onClose={() => setDialog(null)}
          onConfirm={() => run('arch', { action: 'archive' }, () => setDialog(null))} busy={!!busy} />
      )}
      {dialog === 'unshare' && (
        <Confirm title="Stop sharing?" body="Client members lose access, approvals reset and reminders stop." cta="Unshare" onClose={() => setDialog(null)}
          onConfirm={() => run('unsh', { action: 'unshare' }, () => setDialog(null))} busy={!!busy} />
      )}
      {dialog === 'schedule' && <ScheduleDialog busy={!!busy} onClose={() => setDialog(null)} onSubmit={(link) => run('sch', { action: 'schedule', ...(link ? { link } : {}) }, () => setDialog(null))} />}
      {dialog?.startsWith('request:') && (
        <RequestDialog phase={dialog.split(':')[1]} approvers={(boot.approvers || []).filter(a => a.clientIds.includes(item.clientId))} item={item} busy={!!busy}
          onClose={() => setDialog(null)} onSubmit={(approverUid) => run('req', { action: 'request_approval', phase: dialog.split(':')[1], approverUid }, () => setDialog(null))} />
      )}
    </article>
  );
}

const Info = ({ label, value }) => (
  <div><dt className="text-[10px] font-black uppercase tracking-[0.14em] text-slate-400">{label}</dt><dd className="text-sm font-semibold text-slate-900 mt-0.5 break-words">{value}</dd></div>
);
const Block = ({ label, text }) => (
  <div><p className="text-[10px] font-black uppercase tracking-[0.14em] text-slate-400 mb-1">{label}</p><p className="text-sm text-slate-700 whitespace-pre-wrap break-words">{text}</p></div>
);

function Confirm({ title, body, cta, onClose, onConfirm, busy }) {
  return (
    <Sheet title={title} onClose={onClose} footer={<><button data-testid="button-confirm-cancel" onClick={onClose} className={btnGhost}>Cancel</button><button data-testid="button-confirm" disabled={busy} onClick={onConfirm} className={btnAccent}>{cta}</button></>}>
      <p className="text-sm text-slate-600">{body}</p>
    </Sheet>
  );
}

function ScheduleDialog({ onClose, onSubmit, busy }) {
  const [link, setLink] = useState('');
  const bad = link && !isHttps(link);
  return (
    <Sheet title="Mark scheduled" onClose={onClose} footer={<><button onClick={onClose} className={btnGhost}>Cancel</button><button data-testid="button-confirm-schedule" disabled={busy || bad} onClick={() => onSubmit(link.trim())} className={btnPrimary}>Mark scheduled</button></>}>
      <p className="text-sm text-slate-600 mb-3">Records that someone scheduled this post in an external tool. Nothing is published.</p>
      <Field label="Scheduling link (optional)" error={bad ? 'Use an https:// link.' : ''}><input data-testid="input-schedule-link" value={link} onChange={e => setLink(e.target.value)} className={inputCls} placeholder="https://" /></Field>
    </Sheet>
  );
}

function RequestDialog({ phase, approvers, item, onClose, onSubmit, busy }) {
  const [uid, setUid] = useState(item.approvals?.[phase]?.approverUid || approvers[0]?.uid || '');
  const hasAssets = (item.assets || []).some(a => a.phase === phase);
  return (
    <Sheet title={phase === 'reference' ? 'Request reference approval' : 'Request final approval'} onClose={onClose}
      footer={<><button onClick={onClose} className={btnGhost}>Cancel</button><button data-testid="button-confirm-request" disabled={busy || !uid || !hasAssets} onClick={() => onSubmit(uid)} className={btnPrimary}>Share and request</button></>}>
      <div className="space-y-3">
        <p className="text-sm text-slate-600">Shares revision {item.revision} with one designated client approver. The current caption and {phase} assets are snapshotted.</p>
        {!hasAssets && <ErrorBanner message={`Add at least one ${phase} asset first.`} />}
        {approvers.length === 0 ? (
          <ErrorBanner message="No verified active client members for this client. Invite members through Control Center, Client Portal." />
        ) : (
          <Field label="Approver">
            <select data-testid="select-approver" value={uid} onChange={e => setUid(e.target.value)} className={inputCls}>
              {approvers.map(a => <option key={a.uid} value={a.uid}>{a.name}</option>)}
            </select>
          </Field>
        )}
      </div>
    </Sheet>
  );
}

function Assets({ item, api, canAct, onChange, onReload, ownerName, preview }) {
  const [form, setForm] = useState(null);
  const [uploadForm, setUploadForm] = useState(null);
  const [open, setOpen] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadStatus, setUploadStatus] = useState('');

  const submitLink = async (e) => {
    e.preventDefault();
    if (!form.label.trim() || !isHttps(form.url)) { setError('Label and an https:// link are required.'); return; }
    if (form.previewUrl?.trim() && !isHttps(form.previewUrl.trim())) { setError('Alternate preview URL must be an https:// link.'); return; }
    setBusy(true); setError('');
    try {
      const payload = {
        revision: item.revision,
        ...(form.assetId ? { assetId: form.assetId } : {}),
        phase: form.phase,
        kind: form.kind,
        label: form.label.trim(),
        url: form.url.trim(),
        ...(form.previewUrl !== undefined ? { previewUrl: form.previewUrl.trim() || null } : {}),
        ...(form.slideOrder ? { slideOrder: Number(form.slideOrder) } : {}),
        ...(form.altText !== undefined ? { altText: form.altText } : {}),
        ...(form.slideNote !== undefined ? { slideNote: form.slideNote } : {}),
      };
      const d = await api.asset(item.clientId, item.id, payload);
      onChange(d.deliverable); setForm(null);
    } catch (err) { setError(err.message); if (err.status === 409) onReload(); } finally { setBusy(false); }
  };

  const submitUpload = async (e) => {
    e.preventDefault();
    const files = uploadForm?.files || [];
    if (!files.length) { setError('Select at least one creative file (PNG, JPG, MP4, WebM, or PDF).'); return; }
    for (const file of files) {
      const check = validateCreativeFile(file);
      if (!check.ok) { setError(`${file.name}: ${check.error}`); return; }
    }
    setBusy(true); setError(''); setUploadProgress(5);
    let latestDeliverable = item;
    try {
      for (let idx = 0; idx < files.length; idx++) {
        const file = files[idx];
        const dims = uploadForm.fileDims?.[idx] ?? await measureMediaFile(file);
        const multi = files.length > 1;
        const baseLabel = multi
          ? `${uploadForm.label.trim() || file.name.replace(/\.[^.]+$/, '')} (${idx + 1})`
          : (uploadForm.label.trim() || file.name.replace(/\.[^.]+$/, ''));
        const slideOrder = uploadForm.kind === 'slide'
          ? (uploadForm.slideOrder ? Number(uploadForm.slideOrder) + idx : undefined)
          : undefined;
        setUploadStatus(multi ? `Uploading ${idx + 1} of ${files.length}: ${file.name}` : `Uploading ${file.name}...`);
        const res = await api.uploadDeliverableAsset(
          latestDeliverable.clientId,
          latestDeliverable.id,
          {
            file,
            revision: latestDeliverable.revision,
            phase: uploadForm.phase,
            kind: uploadForm.kind,
            label: baseLabel,
            assetId: !multi ? uploadForm.assetId : undefined,
            slideOrder,
            altText: uploadForm.altText || '',
            slideNote: uploadForm.slideNote || '',
            width: dims?.width,
            height: dims?.height,
          },
          (pct) => {
            const overall = Math.round(((idx + pct / 100) / files.length) * 100);
            setUploadProgress(Math.min(100, Math.max(5, overall)));
          }
        );
        latestDeliverable = res.deliverable;
        onChange(latestDeliverable);
      }
      setUploadForm(null);
      setUploadProgress(0);
      setUploadStatus('');
    } catch (err) {
      setError(err.message || 'Upload failed.');
      if (err.status === 409) onReload();
    } finally {
      setBusy(false);
    }
  };

  const moveSlide = async (phase, slideList, index, delta) => {
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= slideList.length) return;
    const reordered = [...slideList];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(targetIdx, 0, moved);
    setBusy(true); setError('');
    try {
      const res = await api.reorderAssets(item.clientId, item.id, {
        revision: item.revision,
        phase,
        slides: reordered.map((s, idx) => ({ assetId: s.id, slideOrder: idx + 1 })),
      });
      onChange(res.deliverable);
    } catch (err) {
      setError(err.message);
      if (err.status === 409) onReload();
    } finally {
      setBusy(false);
    }
  };

  const mediaIcon = (a) => {
    if (a.source !== 'upload') return <Link2 size={12} className="text-indigo-600 shrink-0" />;
    if (a.mediaKind === 'video') return <Film size={12} className="text-blue-600 shrink-0" />;
    if (a.mediaKind === 'pdf') return <FileText size={12} className="text-red-600 shrink-0" />;
    return <ImageIcon size={12} className="text-emerald-600 shrink-0" />;
  };

  return (
    <div className="space-y-4">
      <p className="text-[11px] text-slate-500 rounded-xl bg-slate-50 px-3 py-2 flex gap-2">
        <Upload size={12} className="mt-0.5 shrink-0" />
        Upload PNG/JPG (up to 20 MB), MP4/WebM (up to 100 MB), PDF (up to 20 MB), or save HTTPS links. Carousels support up to {MAX_CAROUSEL_SLIDES} mixed image &amp; video slides. Replacing an asset invalidates affected approvals.
      </p>
      {error && !form && !uploadForm && <ErrorBanner message={error} />}
      {['reference', 'final'].map(phase => {
        const list = (item.assets || []).filter(a => a.phase === phase);
        const orderable = list.filter(a => a.kind !== 'cover' && a.kind !== 'profile_photo');
        return (
          <div key={phase}>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
              <p className="cs-display text-lg capitalize">{phase} assets</p>
              {canAct && (
                <div className="flex items-center gap-2">
                  <button
                    data-testid={`button-upload-asset-${phase}`}
                    onClick={() => { setError(''); setUploadForm({ phase, kind: item.type === 'Carousel' ? 'slide' : item.type === 'Banner' ? 'banner' : 'main', label: '', files: [], slideOrder: '', altText: '', slideNote: '' }); }}
                    className="text-[11px] font-bold text-white bg-indigo-600 hover:bg-indigo-700 px-2.5 py-1 rounded-lg inline-flex items-center gap-1"
                  >
                    <Upload size={11} /> Upload creative
                  </button>
                  <button
                    data-testid={`button-add-asset-${phase}`}
                    onClick={() => { setError(''); setForm({ phase, kind: item.type === 'Banner' ? 'banner' : 'main', label: '', url: '', previewUrl: '', slideOrder: '', altText: '', slideNote: '' }); }}
                    className="text-[11px] font-bold text-indigo-600 inline-flex items-center gap-1"
                  >
                    <Plus size={12} /> Add link
                  </button>
                </div>
              )}
            </div>
            {list.length === 0 ? <p className="text-xs text-slate-400">No {phase} assets.</p> : (
              <ul className="space-y-1.5">
                {list.map(a => {
                  const slideIndex = orderable.findIndex(s => s.id === a.id);
                  const sizing = a.width > 0 && a.height > 0
                    ? evaluateAssetSizingForDeliverable(item, { width: a.width, height: a.height }, a.kind)
                    : { ok: true, warnings: [] };
                  return (
                    <li key={a.id} data-testid={`asset-${a.id}`} className={`rounded-xl border px-3 py-2 bg-white/80 ${sizing.ok ? 'border-slate-200' : 'border-amber-300'}`}>
                      <div className="flex items-center gap-2">
                        {mediaIcon(a)}
                        <span className="text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">{ASSET_KINDS.find(k => k.id === a.kind)?.label || a.kind}</span>
                        {typeof a.slideOrder === 'number' && (
                          <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700">#{a.slideOrder}</span>
                        )}
                        <span className="text-sm font-semibold truncate flex-1">{a.label}</span>
                        {a.width > 0 && a.height > 0 && <span className="text-[10px] text-slate-500">{a.width}×{a.height}</span>}
                        {a.source === 'upload' && a.sizeBytes && <span className="text-[10px] text-slate-400">{formatBytes(a.sizeBytes)}</span>}
                        <span className="text-[10px] text-slate-400">r{a.revision}</span>
                        {isHttps(a.url) && <a data-testid={`link-asset-${a.id}`} href={a.url} target="_blank" rel="noopener noreferrer" className="p-1 rounded hover:bg-slate-100" aria-label={`Open ${a.label}`}><ExternalLink size={13} /></a>}
                      </div>
                      {(a.uploadedAt || a.updatedAt || a.uploadedByName || a.uploadedBy) && (
                        <div className="mt-1">
                          <StampMeta
                            prefix={a.source === 'upload' ? 'Uploaded' : 'Added'}
                            at={a.uploadedAt || a.updatedAt}
                            actorName={a.uploadedByName || ownerName(a.uploadedBy)}
                            actorSide={a.uploadedBySide || 'agency'}
                            tz={item.timezone}
                          />
                        </div>
                      )}
                      {!sizing.ok && (
                        <div data-testid={`warning-asset-sizing-${a.id}`} className="mt-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2 py-1 space-y-0.5">
                          {sizing.warnings.map(w => (
                            <p key={w.id} className="text-[11px] font-semibold text-amber-800 flex items-start gap-1">
                              <AlertTriangle size={11} className="mt-0.5 shrink-0" />
                              <span>{w.message}</span>
                            </p>
                          ))}
                        </div>
                      )}
                      {a.altText && <p className="text-[11px] text-slate-600 mt-1"><span className="font-bold text-slate-400 uppercase text-[9px]">Alt:</span> {a.altText}</p>}
                      {!preview && a.slideNote && (
                        <p className="text-[11px] text-amber-800 bg-amber-50 rounded-lg px-2 py-1 mt-1 flex items-center gap-1">
                          <Lock size={10} className="shrink-0" /> <span className="font-bold">Internal note:</span> {a.slideNote}
                        </p>
                      )}
                      {!preview && a.updatedAt && <p className="text-[10px] text-slate-400 mt-0.5">{a.fileName ? `${a.fileName} · ` : ''}Updated {fmtStamp(a.updatedAt)}{a.updatedBy ? ` by ${ownerName(a.updatedBy)}` : ''}</p>}
                      {!preview && (
                        <div className="flex flex-wrap items-center gap-3 mt-1">
                          {canAct && a.source === 'upload' && (
                            <button
                              data-testid={`button-replace-upload-${a.id}`}
                              onClick={() => { setError(''); setUploadForm({ assetId: a.id, phase: a.phase, kind: a.kind, label: a.label, files: [], slideOrder: a.slideOrder ?? '', altText: a.altText || '', slideNote: a.slideNote || '' }); }}
                              className="text-[11px] font-bold text-indigo-700 hover:underline"
                            >
                              Upload new revision
                            </button>
                          )}
                          {canAct && a.source !== 'upload' && (
                            <button
                              data-testid={`button-replace-asset-${a.id}`}
                              onClick={() => { setError(''); setForm({ assetId: a.id, phase: a.phase, kind: a.kind, label: a.label, url: a.url || '', previewUrl: a.previewUrl || '', slideOrder: a.slideOrder ?? '', altText: a.altText || '', slideNote: a.slideNote || '' }); }}
                              className="text-[11px] font-bold text-slate-900 hover:underline"
                            >
                              New revision
                            </button>
                          )}
                          {canAct && slideIndex >= 0 && orderable.length > 1 && (
                            <span className="inline-flex items-center gap-1">
                              <button type="button" disabled={busy || slideIndex === 0} onClick={() => moveSlide(phase, orderable, slideIndex, -1)} className="p-0.5 rounded hover:bg-slate-100 disabled:opacity-30" aria-label="Move asset up"><ArrowUp size={12} /></button>
                              <button type="button" disabled={busy || slideIndex === orderable.length - 1} onClick={() => moveSlide(phase, orderable, slideIndex, 1)} className="p-0.5 rounded hover:bg-slate-100 disabled:opacity-30" aria-label="Move asset down"><ArrowDown size={12} /></button>
                            </span>
                          )}
                          {a.history?.length > 0 && <button data-testid={`button-asset-history-${a.id}`} onClick={() => setOpen(open === a.id ? null : a.id)} className="text-[11px] font-bold text-slate-500 hover:underline">{open === a.id ? 'Hide' : 'Show'} history ({a.history.length})</button>}
                        </div>
                      )}
                      {open === a.id && (
                        <ul className="mt-2 space-y-1 border-l-2 border-slate-200 pl-2">
                          {a.history.map((h, idx) => <li key={idx} className="text-[11px] text-slate-500 break-all">r{h.revision ?? '?'} · {h.label || a.label} · {h.updatedAt ? fmtStamp(h.updatedAt) : ''} · {h.url || h.fileName || 'uploaded file'}</li>)}
                        </ul>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        );
      })}
      {form && (
        <Sheet title={form.assetId ? 'New asset revision' : `Add ${form.phase} link`} onClose={() => { setForm(null); setError(''); }}
          footer={<><button onClick={() => setForm(null)} className={btnGhost}>Cancel</button><button data-testid="button-save-asset" form="asset-form" type="submit" disabled={busy} className={btnPrimary}>Save link</button></>}>
          <form id="asset-form" onSubmit={submitLink} className="space-y-3">
            {!form.assetId && (
              <Field label="Kind">
                <select data-testid="select-asset-kind" value={form.kind} onChange={e => setForm({ ...form, kind: e.target.value })} className={inputCls}>
                  {ASSET_KINDS.map(k => <option key={k.id} value={k.id}>{k.label}</option>)}
                </select>
              </Field>
            )}
            <Field label="Label"><input data-testid="input-asset-label" value={form.label} maxLength={120} onChange={e => setForm({ ...form, label: e.target.value })} className={inputCls} /></Field>
            <Field label="HTTPS link" error={form.url && !isHttps(form.url) ? 'Use an https:// link.' : ''}><input data-testid="input-asset-url" value={form.url} onChange={e => setForm({ ...form, url: e.target.value })} className={inputCls} placeholder="https://" /></Field>
            <Field label="Alternate preview URL (optional)" hint="Browser-accessible image/video HTTPS URL if the original SharePoint/NAS link cannot be embedded." error={form.previewUrl && !isHttps(form.previewUrl) ? 'Use an https:// link.' : ''}><input data-testid="input-asset-preview-url" value={form.previewUrl || ''} onChange={e => setForm({ ...form, previewUrl: e.target.value })} className={inputCls} placeholder="https://cdn.example.com/preview.jpg" /></Field>
            {form.kind === 'slide' && (
              <Field label={`Slide order (1–${MAX_CAROUSEL_SLIDES})`}><input type="number" min={1} max={MAX_CAROUSEL_SLIDES} value={form.slideOrder} onChange={e => setForm({ ...form, slideOrder: e.target.value })} className={inputCls} /></Field>
            )}
            <Field label="Alt text (optional, client-visible)"><input data-testid="input-asset-alt" value={form.altText || ''} maxLength={1000} onChange={e => setForm({ ...form, altText: e.target.value })} className={inputCls} placeholder="Describe visual content for accessibility" /></Field>
            <Field label="Internal slide note (staff-only — hidden from clients)"><textarea data-testid="input-asset-note" rows={2} value={form.slideNote || ''} maxLength={2000} onChange={e => setForm({ ...form, slideNote: e.target.value })} className={inputCls} placeholder="Production or designer notes" /></Field>
            {error && <ErrorBanner message={error} />}
          </form>
        </Sheet>
      )}
      {uploadForm && (
        <Sheet
          title={uploadForm.assetId ? 'Upload new creative revision' : `Upload ${uploadForm.phase} creative`}
          testid="dialog-upload-asset"
          onClose={busy ? undefined : () => { setUploadForm(null); setError(''); }}
          footer={
            <>
              <button type="button" disabled={busy} onClick={() => setUploadForm(null)} className={btnGhost}>Cancel</button>
              <button data-testid="button-submit-upload-asset" form="asset-upload-form" type="submit" disabled={busy || !uploadForm.files?.length} className={btnPrimary}>
                <Upload size={12} /> {busy ? `Uploading ${uploadProgress}%` : `Upload${uploadForm.files?.length > 1 ? ` (${uploadForm.files.length} files)` : ''}`}
              </button>
            </>
          }
        >
          <form id="asset-upload-form" onSubmit={submitUpload} className="space-y-3">
            {!uploadForm.assetId && (
              <Field label="Asset kind">
                <select data-testid="select-upload-asset-kind" disabled={busy} value={uploadForm.kind} onChange={e => setUploadForm({ ...uploadForm, kind: e.target.value })} className={inputCls}>
                  {ASSET_KINDS.filter(k => k.id !== 'copy').map(k => <option key={k.id} value={k.id}>{k.label}</option>)}
                </select>
              </Field>
            )}
            <Field label="Creative file(s)" hint="PNG/JPG (max 20 MB), MP4/WebM (max 100 MB), PDF (max 20 MB). Select multiple files for carousel slides.">
              <input
                data-testid="input-upload-asset-file"
                type="file"
                accept={CREATIVE_ACCEPT}
                multiple={!uploadForm.assetId && uploadForm.kind === 'slide'}
                disabled={busy}
                onChange={async e => {
                  const picked = Array.from(e.target.files || []).slice(0, MAX_CAROUSEL_SLIDES);
                  setError('');
                  setUploadForm(p => ({
                    ...p,
                    files: picked,
                    fileDims: [],
                    label: p.label || (picked.length === 1 ? picked[0].name.replace(/\.[^.]+$/, '') : ''),
                  }));
                  if (picked.length) {
                    const dimsList = await Promise.all(picked.map(f => measureMediaFile(f)));
                    setUploadForm(p => (p && p.files === picked ? { ...p, fileDims: dimsList } : p));
                  }
                }}
                className={`${inputCls} file:mr-3 file:py-1 file:px-2.5 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-indigo-50 file:text-indigo-700`}
              />
              {uploadForm.files?.length > 0 && (
                <p className="text-[11px] text-slate-500 mt-1">
                  {uploadForm.files.length === 1
                    ? `${uploadForm.files[0].name} (${formatBytes(uploadForm.files[0].size)}${uploadForm.fileDims?.[0] ? ` · ${uploadForm.fileDims[0].width}×${uploadForm.fileDims[0].height}` : ''})`
                    : `${uploadForm.files.length} files selected (${formatBytes(uploadForm.files.reduce((sum, f) => sum + f.size, 0))} total)`}
                </p>
              )}
              {(() => {
                const sizingIssues = (uploadForm.files || []).flatMap((f, idx) => {
                  const d = uploadForm.fileDims?.[idx];
                  if (!d) return [];
                  const res = evaluateAssetSizingForDeliverable(item, d, uploadForm.kind);
                  return res.warnings.map(w => ({ key: `${idx}-${w.id}`, fileName: f.name, message: w.message }));
                });
                if (!sizingIssues.length) return null;
                return (
                  <div data-testid="status-upload-sizing-warning" className="mt-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 space-y-1">
                    <p className="text-[11px] font-bold text-amber-900 flex items-center gap-1.5">
                      <AlertTriangle size={12} className="shrink-0" /> Asset sizing warning for {item.type || 'this post'}
                    </p>
                    {sizingIssues.map(issue => (
                      <p key={issue.key} className="text-[11px] text-amber-800">
                        {uploadForm.files.length > 1 ? <span className="font-semibold">{issue.fileName}: </span> : null}{issue.message}
                      </p>
                    ))}
                  </div>
                );
              })()}
            </Field>
            <Field label="Label"><input data-testid="input-upload-asset-label" disabled={busy} value={uploadForm.label} maxLength={120} onChange={e => setUploadForm({ ...uploadForm, label: e.target.value })} className={inputCls} placeholder="e.g. Hero 4:5 creative or Slide" /></Field>
            {uploadForm.kind === 'slide' && (
              <Field label={`Starting slide order (1–${MAX_CAROUSEL_SLIDES}, optional)`}><input type="number" min={1} max={MAX_CAROUSEL_SLIDES} disabled={busy} value={uploadForm.slideOrder} onChange={e => setUploadForm({ ...uploadForm, slideOrder: e.target.value })} className={inputCls} /></Field>
            )}
            <Field label="Alt text (optional, client-visible)"><input data-testid="input-upload-asset-alt" disabled={busy} value={uploadForm.altText} maxLength={1000} onChange={e => setUploadForm({ ...uploadForm, altText: e.target.value })} className={inputCls} /></Field>
            <Field label="Internal slide note (staff-only — hidden from clients)"><textarea data-testid="input-upload-asset-note" disabled={busy} rows={2} value={uploadForm.slideNote} maxLength={2000} onChange={e => setUploadForm({ ...uploadForm, slideNote: e.target.value })} className={inputCls} /></Field>
            {busy && (
              <div className="space-y-1">
                <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                  <div className="h-full bg-indigo-600 transition-all" style={{ width: `${uploadProgress}%` }} />
                </div>
                <p className="text-[11px] text-slate-500">{uploadStatus || `Uploading... ${uploadProgress}%`}</p>
              </div>
            )}
            {error && <ErrorBanner message={error} />}
          </form>
        </Sheet>
      )}
    </div>
  );
}

function ActivityList({ api, item, ownerName, boot }) {
  const [list, setList] = useState(null);
  const [tracker, setTracker] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    setError('');
    try {
      const [actRes, trkRes] = await Promise.allSettled([
        api.activity(item.clientId, item.id),
        api.deliverableTracker ? api.deliverableTracker(item.clientId, item.id) : Promise.resolve({ tracker: [] }),
      ]);
      if (actRes.status === 'fulfilled') setList(actRes.value.activity || []);
      else throw actRes.reason;
      if (trkRes.status === 'fulfilled') setTracker(trkRes.value?.tracker || []);
      else setTracker([]);
    } catch (e) { setError(e.message); }
  }, [api, item.clientId, item.id]);
  useEffect(() => { load(); }, [load, item.revision]);
  const who = (uid) => boot.approvers?.find(a => a.uid === uid)?.name || ownerName(uid);
  if (error) return <ErrorBanner message={error} onRetry={load} />;
  if (!list) return <SkeletonList rows={3} />;
  return (
    <div className="space-y-4">
      <TrackerTable
        events={tracker}
        loading={tracker === null}
        onRetry={load}
        title="Asset upload & approval tracker"
        tz={item.timezone}
        testid="table-deliverable-tracker"
      />
      {list.length > 0 && (
        <div>
          <p className="text-[10px] font-black uppercase tracking-wider text-slate-400 mb-2">Full audit trail</p>
          <ol className="relative border-l-2 border-slate-200 ml-1 space-y-3" data-testid="list-activity">
            {[...list].reverse().map((a, idx) => (
              <li key={idx} className="pl-4 relative">
                <span className="absolute -left-[7px] top-1 w-3 h-3 rounded-full bg-white border-2 border-indigo-600" />
                <p className="text-xs font-bold text-slate-900 capitalize">{String(a.action || '').replace(/_/g, ' ')}</p>
                <p className="text-[11px] text-slate-500">{who(a.actor)} · {fmtDateTime(a.at, item.timezone) || fmtStamp(a.at)} · rev {a.revision}</p>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}

function Editor({ api, boot, item, clients, defaultClient, defaultCampaignId = '', onCampaignCreated, onClose, onSaved }) {
  const tz0 = item?.timezone || boot.configs?.[item?.clientId || defaultClient]?.timezone || 'Asia/Kolkata';
  const local = utcToLocal(item?.plannedAt, tz0);
  const [f, setF] = useState({
    clientId: item?.clientId || defaultClient || clients[0]?.id || '',
    campaignId: item?.campaignId || defaultCampaignId || '',
    title: item?.title || '', type: item?.type || 'Post', ownerId: item?.ownerId || '', brief: item?.brief || '',
    caption: item?.caption || '', description: item?.description || '',
    hashtagsText: Array.isArray(item?.hashtags) ? item.hashtags.join(' ') : '',
    previewSpecId: item?.previewSpecId || '',
    profileHandle: item?.profileHandle || '',
    profileName: item?.profileName || '',
    placements: Array.isArray(item?.placements) ? item.placements : [],
    adHeadline: item?.adHeadline || '',
    adCta: item?.adCta || '',
    destinationUrl: item?.destinationUrl || '',
    displayUrl: item?.displayUrl || '',
    platforms: item?.platforms || [], productionDueDate: item?.productionDueDate || '',
    productionDueTime: item?.productionDueTime || '',
    date: local.date, time: local.time || '09:00', timezone: tz0,
  });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const owners = (boot.owners || []).filter(o => o.clientIds.includes(f.clientId));
  const set = (k, v) => setF(p => ({ ...p, [k]: v }));
  const togglePlat = (p) => set('platforms', f.platforms.includes(p) ? f.platforms.filter(x => x !== p) : [...f.platforms, p]);
  const togglePlacement = (id) => set('placements', f.placements.includes(id) ? f.placements.filter(x => x !== id) : (f.placements.length < 20 ? [...f.placements, id] : f.placements));
  const parsedHashtags = useMemo(
    () => String(f.hashtagsText || '').split(/[\s,]+/).map(s => s.trim()).filter(Boolean).map(s => (s.startsWith('#') ? s : `#${s}`)),
    [f.hashtagsText]
  );
  const selectedCampaign = useMemo(
    () => (f.campaignId && f.campaignId !== ALWAYS_ON_CAMPAIGN_ID ? (boot?.campaigns?.[f.clientId] || []).find(c => c.id === f.campaignId) || null : null),
    [boot, f.clientId, f.campaignId]
  );
  const selectedCampaignHasDefaults = !!(
    selectedCampaign?.defaults &&
    (selectedCampaign.defaults.platforms?.length ||
      selectedCampaign.defaults.hashtags?.length ||
      selectedCampaign.defaults.previewSpecId ||
      selectedCampaign.defaults.profileHandle ||
      selectedCampaign.defaults.profileName)
  );
  const handleCampaignChange = (nextId) => {
    setF(prev => {
      const base = { ...prev, campaignId: nextId };
      const camp = nextId && nextId !== ALWAYS_ON_CAMPAIGN_ID
        ? (boot?.campaigns?.[prev.clientId] || []).find(c => c.id === nextId)
        : null;
      return camp?.defaults ? applyCampaignDefaultsToForm(base, camp.defaults, { overwrite: false }) : base;
    });
  };

  const save = async (e) => {
    e.preventDefault();
    const er = {};
    if (!f.clientId) er.clientId = 'Choose a studio client.';
    if (!f.title.trim()) er.title = 'Title is required.';
    if (!f.ownerId) er.ownerId = 'Choose an internal owner.';
    if (!f.brief.trim()) er.brief = 'Brief is required.';
    if (f.productionDueTime && !f.productionDueDate) er.productionDueDate = 'Choose a deadline date before setting its time.';
    if (f.destinationUrl.trim() && !isHttps(f.destinationUrl.trim())) er.destinationUrl = 'Use an https:// destination URL.';
    if (parsedHashtags.length > MAX_HASHTAGS) er.hashtags = `Use at most ${MAX_HASHTAGS} hashtags.`;
    setErrors(er);
    if (Object.keys(er).length) return;
    const body = {
      title: f.title.trim(), type: f.type, ownerId: f.ownerId, brief: f.brief.trim(), caption: f.caption,
      description: f.description, hashtags: parsedHashtags,
      previewSpecId: f.previewSpecId || null,
      profileHandle: f.profileHandle.trim() || null,
      profileName: f.profileName.trim() || null,
      placements: f.placements,
      adHeadline: f.adHeadline.trim() || null,
      adCta: f.adCta || null,
      destinationUrl: f.destinationUrl.trim() || null,
      displayUrl: f.displayUrl.trim() || null,
      platforms: f.platforms, productionDueDate: f.productionDueDate || null, productionDueTime: f.productionDueDate && f.productionDueTime ? f.productionDueTime : null,
      plannedAt: f.date ? localToUtc(f.date, f.time, f.timezone) : null, timezone: f.timezone,
      campaignId: f.campaignId || null,
    };
    setBusy(true); setError('');
    try {
      const d = item ? await api.update(item.clientId, item.id, { revision: item.revision, ...body }) : await api.create(f.clientId, body);
      onSaved(d.deliverable);
    } catch (err) { setError(err.status === 409 ? `${err.message} Close and reopen to edit the latest version.` : err.message); } finally { setBusy(false); }
  };

  return (
    <Sheet wide testid="dialog-deliverable-editor" title={item ? 'Edit deliverable' : 'Add content'} onClose={onClose}
      footer={<><button data-testid="button-cancel-editor" onClick={onClose} className={btnGhost}>Cancel</button><button data-testid="button-save-deliverable" type="submit" form="deliverable-form" disabled={busy} className={btnAccent}>{busy ? 'Saving' : item ? 'Save changes' : 'Create draft'}</button></>}>
      <form id="deliverable-form" onSubmit={save} className="grid @xl:grid-cols-2 gap-3">
        <div className="@xl:col-span-2"><Field label="Title" error={errors.title}><input data-testid="input-title" value={f.title} maxLength={200} onChange={e => set('title', e.target.value)} className={inputCls} /></Field></div>
        <Field label="Studio client" error={errors.clientId}>
          <select data-testid="select-client" disabled={!!item} value={f.clientId} onChange={e => { set('clientId', e.target.value); set('ownerId', ''); set('campaignId', ''); }} className={inputCls}>
            {clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        <Field label="Campaign (optional)" hint="Changing campaign alone does not reset approvals or scheduling. Empty fields inherit campaign defaults.">
          <CampaignPicker
            api={api}
            clientId={f.clientId}
            campaigns={boot?.campaigns?.[f.clientId] || []}
            value={f.campaignId}
            onChange={handleCampaignChange}
            onCreated={onCampaignCreated}
            testid="select-deliverable-campaign"
          />
          {selectedCampaignHasDefaults && (
            <button
              type="button"
              data-testid="button-apply-campaign-defaults"
              onClick={() => setF(prev => applyCampaignDefaultsToForm(prev, selectedCampaign.defaults, { overwrite: true }))}
              className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-bold text-indigo-600 hover:text-indigo-700"
            >
              <Sparkles size={11} /> Apply campaign defaults to all fields
            </button>
          )}
        </Field>
        <Field label="Type">
          <div className="flex flex-wrap gap-1">{TYPES.map(t => <button type="button" key={t} data-testid={`button-type-${t}`} onClick={() => set('type', t)} className={`px-2.5 py-1.5 rounded-xl text-xs font-bold border ${f.type === t ? 'bg-indigo-50 text-indigo-700 border-indigo-200' : 'bg-white border-slate-200'}`}>{t}</button>)}</div>
        </Field>
        <Field label="Internal owner" error={errors.ownerId}>
          <select data-testid="select-owner" value={f.ownerId} onChange={e => set('ownerId', e.target.value)} className={inputCls}>
            <option value="">Select owner</option>
            {owners.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        </Field>
        <Field label="Production due" error={errors.productionDueDate} hint="Separate from posting date."><input data-testid="input-due" type="date" value={f.productionDueDate} onChange={e => set('productionDueDate', e.target.value)} className={inputCls} /></Field>
        <Field label="Deadline time" hint={`Uses ${f.timezone}. Included in reminder emails.`}><input data-testid="input-due-time" type="time" value={f.productionDueTime} onChange={e => set('productionDueTime', e.target.value)} className={inputCls} /></Field>
        <div className="@xl:col-span-2"><Field label="Internal brief" error={errors.brief}><textarea data-testid="input-brief" rows={3} value={f.brief} onChange={e => set('brief', e.target.value)} className={inputCls} /></Field></div>
        <div className="@xl:col-span-2"><Field label="Client-facing caption" hint="Supports English, Hindi, emoji, and up to 2,200 characters for Meta feeds."><textarea data-testid="input-caption" rows={3} value={f.caption} onChange={e => set('caption', e.target.value)} className={inputCls} /></Field></div>
        <div className="@xl:col-span-2"><Field label="Client-facing description (optional)"><textarea data-testid="input-description" rows={2} value={f.description} onChange={e => set('description', e.target.value)} className={inputCls} placeholder="Additional context shown to the client alongside the preview" /></Field></div>
        <div className="@xl:col-span-2">
          <Field label={`Hashtags (${parsedHashtags.length} / ${MAX_HASHTAGS})`} error={errors.hashtags} hint="Space or comma separated (e.g. #BrandLaunch #Diwali2026).">
            <input data-testid="input-hashtags" value={f.hashtagsText} onChange={e => set('hashtagsText', e.target.value)} className={inputCls} placeholder="#brand #campaign #launch" />
          </Field>
        </div>
        <Field label="Default preview format">
          <select data-testid="select-preview-spec-editor" value={f.previewSpecId} onChange={e => set('previewSpecId', e.target.value)} className={inputCls}>
            <option value="">Auto-detect from platform &amp; type</option>
            {PREVIEW_PLATFORMS.map(p => (
              <optgroup key={p.id} label={`${p.label}${p.phase === 'meta' ? ' (Meta)' : ''}`}>
                {specsForPlatform(p.id).map(s => (
                  <option key={s.id} value={s.id}>{s.label} ({s.w}×{s.h})</option>
                ))}
              </optgroup>
            ))}
          </select>
        </Field>
        <Field label="Preview handle (optional)" hint="Shown in Instagram/YouTube preview chrome.">
          <input data-testid="input-profile-handle" value={f.profileHandle} maxLength={64} onChange={e => set('profileHandle', e.target.value)} className={inputCls} placeholder="@brand.handle" />
        </Field>
        <div className="@xl:col-span-2 rounded-2xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
          <p className="text-[10px] font-black uppercase tracking-[0.14em] text-slate-500">Target placements ({f.placements.length} selected)</p>
          <div className="space-y-2">
            {PLACEMENT_GROUPS.map(g => (
              <div key={g.id}>
                <p className="text-[10px] font-bold text-slate-400 mb-1">{g.label}</p>
                <div className="flex flex-wrap gap-1">
                  {placementsForGroup(g.id).map(pl => {
                    const on = f.placements.includes(pl.id);
                    return (
                      <button
                        type="button"
                        key={pl.id}
                        data-testid={`button-editor-placement-${pl.id}`}
                        aria-pressed={on}
                        onClick={() => togglePlacement(pl.id)}
                        className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors ${on ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-700 border-slate-200 hover:bg-indigo-50'}`}
                      >
                        {pl.shortLabel}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
        <div className="@xl:col-span-2 grid @xl:grid-cols-2 gap-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-3">
          <p className="@xl:col-span-2 text-[10px] font-black uppercase tracking-[0.14em] text-slate-500">Optional ad &amp; CTA fields (for Sponsored, Display &amp; YouTube ads)</p>
          <Field label="Ad headline">
            <input data-testid="input-ad-headline" value={f.adHeadline} maxLength={200} onChange={e => set('adHeadline', e.target.value)} className={inputCls} placeholder="e.g. Festive Collection — 20% Off" />
          </Field>
          <Field label="Call-to-action (CTA)">
            <select data-testid="select-ad-cta" value={f.adCta} onChange={e => set('adCta', e.target.value)} className={inputCls}>
              <option value="">None (organic)</option>
              {CTA_OPTIONS.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
          </Field>
          <Field label="Destination URL" error={errors.destinationUrl}>
            <input data-testid="input-destination-url" value={f.destinationUrl} maxLength={2048} onChange={e => set('destinationUrl', e.target.value)} className={inputCls} placeholder="https://brand.com/offer" />
          </Field>
          <Field label="Display URL (short domain)">
            <input data-testid="input-display-url" value={f.displayUrl} maxLength={200} onChange={e => set('displayUrl', e.target.value)} className={inputCls} placeholder="brand.com/offer" />
          </Field>
        </div>
        <div className="@xl:col-span-2">
          <Field label="Platforms">
            <div className="flex flex-wrap gap-1.5">
              {PLATFORMS.map(p => <button type="button" key={p} data-testid={`button-platform-${p}`} aria-pressed={f.platforms.includes(p)} onClick={() => togglePlat(p)} className={`px-3 py-1.5 rounded-full text-[11px] font-bold border ${f.platforms.includes(p) ? 'bg-indigo-50 text-indigo-700 border-indigo-200' : 'bg-white border-slate-200'}`}>{p}</button>)}
              <button type="button" data-testid="button-platform-all" onClick={() => set('platforms', [...PLATFORMS])} className="px-3 py-1.5 rounded-full text-[11px] font-bold text-slate-900 underline">All platforms</button>
            </div>
          </Field>
        </div>
        <Field label="Posting date" hint="Optional for drafts; required before scheduling."><input data-testid="input-post-date" type="date" value={f.date} onChange={e => set('date', e.target.value)} className={inputCls} /></Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Time"><input data-testid="input-post-time" type="time" value={f.time} onChange={e => set('time', e.target.value)} className={inputCls} /></Field>
          <Field label="Timezone">
            <select data-testid="select-timezone" value={f.timezone} onChange={e => set('timezone', e.target.value)} className={inputCls}>
              {[...new Set([f.timezone, ...TIMEZONES])].map(t => <option key={t} value={t}>{t}</option>)}
            </select>
          </Field>
        </div>
        {item && (item.stage !== 'internal_draft' || item.scheduled) && (
          <p className="@xl:col-span-2 text-[11px] text-amber-700 flex gap-1.5"><AlertTriangle size={12} className="mt-0.5" /> Material changes can invalidate existing approvals and the scheduled marker.</p>
        )}
        {error && <div className="@xl:col-span-2"><ErrorBanner message={error} /></div>}
        {f.clientId && owners.length === 0 && <p className="@xl:col-span-2 text-[11px] text-slate-500 flex gap-1.5"><CheckCircle2 size={12} /> No eligible creative owners for this client. Assign editors in Control Center.</p>}
      </form>
    </Sheet>
  );
}

function ReviewAnalyticsView({ items }) {
  const stats = useMemo(() => computeReviewAnalytics(items), [items]);
  const openCount = (stats.resolutionCounts.open || 0) + (stats.resolutionCounts.in_progress || 0) + (stats.resolutionCounts.clarification_required || 0);
  const addressedCount = stats.resolutionCounts.addressed || 0;

  return (
    <div data-testid="panel-review-analytics" className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="cs-display text-2xl flex items-center gap-2"><BarChart3 size={18} className="text-indigo-600" /> Creative Review Analytics</h3>
          <p className="text-xs text-slate-500 mt-0.5">Approval turnaround, revision volume, and recurring client feedback themes across the currently filtered deliverables.</p>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 @3xl:grid-cols-5 gap-3">
        <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5">
          <p className="text-[10px] font-black uppercase tracking-wider text-slate-400">Review Rounds</p>
          <p data-testid="metric-review-rounds" className="cs-display text-2xl mt-1 tabular-nums text-slate-900">{stats.totalRounds}</p>
          <p className="text-[11px] text-slate-500">{stats.reviewedDeliverables} of {stats.totalDeliverables} deliverables</p>
        </div>
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-3.5">
          <p className="text-[10px] font-black uppercase tracking-wider text-emerald-700">First-Pass Approval</p>
          <p data-testid="metric-first-pass-rate" className="cs-display text-2xl mt-1 tabular-nums text-emerald-800">{stats.firstPassRate !== null ? `${stats.firstPassRate}%` : '—'}</p>
          <p className="text-[11px] text-emerald-700">{stats.firstPassApproved} approved round 1</p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5">
          <p className="text-[10px] font-black uppercase tracking-wider text-slate-400">Avg Revisions</p>
          <p data-testid="metric-avg-revisions" className="cs-display text-2xl mt-1 tabular-nums text-slate-900">{stats.avgRevisionsToApprove !== null ? stats.avgRevisionsToApprove : '—'}</p>
          <p className="text-[11px] text-slate-500">across {stats.approvedDeliverables} approved</p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5">
          <p className="text-[10px] font-black uppercase tracking-wider text-slate-400">Avg Turnaround</p>
          <p data-testid="metric-avg-turnaround" className="cs-display text-2xl mt-1 tabular-nums text-slate-900">{stats.avgTurnaroundHours !== null ? `${stats.avgTurnaroundHours}h` : '—'}</p>
          <p className="text-[11px] text-slate-500">request to client decision</p>
        </div>
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3.5">
          <p className="text-[10px] font-black uppercase tracking-wider text-amber-800">Feedback Items</p>
          <p data-testid="metric-open-feedback" className="cs-display text-2xl mt-1 tabular-nums text-amber-900">{openCount} open</p>
          <p className="text-[11px] text-amber-800">{addressedCount} addressed · {stats.totalFeedbackItems} total</p>
        </div>
      </div>

      {/* Decision Breakdown + Resolution Status */}
      <div className="grid @3xl:grid-cols-2 gap-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2.5">
          <p className="text-xs font-bold text-slate-800">Decision Breakdown</p>
          <div className="grid grid-cols-2 gap-2">
            {Object.values(REVIEW_ACTION_META).map(meta => (
              <div key={meta.id} className={`rounded-xl border px-3 py-2 flex items-center justify-between ${meta.tone}`}>
                <span className="text-xs font-semibold">{meta.shortLabel}</span>
                <span className="text-sm font-black tabular-nums">{stats.actionCounts[meta.id] || 0}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2.5">
          <p className="text-xs font-bold text-slate-800">Feedback Resolution Status</p>
          <div className="flex flex-wrap gap-2">
            {RESOLUTION_STATUSES.map(st => (
              <div key={st.id} className={`rounded-xl border px-3 py-1.5 text-xs font-semibold flex items-center gap-2 ${st.tone}`}>
                <span>{st.label}</span>
                <span className="font-black tabular-nums">{stats.resolutionCounts[st.id] || 0}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Top Categories + Top Recurring Options */}
      <div className="grid @3xl:grid-cols-2 gap-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
          <p className="text-xs font-bold text-slate-800">Top Feedback Categories</p>
          {stats.topCategories.length === 0 ? (
            <p className="text-xs text-slate-400">No structured feedback items recorded yet for the active filter.</p>
          ) : (
            <div className="space-y-2.5">
              {stats.topCategories.map(cat => (
                <div key={cat.categoryId} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-800">{cat.categoryLabel}</span>
                    <span className="text-slate-500 tabular-nums">{cat.count} ({cat.pct}%)</span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                    <div className="h-full rounded-full bg-indigo-600" style={{ width: `${Math.max(4, cat.pct)}%` }} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
          <p className="text-xs font-bold text-slate-800">Most Frequent Feedback Items</p>
          {stats.topOptions.length === 0 ? (
            <p className="text-xs text-slate-400">No structured feedback items recorded yet.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {stats.topOptions.map((opt, idx) => (
                <li key={idx} className="py-1.5 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-800 truncate">{opt.optionLabel}</p>
                    <p className="text-[10px] text-slate-400 truncate">{opt.categoryLabel}</p>
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 font-bold tabular-nums shrink-0">{opt.count}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
