// Dedicated Campaigns Workstream panel on the Client Page:
// Starts on a colour-coded List of Campaigns with Create Campaign.
// Inside a campaign — Deck-first flow (opposite of BAU's calendar-first flow):
// 1. Client Inputs (Word briefing docs, PPT timelines & range boards, campaign links & assets)
// 2. Campaign Deck (create/upload/link deck -> share with client for approval FIRST)
// 3. Content & Calendar Merge (build content from approved deck -> merge into content calendar & submit calendar for approval)
// 4. Final Content & Posting (once calendar is approved -> share final content for approval -> post per calendar)
// 5. Influencer Plans (Excel sheets & Decks shared with client per campaign)
// Duplicated in pmt-mobile; keep in sync.
import React, { useMemo, useState } from 'react';
import {
  Megaphone, Plus, ChevronLeft, ChevronRight, FolderUp, Presentation, GitMerge,
  CheckCircle2, Users, Upload, Link2, ExternalLink, Download, Send, Eye, Lock,
  FileSpreadsheet, FileText, Share2, CalendarDays, AlertTriangle, Check, Globe, Mail, Trash2,
} from 'lucide-react';
import {
  formatBytes, fmtInstant, isHttps, monthKey, validateCreativeFile, CREATIVE_ACCEPT, measureMediaFile,
} from './core.js';
import {
  WORKFLOW_COLOR_PALETTE, WORKFLOW_FILE_ACCEPT, validateWorkflowFile,
  resolveWorkflowColor, suggestNextFlightColor, formatFlightRange,
  PUBLISHING_STATUS_META, fmtDateTime,
} from './workflows.js';
import ClientSharedInputsSection from './ClientSharedInputsSection.jsx';
import StudioCalendar, { StudioDeadlineLegend } from './StudioCalendar.jsx';
import { DeleteTrackDialog } from './WorkflowComponents.jsx';
import { inputCls, btnPrimary, btnAccent, btnGhost, StageBadge, ErrorBanner, EmptyState } from './StudioUI.jsx';

const shiftMonth = (m, d) => {
  const [y, mo] = m.split('-').map(Number);
  const t = new Date(Date.UTC(y, mo - 1 + d, 1));
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}`;
};
const monthTitle = (m) => {
  const [y, mo] = m.split('-').map(Number);
  return new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, mo - 1, 1)));
};

export default function CampaignsWorkstreamPanel({
  api,
  boot,
  client,
  canEdit,
  items = [],
  campaigns = [],
  bauFlights = [],
  selectedCampaignId = null,
  onSelectCampaign,
  onCreateCampaign,
  month,
  onChangeMonth,
  onWorkflowUpdated,
  onRefresh,
  onSelectDeliverable,
  onOpenNewDeliverable,
  onOpenExcelImport,
}) {
  const [tab, setTab] = useState('deck'); // 'inputs' | 'deck' | 'calendar' | 'final' | 'influencers'
  const [busyAction, setBusyAction] = useState('');
  const [bannerError, setBannerError] = useState('');
  const [bannerSuccess, setBannerSuccess] = useState('');

  // Create campaign form state
  const [showCreate, setShowCreate] = useState(false);
  const [campaignToDelete, setCampaignToDelete] = useState(null);
  const [campName, setCampName] = useState('');
  const [campStart, setCampStart] = useState('');
  const [campEnd, setCampEnd] = useState('');
  const [campColor, setCampColor] = useState(() => suggestNextFlightColor(campaigns));

  // Deck state
  const approvers = useMemo(() => (boot?.approvers || []).filter(a => a.clientIds?.includes(client.id)), [boot, client.id]);
  const [deckMode, setDeckMode] = useState('link'); // 'link' | 'upload'
  const [deckTitle, setDeckTitle] = useState('');
  const [deckUrl, setDeckUrl] = useState('');
  const [deckFile, setDeckFile] = useState(null);
  const [deckApproverUid, setDeckApproverUid] = useState(approvers[0]?.uid || '');

  // Offline email deck approval state (agency side)
  const [showOfflineApprove, setShowOfflineApprove] = useState(false);
  const [offlineEmailLink, setOfflineEmailLink] = useState('');
  const [offlineEmailFile, setOfflineEmailFile] = useState(null);
  const [offlineEmailNote, setOfflineEmailNote] = useState('');

  // Merge & Calendar approval state
  const [mergeTargetBauId, setMergeTargetBauId] = useState(bauFlights[0]?.id || '');
  const [calApproverUid, setCalApproverUid] = useState(approvers[0]?.uid || '');

  // Final quick upload state
  const [uploadingFinalId, setUploadingFinalId] = useState('');

  // Influencer Plan state
  const [infMode, setInfMode] = useState('upload'); // 'upload' | 'link'
  const [infKind, setInfKind] = useState('sheet'); // 'sheet' | 'deck' | 'other'
  const [infTitle, setInfTitle] = useState('');
  const [infUrl, setInfUrl] = useState('');
  const [infFile, setInfFile] = useState(null);
  const [infDesc, setInfDesc] = useState('');
  const [infShared, setInfShared] = useState(true);
  const [infProgress, setInfProgress] = useState(0);

  const activeCampaign = useMemo(
    () => (selectedCampaignId ? campaigns.find(c => c.id === selectedCampaignId) || null : null),
    [campaigns, selectedCampaignId]
  );

  const allNonArchived = useMemo(() => (items || []).filter(i => !i.archived), [items]);
  const campItems = useMemo(
    () => (activeCampaign ? allNonArchived.filter(i => i.campaignId === activeCampaign.id) : []),
    [allNonArchived, activeCampaign]
  );
  const campMonthItems = useMemo(
    () => campItems.filter(i => i.plannedAt && monthKey(i.plannedAt, i.timezone) === month),
    [campItems, month]
  );

  const deckApproval = activeCampaign?.approvals?.deck || null;
  const deckStatus = deckApproval?.status || 'draft';
  const deckApproved = deckStatus === 'approved';

  const calApproval = activeCampaign?.approvals?.calendar || null;
  const calStatus = calApproval?.status || 'draft';
  const calApproved = calStatus === 'approved';
  const merged = Boolean(activeCampaign?.mergedIntoCalendar);

  const decksList = activeCampaign?.decks || [];
  const inputsList = activeCampaign?.inputs || [];
  const influencerPlans = activeCampaign?.influencerPlans || [];
  const finalApprovedCount = campItems.filter(i => i.stage === 'final_approved' || i.scheduled).length;

  // ---- Create Campaign ----
  const handleCreateCampaignSubmit = async (e) => {
    e.preventDefault();
    if (!canEdit || busyAction === 'create_campaign') return;
    setBannerError('');
    setBannerSuccess('');
    if (!campName.trim()) { setBannerError('Enter a campaign name.'); return; }
    if (campStart && campEnd && campStart > campEnd) {
      setBannerError('Campaign end date must be on or after the start date.');
      return;
    }
    setBusyAction('create_campaign');
    try {
      const created = onCreateCampaign
        ? await onCreateCampaign(client, {
            name: campName.trim(),
            startDate: campStart || null,
            endDate: campEnd || null,
            color: campColor,
          })
        : (await api.createCampaign(client.id, {
            name: campName.trim(),
            workflowType: 'campaign',
            color: campColor,
            startDate: campStart || null,
            endDate: campEnd || null,
          }))?.campaign;
      if (created?.id) {
        onSelectCampaign?.(created.id);
        if (created.startDate) onChangeMonth?.(created.startDate.slice(0, 7));
        setTab('inputs');
      }
      setCampName('');
      setCampStart('');
      setCampEnd('');
      setCampColor(suggestNextFlightColor([...campaigns, created].filter(Boolean)));
      setShowCreate(false);
      setBannerSuccess(`Created campaign "${campName.trim()}". Start by collecting client inputs or uploading the Campaign Deck.`);
    } catch (err) {
      setBannerError(err?.message || 'Could not create campaign.');
    } finally {
      setBusyAction('');
    }
  };

  // ---- Campaign Deck Add / Submit ----
  const handleAddDeck = async () => {
    if (!activeCampaign) return;
    setBannerError('');
    setBannerSuccess('');
    if (deckMode === 'link') {
      if (!deckTitle.trim()) { setBannerError('Enter a deck title.'); return; }
      if (!isHttps(deckUrl.trim())) { setBannerError('Enter a valid https:// deck link.'); return; }
    } else {
      const check = validateWorkflowFile(deckFile);
      if (!check.ok) { setBannerError(check.error); return; }
    }
    setBusyAction('add_deck');
    try {
      let res;
      if (deckMode === 'link') {
        res = await api.addWorkflowDeckLink(client.id, activeCampaign.id, {
          title: deckTitle.trim(),
          url: deckUrl.trim(),
          shared: true,
        });
      } else {
        res = await api.uploadWorkflowDeck(client.id, activeCampaign.id, {
          file: deckFile,
          title: deckTitle.trim() || deckFile.name.replace(/\.[^.]+$/i, ''),
          shared: true,
        });
      }
      if (res?.workflow) onWorkflowUpdated?.(res.workflow);
      setDeckTitle('');
      setDeckUrl('');
      setDeckFile(null);
      setBannerSuccess('Campaign deck attached and ready to send for client approval.');
      await onRefresh();
    } catch (err) {
      setBannerError(err?.message || 'Could not add campaign deck.');
    } finally {
      setBusyAction('');
    }
  };

  const handleSubmitDeck = async () => {
    if (!activeCampaign) return;
    const approver = deckApproverUid || approvers[0]?.uid;
    if (!approver) { setBannerError('Select a client approver first (configure in Control Centre if none are listed).'); return; }
    setBusyAction('submit_deck');
    setBannerError('');
    setBannerSuccess('');
    try {
      const res = await api.workflowAction(client.id, activeCampaign.id, {
        revision: activeCampaign.revision,
        action: 'submit_deck',
        approverUid: approver,
      });
      if (res?.workflow) onWorkflowUpdated?.(res.workflow);
      setBannerSuccess('Campaign deck sent to client for approval. Once approved, merge campaign content into the calendar.');
      await onRefresh();
    } catch (err) {
      setBannerError(err?.message || 'Could not submit campaign deck.');
    } finally {
      setBusyAction('');
    }
  };

  const handleApproveDeckOffline = async (e) => {
    e.preventDefault();
    if (!activeCampaign) return;
    const trimmedLink = offlineEmailLink.trim();
    if (!trimmedLink && !offlineEmailFile) {
      setBannerError('Paste an HTTPS link to the approval email or upload the email file / screenshot.');
      return;
    }
    if (trimmedLink && !isHttps(trimmedLink)) {
      setBannerError('Approval email link must start with https://');
      return;
    }
    if (offlineEmailFile) {
      const check = validateWorkflowFile(offlineEmailFile);
      if (!check.ok) { setBannerError(check.error); return; }
    }
    setBusyAction('approve_deck_offline');
    setBannerError('');
    setBannerSuccess('');
    try {
      let latestRevision = activeCampaign.revision;
      let emailFileId = null;
      let emailFileName = null;
      if (offlineEmailFile) {
        const up = await api.uploadWorkflowInput(client.id, activeCampaign.id, {
          title: `Deck Approval Email — ${offlineEmailFile.name.replace(/\.[^.]+$/, '')}`,
          category: 'other',
          description: offlineEmailNote.trim() || 'Offline client deck approval email attachment',
          file: offlineEmailFile,
        });
        if (up?.workflow) {
          onWorkflowUpdated?.(up.workflow);
          latestRevision = up.workflow.revision;
        }
        emailFileId = up?.input?.id || null;
        emailFileName = up?.input?.fileName || offlineEmailFile.name;
      }
      const res = await api.workflowAction(client.id, activeCampaign.id, {
        revision: latestRevision,
        action: 'approve_deck_offline',
        ...(trimmedLink ? { emailLink: trimmedLink } : {}),
        ...(emailFileId ? { emailFileId, emailFileName } : {}),
        ...(offlineEmailNote.trim() ? { emailNote: offlineEmailNote.trim() } : {}),
      });
      if (res?.workflow) onWorkflowUpdated?.(res.workflow);
      setShowOfflineApprove(false);
      setOfflineEmailLink('');
      setOfflineEmailFile(null);
      setOfflineEmailNote('');
      setBannerSuccess('Campaign deck marked approved (offline email) with email proof attached. You can now merge content into the calendar.');
      await onRefresh();
    } catch (err) {
      setBannerError(err?.message || 'Could not record offline deck approval.');
    } finally {
      setBusyAction('');
    }
  };

  // ---- Merge Campaign Content to Calendar & Submit Calendar for Approval ----
  const handleMergeAndSubmitCalendar = async (submitForApproval) => {
    if (!activeCampaign) return;
    const approver = calApproverUid || approvers[0]?.uid;
    if (submitForApproval && !approver) {
      setBannerError('Select a client approver for the merged content calendar.');
      return;
    }
    setBusyAction('merge_calendar');
    setBannerError('');
    setBannerSuccess('');
    try {
      const res = await api.workflowAction(client.id, activeCampaign.id, {
        revision: activeCampaign.revision,
        action: 'merge_to_calendar',
        ...(mergeTargetBauId ? { targetBauWorkflowId: mergeTargetBauId } : {}),
        deliverableIds: campItems.map(i => i.id),
        submitForApproval,
        ...(submitForApproval ? { approverUid: approver } : {}),
      });
      if (res?.workflow) onWorkflowUpdated?.(res.workflow);
      setBannerSuccess(
        submitForApproval
          ? 'Campaign content merged into the content calendar and sent to the client for calendar approval.'
          : 'Campaign content merged into the content calendar.'
      );
      await onRefresh();
    } catch (err) {
      setBannerError(err?.message || 'Could not merge campaign content into the calendar.');
    } finally {
      setBusyAction('');
    }
  };

  const handleSubmitCalendarOnly = async () => {
    if (!activeCampaign) return;
    const approver = calApproverUid || approvers[0]?.uid;
    if (!approver) { setBannerError('Select a client approver for the content calendar.'); return; }
    setBusyAction('submit_calendar');
    setBannerError('');
    setBannerSuccess('');
    try {
      const res = await api.workflowAction(client.id, activeCampaign.id, {
        revision: activeCampaign.revision,
        action: 'submit_calendar',
        approverUid: approver,
      });
      if (res?.workflow) onWorkflowUpdated?.(res.workflow);
      setBannerSuccess('Merged campaign calendar sent to the client for approval.');
      await onRefresh();
    } catch (err) {
      setBannerError(err?.message || 'Could not submit calendar for approval.');
    } finally {
      setBusyAction('');
    }
  };

  // ---- Final Content Quick Upload ----
  const handleQuickFinalUpload = async (item, file) => {
    const check = validateCreativeFile(file);
    if (!check.ok) { setBannerError(check.error); return; }
    setUploadingFinalId(item.id);
    setBannerError('');
    try {
      const dims = await measureMediaFile(file);
      await api.uploadDeliverableAsset(client.id, item.id, {
        file,
        phase: 'final',
        kind: 'creative',
        label: file.name,
        width: dims?.width,
        height: dims?.height,
      });
      setBannerSuccess(`Uploaded final asset "${file.name}" to "${item.title}".`);
      await onRefresh();
    } catch (err) {
      setBannerError(err?.message || 'Could not upload final asset.');
    } finally {
      setUploadingFinalId('');
    }
  };

  // ---- Influencer Plans (Excel Sheets & Decks) ----
  const handleAddInfluencerPlan = async (e) => {
    e.preventDefault();
    if (!activeCampaign || !canEdit || busyAction === 'add_inf') return;
    setBannerError('');
    setBannerSuccess('');
    if (infMode === 'upload') {
      const check = validateWorkflowFile(infFile);
      if (!check.ok) { setBannerError(check.error); return; }
    } else {
      if (!infTitle.trim()) { setBannerError('Enter a title for this influencer plan.'); return; }
      if (!isHttps(infUrl.trim())) { setBannerError('Enter a valid https:// URL.'); return; }
    }
    setBusyAction('add_inf');
    setInfProgress(0);
    try {
      let res;
      if (infMode === 'upload') {
        res = await api.uploadInfluencerPlan(
          client.id,
          activeCampaign.id,
          {
            file: infFile,
            title: infTitle.trim() || infFile.name.replace(/\.[^.]+$/i, ''),
            planKind: infKind,
            description: infDesc.trim(),
            shared: infShared,
          },
          (pct) => setInfProgress(pct)
        );
      } else {
        res = await api.addInfluencerPlanLink(client.id, activeCampaign.id, {
          title: infTitle.trim(),
          url: infUrl.trim(),
          planKind: infKind,
          description: infDesc.trim(),
          shared: infShared,
        });
      }
      if (res?.workflow) onWorkflowUpdated?.(res.workflow);
      setInfTitle('');
      setInfUrl('');
      setInfFile(null);
      setInfDesc('');
      setInfProgress(0);
      setBannerSuccess(infShared ? 'Influencer plan added and shared with the client.' : 'Influencer plan saved internally.');
      await onRefresh();
    } catch (err) {
      setBannerError(err?.message || 'Could not add influencer plan.');
    } finally {
      setBusyAction('');
    }
  };

  const handleToggleInfShare = async (plan) => {
    if (!activeCampaign || !canEdit) return;
    setBusyAction(`inf_share_${plan.id}`);
    setBannerError('');
    try {
      const res = await api.updateInfluencerPlan(client.id, activeCampaign.id, plan.id, {
        shared: !plan.shared,
      });
      if (res?.workflow) onWorkflowUpdated?.(res.workflow);
      await onRefresh();
    } catch (err) {
      setBannerError(err?.message || 'Could not update sharing state.');
    } finally {
      setBusyAction('');
    }
  };

  const steps = [
    {
      id: 'inputs',
      num: '1',
      label: 'Client Inputs',
      sub: `${inputsList.length} brief / PPT / asset${inputsList.length === 1 ? '' : 's'}`,
      icon: FolderUp,
      badge: inputsList.length > 0 ? `${inputsList.length}` : null,
      badgeTone: 'bg-slate-100 text-slate-700 border-slate-200',
    },
    {
      id: 'deck',
      num: '2',
      label: 'Campaign Deck',
      sub: deckApproved ? 'Approved — build content' : deckStatus === 'pending' ? 'Awaiting client approval' : 'Deck comes first',
      icon: Presentation,
      badge: deckApproved ? 'Approved' : deckStatus === 'pending' ? 'In Review' : 'Step 1 Gate',
      badgeTone: deckApproved
        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
        : deckStatus === 'pending'
          ? 'bg-amber-50 text-amber-700 border-amber-200'
          : 'bg-indigo-50 text-indigo-700 border-indigo-200',
    },
    {
      id: 'calendar',
      num: '3',
      label: 'Content & Calendar',
      sub: calApproved ? 'Calendar approved' : merged ? 'Merged — pending approval' : `${campItems.length} post${campItems.length === 1 ? '' : 's'} to merge`,
      icon: GitMerge,
      badge: calApproved ? 'Approved' : merged ? 'Merged' : null,
      badgeTone: calApproved
        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
        : 'bg-indigo-50 text-indigo-700 border-indigo-200',
    },
    {
      id: 'final',
      num: '4',
      label: 'Final & Posting',
      sub: calApproved ? `${finalApprovedCount}/${campItems.length} approved` : 'Opens after calendar approval',
      icon: CheckCircle2,
      badge: finalApprovedCount > 0 ? `${finalApprovedCount} ready` : null,
      badgeTone: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    },
    {
      id: 'influencers',
      num: '5',
      label: 'Influencer Plans',
      sub: `${influencerPlans.length} sheet / deck${influencerPlans.length === 1 ? '' : 's'}`,
      icon: Users,
      badge: influencerPlans.filter(p => p.shared).length > 0 ? `${influencerPlans.filter(p => p.shared).length} shared` : null,
      badgeTone: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    },
  ];

  return (
    <div data-testid="panel-campaigns-workstream" className="space-y-4">
      {bannerError && <ErrorBanner message={bannerError} onDismiss={() => setBannerError('')} />}
      {bannerSuccess && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs text-emerald-800">
          <span className="flex items-center gap-2 font-semibold">
            <CheckCircle2 size={14} className="text-emerald-600 shrink-0" />
            {bannerSuccess}
          </span>
          <button type="button" onClick={() => setBannerSuccess('')} className="text-emerald-700 hover:text-emerald-900 font-bold text-[11px]">
            Dismiss
          </button>
        </div>
      )}

      {/* ==================== STARTING VIEW: LIST OF CAMPAIGNS ==================== */}
      {!activeCampaign ? (
        <section data-testid="section-campaigns-list" aria-label="Campaigns List" className="rounded-2xl border border-slate-200 bg-white p-4 md:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                <Megaphone size={16} className="text-indigo-600" />
                Campaigns
                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-600">
                  {campaigns.length} campaign{campaigns.length === 1 ? '' : 's'}
                </span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Deck-first workflow: Client Brief & Range Boards -&gt; Campaign Deck Approval -&gt; Content &amp; Calendar Merge -&gt; Final Approval -&gt; Influencer Plans.
              </p>
            </div>
            {canEdit && (
              <button
                type="button"
                data-testid="button-toggle-create-campaign"
                onClick={() => {
                  setCampColor(suggestNextFlightColor(campaigns));
                  setShowCreate(s => !s);
                  setBannerError('');
                }}
                className={showCreate ? btnGhost : btnPrimary}
              >
                <Plus size={13} /> {showCreate ? 'Close' : 'Create Campaign'}
              </button>
            )}
          </div>

          {canEdit && (showCreate || campaigns.length === 0) && (
            <form
              onSubmit={handleCreateCampaignSubmit}
              data-testid="form-create-campaign"
              className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <p className="text-xs font-extrabold text-indigo-900">
                  {campaigns.length === 0 ? 'Start Here — Create Your First Campaign' : 'Create New Campaign'}
                </p>
                <span className="text-[11px] text-indigo-700 font-medium">Example: Diwali 2026 Launch</span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5">
                <div className="md:col-span-2">
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">Campaign Name *</label>
                  <input
                    type="text"
                    data-testid="input-campaign-name"
                    value={campName}
                    onChange={e => setCampName(e.target.value)}
                    placeholder="e.g. Festive Launch Campaign"
                    className={inputCls}
                    maxLength={120}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">Start Date</label>
                  <input
                    type="date"
                    data-testid="input-campaign-start"
                    value={campStart}
                    onChange={e => setCampStart(e.target.value)}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">End Date</label>
                  <input
                    type="date"
                    data-testid="input-campaign-end"
                    value={campEnd}
                    min={campStart || undefined}
                    onChange={e => setCampEnd(e.target.value)}
                    className={inputCls}
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[11px] font-bold text-slate-600">Campaign Colour:</span>
                  {WORKFLOW_COLOR_PALETTE.map(c => {
                    const active = campColor.toUpperCase() === c.hex.toUpperCase();
                    return (
                      <button
                        key={c.hex}
                        type="button"
                        title={c.label}
                        aria-label={`Select campaign colour ${c.label}`}
                        onClick={() => setCampColor(c.hex)}
                        className={`h-6 w-6 rounded-full border-2 transition-transform ${active ? 'scale-110 border-slate-900 ring-2 ring-indigo-300' : 'border-white hover:scale-105'}`}
                        style={{ backgroundColor: c.hex }}
                      />
                    );
                  })}
                </div>
                <div className="flex items-center gap-2">
                  {campaigns.length > 0 && (
                    <button type="button" onClick={() => setShowCreate(false)} className={btnGhost} disabled={busyAction === 'create_campaign'}>
                      Cancel
                    </button>
                  )}
                  <button
                    type="submit"
                    data-testid="button-submit-create-campaign"
                    disabled={busyAction === 'create_campaign' || !campName.trim()}
                    className={btnPrimary}
                  >
                    {busyAction === 'create_campaign' ? 'Creating...' : 'Create Campaign'}
                  </button>
                </div>
              </div>
            </form>
          )}

          {campaigns.length > 0 && (
            <ul className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white overflow-hidden" data-testid="list-campaigns">
              {campaigns.map(cp => {
                const color = resolveWorkflowColor(cp.color);
                const range = formatFlightRange(cp.startDate, cp.endDate);
                const cpItems = allNonArchived.filter(i => i.campaignId === cp.id);
                const dSt = cp.approvals?.deck?.status || 'draft';
                const cSt = cp.approvals?.calendar?.status || 'draft';
                const infCount = (cp.influencerPlans || []).length;
                return (
                  <li key={cp.id} style={{ borderLeftWidth: '4px', borderLeftColor: color }}>
                    <button
                      type="button"
                      data-testid={`button-campaign-${cp.id}`}
                      onClick={() => {
                        onSelectCampaign?.(cp.id);
                        if (cp.startDate) onChangeMonth?.(cp.startDate.slice(0, 7));
                      }}
                      className="w-full text-left px-4 py-3 hover:bg-slate-50 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ backgroundColor: color }} />
                          <p className="text-sm font-extrabold text-slate-900 truncate">{cp.name}</p>
                          <span className="text-xs font-semibold text-slate-500">
                            {range || 'No campaign dates set'}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 flex-wrap pl-4 text-[11px]">
                          <span className={`px-2 py-0.5 rounded-full font-bold ${
                            dSt === 'approved' ? 'bg-emerald-50 text-emerald-700' : dSt === 'pending' ? 'bg-amber-50 text-amber-700' : dSt === 'changes_requested' ? 'bg-red-50 text-red-700' : 'bg-slate-100 text-slate-600'
                          }`}>
                            1. Deck: {dSt === 'approved' ? 'Approved' : dSt === 'pending' ? 'In Review' : dSt === 'changes_requested' ? 'Changes' : 'Draft'}
                          </span>
                          <span className={`px-2 py-0.5 rounded-full font-bold ${
                            cSt === 'approved' ? 'bg-emerald-50 text-emerald-700' : cSt === 'changes_requested' ? 'bg-red-50 text-red-700' : cp.mergedIntoCalendar ? 'bg-indigo-50 text-indigo-700' : 'bg-slate-100 text-slate-500'
                          }`}>
                            2. Calendar: {cSt === 'approved' ? 'Approved' : cSt === 'changes_requested' ? 'Changes' : cp.mergedIntoCalendar ? 'Merged' : 'Pending'}
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-bold">
                            {cpItems.length} post{cpItems.length === 1 ? '' : 's'}
                          </span>
                          {infCount > 0 && (
                            <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 font-bold">
                              {infCount} influencer plan{infCount === 1 ? '' : 's'}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0 self-start sm:self-center">
                        {canEdit && (
                          <span
                            role="button"
                            tabIndex={0}
                            title={`Delete ${cp.name}`}
                            data-testid={`button-delete-campaign-${cp.id}`}
                            onClick={(e) => { e.stopPropagation(); setCampaignToDelete(cp); }}
                            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); setCampaignToDelete(cp); } }}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                          >
                            <Trash2 size={13} />
                          </span>
                        )}
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 text-[11px] font-bold text-slate-700">
                          Open <ChevronRight size={13} />
                        </span>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      ) : (
        <>
          {/* Active Campaign Header Bar */}
          <div
            data-testid="bar-active-campaign"
            className="rounded-2xl border border-slate-200 bg-white px-4 py-3 flex flex-wrap items-center justify-between gap-3"
            style={{ borderLeftWidth: '5px', borderLeftColor: resolveWorkflowColor(activeCampaign.color) }}
          >
            <div className="flex items-center gap-2.5 min-w-0 flex-wrap">
              <button
                type="button"
                data-testid="button-back-campaigns-list"
                onClick={() => onSelectCampaign?.(null)}
                className={`${btnGhost} !py-1.5 !px-2.5 text-xs`}
              >
                <ChevronLeft size={14} /> All Campaigns
              </button>
              {canEdit && (
                <button
                  type="button"
                  data-testid="button-delete-active-campaign"
                  onClick={() => setCampaignToDelete(activeCampaign)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-red-200 bg-white text-red-700 hover:bg-red-50 text-xs font-bold"
                >
                  <Trash2 size={12} /> Delete Campaign
                </button>
              )}
              <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ backgroundColor: resolveWorkflowColor(activeCampaign.color) }} />
              <h3 className="text-sm font-extrabold text-slate-900 truncate">{activeCampaign.name}</h3>
              {(activeCampaign.startDate || activeCampaign.endDate) && (
                <span className="px-2 py-0.5 rounded-full bg-slate-100 text-[11px] font-bold text-slate-600">
                  {formatFlightRange(activeCampaign.startDate, activeCampaign.endDate)}
                </span>
              )}
            </div>

            <select
              aria-label="Switch campaign"
              value={activeCampaign.id}
              onChange={e => {
                const target = campaigns.find(c => c.id === e.target.value);
                onSelectCampaign?.(e.target.value);
                if (target?.startDate) onChangeMonth?.(target.startDate.slice(0, 7));
              }}
              className={`${inputCls} !w-auto !py-1.5 text-xs`}
            >
              {campaigns.map(cp => (
                <option key={cp.id} value={cp.id}>
                  {cp.name}{cp.startDate || cp.endDate ? ` (${formatFlightRange(cp.startDate, cp.endDate)})` : ''}
                </option>
              ))}
            </select>
          </div>

          {/* 5-Step Campaign Process Navigation */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
            {steps.map(s => {
              const Icon = s.icon;
              const active = tab === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  data-testid={`button-campaign-tab-${s.id}`}
                  onClick={() => { setTab(s.id); setBannerError(''); }}
                  className={`text-left rounded-2xl border p-3 transition-all ${
                    active
                      ? 'border-indigo-600 bg-indigo-50/70 ring-1 ring-indigo-200 shadow-xs'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className={`h-5 w-5 rounded-md flex items-center justify-center text-[10px] font-extrabold shrink-0 ${
                        active ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600'
                      }`}>
                        {s.num}
                      </span>
                      <Icon size={13} className={active ? 'text-indigo-600 shrink-0' : 'text-slate-400 shrink-0'} />
                      <span className="text-xs font-extrabold text-slate-900 truncate">{s.label}</span>
                    </div>
                    {s.badge && (
                      <span className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold border shrink-0 ${s.badgeTone}`}>
                        {s.badge}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1.5 pl-6 truncate">{s.sub}</p>
                </button>
              );
            })}
          </div>

          {/* ==================== TAB 1: CLIENT INPUTS (BRIEF, TIMELINE PPT, RANGE BOARDS, ASSETS) ==================== */}
          {tab === 'inputs' && (
            <div data-testid="section-campaign-inputs" className="space-y-3">
              <div className="rounded-xl border border-indigo-100 bg-indigo-50/50 px-3.5 py-2.5 text-xs text-indigo-800">
                Collect campaign inputs from the client: <strong>Word briefing documents</strong>, <strong>PowerPoint timelines &amp; range boards</strong>, and <strong>campaign links &amp; assets</strong>. Clients can upload these directly from their Client Portal.
              </div>
              <ClientSharedInputsSection
                api={api}
                clientId={client.id}
                clientName={client.name}
                workflow={activeCampaign}
                workflows={[activeCampaign]}
                canUpload={canEdit}
                isClientPortal={false}
                readOnly={false}
                onWorkflowUpdated={(wf) => { onWorkflowUpdated?.(wf); onRefresh(); }}
              />
            </div>
          )}

          {/* ==================== TAB 2: CAMPAIGN DECK (COMES FIRST) ==================== */}
          {tab === 'deck' && (
            <div data-testid="section-campaign-deck" className="rounded-2xl border border-slate-200 bg-white p-4 md:p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                    <Presentation size={16} className="text-indigo-600" />
                    Step 2 — Campaign Deck (Approval Comes First)
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Create the campaign deck from the client's brief and share it for approval. Once approved, build campaign content and merge it into the content calendar.
                  </p>
                </div>
                <span className={`px-2.5 py-1 rounded-full text-xs font-bold border ${
                  deckApproved
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : deckStatus === 'pending'
                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                      : deckStatus === 'changes_requested'
                        ? 'bg-red-50 text-red-700 border-red-200'
                        : 'bg-slate-100 text-slate-600 border-slate-200'
                }`}>
                  Deck Status: {deckApproved
                    ? (deckApproval?.approvalSource === 'offline_email' ? 'Approved Offline (Email)' : 'Approved by Client')
                    : deckStatus === 'pending'
                      ? 'Awaiting Client Approval'
                      : deckStatus === 'changes_requested'
                        ? 'Changes Requested'
                        : 'Draft'}
                </span>
              </div>

              {(deckApproved || deckStatus === 'changes_requested' || deckStatus === 'pending') && deckApproval && (
                <div className={`rounded-xl border px-3.5 py-2.5 text-xs space-y-1.5 ${
                  deckApproved
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                    : deckStatus === 'changes_requested'
                      ? 'border-red-200 bg-red-50 text-red-900'
                      : 'border-amber-200 bg-amber-50 text-amber-900'
                }`}>
                  <p className="font-bold">
                    {deckApproved
                      ? deckApproval.approvalSource === 'offline_email'
                        ? `Approved offline (agency recorded by ${deckApproval.decidedByName || 'Agency'}${deckApproval.decidedAt ? ` on ${fmtDateTime(deckApproval.decidedAt)}` : ''})`
                        : `Approved by ${deckApproval.decidedByName || 'Client'}${deckApproval.decidedAt ? ` on ${fmtDateTime(deckApproval.decidedAt)}` : ''}`
                      : deckStatus === 'changes_requested'
                        ? `Changes requested by ${deckApproval.decidedByName || 'Client'}${deckApproval.decidedAt ? ` on ${fmtDateTime(deckApproval.decidedAt)}` : ''}`
                        : `Sent for client approval${deckApproval.requestedAt ? ` on ${fmtDateTime(deckApproval.requestedAt)}` : ''}`}
                  </p>
                  {deckApproval.feedback && (
                    <p className="text-slate-700 whitespace-pre-wrap">{deckApproval.feedback}</p>
                  )}
                  {(deckApproval.emailLink || deckApproval.emailFileId) && (
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      {deckApproval.emailLink && isHttps(deckApproval.emailLink) && (
                        <a
                          href={deckApproval.emailLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          data-testid="link-campaign-offline-approval-email"
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-emerald-200 text-emerald-800 font-bold hover:bg-emerald-100 text-[11px]"
                        >
                          <Mail size={12} /> Open Approval Email <ExternalLink size={11} />
                        </a>
                      )}
                      {deckApproval.emailFileId && (
                        <button
                          type="button"
                          data-testid="button-download-offline-approval-email"
                          onClick={() => api.downloadWorkflowFile?.(client.id, activeCampaign.id, 'inputs', deckApproval.emailFileId, deckApproval.emailFileName || 'approval-email', { download: true })}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-emerald-200 text-emerald-800 font-bold hover:bg-emerald-100 text-[11px]"
                        >
                          <Download size={12} /> {deckApproval.emailFileName || 'Download Attached Email'}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {canEdit && (
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
                  <div className="inline-flex p-0.5 rounded-lg bg-white border border-slate-200">
                    <button
                      type="button"
                      onClick={() => setDeckMode('link')}
                      className={`px-2.5 py-1 rounded-md text-xs font-bold inline-flex items-center gap-1 ${deckMode === 'link' ? 'bg-indigo-600 text-white' : 'text-slate-600'}`}
                    >
                      <Link2 size={12} /> Share Deck Link
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeckMode('upload')}
                      className={`px-2.5 py-1 rounded-md text-xs font-bold inline-flex items-center gap-1 ${deckMode === 'upload' ? 'bg-indigo-600 text-white' : 'text-slate-600'}`}
                    >
                      <Upload size={12} /> Upload PPT / PDF
                    </button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                    <input
                      type="text"
                      data-testid="input-campaign-deck-title"
                      value={deckTitle}
                      onChange={e => setDeckTitle(e.target.value)}
                      placeholder="Campaign Deck v1"
                      className={inputCls}
                    />
                    {deckMode === 'link' ? (
                      <input
                        type="url"
                        data-testid="input-campaign-deck-url"
                        value={deckUrl}
                        onChange={e => setDeckUrl(e.target.value)}
                        placeholder="https://docs.google.com/presentation/..."
                        className={inputCls}
                      />
                    ) : (
                      <input
                        type="file"
                        accept={WORKFLOW_FILE_ACCEPT}
                        onChange={e => setDeckFile(e.target.files?.[0] || null)}
                        className={`${inputCls} !py-1.5 text-xs`}
                      />
                    )}
                    <button
                      type="button"
                      data-testid="button-campaign-add-deck"
                      disabled={busyAction === 'add_deck'}
                      onClick={handleAddDeck}
                      className={btnPrimary}
                    >
                      {busyAction === 'add_deck' ? 'Saving...' : 'Attach Campaign Deck'}
                    </button>
                  </div>
                </div>
              )}

              {decksList.length === 0 ? (
                <EmptyState
                  icon={<Presentation size={20} />}
                  title="No campaign deck attached yet"
                  body="Upload a PPT/PDF or link a Google Slides / Figma campaign deck to send to the client for approval."
                />
              ) : (
                <div className="space-y-2.5">
                  {decksList.map(d => (
                    <div key={d.id} className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <p className="font-bold text-slate-900 truncate">{d.title}</p>
                        <p className="text-[11px] text-slate-500">
                          {d.source === 'upload' ? `${d.fileName || 'Uploaded deck'}${d.sizeBytes ? ` · ${formatBytes(d.sizeBytes)}` : ''}` : d.url}
                          {d.uploadedAt ? ` · ${fmtDateTime(d.uploadedAt)}` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {d.source === 'link' && d.url && isHttps(d.url) ? (
                          <a href={d.url} target="_blank" rel="noopener noreferrer" className={`${btnGhost} !py-1 !px-2.5 text-[11px]`}>
                            <ExternalLink size={12} /> Open Deck
                          </a>
                        ) : (
                          <button
                            type="button"
                            onClick={() => api.downloadWorkflowFile?.(client.id, activeCampaign.id, 'decks', d.id, d.fileName || d.title)}
                            className={`${btnGhost} !py-1 !px-2.5 text-[11px]`}
                          >
                            <Download size={12} /> Download
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {canEdit && decksList.length > 0 && !deckApproved && (
                <div className="space-y-2.5">
                  <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3.5 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2 flex-1 min-w-[200px]">
                      <span className="text-xs font-bold text-slate-700 shrink-0">Client Approver:</span>
                      <select
                        value={deckApproverUid}
                        onChange={e => setDeckApproverUid(e.target.value)}
                        className={`${inputCls} !py-1.5 text-xs`}
                      >
                        {approvers.length === 0 && <option value="">No client approver configured</option>}
                        {approvers.map(a => <option key={a.uid} value={a.uid}>{a.name} ({a.email})</option>)}
                      </select>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        data-testid="button-campaign-submit-deck"
                        disabled={busyAction === 'submit_deck'}
                        onClick={handleSubmitDeck}
                        className={btnPrimary}
                      >
                        <Send size={13} /> {busyAction === 'submit_deck' ? 'Sending...' : 'Send Campaign Deck for Approval'}
                      </button>
                      <button
                        type="button"
                        data-testid="button-toggle-offline-deck-approval"
                        onClick={() => { setShowOfflineApprove(s => !s); setBannerError(''); }}
                        className={btnGhost}
                      >
                        <Mail size={13} /> {showOfflineApprove ? 'Close Offline Approval' : 'Approve Offline (Email)'}
                      </button>
                    </div>
                  </div>

                  {showOfflineApprove && (
                    <form
                      onSubmit={handleApproveDeckOffline}
                      data-testid="form-campaign-offline-deck-approval"
                      className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 space-y-3"
                    >
                      <div>
                        <p className="text-xs font-extrabold text-emerald-900 flex items-center gap-1.5">
                          <Mail size={14} className="text-emerald-700" />
                          Record Offline Client Deck Approval (Agency Side)
                        </p>
                        <p className="text-[11px] text-emerald-800 mt-0.5">
                          Link the approval email thread or upload the email PDF / screenshot as proof so the campaign can move to Content &amp; Calendar.
                        </p>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">Approval Email Link (HTTPS)</label>
                          <input
                            type="url"
                            data-testid="input-offline-approval-email-link"
                            value={offlineEmailLink}
                            onChange={e => setOfflineEmailLink(e.target.value)}
                            placeholder="https://outlook.office.com/... or Drive / SharePoint link"
                            className={inputCls}
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">Or Attach Email File / Screenshot (PDF, PNG, JPG, DOCX)</label>
                          <input
                            type="file"
                            data-testid="input-offline-approval-email-file"
                            accept={WORKFLOW_FILE_ACCEPT}
                            onChange={e => setOfflineEmailFile(e.target.files?.[0] || null)}
                            className={`${inputCls} !py-1.5 text-xs bg-white`}
                          />
                        </div>
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">Approval Note (optional)</label>
                        <input
                          type="text"
                          data-testid="input-offline-approval-note"
                          value={offlineEmailNote}
                          onChange={e => setOfflineEmailNote(e.target.value)}
                          placeholder="e.g. Approved by client marketing lead via email on 17 Dec"
                          maxLength={2000}
                          className={inputCls}
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-end gap-2">
                        <button type="button" onClick={() => setShowOfflineApprove(false)} className={btnGhost}>
                          Cancel
                        </button>
                        <button
                          type="submit"
                          data-testid="button-campaign-approve-deck-offline"
                          disabled={busyAction === 'approve_deck_offline' || (!offlineEmailLink.trim() && !offlineEmailFile)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-50"
                        >
                          <CheckCircle2 size={13} /> {busyAction === 'approve_deck_offline' ? 'Recording approval...' : 'Approve Deck (Offline Email)'}
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ==================== TAB 3: BUILD CONTENT & MERGE INTO CONTENT CALENDAR ==================== */}
          {tab === 'calendar' && (
            <div data-testid="section-campaign-calendar" className="space-y-4">
              {!deckApproved && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 flex items-start gap-2 text-xs text-amber-800">
                  <AlertTriangle size={15} className="text-amber-600 shrink-0 mt-0.5" />
                  <span>
                    <strong>Campaign Deck approval comes first:</strong> You can draft campaign content now, and once the client approves the Campaign Deck, merge it into the Content Calendar and send the calendar for approval.
                  </span>
                </div>
              )}

              <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                      <GitMerge size={16} className="text-indigo-600" />
                      Step 3 — Build Campaign Content &amp; Merge into Content Calendar
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Add campaign posts (or import from Excel), then merge them into the client's Content Calendar and submit for calendar approval.
                    </p>
                  </div>
                  {canEdit && (
                    <div className="flex items-center gap-2 flex-wrap">
                      {onOpenExcelImport && (
                        <button
                          type="button"
                          onClick={() => onOpenExcelImport(client.id, activeCampaign.id)}
                          className={btnGhost}
                        >
                          <FileSpreadsheet size={13} /> Import Excel
                        </button>
                      )}
                      <button
                        type="button"
                        data-testid="button-campaign-add-post"
                        onClick={() => onOpenNewDeliverable?.(activeCampaign)}
                        className={btnPrimary}
                      >
                        <Plus size={13} /> Add Campaign Post
                      </button>
                    </div>
                  )}
                </div>

                {/* Merge & Submit Calendar Controls */}
                {canEdit && campItems.length > 0 && (
                  <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3.5 space-y-3">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">Merge into BAU Flight (optional)</label>
                        <select
                          value={mergeTargetBauId}
                          onChange={e => setMergeTargetBauId(e.target.value)}
                          className={`${inputCls} !py-1.5 text-xs`}
                        >
                          <option value="">Keep on Campaign Calendar (standalone)</option>
                          {bauFlights.map(fl => (
                            <option key={fl.id} value={fl.id}>
                              {fl.name}{fl.startDate || fl.endDate ? ` (${formatFlightRange(fl.startDate, fl.endDate)})` : ''}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">Calendar Approver</label>
                        <select
                          value={calApproverUid}
                          onChange={e => setCalApproverUid(e.target.value)}
                          className={`${inputCls} !py-1.5 text-xs`}
                        >
                          {approvers.length === 0 && <option value="">No client approver configured</option>}
                          {approvers.map(a => <option key={a.uid} value={a.uid}>{a.name} ({a.email})</option>)}
                        </select>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-slate-600">
                        {merged
                          ? `Merged into calendar (${calApproved ? 'Calendar Approved' : calStatus === 'pending' ? 'Awaiting Calendar Approval' : calStatus === 'changes_requested' ? 'Client Requested Calendar Changes' : 'Ready to submit for approval'})`
                          : `${campItems.length} campaign post${campItems.length === 1 ? '' : 's'} ready to merge into calendar`}
                      </span>
                      {(calApproved || calStatus === 'changes_requested') && calApproval && (
                        <div className={`w-full rounded-xl border px-3 py-2 text-xs space-y-0.5 ${
                          calApproved ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-red-200 bg-red-50 text-red-900'
                        }`}>
                          <p className="font-bold">
                            {calApproved
                              ? `Calendar approved by ${calApproval.decidedByName || 'Client'}${calApproval.decidedAt ? ` on ${fmtDateTime(calApproval.decidedAt)}` : ''}`
                              : `Calendar changes requested by ${calApproval.decidedByName || 'Client'}${calApproval.decidedAt ? ` on ${fmtDateTime(calApproval.decidedAt)}` : ''}`}
                          </p>
                          {calApproval.feedback && <p className="text-slate-700 whitespace-pre-wrap">{calApproval.feedback}</p>}
                        </div>
                      )}
                      <div className="flex items-center gap-2 flex-wrap">
                        {!merged ? (
                          <button
                            type="button"
                            data-testid="button-campaign-merge-submit"
                            disabled={!deckApproved || busyAction === 'merge_calendar'}
                            onClick={() => handleMergeAndSubmitCalendar(true)}
                            className={btnPrimary}
                            title={!deckApproved ? 'Campaign deck must be approved first' : undefined}
                          >
                            {!deckApproved && <Lock size={12} />}
                            <GitMerge size={13} /> {busyAction === 'merge_calendar' ? 'Merging...' : 'Merge to Calendar & Send for Approval'}
                          </button>
                        ) : !calApproved ? (
                          <button
                            type="button"
                            data-testid="button-campaign-submit-calendar"
                            disabled={!deckApproved || busyAction === 'submit_calendar'}
                            onClick={handleSubmitCalendarOnly}
                            className={btnPrimary}
                          >
                            <Send size={13} /> {busyAction === 'submit_calendar' ? 'Sending...' : 'Send Calendar for Approval'}
                          </button>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 text-xs font-bold">
                            <Check size={13} /> Calendar Approved
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {/* Campaign Calendar Month Navigation */}
                <div className="flex items-center justify-between gap-2 flex-wrap pt-1">
                  <div className="flex items-center gap-1.5">
                    <button type="button" onClick={() => onChangeMonth(shiftMonth(month, -1))} className={`${btnGhost} !p-1.5`} aria-label="Previous month">
                      <ChevronLeft size={14} />
                    </button>
                    <span className="text-xs font-extrabold text-slate-900 min-w-[120px] text-center">{monthTitle(month)}</span>
                    <button type="button" onClick={() => onChangeMonth(shiftMonth(month, 1))} className={`${btnGhost} !p-1.5`} aria-label="Next month">
                      <ChevronRight size={14} />
                    </button>
                  </div>
                  <StudioDeadlineLegend />
                </div>

                {campItems.length === 0 ? (
                  <EmptyState
                    icon={<CalendarDays size={20} />}
                    title="No campaign posts yet"
                    body="Build content based on your approved campaign deck by adding posts or importing an Excel calendar."
                  />
                ) : (
                  <StudioCalendar
                    month={month}
                    items={campMonthItems}
                    todayKey={new Date().toISOString().slice(0, 10)}
                    selectedId={null}
                    clientName={() => client.name}
                    campaignColor={() => resolveWorkflowColor(activeCampaign.color)}
                    onOpen={id => {
                      const found = campItems.find(i => i.id === id);
                      if (found) onSelectDeliverable(found);
                    }}
                  />
                )}
              </div>
            </div>
          )}

          {/* ==================== TAB 4: FINAL CONTENT & POSTING ==================== */}
          {tab === 'final' && (
            <div data-testid="section-campaign-final" className="rounded-2xl border border-slate-200 bg-white p-4 md:p-5 space-y-4">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                  <CheckCircle2 size={16} className="text-indigo-600" />
                  Step 4 — Final Content Approval &amp; Calendar Posting
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Once the campaign calendar is approved, share final assets for client approval and post as per the calendar.
                </p>
              </div>

              {!calApproved && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 flex items-start gap-2 text-xs text-amber-800">
                  <AlertTriangle size={15} className="text-amber-600 shrink-0 mt-0.5" />
                  <span>
                    <strong>Calendar approval gate:</strong> You can upload final creative drafts anytime; sending final content for client approval unlocks once the merged campaign calendar is approved.
                  </span>
                </div>
              )}

              {campItems.length === 0 ? (
                <EmptyState
                  icon={<CheckCircle2 size={20} />}
                  title="No campaign deliverables yet"
                  body="Add campaign posts in Step 3 to track final creative uploads and client approval."
                />
              ) : (
                <div className="divide-y divide-slate-100">
                  {campItems.map(item => {
                    const finalAssets = (item.assets || []).filter(a => a.phase === 'final');
                    const pubStatus = item.publishing?.status || (item.stage === 'final_approved' ? 'ready_to_publish' : 'draft');
                    const pubMeta = PUBLISHING_STATUS_META[pubStatus] || PUBLISHING_STATUS_META.draft;
                    const isUploading = uploadingFinalId === item.id;
                    return (
                      <div key={item.id} className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <button type="button" onClick={() => onSelectDeliverable(item)} className="font-extrabold text-slate-900 hover:text-indigo-600">
                              {item.title}
                            </button>
                            <StageBadge stage={item.stage} />
                            <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${pubMeta.tone}`}>
                              <Globe size={10} /> {pubMeta.label}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            {item.plannedAt ? fmtInstant(item.plannedAt, item.timezone) : 'Unscheduled'} · {item.type} · {finalAssets.length} final asset{finalAssets.length === 1 ? '' : 's'}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          {canEdit && (
                            <label className={`${btnGhost} !py-1.5 !px-2.5 text-[11px] cursor-pointer`}>
                              <Upload size={12} /> {isUploading ? 'Uploading...' : 'Upload Final'}
                              <input
                                type="file"
                                accept={CREATIVE_ACCEPT}
                                disabled={isUploading}
                                className="hidden"
                                onChange={e => { if (e.target.files?.[0]) handleQuickFinalUpload(item, e.target.files[0]); e.target.value = ''; }}
                              />
                            </label>
                          )}
                          <button
                            type="button"
                            onClick={() => onSelectDeliverable(item)}
                            className={calApproved ? `${btnPrimary} !py-1.5 !px-3 text-[11px]` : `${btnGhost} !py-1.5 !px-3 text-[11px]`}
                          >
                            <Eye size={12} /> {calApproved ? 'Preview & Send Final' : 'Preview & Edit'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ==================== TAB 5: INFLUENCER PLANS (EXCEL SHEETS & DECKS) ==================== */}
          {tab === 'influencers' && (
            <div data-testid="section-campaign-influencers" className="rounded-2xl border border-slate-200 bg-white p-4 md:p-5 space-y-4">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                  <Users size={16} className="text-indigo-600" />
                  Influencer Plans — Excel Sheets &amp; Decks
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Upload or link campaign influencer plan Excel sheets and presentation decks, and share them with the client directly on their Client Portal.
                </p>
              </div>

              {canEdit && (
                <form onSubmit={handleAddInfluencerPlan} data-testid="form-add-influencer-plan" className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="inline-flex p-0.5 rounded-lg bg-white border border-slate-200">
                      <button
                        type="button"
                        onClick={() => setInfMode('upload')}
                        className={`px-2.5 py-1 rounded-md text-xs font-bold inline-flex items-center gap-1 ${infMode === 'upload' ? 'bg-indigo-600 text-white' : 'text-slate-600'}`}
                      >
                        <Upload size={12} /> Upload Excel / PPT / PDF
                      </button>
                      <button
                        type="button"
                        onClick={() => setInfMode('link')}
                        className={`px-2.5 py-1 rounded-md text-xs font-bold inline-flex items-center gap-1 ${infMode === 'link' ? 'bg-indigo-600 text-white' : 'text-slate-600'}`}
                      >
                        <Link2 size={12} /> Share Link
                      </button>
                    </div>
                    <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 cursor-pointer">
                      <input type="checkbox" checked={infShared} onChange={e => setInfShared(e.target.checked)} />
                      Share with Client immediately
                    </label>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">Type</label>
                      <select value={infKind} onChange={e => setInfKind(e.target.value)} className={inputCls}>
                        <option value="sheet">Influencer Plan (Excel / Sheet)</option>
                        <option value="deck">Influencer Deck (PPT / PDF)</option>
                        <option value="other">Other</option>
                      </select>
                    </div>
                    <div className="md:col-span-2">
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">Title</label>
                      <input
                        type="text"
                        data-testid="input-influencer-title"
                        value={infTitle}
                        onChange={e => setInfTitle(e.target.value)}
                        placeholder={infKind === 'sheet' ? 'e.g. Diwali Creator Shortlist & Costing.xlsx' : 'e.g. Influencer Strategy & Profiles Deck'}
                        className={inputCls}
                      />
                    </div>
                  </div>

                  {infMode === 'upload' ? (
                    <div>
                      <input
                        type="file"
                        data-testid="input-influencer-file"
                        accept={WORKFLOW_FILE_ACCEPT}
                        onChange={e => {
                          const f = e.target.files?.[0] || null;
                          setInfFile(f);
                          if (f && !infTitle.trim()) setInfTitle(f.name.replace(/\.[^.]+$/i, ''));
                        }}
                        className={`${inputCls} !py-1.5 text-xs`}
                      />
                      {busyAction === 'add_inf' && infProgress > 0 && (
                        <div className="mt-2 h-1.5 rounded-full bg-slate-200 overflow-hidden">
                          <div className="h-full bg-indigo-600 transition-all" style={{ width: `${Math.min(100, infProgress)}%` }} />
                        </div>
                      )}
                    </div>
                  ) : (
                    <input
                      type="url"
                      data-testid="input-influencer-url"
                      value={infUrl}
                      onChange={e => setInfUrl(e.target.value)}
                      placeholder="https://docs.google.com/spreadsheets/... or https://docs.google.com/presentation/..."
                      className={inputCls}
                    />
                  )}

                  <div className="flex flex-wrap items-center gap-2.5">
                    <input
                      type="text"
                      value={infDesc}
                      onChange={e => setInfDesc(e.target.value)}
                      placeholder="Optional notes (e.g. Tier-1 & Macro creators shortlist)"
                      className={`${inputCls} flex-1`}
                    />
                    <button
                      type="submit"
                      data-testid="button-submit-influencer-plan"
                      disabled={busyAction === 'add_inf'}
                      className={btnPrimary}
                    >
                      {busyAction === 'add_inf' ? 'Saving...' : 'Add Influencer Plan'}
                    </button>
                  </div>
                </form>
              )}

              {influencerPlans.length === 0 ? (
                <EmptyState
                  icon={<Users size={20} />}
                  title="No influencer plans added yet"
                  body="Upload influencer Excel sheets or presentation decks to share them with the client for this campaign."
                />
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {influencerPlans.map(plan => (
                    <div key={plan.id} className="rounded-xl border border-slate-200 bg-slate-50/50 p-3 flex flex-col justify-between gap-2.5 text-xs">
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                            {plan.planKind === 'deck' ? <Presentation size={11} /> : <FileSpreadsheet size={11} />}
                            {plan.planKind === 'deck' ? 'Influencer Deck' : plan.planKind === 'sheet' ? 'Excel Sheet' : 'Influencer File'}
                          </span>
                          <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                            plan.shared ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'
                          }`}>
                            {plan.shared ? 'Shared with Client' : 'Internal Only'}
                          </span>
                        </div>
                        <p className="font-extrabold text-slate-900">{plan.title}</p>
                        {plan.description && <p className="text-[11px] text-slate-600">{plan.description}</p>}
                        <p className="text-[11px] text-slate-400 truncate">
                          {plan.source === 'upload' ? `${plan.fileName || 'File'}${plan.sizeBytes ? ` · ${formatBytes(plan.sizeBytes)}` : ''}` : plan.url}
                        </p>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200/70">
                        {canEdit ? (
                          <button
                            type="button"
                            disabled={busyAction === `inf_share_${plan.id}`}
                            onClick={() => handleToggleInfShare(plan)}
                            className="text-[11px] font-bold text-indigo-700 hover:underline inline-flex items-center gap-1"
                          >
                            <Share2 size={11} /> {plan.shared ? 'Unshare' : 'Share with Client'}
                          </button>
                        ) : <span />}
                        {plan.source === 'link' && plan.url && isHttps(plan.url) ? (
                          <a href={plan.url} target="_blank" rel="noopener noreferrer" className={`${btnGhost} !py-1 !px-2.5 text-[11px]`}>
                            <ExternalLink size={11} /> Open
                          </a>
                        ) : (
                          <button
                            type="button"
                            onClick={() => api.downloadWorkflowFile?.(client.id, activeCampaign.id, 'influencerPlans', plan.id, plan.fileName || plan.title)}
                            className={`${btnGhost} !py-1 !px-2.5 text-[11px]`}
                          >
                            <Download size={11} /> Download
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}

      {campaignToDelete && (
        <DeleteTrackDialog
          api={api}
          clientId={client.id}
          workflow={campaignToDelete}
          deliverables={items}
          onClose={() => setCampaignToDelete(null)}
          onDeleted={async (res) => {
            const deletedId = campaignToDelete.id;
            const deletedName = campaignToDelete.name;
            setCampaignToDelete(null);
            if (selectedCampaignId === deletedId) onSelectCampaign?.(null);
            const assetMsg = res?.deletedAssets > 0
              ? `${res.deletedAssets} uploaded asset${res.deletedAssets === 1 ? '' : 's'} permanently deleted.`
              : res?.preservedAssets > 0
                ? `${res.preservedAssets} uploaded asset${res.preservedAssets === 1 ? '' : 's'} preserved in Control Center -> Repository with an expiry date.`
                : 'No uploaded assets were attached.';
            setBannerSuccess(`Deleted campaign "${deletedName}". ${assetMsg}`);
            await onRefresh?.();
          }}
        />
      )}
    </div>
  );
}
