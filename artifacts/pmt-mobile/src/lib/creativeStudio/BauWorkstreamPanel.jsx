// Dedicated BAU Workstream panel on the Client Page:
// 1. Excel & Assets (schema template, inline import, bulk filename-mapped asset upload & external links)
// 2. BAU Calendar (populated calendar, Share with Client, clickable previews & external links)
// 3. Deck Review (deck link / file upload, Send to Client for Preview, client approval status)
// 4. Final Content & Approvals (draft uploads anytime, soft-gated final approval after deck approval, Phase 2 social publishing readiness)
import React, { useMemo, useState } from 'react';
import {
  FileSpreadsheet, CalendarDays, Presentation, CheckCircle2, Download, Upload,
  ExternalLink, Link2, Eye, Share2, Plus, ChevronLeft, ChevronRight, Lock,
  AlertTriangle, Sparkles, RefreshCw, Send, Image as ImageIcon, Film, FileText,
  Clock, Check, Globe, ChevronDown, ChevronUp, Trash2,
} from 'lucide-react';
import {
  TIMEZONES, formatBytes, fmtInstant, isHttps, monthKey, validateCreativeFile, CREATIVE_ACCEPT, measureMediaFile,
} from './core.js';
import {
  CALENDAR_IMPORT_ACCEPT, WORKFLOW_FILE_ACCEPT, WORKFLOW_COLOR_PALETTE,
  validateSpreadsheetImportFile, validateWorkflowFile, autoMatchFilesToDeliverables,
  PUBLISHING_STATUS_META, BAU_CALENDAR_SCHEMA_GUIDE, fmtDateTime,
  resolveWorkflowColor, suggestNextFlightColor, formatFlightRange, bauCalendarReadiness,
} from './workflows.js';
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

function clickableLinksFor(item) {
  const links = [];
  const seen = new Set();
  if (item.assetLink && isHttps(item.assetLink)) {
    seen.add(item.assetLink);
    links.push({ label: 'Asset link', url: item.assetLink });
  }
  for (const a of item.assets || []) {
    if (a.source === 'link' && a.url && isHttps(a.url) && !seen.has(a.url)) {
      seen.add(a.url);
      links.push({ label: a.label || 'Reference link', url: a.url });
    }
  }
  if (item.destinationUrl && isHttps(item.destinationUrl) && !seen.has(item.destinationUrl)) {
    seen.add(item.destinationUrl);
    links.push({ label: 'Landing URL', url: item.destinationUrl });
  }
  return links;
}

export default function BauWorkstreamPanel({
  api,
  boot,
  client,
  canEdit,
  items,
  bauWorkflow,
  bauFlights = [],
  selectedFlightId = null,
  onSelectFlight,
  onCreateFlight,
  month,
  onChangeMonth,
  onEnsureBauWorkflow,
  onRefresh,
  onSelectDeliverable,
  onOpenNewDeliverable,
}) {
  const [tab, setTab] = useState('calendar'); // 'excel' | 'calendar' | 'deck' | 'final'
  const [calLayout, setCalLayout] = useState('grid'); // 'grid' | 'cards'
  const [busyAction, setBusyAction] = useState('');
  const [bannerError, setBannerError] = useState('');
  const [bannerSuccess, setBannerSuccess] = useState('');

  // Flight creator state
  const flightsList = useMemo(
    () => (bauFlights.length > 0 ? bauFlights : (bauWorkflow ? [bauWorkflow] : [])),
    [bauFlights, bauWorkflow]
  );
  const [showCreateFlight, setShowCreateFlight] = useState(false);
  const [flightToDelete, setFlightToDelete] = useState(null);
  const [flightName, setFlightName] = useState('');
  const [flightStartDate, setFlightStartDate] = useState('');
  const [flightEndDate, setFlightEndDate] = useState('');
  const [flightColor, setFlightColor] = useState(() => suggestNextFlightColor(flightsList));

  const isAllFlights = selectedFlightId === 'all';
  const activeFlight = useMemo(() => {
    if (!selectedFlightId || isAllFlights) return null;
    return flightsList.find(f => f.id === selectedFlightId) || null;
  }, [isAllFlights, selectedFlightId, flightsList]);
  const showFlightsDirectory = !selectedFlightId;

  const activeBauWf = activeFlight || flightsList[0] || bauWorkflow || null;
  const flightById = useMemo(() => new Map(flightsList.map(f => [f.id, f])), [flightsList]);

  // Excel upload state
  const clientOwners = useMemo(() => (boot?.owners || []).filter(o => o.clientIds?.includes(client.id)), [boot, client.id]);
  const approvers = useMemo(() => (boot?.approvers || []).filter(a => a.clientIds?.includes(client.id)), [boot, client.id]);
  const defaultTz = boot?.configs?.[client.id]?.timezone || 'Asia/Kolkata';

  const [showSchemaGuide, setShowSchemaGuide] = useState(true);
  const [excelFile, setExcelFile] = useState(null);
  const [defaultOwnerId, setDefaultOwnerId] = useState(clientOwners[0]?.id || '');
  const [defaultTimezone, setDefaultTimezone] = useState(defaultTz);
  const [excelPreview, setExcelPreview] = useState(null);
  const [excelMapping, setExcelMapping] = useState({});
  const [skipInvalid, setSkipInvalid] = useState(true);
  const [excelResult, setExcelResult] = useState(null);
  const [downloadingTpl, setDownloadingTpl] = useState('');

  // Bulk asset upload & auto-mapping state
  const [bulkPhase, setBulkPhase] = useState('reference'); // 'reference' | 'final'
  const [bulkRows, setBulkRows] = useState([]);
  const [bulkProgress, setBulkProgress] = useState('');

  // Quick attach external link state
  const [linkItemId, setLinkItemId] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [linkLabel, setLinkLabel] = useState('');

  // Deck state
  const [deckMode, setDeckMode] = useState('link'); // 'link' | 'upload'
  const [deckTitle, setDeckTitle] = useState('');
  const [deckUrl, setDeckUrl] = useState('');
  const [deckFile, setDeckFile] = useState(null);
  const [deckApproverUid, setDeckApproverUid] = useState(approvers[0]?.uid || '');

  // Final content quick upload state
  const [uploadingFinalId, setUploadingFinalId] = useState('');

  const allNonArchivedItems = useMemo(() => (items || []).filter(i => !i.archived), [items]);
  const bauItems = useMemo(() => {
    if (!activeFlight) return allNonArchivedItems;
    return allNonArchivedItems.filter(i => i.campaignId === activeFlight.id);
  }, [allNonArchivedItems, activeFlight]);
  const monthItems = useMemo(
    () => bauItems.filter(i => i.plannedAt && monthKey(i.plannedAt, i.timezone) === month),
    [bauItems, month]
  );

  const deckApproval = activeBauWf?.approvals?.deck || null;
  const deckStatus = deckApproval?.status || 'draft';
  const deckApproved = deckStatus === 'approved';
  const decksList = activeBauWf?.decks || [];
  const calendarShared = Boolean(activeBauWf?.calendarShared);
  const bauCalReadiness = useMemo(() => bauCalendarReadiness(bauItems), [bauItems]);
  const finalApprovedCount = bauItems.filter(i => i.stage === 'final_approved' || i.scheduled).length;
  const awaitingFinalCount = bauItems.filter(i => i.stage === 'awaiting_final' || i.stage === 'final_review').length;

  const ensureWf = async () => {
    if (activeBauWf) return activeBauWf;
    return await onEnsureBauWorkflow(client);
  };

  const handleCreateFlightSubmit = async (e) => {
    e.preventDefault();
    if (!canEdit || busyAction === 'create_flight') return;
    setBannerError('');
    setBannerSuccess('');
    const rangeLabel = formatFlightRange(flightStartDate, flightEndDate);
    const effectiveName = flightName.trim() || (rangeLabel ? `BAU ${rangeLabel}` : '');
    if (!effectiveName) {
      setBannerError('Enter a flight name or pick flight start/end dates.');
      return;
    }
    if (flightStartDate && flightEndDate && flightStartDate > flightEndDate) {
      setBannerError('Flight end date must be on or after the start date.');
      return;
    }
    setBusyAction('create_flight');
    try {
      const created = onCreateFlight
        ? await onCreateFlight(client, {
            name: effectiveName,
            startDate: flightStartDate || null,
            endDate: flightEndDate || null,
            color: flightColor,
          })
        : (await api.createCampaign(client.id, {
            name: effectiveName,
            workflowType: 'bau',
            color: flightColor,
            startDate: flightStartDate || null,
            endDate: flightEndDate || null,
          }))?.campaign;
      if (created?.id) {
        onSelectFlight?.(created.id);
        if (created.startDate) onChangeMonth?.(created.startDate.slice(0, 7));
      }
      setFlightName('');
      setFlightStartDate('');
      setFlightEndDate('');
      setFlightColor(suggestNextFlightColor([...flightsList, created].filter(Boolean)));
      setShowCreateFlight(false);
      setBannerSuccess(`Created BAU flight "${effectiveName}". Upload your Excel calendar or add posts for this flight.`);
    } catch (err) {
      setBannerError(err?.message || 'Could not create BAU flight.');
    } finally {
      setBusyAction('');
    }
  };

  // ---- Download schema template ----
  const handleDownloadTemplate = async (fmt) => {
    setDownloadingTpl(fmt);
    setBannerError('');
    try {
      const { blob, fileName } = await api.downloadCalendarTemplate(client.id, fmt);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (e) {
      setBannerError(e.message || 'Could not download calendar schema template.');
    } finally {
      setDownloadingTpl('');
    }
  };

  // ---- Excel preview & commit ----
  const runExcelPreview = async (overrideMapping = null) => {
    const check = validateSpreadsheetImportFile(excelFile);
    if (!check.ok) { setBannerError(check.error); return; }
    const owner = defaultOwnerId || clientOwners[0]?.id;
    if (!owner) { setBannerError('Select a default creative owner.'); return; }
    setBusyAction('excel_preview');
    setBannerError('');
    setExcelResult(null);
    try {
      const wf = await ensureWf();
      const data = await api.previewCalendarImport(client.id, {
        file: excelFile,
        workflowId: wf.id,
        defaultOwnerId: owner,
        defaultTimezone,
        columnMapping: overrideMapping || undefined,
      });
      setExcelPreview(data);
      setExcelMapping(data.appliedMapping || {});
    } catch (e) {
      setBannerError(e.message || 'Could not validate spreadsheet.');
    } finally {
      setBusyAction('');
    }
  };

  const handleExcelCommit = async () => {
    if (!excelFile || !excelPreview || excelPreview.validCount === 0) return;
    const owner = defaultOwnerId || clientOwners[0]?.id;
    setBusyAction('excel_commit');
    setBannerError('');
    setBannerSuccess('');
    try {
      const wf = await ensureWf();
      const res = await api.commitCalendarImport(client.id, {
        file: excelFile,
        workflowId: wf.id,
        defaultOwnerId: owner,
        defaultTimezone,
        columnMapping: excelMapping,
        skipInvalid,
      });
      setExcelResult(res);
      setBannerSuccess(`Imported ${res.importedCount} calendar item${res.importedCount === 1 ? '' : 's'} into ${client.name}'s BAU Calendar.`);
      await onRefresh();
    } catch (e) {
      setBannerError(e.message || 'Calendar import failed.');
    } finally {
      setBusyAction('');
    }
  };

  // ---- Bulk Asset Auto-Mapping ----
  const handleSelectBulkFiles = (fileList) => {
    const matched = autoMatchFilesToDeliverables(fileList, bauItems);
    setBulkRows(prev => [...prev, ...matched]);
    setBannerError('');
  };

  const handleBulkUploadMatched = async () => {
    const ready = bulkRows.filter(r => r.deliverableId);
    if (!ready.length) {
      setBannerError('Match at least one file to a calendar item before uploading.');
      return;
    }
    setBusyAction('bulk_upload');
    setBannerError('');
    setBannerSuccess('');
    let uploaded = 0;
    const remaining = [];
    const revMap = new Map(bauItems.map(i => [i.id, i.revision]));
    try {
      for (const row of bulkRows) {
        if (!row.deliverableId) {
          remaining.push(row);
          continue;
        }
        const check = validateCreativeFile(row.file);
        if (!check.ok) {
          remaining.push({ ...row, error: check.error });
          continue;
        }
        setBulkProgress(`Uploading ${uploaded + 1} of ${ready.length}: ${row.file.name}`);
        const dims = await measureMediaFile(row.file).catch(() => ({}));
        const currentRev = revMap.get(row.deliverableId);
        const res = await api.uploadDeliverableAsset(client.id, row.deliverableId, {
          revision: currentRev,
          phase: bulkPhase,
          kind: 'creative',
          label: row.file.name.replace(/\.[^.]+$/, ''),
          file: row.file,
          width: dims.width,
          height: dims.height,
        });
        if (res?.deliverable?.revision) {
          revMap.set(row.deliverableId, res.deliverable.revision);
        }
        uploaded += 1;
      }
      setBulkRows(remaining);
      setBannerSuccess(`Uploaded and mapped ${uploaded} asset${uploaded === 1 ? '' : 's'} to BAU calendar items.`);
      await onRefresh();
    } catch (e) {
      setBannerError(e.message || 'Bulk asset upload failed.');
    } finally {
      setBulkProgress('');
      setBusyAction('');
    }
  };

  // ---- Quick Attach External Link ----
  const handleAttachExternalLink = async (e) => {
    e.preventDefault();
    const target = bauItems.find(i => i.id === linkItemId);
    if (!target) { setBannerError('Select a calendar item.'); return; }
    if (!isHttps(linkUrl)) { setBannerError('Enter a valid HTTPS link.'); return; }
    setBusyAction('attach_link');
    setBannerError('');
    setBannerSuccess('');
    try {
      await api.asset(client.id, target.id, {
        revision: target.revision,
        phase: 'reference',
        kind: 'creative',
        label: linkLabel.trim() || 'External asset link',
        url: linkUrl.trim(),
      });
      setLinkUrl('');
      setLinkLabel('');
      setBannerSuccess(`Attached clickable link to "${target.title}".`);
      await onRefresh();
    } catch (err) {
      setBannerError(err.message || 'Could not attach link.');
    } finally {
      setBusyAction('');
    }
  };

  // ---- Share BAU Calendar with Client ----
  const handleShareCalendar = async () => {
    if (!bauCalReadiness.ready) {
      setBannerError(bauCalReadiness.reason);
      return;
    }
    setBusyAction('share_calendar');
    setBannerError('');
    setBannerSuccess('');
    try {
      const wf = await ensureWf();
      await api.workflowAction(client.id, wf.id, {
        revision: wf.revision,
        action: 'share_calendar',
      });
      setBannerSuccess(`BAU Calendar shared with ${client.name}. Client portal users can now view the calendar and click mapped assets & links.`);
      await onRefresh();
    } catch (e) {
      setBannerError(e.message || 'Could not share calendar.');
    } finally {
      setBusyAction('');
    }
  };

  // ---- Deck Link / Upload & Send for Preview ----
  const handleAddDeck = async (e) => {
    e.preventDefault();
    setBannerError('');
    setBannerSuccess('');
    if (deckMode === 'link') {
      if (!deckTitle.trim() || !isHttps(deckUrl)) {
        setBannerError('Provide a deck title and a valid HTTPS link (Google Slides, Figma, Canva, etc.).');
        return;
      }
    } else {
      const check = validateWorkflowFile(deckFile);
      if (!check.ok) { setBannerError(check.error); return; }
    }
    setBusyAction('add_deck');
    try {
      const wf = await ensureWf();
      if (deckMode === 'link') {
        await api.addWorkflowDeckLink(client.id, wf.id, {
          title: deckTitle.trim(),
          url: deckUrl.trim(),
          shared: true,
        });
      } else {
        await api.uploadWorkflowDeck(client.id, wf.id, {
          title: deckTitle.trim() || deckFile.name.replace(/\.[^.]+$/, ''),
          shared: true,
          file: deckFile,
        });
      }
      setDeckTitle('');
      setDeckUrl('');
      setDeckFile(null);
      setBannerSuccess('Deck added to BAU Client Page. Click "Send to Client for Preview" when ready.');
      await onRefresh();
    } catch (err) {
      setBannerError(err.message || 'Could not add deck.');
    } finally {
      setBusyAction('');
    }
  };

  const handleSendDeckForPreview = async () => {
    const uid = deckApproverUid || approvers[0]?.uid;
    if (!uid) {
      setBannerError('No active client portal approver is configured for this client.');
      return;
    }
    if (!decksList.length) {
      setBannerError('Attach a deck link or upload a deck file first.');
      return;
    }
    setBusyAction('submit_deck');
    setBannerError('');
    setBannerSuccess('');
    try {
      const wf = await ensureWf();
      await api.workflowAction(client.id, wf.id, {
        revision: wf.revision,
        action: 'submit_deck',
        approverUid: uid,
      });
      setBannerSuccess('BAU deck sent to the client for preview and approval.');
      await onRefresh();
    } catch (e) {
      setBannerError(e.message || 'Could not send deck for client preview.');
    } finally {
      setBusyAction('');
    }
  };

  const handleDownloadDeckFile = async (deck) => {
    if (!bauWorkflow) return;
    try {
      await api.downloadWorkflowFile(client.id, bauWorkflow.id, 'decks', deck.id, deck.fileName || 'deck', { download: true });
    } catch (e) {
      setBannerError(e.message || 'Could not download deck.');
    }
  };

  // ---- Draft Final Asset Upload right from Final Content tab ----
  const handleQuickFinalUpload = async (item, file) => {
    if (!file) return;
    const check = validateCreativeFile(file);
    if (!check.ok) { setBannerError(check.error); return; }
    setUploadingFinalId(item.id);
    setBannerError('');
    setBannerSuccess('');
    try {
      const dims = await measureMediaFile(file).catch(() => ({}));
      await api.uploadDeliverableAsset(client.id, item.id, {
        revision: item.revision,
        phase: 'final',
        kind: 'creative',
        label: file.name.replace(/\.[^.]+$/, ''),
        file,
        width: dims.width,
        height: dims.height,
      });
      setBannerSuccess(`Uploaded final draft asset "${file.name}" for "${item.title}".`);
      await onRefresh();
    } catch (e) {
      setBannerError(e.message || 'Final asset upload failed.');
    } finally {
      setUploadingFinalId('');
    }
  };

  const steps = [
    {
      id: 'excel',
      num: '1',
      label: 'Excel & Assets',
      sub: 'Schema, upload & map',
      icon: FileSpreadsheet,
      badge: bulkRows.length > 0 ? `${bulkRows.length} queued` : null,
    },
    {
      id: 'calendar',
      num: '2',
      label: 'BAU Calendar',
      sub: calendarShared ? 'Shared with client' : `${bauItems.length} items`,
      icon: CalendarDays,
      badge: calendarShared ? 'Shared' : `${bauItems.length}`,
      badgeTone: calendarShared ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : undefined,
    },
    {
      id: 'deck',
      num: '3',
      label: 'Deck Review',
      sub: deckApproved ? 'Approved' : deckStatus === 'pending' ? 'Awaiting client' : decksList.length ? `${decksList.length} deck${decksList.length === 1 ? '' : 's'}` : 'Upload / link deck',
      icon: Presentation,
      badge: deckApproved ? 'Approved' : deckStatus === 'pending' ? 'Pending' : deckStatus === 'changes_requested' ? 'Changes' : null,
      badgeTone: deckApproved
        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
        : deckStatus === 'pending'
          ? 'bg-amber-50 text-amber-700 border-amber-200'
          : deckStatus === 'changes_requested'
            ? 'bg-red-50 text-red-700 border-red-200'
            : undefined,
    },
    {
      id: 'final',
      num: '4',
      label: 'Final Content',
      sub: deckApproved ? `${finalApprovedCount}/${bauItems.length} approved` : 'Drafts open · send after deck',
      icon: CheckCircle2,
      badge: awaitingFinalCount > 0 ? `${awaitingFinalCount} pending` : finalApprovedCount > 0 ? `${finalApprovedCount} ready` : null,
      badgeTone: awaitingFinalCount > 0 ? 'bg-amber-50 text-amber-700 border-amber-200' : 'bg-emerald-50 text-emerald-700 border-emerald-200',
    },
  ];

  return (
    <div data-testid="panel-bau-workstream" className="space-y-4">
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

      {/* ==================== STARTING VIEW: LIST OF BAU FLIGHTS ==================== */}
      {showFlightsDirectory ? (
        <section data-testid="section-bau-flights" aria-label="BAU Flights List" className="rounded-2xl border border-slate-200 bg-white p-4 md:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                <CalendarDays size={16} className="text-indigo-600" />
                BAU Flights
                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-600">
                  {flightsList.length} flight{flightsList.length === 1 ? '' : 's'}
                </span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Start by selecting a flight or creating a new colour-coded date flight (e.g. 1 Dec – 25 Dec).
              </p>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              {flightsList.length > 0 && (
                <button
                  type="button"
                  data-testid="button-flight-all"
                  onClick={() => onSelectFlight?.('all')}
                  className={btnGhost}
                >
                  <CalendarDays size={13} /> Combined Calendar ({allNonArchivedItems.length})
                </button>
              )}
              {canEdit && (
                <button
                  type="button"
                  data-testid="button-toggle-create-flight"
                  onClick={() => {
                    setFlightColor(suggestNextFlightColor(flightsList));
                    setShowCreateFlight(s => !s);
                    setBannerError('');
                  }}
                  className={showCreateFlight ? btnGhost : btnPrimary}
                >
                  <Plus size={13} /> {showCreateFlight ? 'Close' : 'Create Flight'}
                </button>
              )}
            </div>
          </div>

          {/* Inline Flight Creator (auto-shown if no flights exist yet, or when toggled) */}
          {canEdit && (showCreateFlight || flightsList.length === 0) && (
            <form
              onSubmit={handleCreateFlightSubmit}
              data-testid="form-create-bau-flight"
              className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <p className="text-xs font-extrabold text-indigo-900">
                  {flightsList.length === 0 ? 'Start Here — Create Your First BAU Flight' : 'Create New BAU Flight'}
                </p>
                <span className="text-[11px] text-indigo-700 font-medium">Example: Dec Flight · 1 Dec – 25 Dec</span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5">
                <div className="md:col-span-2">
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">Flight Name</label>
                  <input
                    type="text"
                    data-testid="input-flight-name"
                    value={flightName}
                    onChange={e => setFlightName(e.target.value)}
                    placeholder="e.g. Dec Flight (1–25 Dec)"
                    className={inputCls}
                    maxLength={120}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">Start Date</label>
                  <input
                    type="date"
                    data-testid="input-flight-start"
                    value={flightStartDate}
                    onChange={e => setFlightStartDate(e.target.value)}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">End Date</label>
                  <input
                    type="date"
                    data-testid="input-flight-end"
                    value={flightEndDate}
                    min={flightStartDate || undefined}
                    onChange={e => setFlightEndDate(e.target.value)}
                    className={inputCls}
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[11px] font-bold text-slate-600">Flight Colour:</span>
                  {WORKFLOW_COLOR_PALETTE.map(c => {
                    const active = flightColor.toUpperCase() === c.hex.toUpperCase();
                    return (
                      <button
                        key={c.hex}
                        type="button"
                        title={c.label}
                        aria-label={`Select flight colour ${c.label}`}
                        onClick={() => setFlightColor(c.hex)}
                        className={`h-6 w-6 rounded-full border-2 transition-transform ${active ? 'scale-110 border-slate-900 ring-2 ring-indigo-300' : 'border-white hover:scale-105'}`}
                        style={{ backgroundColor: c.hex }}
                      />
                    );
                  })}
                </div>

                <div className="flex items-center gap-2">
                  {flightsList.length > 0 && (
                    <button type="button" onClick={() => setShowCreateFlight(false)} className={btnGhost} disabled={busyAction === 'create_flight'}>
                      Cancel
                    </button>
                  )}
                  <button
                    type="submit"
                    data-testid="button-submit-create-flight"
                    disabled={busyAction === 'create_flight' || (!flightName.trim() && !flightStartDate && !flightEndDate)}
                    className={btnPrimary}
                  >
                    {busyAction === 'create_flight' ? 'Creating...' : 'Create Flight'}
                  </button>
                </div>
              </div>
            </form>
          )}

          {/* Colour-coded Flights Directory List */}
          {flightsList.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3" data-testid="list-bau-flights">
              {flightsList.map(fl => {
                const color = resolveWorkflowColor(fl.color);
                const range = formatFlightRange(fl.startDate, fl.endDate);
                const flItems = allNonArchivedItems.filter(i => i.campaignId === fl.id);
                const flApproved = flItems.filter(i => i.stage === 'final_approved' || i.scheduled).length;
                const flDeckSt = fl.approvals?.deck?.status || 'draft';
                return (
                  <button
                    key={fl.id}
                    type="button"
                    data-testid={`button-flight-${fl.id}`}
                    onClick={() => {
                      onSelectFlight?.(fl.id);
                      if (fl.startDate) onChangeMonth?.(fl.startDate.slice(0, 7));
                    }}
                    className="text-left rounded-2xl border border-slate-200 bg-white hover:border-slate-400 hover:bg-slate-50/70 p-4 transition-all space-y-3"
                    style={{ borderLeftWidth: '5px', borderLeftColor: color }}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="h-3 w-3 rounded-full shrink-0" style={{ backgroundColor: color }} />
                          <p className="text-sm font-extrabold text-slate-900 truncate">{fl.name}</p>
                        </div>
                        <p className="text-xs font-semibold text-slate-500 mt-1 pl-5">
                          {range || 'No date range set'}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {canEdit && (
                          <span
                            role="button"
                            tabIndex={0}
                            title={`Delete ${fl.name}`}
                            data-testid={`button-delete-flight-${fl.id}`}
                            onClick={(e) => { e.stopPropagation(); setFlightToDelete(fl); }}
                            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); setFlightToDelete(fl); } }}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                          >
                            <Trash2 size={13} />
                          </span>
                        )}
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 text-[11px] font-bold text-slate-700">
                          Open <ChevronRight size={13} />
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 flex-wrap pl-5 text-[11px]">
                      <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-bold">
                        {flItems.length} post{flItems.length === 1 ? '' : 's'}
                      </span>
                      <span className={`px-2 py-0.5 rounded-full font-bold ${
                        fl.calendarShared ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'
                      }`}>
                        {fl.calendarShared ? 'Calendar Shared' : 'Calendar Draft'}
                      </span>
                      <span className={`px-2 py-0.5 rounded-full font-bold ${
                        flDeckSt === 'approved'
                          ? 'bg-emerald-50 text-emerald-700'
                          : flDeckSt === 'pending'
                            ? 'bg-amber-50 text-amber-700'
                            : 'bg-slate-100 text-slate-500'
                      }`}>
                        Deck: {flDeckSt === 'approved' ? 'Approved' : flDeckSt === 'pending' ? 'In Review' : 'Draft'}
                      </span>
                      {flApproved > 0 && (
                        <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 font-bold">
                          {flApproved} final ready
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      ) : (
        <>
          {/* Active Flight Header Bar with Back to Flights List */}
          <div
            data-testid="bar-active-bau-flight"
            className="rounded-2xl border border-slate-200 bg-white px-4 py-3 flex flex-wrap items-center justify-between gap-3"
            style={activeFlight ? { borderLeftWidth: '5px', borderLeftColor: resolveWorkflowColor(activeFlight.color) } : undefined}
          >
            <div className="flex items-center gap-2.5 min-w-0 flex-wrap">
              <button
                type="button"
                data-testid="button-back-flights-list"
                onClick={() => onSelectFlight?.(null)}
                className={`${btnGhost} !py-1.5 !px-2.5 text-xs`}
              >
                <ChevronLeft size={14} /> All Flights
              </button>
              {canEdit && activeFlight && (
                <button
                  type="button"
                  data-testid="button-delete-active-flight"
                  onClick={() => setFlightToDelete(activeFlight)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-red-200 bg-white text-red-700 hover:bg-red-50 text-xs font-bold"
                >
                  <Trash2 size={12} /> Delete Flight
                </button>
              )}
              {activeFlight ? (
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ backgroundColor: resolveWorkflowColor(activeFlight.color) }} />
                    <h3 className="text-sm font-extrabold text-slate-900 truncate">{activeFlight.name}</h3>
                    {(activeFlight.startDate || activeFlight.endDate) && (
                      <span className="px-2 py-0.5 rounded-full bg-slate-100 text-[11px] font-bold text-slate-600">
                        {formatFlightRange(activeFlight.startDate, activeFlight.endDate)}
                      </span>
                    )}
                  </div>
                </div>
              ) : (
                <div className="min-w-0">
                  <h3 className="text-sm font-extrabold text-slate-900">All BAU Flights — Combined View</h3>
                  <p className="text-[11px] text-slate-500">Showing posts across all {flightsList.length} flights, colour-coded by flight.</p>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <select
                aria-label="Switch BAU flight"
                value={selectedFlightId || 'all'}
                onChange={e => {
                  const val = e.target.value;
                  onSelectFlight?.(val);
                  const target = flightsList.find(f => f.id === val);
                  if (target?.startDate) onChangeMonth?.(target.startDate.slice(0, 7));
                }}
                className={`${inputCls} !w-auto !py-1.5 text-xs`}
              >
                <option value="all">All Flights ({allNonArchivedItems.length})</option>
                {flightsList.map(fl => (
                  <option key={fl.id} value={fl.id}>
                    {fl.name}{fl.startDate || fl.endDate ? ` (${formatFlightRange(fl.startDate, fl.endDate)})` : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* BAU 4-Step Flow Navigation */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
        {steps.map(s => {
          const Icon = s.icon;
          const active = tab === s.id;
          return (
            <button
              key={s.id}
              type="button"
              data-testid={`button-bau-tab-${s.id}`}
              onClick={() => { setTab(s.id); setBannerError(''); }}
              className={`text-left rounded-2xl border p-3 transition-all ${
                active
                  ? 'border-indigo-600 bg-indigo-50/70 ring-1 ring-indigo-200 shadow-xs'
                  : 'border-slate-200 bg-white hover:bg-slate-50'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className={`h-6 w-6 rounded-lg flex items-center justify-center text-[11px] font-extrabold shrink-0 ${
                    active ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600'
                  }`}>
                    {s.num}
                  </span>
                  <Icon size={14} className={active ? 'text-indigo-600 shrink-0' : 'text-slate-400 shrink-0'} />
                  <span className="text-xs font-extrabold text-slate-900 truncate">{s.label}</span>
                </div>
                {s.badge && (
                  <span className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold border shrink-0 ${s.badgeTone || 'bg-slate-100 text-slate-600 border-slate-200'}`}>
                    {s.badge}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 mt-1.5 pl-8 truncate">{s.sub}</p>
            </button>
          );
        })}
      </div>

      {/* ==================== TAB 1: EXCEL & ASSET MAPPING ==================== */}
      {tab === 'excel' && (
        <div data-testid="section-bau-excel" className="space-y-4">
          {/* Schema Template & Upload Card */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 md:p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                  <FileSpreadsheet size={16} className="text-indigo-600" />
                  Step 1A — Excel Content Calendar Upload
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Download the required schema, fill in your monthly BAU posts (with Asset File Names or Links), and upload to populate the calendar.
                </p>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  data-testid="button-bau-download-xlsx"
                  disabled={!!downloadingTpl}
                  onClick={() => handleDownloadTemplate('xlsx')}
                  className={btnGhost}
                >
                  <Download size={13} /> {downloadingTpl === 'xlsx' ? 'Downloading...' : 'Download .xlsx Schema'}
                </button>
                <button
                  type="button"
                  data-testid="button-bau-download-csv"
                  disabled={!!downloadingTpl}
                  onClick={() => handleDownloadTemplate('csv')}
                  className={btnGhost}
                >
                  <Download size={13} /> {downloadingTpl === 'csv' ? 'Downloading...' : 'Download .csv'}
                </button>
              </div>
            </div>

            {/* Collapsible Schema Guide */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 overflow-hidden">
              <button
                type="button"
                onClick={() => setShowSchemaGuide(s => !s)}
                className="w-full px-3.5 py-2 flex items-center justify-between text-xs font-bold text-slate-700 hover:bg-slate-100/70"
              >
                <span>Required & Supported Excel Schema Columns ({BAU_CALENDAR_SCHEMA_GUIDE.length} fields)</span>
                {showSchemaGuide ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              </button>
              {showSchemaGuide && (
                <div className="overflow-x-auto border-t border-slate-200">
                  <table className="w-full text-[11px] text-left">
                    <thead className="bg-white text-slate-500 uppercase tracking-wider text-[10px]">
                      <tr>
                        <th className="px-3 py-2 font-bold">Column</th>
                        <th className="px-3 py-2 font-bold">Required</th>
                        <th className="px-3 py-2 font-bold">Example</th>
                        <th className="px-3 py-2 font-bold">Purpose</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 bg-white">
                      {BAU_CALENDAR_SCHEMA_GUIDE.map(row => (
                        <tr key={row.col}>
                          <td className="px-3 py-1.5 font-bold text-slate-800 whitespace-nowrap">{row.col}</td>
                          <td className="px-3 py-1.5">
                            {row.req
                              ? <span className="px-1.5 py-0.5 rounded bg-red-50 text-red-700 font-bold text-[10px]">Required</span>
                              : <span className="text-slate-400">Optional</span>}
                          </td>
                          <td className="px-3 py-1.5 font-mono text-[10px] text-indigo-700 whitespace-nowrap">{row.example}</td>
                          <td className="px-3 py-1.5 text-slate-600">{row.notes}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {canEdit && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
                <div className="md:col-span-1">
                  <label className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1">Spreadsheet (.xlsx or .csv)</label>
                  <input
                    data-testid="input-bau-excel-file"
                    type="file"
                    accept={CALENDAR_IMPORT_ACCEPT}
                    onChange={e => { setExcelFile(e.target.files?.[0] || null); setExcelPreview(null); setExcelResult(null); }}
                    className={`${inputCls} !py-1.5 text-xs`}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1">Default Owner</label>
                  <select value={defaultOwnerId} onChange={e => setDefaultOwnerId(e.target.value)} className={inputCls}>
                    {clientOwners.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
                  </select>
                </div>
                <div className="flex items-center gap-2">
                  <div className="flex-1">
                    <label className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1">Timezone</label>
                    <select value={defaultTimezone} onChange={e => setDefaultTimezone(e.target.value)} className={inputCls}>
                      {TIMEZONES.map(t => <option key={t} value={t}>{t}</option>)}
                    </select>
                  </div>
                  <button
                    type="button"
                    data-testid="button-bau-preview-excel"
                    disabled={!excelFile || busyAction === 'excel_preview'}
                    onClick={() => runExcelPreview()}
                    className={`${btnPrimary} mt-5 shrink-0`}
                  >
                    <Upload size={13} /> {busyAction === 'excel_preview' ? 'Checking...' : 'Preview'}
                  </button>
                </div>
              </div>
            )}

            {/* Excel Validation Preview */}
            {excelPreview && (
              <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold">
                    <span className="text-emerald-700">{excelPreview.validCount} valid row{excelPreview.validCount === 1 ? '' : 's'}</span>
                    {excelPreview.invalidCount > 0 && (
                      <span className="text-red-700">· {excelPreview.invalidCount} with errors</span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {excelPreview.invalidCount > 0 && (
                      <label className="flex items-center gap-1.5 text-xs text-slate-600">
                        <input type="checkbox" checked={skipInvalid} onChange={e => setSkipInvalid(e.target.checked)} />
                        Skip invalid rows
                      </label>
                    )}
                    <button
                      type="button"
                      data-testid="button-bau-commit-excel"
                      disabled={busyAction === 'excel_commit' || excelPreview.validCount === 0}
                      onClick={handleExcelCommit}
                      className={btnAccent}
                    >
                      <Check size={13} /> {busyAction === 'excel_commit' ? 'Populating...' : `Populate Calendar (${excelPreview.validCount})`}
                    </button>
                  </div>
                </div>
                <div className="max-h-60 overflow-auto rounded-lg border border-slate-200 bg-white">
                  <table className="w-full text-[11px] text-left">
                    <thead className="bg-slate-50 text-slate-500 sticky top-0">
                      <tr>
                        <th className="px-2.5 py-1.5">Row</th>
                        <th className="px-2.5 py-1.5">Title</th>
                        <th className="px-2.5 py-1.5">Type</th>
                        <th className="px-2.5 py-1.5">Date</th>
                        <th className="px-2.5 py-1.5">Asset File(s) / Link</th>
                        <th className="px-2.5 py-1.5">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {excelPreview.rows.map(r => (
                        <tr key={r.rowNumber} className={r.valid ? '' : 'bg-red-50/50'}>
                          <td className="px-2.5 py-1.5 text-slate-400">#{r.rowNumber}</td>
                          <td className="px-2.5 py-1.5 font-semibold text-slate-800">{r.parsed?.title || r.raw?.Title || '—'}</td>
                          <td className="px-2.5 py-1.5 text-slate-600">{r.parsed?.type || '—'}</td>
                          <td className="px-2.5 py-1.5 text-slate-600 whitespace-nowrap">
                            {r.parsed?.plannedAt ? fmtInstant(r.parsed.plannedAt, r.parsed.timezone) : 'Unscheduled'}
                          </td>
                          <td className="px-2.5 py-1.5 text-slate-600">
                            <div className="flex flex-wrap gap-1">
                              {(r.parsed?.expectedAssetFileNames || []).map(fn => (
                                <span key={fn} className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 font-mono text-[10px]">{fn}</span>
                              ))}
                              {r.parsed?.assetLink && (
                                <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[10px]">Link attached</span>
                              )}
                            </div>
                          </td>
                          <td className="px-2.5 py-1.5">
                            {r.valid
                              ? <span className="text-emerald-700 font-bold">Ready</span>
                              : <span className="text-red-700">{r.errors.join(' ')}</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {excelResult && (
              <div className="flex items-center justify-between rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs">
                <span className="font-bold text-emerald-800">
                  Imported {excelResult.importedCount} row{excelResult.importedCount === 1 ? '' : 's'} into the BAU Calendar.
                </span>
                <button type="button" onClick={() => setTab('calendar')} className={btnPrimary}>
                  <CalendarDays size={13} /> View Populated Calendar
                </button>
              </div>
            )}
          </div>

          {/* Bulk Asset Upload & Filename Auto-Mapping Card */}
          {canEdit && (
            <div className="rounded-2xl border border-slate-200 bg-white p-4 md:p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                    <Upload size={16} className="text-indigo-600" />
                    Step 1B — Bulk Asset Upload & Filename Auto-Mapping
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Select multiple images, videos, or PDFs. Files are automatically matched by filename to the Asset File Name(s) column in your Excel sheet.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <select
                    value={bulkPhase}
                    onChange={e => setBulkPhase(e.target.value)}
                    className={`${inputCls} !w-auto !py-1.5 text-xs`}
                    aria-label="Asset upload phase"
                  >
                    <option value="reference">Calendar / Reference Assets</option>
                    <option value="final">Final Content Assets (Draft)</option>
                  </select>
                  <label className={`${btnPrimary} cursor-pointer`}>
                    <Upload size={13} /> Select Media Files
                    <input
                      data-testid="input-bau-bulk-assets"
                      type="file"
                      multiple
                      accept={CREATIVE_ACCEPT}
                      className="hidden"
                      onChange={e => { if (e.target.files?.length) handleSelectBulkFiles(e.target.files); e.target.value = ''; }}
                    />
                  </label>
                </div>
              </div>

              {bulkRows.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-5 text-center text-xs text-slate-500">
                  No files queued yet. Click <strong className="text-slate-700">Select Media Files</strong> to auto-map files by filename to your {bauItems.length} BAU calendar item{bauItems.length === 1 ? '' : 's'}.
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="max-h-64 overflow-auto rounded-xl border border-slate-200 divide-y divide-slate-100">
                    {bulkRows.map(row => (
                      <div key={row.key} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 bg-white text-xs">
                        <div className="min-w-0 flex-1">
                          <p className="font-bold text-slate-800 truncate">{row.file.name}</p>
                          <p className="text-[11px] text-slate-400">
                            {formatBytes(row.file.size)} ·{' '}
                            {row.matchReason === 'excel_filename'
                              ? <span className="text-emerald-700 font-semibold">Auto-matched from Excel filename</span>
                              : row.matchReason === 'title_match'
                                ? <span className="text-indigo-700 font-semibold">Matched by post title</span>
                                : <span className="text-amber-700 font-semibold">Pick a calendar item</span>}
                          </p>
                          {row.error && <p className="text-[11px] text-red-600 font-semibold">{row.error}</p>}
                        </div>
                        <select
                          value={row.deliverableId}
                          onChange={e => setBulkRows(prev => prev.map(r => r.key === row.key ? { ...r, deliverableId: e.target.value } : r))}
                          className={`${inputCls} !w-64 !py-1.5 text-xs`}
                        >
                          <option value="">— Select calendar item —</option>
                          {bauItems.map(i => (
                            <option key={i.id} value={i.id}>{i.title}</option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => setBulkRows(prev => prev.filter(r => r.key !== row.key))}
                          className="text-[11px] font-bold text-slate-400 hover:text-red-600"
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-slate-500">
                      {bulkProgress || `${bulkRows.filter(r => r.deliverableId).length} of ${bulkRows.length} file(s) matched`}
                    </span>
                    <button
                      type="button"
                      data-testid="button-bau-upload-matched"
                      disabled={busyAction === 'bulk_upload' || bulkRows.every(r => !r.deliverableId)}
                      onClick={handleBulkUploadMatched}
                      className={btnAccent}
                    >
                      <Upload size={13} /> {busyAction === 'bulk_upload' ? 'Uploading...' : 'Upload & Attach Matched Assets'}
                    </button>
                  </div>
                </div>
              )}

              {/* Quick Attach External Link */}
              <form onSubmit={handleAttachExternalLink} className="pt-3 border-t border-slate-100 grid grid-cols-1 md:grid-cols-4 gap-2 items-end">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1">Attach External Link to Item</label>
                  <select value={linkItemId} onChange={e => setLinkItemId(e.target.value)} className={inputCls}>
                    <option value="">Select calendar item…</option>
                    {bauItems.map(i => <option key={i.id} value={i.id}>{i.title}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1">HTTPS Link (Drive / Figma / Canva)</label>
                  <input type="url" value={linkUrl} onChange={e => setLinkUrl(e.target.value)} placeholder="https://drive.google.com/..." className={inputCls} />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1">Link Label</label>
                  <input type="text" value={linkLabel} onChange={e => setLinkLabel(e.target.value)} placeholder="Figma mockups" className={inputCls} />
                </div>
                <button type="submit" disabled={busyAction === 'attach_link'} className={btnGhost}>
                  <Link2 size={13} /> {busyAction === 'attach_link' ? 'Saving...' : 'Attach Link'}
                </button>
              </form>
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 2: POPULATED BAU CALENDAR ==================== */}
      {tab === 'calendar' && (
        <div data-testid="section-bau-calendar" className="space-y-3">
          <div className="rounded-2xl border border-slate-200 bg-white p-3.5 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => onChangeMonth(shiftMonth(month, -1))} className={`${btnGhost} !p-2`} aria-label="Previous month">
                <ChevronLeft size={14} />
              </button>
              <span className="text-sm font-extrabold text-slate-900 min-w-[140px] text-center">{monthTitle(month)}</span>
              <button type="button" onClick={() => onChangeMonth(shiftMonth(month, 1))} className={`${btnGhost} !p-2`} aria-label="Next month">
                <ChevronRight size={14} />
              </button>
              <div className="ml-2 flex p-0.5 rounded-xl bg-slate-100 border border-slate-200">
                <button
                  type="button"
                  onClick={() => setCalLayout('grid')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold ${calLayout === 'grid' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600'}`}
                >
                  Calendar
                </button>
                <button
                  type="button"
                  onClick={() => setCalLayout('cards')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold ${calLayout === 'cards' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600'}`}
                >
                  Cards & Links ({bauItems.length})
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {canEdit && (
                <>
                  <button
                    type="button"
                    data-testid="button-bau-open-excel"
                    onClick={() => setTab('excel')}
                    className={btnGhost}
                  >
                    <FileSpreadsheet size={13} /> Upload Excel / Assets
                  </button>
                  <button
                    type="button"
                    data-testid="button-bau-add-post"
                    onClick={onOpenNewDeliverable}
                    className={btnGhost}
                  >
                    <Plus size={13} /> Add Post
                  </button>
                  <button
                    type="button"
                    data-testid="button-bau-share-calendar"
                    disabled={busyAction === 'share_calendar' || !bauCalReadiness.ready}
                    onClick={handleShareCalendar}
                    className={calendarShared ? btnAccent : btnPrimary}
                    title={!bauCalReadiness.ready ? bauCalReadiness.reason : undefined}
                  >
                    {!bauCalReadiness.ready ? <Lock size={12} /> : <Share2 size={13} />} {busyAction === 'share_calendar' ? 'Sharing...' : calendarShared ? 'Shared with Client (Sync)' : 'Share Calendar with Client'}
                  </button>
                </>
              )}
            </div>
          </div>

          {canEdit && !bauCalReadiness.ready && (
            <div data-testid="banner-bau-calendar-gate" className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
              <span className="flex items-start gap-2 font-semibold">
                <AlertTriangle size={14} className="text-amber-600 shrink-0 mt-0.5" />
                <span>{bauCalReadiness.reason}</span>
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button type="button" onClick={() => setTab('excel')} className={`${btnGhost} !py-1 !px-2.5 text-[11px]`}>
                  <FileSpreadsheet size={12} /> Upload Excel / Assets
                </button>
                <button type="button" onClick={onOpenNewDeliverable} className={`${btnGhost} !py-1 !px-2.5 text-[11px]`}>
                  <Plus size={12} /> Add Post
                </button>
              </div>
            </div>
          )}

          {bauItems.length === 0 ? (
            <EmptyState
              icon={<FileSpreadsheet size={22} />}
              title="No BAU calendar items yet"
              body="Upload an Excel/CSV content calendar using our schema template, or add your first BAU post manually."
              action={canEdit && (
                <div className="flex items-center justify-center gap-2">
                  <button type="button" onClick={() => setTab('excel')} className={btnPrimary}>
                    <FileSpreadsheet size={14} /> Upload Excel Calendar
                  </button>
                  <button type="button" onClick={onOpenNewDeliverable} className={btnGhost}>
                    <Plus size={14} /> Add Post Manually
                  </button>
                </div>
              )}
            />
          ) : calLayout === 'grid' ? (
            <div className="space-y-3">
              <StudioDeadlineLegend />
              <StudioCalendar
                month={month}
                items={monthItems}
                todayKey={new Date().toISOString().slice(0, 10)}
                selectedId={null}
                clientName={() => client.name}
                campaignColor={(item) => {
                  const fl = flightById.get(item.campaignId);
                  return fl ? resolveWorkflowColor(fl.color) : null;
                }}
                onOpen={id => {
                  const found = bauItems.find(i => i.id === id);
                  if (found) onSelectDeliverable(found);
                }}
              />
              {/* Quick Clickable Assets & Links Strip for this Month */}
              {monthItems.length > 0 && (
                <div className="rounded-2xl border border-slate-200 bg-white p-3.5 space-y-2.5">
                  <p className="text-xs font-extrabold text-slate-800">
                    Clickable Assets & Links — {monthTitle(month)} ({monthItems.length})
                  </p>
                  <div className="divide-y divide-slate-100">
                    {monthItems.map(item => {
                      const links = clickableLinksFor(item);
                      const uploadedAssets = (item.assets || []).filter(a => a.source === 'upload');
                      const itemFlight = flightById.get(item.campaignId);
                      const itemFlightColor = itemFlight ? resolveWorkflowColor(itemFlight.color) : null;
                      return (
                        <div key={item.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              {itemFlight && (
                                <span
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-200"
                                  style={{ borderLeftWidth: '3px', borderLeftColor: itemFlightColor }}
                                >
                                  <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: itemFlightColor }} />
                                  {itemFlight.name}
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={() => onSelectDeliverable(item)}
                                className="font-bold text-slate-900 hover:text-indigo-600 text-left truncate"
                              >
                                {item.title}
                              </button>
                              <StageBadge stage={item.stage} />
                              {item.shared && (
                                <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[10px] font-bold">Client visible</span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-500 mt-0.5">
                              {item.plannedAt ? fmtInstant(item.plannedAt, item.timezone) : 'Unscheduled'} · {item.type}
                              {item.platforms?.length ? ` · ${item.platforms.join(', ')}` : ''}
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {uploadedAssets.length > 0 && (
                              <button
                                type="button"
                                onClick={() => onSelectDeliverable(item)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-indigo-50 text-indigo-700 hover:bg-indigo-100 font-bold text-[11px]"
                              >
                                <Eye size={12} /> Preview {uploadedAssets.length} asset{uploadedAssets.length === 1 ? '' : 's'}
                              </button>
                            )}
                            {links.map((lk, idx) => (
                              <a
                                key={`${item.id}-lk-${idx}`}
                                href={lk.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 text-slate-700 hover:bg-slate-200 font-semibold text-[11px]"
                              >
                                <ExternalLink size={11} /> {lk.label}
                              </a>
                            ))}
                            <button
                              type="button"
                              onClick={() => onSelectDeliverable(item)}
                              className={`${btnGhost} !py-1 !px-2 text-[11px]`}
                            >
                              Open
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {bauItems.map(item => {
                const links = clickableLinksFor(item);
                const uploadedAssets = (item.assets || []).filter(a => a.source === 'upload');
                const pubMeta = PUBLISHING_STATUS_META[item.publishing?.status || 'draft'] || PUBLISHING_STATUS_META.draft;
                return (
                  <div key={item.id} className="rounded-2xl border border-slate-200 bg-white p-3.5 flex flex-col justify-between gap-3 hover:border-indigo-300 transition-colors">
                    <div className="space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => onSelectDeliverable(item)}
                          className="text-sm font-extrabold text-slate-900 hover:text-indigo-600 text-left line-clamp-2"
                        >
                          {item.title}
                        </button>
                        <StageBadge stage={item.stage} />
                      </div>
                      <p className="text-[11px] text-slate-500">
                        {item.plannedAt ? fmtInstant(item.plannedAt, item.timezone) : 'Date TBD'} · {item.type}
                        {item.platforms?.length ? ` · ${item.platforms.join(', ')}` : ''}
                      </p>
                      {item.expectedAssetFileNames?.length > 0 && uploadedAssets.length === 0 && (
                        <p className="text-[11px] text-amber-700 bg-amber-50 rounded-lg px-2 py-1">
                          Awaiting upload: <span className="font-mono">{item.expectedAssetFileNames.join(', ')}</span>
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-1.5 pt-2 border-t border-slate-100">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <button
                          type="button"
                          onClick={() => onSelectDeliverable(item)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-indigo-50 text-indigo-700 hover:bg-indigo-100 font-bold text-[11px]"
                        >
                          <Eye size={12} /> {uploadedAssets.length ? `Preview (${uploadedAssets.length})` : 'Open'}
                        </button>
                        {links.map((lk, idx) => (
                          <a
                            key={idx}
                            href={lk.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 text-slate-700 hover:bg-slate-200 font-semibold text-[11px]"
                          >
                            <ExternalLink size={11} /> {lk.label}
                          </a>
                        ))}
                      </div>
                      <span className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold border ${pubMeta.cls}`}>
                        {pubMeta.label}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 3: BAU DECK PREVIEW & CLIENT APPROVAL ==================== */}
      {tab === 'deck' && (
        <div data-testid="section-bau-deck" className="space-y-4">
          {/* Deck Status Banner */}
          <div className={`rounded-2xl border p-4 flex flex-wrap items-center justify-between gap-3 ${
            deckApproved
              ? 'border-emerald-200 bg-emerald-50/70'
              : deckStatus === 'pending'
                ? 'border-amber-200 bg-amber-50/70'
                : deckStatus === 'changes_requested'
                  ? 'border-red-200 bg-red-50/70'
                  : 'border-slate-200 bg-white'
          }`}>
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <Presentation size={16} className={deckApproved ? 'text-emerald-600' : 'text-indigo-600'} />
                <h3 className="text-sm font-extrabold text-slate-900">
                  {deckApproved
                    ? 'BAU Deck Approved by Client'
                    : deckStatus === 'pending'
                      ? 'BAU Deck Sent for Client Preview'
                      : deckStatus === 'changes_requested'
                        ? 'Client Requested Changes on BAU Deck'
                        : 'Attach & Send BAU Deck for Client Preview'}
                </h3>
              </div>
              <p className="text-xs text-slate-600">
                {deckApproved
                  ? `Approved by ${deckApproval?.decidedByName || 'Client'} on ${fmtDateTime(deckApproval?.decidedAt)}. Final content approval submissions are now unlocked.`
                  : deckStatus === 'pending'
                    ? `Sent on ${fmtDateTime(deckApproval?.requestedAt)}. You can upload draft final assets while waiting; sending for final approval unlocks once approved.`
                    : deckStatus === 'changes_requested'
                      ? (deckApproval?.feedback || 'Update the deck link or upload a revised deck, then resend to the client.')
                      : 'Add a deck link (Google Slides, Figma, Canva, Pitch) or upload a PPT/PDF deck, then send it to the client for preview.'}
              </p>
            </div>
            {deckApproved && (
              <button type="button" onClick={() => setTab('final')} className={btnAccent}>
                <CheckCircle2 size={13} /> Go to Final Content
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Upload / Link Deck Form */}
            {canEdit && (
              <form onSubmit={handleAddDeck} className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-extrabold text-slate-900 uppercase tracking-wider">Add BAU Deck</h4>
                  <div className="flex p-0.5 rounded-lg bg-slate-100 border border-slate-200 text-[11px] font-bold">
                    <button type="button" onClick={() => setDeckMode('link')} className={`px-2.5 py-1 rounded-md ${deckMode === 'link' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600'}`}>
                      Deck Link
                    </button>
                    <button type="button" onClick={() => setDeckMode('upload')} className={`px-2.5 py-1 rounded-md ${deckMode === 'upload' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600'}`}>
                      Upload File
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1">Deck Title</label>
                  <input
                    data-testid="input-bau-deck-title"
                    type="text"
                    value={deckTitle}
                    onChange={e => setDeckTitle(e.target.value)}
                    placeholder="e.g. December BAU Content Deck v1"
                    className={inputCls}
                  />
                </div>

                {deckMode === 'link' ? (
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1">Deck URL (HTTPS)</label>
                    <input
                      data-testid="input-bau-deck-url"
                      type="url"
                      value={deckUrl}
                      onChange={e => setDeckUrl(e.target.value)}
                      placeholder="https://docs.google.com/presentation/..."
                      className={inputCls}
                    />
                  </div>
                ) : (
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1">Deck File (.pptx, .ppt, .pdf)</label>
                    <input
                      type="file"
                      accept={WORKFLOW_FILE_ACCEPT}
                      onChange={e => setDeckFile(e.target.files?.[0] || null)}
                      className={`${inputCls} !py-1.5 text-xs`}
                    />
                  </div>
                )}

                <button
                  type="submit"
                  data-testid="button-bau-add-deck"
                  disabled={busyAction === 'add_deck'}
                  className={btnPrimary}
                >
                  <Plus size={13} /> {busyAction === 'add_deck' ? 'Saving...' : deckMode === 'link' ? 'Attach Deck Link' : 'Upload Deck'}
                </button>
              </form>
            )}

            {/* Attached Decks + Send to Client Card */}
            <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3 flex flex-col justify-between">
              <div className="space-y-2.5">
                <h4 className="text-xs font-extrabold text-slate-900 uppercase tracking-wider">
                  Attached Decks ({decksList.length})
                </h4>
                {decksList.length === 0 ? (
                  <p className="text-xs text-slate-400 py-4 text-center">No decks attached yet.</p>
                ) : (
                  <div className="divide-y divide-slate-100 border border-slate-100 rounded-xl">
                    {decksList.map(deck => (
                      <div key={deck.id} className="p-2.5 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <p className="font-bold text-slate-800 truncate">{deck.title}</p>
                          <p className="text-[11px] text-slate-400">
                            {deck.source === 'link' ? 'Link' : deck.fileName || 'File'} · {fmtDateTime(deck.uploadedAt)}
                          </p>
                        </div>
                        {deck.source === 'link' && deck.url ? (
                          <a
                            href={deck.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-700 hover:bg-indigo-100 font-bold text-[11px] shrink-0"
                          >
                            <ExternalLink size={12} /> Open Deck
                          </a>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleDownloadDeckFile(deck)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 hover:bg-slate-200 font-bold text-[11px] shrink-0"
                          >
                            <Download size={12} /> Download
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {canEdit && (
                <div className="pt-3 border-t border-slate-100 space-y-2">
                  <label className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider">Client Approver</label>
                  <div className="flex items-center gap-2">
                    <select
                      data-testid="select-bau-deck-approver"
                      value={deckApproverUid}
                      onChange={e => setDeckApproverUid(e.target.value)}
                      className={`${inputCls} flex-1`}
                    >
                      {approvers.length === 0
                        ? <option value="">No client portal approver configured</option>
                        : approvers.map(a => <option key={a.uid} value={a.uid}>{a.name} ({a.email})</option>)}
                    </select>
                    <button
                      type="button"
                      data-testid="button-bau-send-deck"
                      disabled={busyAction === 'submit_deck' || decksList.length === 0 || approvers.length === 0}
                      onClick={handleSendDeckForPreview}
                      className={btnAccent}
                    >
                      <Send size={13} /> {busyAction === 'submit_deck' ? 'Sending...' : deckStatus === 'pending' ? 'Resend Preview' : 'Send to Client for Preview'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 4: FINAL CONTENT & APPROVALS ==================== */}
      {tab === 'final' && (
        <div data-testid="section-bau-final" className="space-y-4">
          {/* Soft-Gate Status Banner */}
          <div className={`rounded-2xl border p-4 flex flex-wrap items-center justify-between gap-3 ${
            deckApproved ? 'border-emerald-200 bg-emerald-50/70' : 'border-amber-200 bg-amber-50/70'
          }`}>
            <div className="flex items-start gap-2.5">
              {deckApproved
                ? <CheckCircle2 size={18} className="text-emerald-600 shrink-0 mt-0.5" />
                : <Lock size={18} className="text-amber-600 shrink-0 mt-0.5" />}
              <div>
                <h3 className="text-sm font-extrabold text-slate-900">
                  {deckApproved
                    ? 'Final Content Approval Unlocked'
                    : 'Draft Uploads Open — Sending for Final Approval Unlocks After Deck Approval'}
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  {deckApproved
                    ? 'Upload final creative assets and send each post for client final approval. Approved items are marked Ready to Publish for Phase 2 social auto-publishing (Meta, X, LinkedIn, YouTube).'
                    : 'Your team can upload final creative drafts anytime below. Once the client approves the BAU Deck, sending items for final client approval unlocks automatically.'}
                </p>
              </div>
            </div>
            {!deckApproved && (
              <button type="button" onClick={() => setTab('deck')} className={btnPrimary}>
                <Presentation size={13} /> Open Deck Review
              </button>
            )}
          </div>

          {bauItems.length === 0 ? (
            <EmptyState
              icon={<CheckCircle2 size={22} />}
              title="No BAU items yet"
              body="Populate your BAU calendar from Excel or add a post first."
              action={<button type="button" onClick={() => setTab('excel')} className={btnPrimary}>Go to Excel & Assets</button>}
            />
          ) : (
            <div className="rounded-2xl border border-slate-200 bg-white divide-y divide-slate-100 overflow-hidden">
              {bauItems.map(item => {
                const finalAssets = (item.assets || []).filter(a => a.phase === 'final');
                const links = clickableLinksFor(item);
                const pub = item.publishing || { status: 'draft' };
                const pubMeta = PUBLISHING_STATUS_META[pub.status] || PUBLISHING_STATUS_META.draft;
                const isUploading = uploadingFinalId === item.id;
                return (
                  <div key={item.id} className="p-3.5 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50/60 transition-colors">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <button
                          type="button"
                          onClick={() => onSelectDeliverable(item)}
                          className="text-sm font-extrabold text-slate-900 hover:text-indigo-600 text-left truncate"
                        >
                          {item.title}
                        </button>
                        <StageBadge stage={item.stage} />
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${pubMeta.cls}`}>
                          <Globe size={10} /> {pubMeta.label}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 flex-wrap text-[11px] text-slate-500">
                        <span>{item.type}</span>
                        {item.plannedAt && <span>· {fmtInstant(item.plannedAt, item.timezone)}</span>}
                        {item.platforms?.length > 0 && <span>· {item.platforms.join(', ')}</span>}
                        {pub.accountHandle && <span className="font-mono text-indigo-600">{pub.accountHandle}</span>}
                        <span>· {finalAssets.length} final asset{finalAssets.length === 1 ? '' : 's'}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      {links[0] && (
                        <a
                          href={links[0].url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-slate-100 text-slate-700 hover:bg-slate-200 font-semibold text-[11px]"
                        >
                          <ExternalLink size={11} /> Link
                        </a>
                      )}
                      {canEdit && (
                        <label className={`${btnGhost} !py-1.5 !px-2.5 text-[11px] cursor-pointer`}>
                          <Upload size={12} /> {isUploading ? 'Uploading...' : 'Upload Final Draft'}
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
                        className={deckApproved ? `${btnPrimary} !py-1.5 !px-3 text-[11px]` : `${btnGhost} !py-1.5 !px-3 text-[11px]`}
                      >
                        <Eye size={12} /> {deckApproved ? 'Preview & Send Final' : 'Preview & Edit'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
        </>
      )}

      {flightToDelete && (
        <DeleteTrackDialog
          api={api}
          clientId={client.id}
          workflow={flightToDelete}
          deliverables={items}
          onClose={() => setFlightToDelete(null)}
          onDeleted={async (res) => {
            const deletedId = flightToDelete.id;
            const deletedName = flightToDelete.name;
            setFlightToDelete(null);
            if (selectedFlightId === deletedId) onSelectFlight?.(null);
            const assetMsg = res?.deletedAssets > 0
              ? `${res.deletedAssets} uploaded asset${res.deletedAssets === 1 ? '' : 's'} permanently deleted.`
              : res?.preservedAssets > 0
                ? `${res.preservedAssets} uploaded asset${res.preservedAssets === 1 ? '' : 's'} preserved in Control Center -> Repository with an expiry date.`
                : 'No uploaded assets were attached.';
            setBannerSuccess(`Deleted BAU flight "${deletedName}". ${assetMsg}`);
            await onRefresh?.();
          }}
        />
      )}
    </div>
  );
}
