// Shared BAU & Campaign workflow components for desktop Staff Workspace and Client Portal.
import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle, CalendarDays, Check, CheckCircle2, Clock, Download, ExternalLink, Eye,
  FileSpreadsheet, FileText, Film, FolderInput, GitMerge, Image as ImageIcon, Link2,
  Maximize2, Pencil, Plus, Presentation, Share2, Sparkles, Trash2, Upload, Users, X,
} from 'lucide-react';
import { formatBytes, isHttps, stageLabel } from './core.js';
import {
  WORKFLOW_TYPES, WORKFLOW_COLOR_PALETTE, WORKFLOW_INPUT_CATEGORIES, INFLUENCER_PLAN_KINDS,
  WORKFLOW_FILE_ACCEPT, resolveWorkflowColor, workflowStageLabel, workflowStageTone,
  computeWorkflowSteps, countWorkflowPendingApprovals, validateWorkflowFile, isDeliverablePendingApproval,
  bauCalendarReadiness, hasAssetOrIdea,
} from './workflows.js';
import { inputCls, btnPrimary, btnGhost, StageBadge, StageStepper, Field, Sheet, ErrorBanner, EmptyState } from './StudioUI.jsx';
import { StampMeta, TrackerTable } from './StudioTracker.jsx';

export function countTrackDirectUploads(workflow, deliverables = []) {
  if (!workflow) return 0;
  let count = 0;
  for (const sec of ['inputs', 'decks', 'influencerPlans']) {
    for (const e of workflow[sec] || []) {
      if (e && e.source === 'upload') count += 1;
    }
  }
  for (const item of deliverables || []) {
    if (!item || String(item.campaignId || '') !== String(workflow.id)) continue;
    for (const a of item.assets || []) {
      if (a && a.source === 'upload') count += 1;
    }
  }
  return count;
}

/**
 * Warning popup for deleting a specific BAU Flight or Campaign track.
 * Offers an explicit option to also delete uploaded asset data; when unchecked,
 * uploaded assets are preserved in Control Center -> Repository with an expiry date.
 */
export function DeleteTrackDialog({ api, clientId, workflow, deliverables = [], onClose, onDeleted }) {
  const [deleteAssets, setDeleteAssets] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (!workflow) return null;
  const isBau = workflow.workflowType === 'bau';
  const trackLabel = isBau ? 'BAU Flight' : 'Campaign';
  const trackPosts = (deliverables || []).filter(d => d && String(d.campaignId || '') === String(workflow.id));
  const uploadCount = countTrackDirectUploads(workflow, deliverables);

  const handleConfirm = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await api.deleteWorkflow(clientId, workflow.id, { deleteAssets });
      onDeleted?.(res);
    } catch (err) {
      setError(err?.message || `Could not delete ${trackLabel.toLowerCase()}.`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      title={`Delete ${trackLabel}: ${workflow.name}?`}
      testid="dialog-delete-track"
      onClose={() => { if (!busy) onClose?.(); }}
      footer={
        <>
          <button type="button" disabled={busy} onClick={onClose} className={btnGhost}>
            Cancel
          </button>
          <button
            type="button"
            data-testid="button-confirm-delete-track"
            disabled={busy}
            onClick={handleConfirm}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-red-600 text-white text-xs font-bold hover:bg-red-700 disabled:opacity-50"
          >
            <Trash2 size={13} />
            {busy ? 'Deleting...' : deleteAssets ? `Delete ${trackLabel} & Assets` : `Delete ${trackLabel}`}
          </button>
        </>
      }
    >
      <div className="space-y-3 text-xs text-slate-600">
        {error && <ErrorBanner message={error} onDismiss={() => setError('')} />}
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-900 space-y-1">
          <p className="font-bold">This permanently removes this {trackLabel.toLowerCase()} and its {trackPosts.length} post{trackPosts.length === 1 ? '' : 's'}.</p>
          <p className="text-[11px]">
            Only this track is affected — client settings, portal users, and all other BAU flights or campaigns remain untouched.
          </p>
        </div>

        <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3 cursor-pointer">
          <input
            type="checkbox"
            data-testid="checkbox-delete-track-assets"
            checked={deleteAssets}
            onChange={e => setDeleteAssets(e.target.checked)}
            className="mt-0.5 rounded border-slate-300 text-red-600"
          />
          <div className="space-y-0.5">
            <p className="font-bold text-slate-900">
              Also permanently delete uploaded asset data ({uploadCount} direct upload{uploadCount === 1 ? '' : 's'})
            </p>
            <p className="text-[11px] text-slate-500">
              {deleteAssets
                ? 'Warning: All direct uploads (decks, inputs, influencer plans, and post assets) on this track will be permanently deleted from storage and cannot be recovered.'
                : 'If left unchecked, uploaded assets will be moved to Control Center -> Creative Studio -> Repository Storage & Retention (with an expiry date) so they remain accessible.'}
            </p>
          </div>
        </label>
      </div>
    </Sheet>
  );
}

export function WorkflowColorDot({ color, size = 'w-2.5 h-2.5' }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-block rounded-full shrink-0 ${size}`}
      style={{ backgroundColor: resolveWorkflowColor(color) }}
    />
  );
}

export function WorkflowTypeBadge({ workflowType }) {
  const isBau = workflowType === 'bau';
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-full border text-[10px] font-black uppercase tracking-wider whitespace-nowrap ${
        isBau
          ? 'bg-blue-50 text-blue-800 border-blue-200'
          : 'bg-indigo-50 text-indigo-700 border-indigo-200'
      }`}
    >
      {isBau ? 'BAU' : 'Campaign'}
    </span>
  );
}

export function PendingApprovalBadge({ count, label = 'Needs approval', testid }) {
  if (!count) return null;
  return (
    <span
      data-testid={testid}
      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 border border-amber-300 text-[10px] font-black uppercase tracking-wide text-amber-900 whitespace-nowrap shrink-0"
    >
      <AlertCircle size={11} className="text-amber-700 shrink-0" />
      {label} ({count})
    </span>
  );
}

export function WorkflowColorPicker({ value, onChange, testid = 'picker-workflow-color' }) {
  const active = resolveWorkflowColor(value);
  return (
    <div data-testid={testid} className="flex flex-wrap items-center gap-2">
      {WORKFLOW_COLOR_PALETTE.map(c => {
        const selected = active === c.hex;
        return (
          <button
            key={c.hex}
            type="button"
            title={c.name}
            aria-label={`Colour ${c.name}`}
            aria-pressed={selected}
            data-testid={`button-color-${c.hex.slice(1)}`}
            onClick={() => onChange(c.hex)}
            className={`w-7 h-7 rounded-full flex items-center justify-center transition-transform ${
              selected ? 'ring-2 ring-offset-2 ring-indigo-600 scale-110' : 'hover:scale-105'
            }`}
            style={{ backgroundColor: c.hex }}
          >
            {selected && <Check size={13} className="text-white" strokeWidth={3} />}
          </button>
        );
      })}
    </div>
  );
}

export function WorkflowStepper({ workflow, deliverables = [], compact = false }) {
  const steps = computeWorkflowSteps(workflow, deliverables);
  const currentStep = steps.find(s => s.status === 'waiting' || s.status === 'changes' || s.status === 'active')
    || steps[steps.length - 1];
  const doneCount = steps.filter(s => s.status === 'done').length;

  if (compact) {
    const tone = currentStep?.status === 'changes'
      ? 'bg-red-50 text-red-700 border-red-200'
      : currentStep?.status === 'waiting'
        ? 'bg-amber-50 text-amber-800 border-amber-200'
        : doneCount === steps.length
          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
          : 'bg-slate-100 text-slate-700 border-slate-200';
    return (
      <span
        className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[10px] font-bold ${tone}`}
        role="status"
        title={currentStep?.label}
      >
        <span>{doneCount === steps.length ? 'Completed' : `Stage: ${currentStep?.shortLabel || currentStep?.label || 'In progress'}`}</span>
        <span className="opacity-70">({doneCount}/{steps.length})</span>
      </span>
    );
  }

  const nodeCls = (status) => {
    if (status === 'done') return 'bg-emerald-600 text-white border-emerald-600';
    if (status === 'changes') return 'bg-red-600 text-white border-red-600 ring-2 ring-red-200';
    if (status === 'waiting') return 'bg-amber-500 text-white border-amber-500 ring-2 ring-amber-200';
    if (status === 'active') return 'bg-indigo-600 text-white border-indigo-600 ring-2 ring-indigo-200';
    return 'bg-white text-slate-300 border-slate-300';
  };
  return (
    <div className="flex items-center w-full" role="group" aria-label="Workflow steps">
      {steps.map((step, idx) => {
        const next = steps[idx + 1];
        const connectorDone = step.status === 'done' && next && next.status !== 'upcoming';
        return (
          <React.Fragment key={step.id}>
            <div className={`flex flex-col items-center ${compact ? '' : 'min-w-[54px]'}`} title={step.label}>
              <span className={`${compact ? 'w-4 h-4' : 'w-6 h-6'} rounded-full border-2 flex items-center justify-center ${nodeCls(step.status)}`}>
                {step.status === 'done' ? <Check size={compact ? 9 : 11} strokeWidth={3} /> :
                  step.status === 'changes' ? <X size={compact ? 9 : 11} strokeWidth={3} /> :
                    step.status === 'waiting' ? <Clock size={compact ? 8 : 10} strokeWidth={2.5} /> :
                      <span className={`${compact ? 'w-1.5 h-1.5' : 'w-2 h-2'} rounded-full ${step.status === 'active' ? 'bg-white' : 'bg-slate-200'}`} />}
              </span>
              {!compact && (
                <span className={`mt-1 text-[10px] font-bold leading-none whitespace-nowrap ${
                  step.status === 'upcoming' ? 'text-slate-400' :
                    step.status === 'changes' ? 'text-red-700' :
                      step.status === 'waiting' ? 'text-amber-800' :
                        step.status === 'done' ? 'text-emerald-700' : 'text-indigo-700'
                }`}>
                  {step.shortLabel}
                </span>
              )}
            </div>
            {idx < steps.length - 1 && (
              <span
                aria-hidden="true"
                className={`${compact ? 'w-3 h-0.5' : 'flex-1 h-0.5 -mt-3.5'} mx-0.5 rounded-full ${connectorDone ? 'bg-emerald-500' : 'bg-slate-200'}`}
              />
            )}
          </React.Fragment>
        );
      })}
    </div>
  );
}

export function WorkflowCreateModal({ api, clientId, onClose, onCreated }) {
  const [name, setName] = useState('');
  const [workflowType, setWorkflowType] = useState('bau');
  const [color, setColor] = useState(WORKFLOW_COLOR_PALETTE[0].hex);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    if (!name.trim()) { setError('Enter a name for this track.'); return; }
    setBusy(true);
    setError('');
    try {
      const res = await api.createCampaign(clientId, { name: name.trim(), workflowType, color });
      if (res?.campaign) onCreated?.(clientId, res.campaign);
      onClose();
    } catch (err) {
      setError(err.message || 'Could not create workflow track.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      title="New BAU / Campaign track"
      testid="modal-workflow-create"
      onClose={busy ? undefined : onClose}
      footer={
        <>
          <button type="button" disabled={busy} onClick={onClose} className={btnGhost}>Cancel</button>
          <button type="submit" form="workflow-create-form" data-testid="button-submit-workflow-create" disabled={busy} className={btnPrimary}>
            {busy ? 'Creating...' : 'Create track'}
          </button>
        </>
      }
    >
      <form id="workflow-create-form" onSubmit={submit} className="space-y-4">
        <Field label="Track name">
          <input
            data-testid="input-workflow-name"
            type="text"
            maxLength={120}
            value={name}
            onChange={e => setName(e.target.value)}
            placeholder="e.g. January BAU or Diwali Launch Campaign"
            className={inputCls}
            autoFocus
          />
        </Field>
        <Field label="Workflow type">
          <div className="grid grid-cols-2 gap-2">
            {WORKFLOW_TYPES.map(t => {
              const on = workflowType === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  data-testid={`button-workflow-type-${t.id}`}
                  onClick={() => setWorkflowType(t.id)}
                  className={`text-left rounded-xl border p-2.5 transition-colors ${
                    on ? 'border-indigo-600 bg-indigo-50' : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <p className="text-xs font-black text-slate-900">{t.fullLabel}</p>
                  <p className="text-[10px] text-slate-500 mt-0.5 leading-snug">{t.description}</p>
                </button>
              );
            })}
          </div>
        </Field>
        <Field label="Track colour accent">
          <WorkflowColorPicker value={color} onChange={setColor} />
        </Field>
        {error && <ErrorBanner message={error} />}
      </form>
    </Sheet>
  );
}

export function WorkflowEditModal({ api, clientId, workflow, onClose, onUpdated }) {
  const [name, setName] = useState(workflow?.name || '');
  const [workflowType, setWorkflowType] = useState(workflow?.workflowType === 'bau' ? 'bau' : 'campaign');
  const [color, setColor] = useState(resolveWorkflowColor(workflow?.color));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    if (!name.trim()) { setError('Track name is required.'); return; }
    setBusy(true);
    setError('');
    try {
      const res = await api.updateCampaign(clientId, workflow.id, {
        revision: workflow.revision,
        name: name.trim(),
        workflowType,
        color,
      });
      if (res?.campaign) onUpdated?.(res.campaign);
      onClose();
    } catch (err) {
      setError(err.message || 'Could not update workflow track.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      title="Edit track settings"
      testid="modal-workflow-edit"
      onClose={busy ? undefined : onClose}
      footer={
        <>
          <button type="button" disabled={busy} onClick={onClose} className={btnGhost}>Cancel</button>
          <button type="submit" form="workflow-edit-form" data-testid="button-submit-workflow-edit" disabled={busy} className={btnPrimary}>
            {busy ? 'Saving...' : 'Save changes'}
          </button>
        </>
      }
    >
      <form id="workflow-edit-form" onSubmit={submit} className="space-y-4">
        <Field label="Track name">
          <input
            data-testid="input-workflow-edit-name"
            type="text"
            maxLength={120}
            value={name}
            onChange={e => setName(e.target.value)}
            className={inputCls}
          />
        </Field>
        <Field label="Workflow type">
          <div className="grid grid-cols-2 gap-2">
            {WORKFLOW_TYPES.map(t => (
              <button
                key={t.id}
                type="button"
                onClick={() => setWorkflowType(t.id)}
                className={`text-left rounded-xl border p-2.5 transition-colors ${
                  workflowType === t.id ? 'border-indigo-600 bg-indigo-50' : 'border-slate-200 bg-white hover:bg-slate-50'
                }`}
              >
                <p className="text-xs font-black text-slate-900">{t.fullLabel}</p>
                <p className="text-[10px] text-slate-500 mt-0.5 leading-snug">{t.description}</p>
              </button>
            ))}
          </div>
        </Field>
        <Field label="Track colour accent">
          <WorkflowColorPicker value={color} onChange={setColor} />
        </Field>
        {error && <ErrorBanner message={error} />}
      </form>
    </Sheet>
  );
}

/** Full-screen modal preview for uploaded workflow PDFs, images, and videos. */
export function WorkflowFilePreviewModal({ preview, onClose }) {
  useEffect(() => {
    if (!preview) return;
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [preview, onClose]);

  if (!preview) return null;
  const { entry, url, mimeType } = preview;
  const isPdf = entry.mediaKind === 'pdf' || String(mimeType || '').includes('pdf');
  const isVideo = entry.mediaKind === 'video' || String(mimeType || '').startsWith('video/');
  const isImage = entry.mediaKind === 'image' || String(mimeType || '').startsWith('image/');

  return (
    <div
      data-testid="modal-workflow-file-fullscreen"
      role="dialog"
      aria-modal="true"
      aria-label={entry.title}
      className="fixed inset-0 z-[150] bg-slate-950/95 flex flex-col p-4"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="w-full max-w-6xl mx-auto flex items-center justify-between text-white mb-3 gap-2">
        <div className="min-w-0">
          <p className="text-sm font-bold truncate">{entry.title}</p>
          <p className="text-[11px] text-slate-300 truncate">{entry.fileName || 'Uploaded file'}</p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <a
            href={url}
            download={entry.fileName || entry.title}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/20 text-white text-xs font-bold"
          >
            <Download size={13} /> Download
          </a>
          <span className="text-[11px] text-slate-400 hidden sm:inline">Press Esc to close</span>
          <button
            type="button"
            data-testid="button-close-workflow-file-fullscreen"
            onClick={onClose}
            aria-label="Close full-screen preview"
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-white/15 hover:bg-white/25 text-white text-xs font-bold"
          >
            <X size={15} /> Close
          </button>
        </div>
      </div>
      <div className="flex-1 w-full max-w-6xl mx-auto rounded-2xl overflow-hidden bg-slate-900 border border-white/10 flex items-center justify-center">
        {isPdf ? (
          <iframe title={entry.title} src={url} className="w-full h-full border-0 bg-white" />
        ) : isVideo ? (
          <video src={url} controls playsInline className="max-w-full max-h-full object-contain" />
        ) : isImage ? (
          <img src={url} alt={entry.title} className="max-w-full max-h-full object-contain" />
        ) : (
          <div className="text-center text-white p-6 space-y-2">
            <FileText size={32} className="mx-auto text-slate-300" />
            <p className="text-sm font-bold">Browser preview is not available for this Office format.</p>
            <a href={url} download={entry.fileName || entry.title} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold">
              <Download size={13} /> Download {entry.fileName}
            </a>
          </div>
        )}
      </div>
    </div>
  );
}

function fileIconFor(entry) {
  if (entry.source !== 'upload') return <Link2 size={14} className="text-indigo-600 shrink-0" />;
  if (entry.mediaKind === 'spreadsheet') return <FileSpreadsheet size={14} className="text-emerald-600 shrink-0" />;
  if (entry.mediaKind === 'presentation') return <Presentation size={14} className="text-amber-600 shrink-0" />;
  if (entry.mediaKind === 'pdf') return <FileText size={14} className="text-red-600 shrink-0" />;
  if (entry.mediaKind === 'video') return <Film size={14} className="text-indigo-600 shrink-0" />;
  if (entry.mediaKind === 'image') return <ImageIcon size={14} className="text-blue-600 shrink-0" />;
  return <FileText size={14} className="text-slate-600 shrink-0" />;
}

export function WorkflowFileSection({
  title,
  subtitle,
  section, // 'inputs' | 'decks' | 'influencerPlans'
  entries = [],
  canUpload = false,
  canManageShare = false,
  api,
  clientId,
  workflowId,
  onWorkflowUpdated,
  onPreviewFile,
  tz,
}) {
  const [dialog, setDialog] = useState(null); // 'upload' | 'link' | null
  const [file, setFile] = useState(null);
  const [entryTitle, setEntryTitle] = useState('');
  const [url, setUrl] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('content_sheet');
  const [planKind, setPlanKind] = useState('sheet');
  const [shared, setShared] = useState(false);
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState('');

  const resetForm = () => {
    setFile(null); setEntryTitle(''); setUrl(''); setDescription('');
    setCategory('content_sheet'); setPlanKind('sheet'); setShared(false);
    setProgress(0); setError('');
  };

  const handleUpload = async (e) => {
    e.preventDefault();
    const check = validateWorkflowFile(file);
    if (!check.ok) { setError(check.error); return; }
    setBusy(true);
    setError('');
    setProgress(10);
    try {
      let res;
      if (section === 'inputs') {
        res = await api.uploadWorkflowInput(clientId, workflowId, {
          file, title: entryTitle.trim() || undefined, category, description: description.trim(),
        }, setProgress);
      } else if (section === 'decks') {
        res = await api.uploadWorkflowDeck(clientId, workflowId, {
          file, title: entryTitle.trim() || undefined, description: description.trim(), shared,
        }, setProgress);
      } else {
        res = await api.uploadInfluencerPlan(clientId, workflowId, {
          file, title: entryTitle.trim() || undefined, planKind, description: description.trim(), shared,
        }, setProgress);
      }
      if (res?.workflow) onWorkflowUpdated?.(res.workflow);
      setDialog(null);
      resetForm();
    } catch (err) {
      setError(err.message || 'Upload failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveLink = async (e) => {
    e.preventDefault();
    if (!entryTitle.trim()) { setError('Title is required.'); return; }
    if (!isHttps(url.trim())) { setError('Provide a valid https:// link.'); return; }
    setBusy(true);
    setError('');
    try {
      let res;
      if (section === 'inputs') {
        res = await api.addWorkflowInputLink(clientId, workflowId, {
          title: entryTitle.trim(), url: url.trim(), category, description: description.trim(),
        });
      } else if (section === 'decks') {
        res = await api.addWorkflowDeckLink(clientId, workflowId, {
          title: entryTitle.trim(), url: url.trim(), description: description.trim(), shared,
        });
      } else {
        res = await api.addInfluencerPlanLink(clientId, workflowId, {
          title: entryTitle.trim(), url: url.trim(), planKind, description: description.trim(), shared,
        });
      }
      if (res?.workflow) onWorkflowUpdated?.(res.workflow);
      setDialog(null);
      resetForm();
    } catch (err) {
      setError(err.message || 'Could not save link.');
    } finally {
      setBusy(false);
    }
  };

  const handleDownload = async (entry, inline = false) => {
    setBusyId(entry.id);
    setError('');
    try {
      const { blob, fileName, mimeType } = await api.downloadWorkflowFile(clientId, workflowId, section, entry.id, entry.fileName || entry.title, { inline });
      const blobUrl = URL.createObjectURL(blob);
      if (inline && onPreviewFile) {
        onPreviewFile({ entry, url: blobUrl, mimeType });
      } else {
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(blobUrl), 10000);
      }
    } catch (err) {
      setError(err.message || 'Could not download file.');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleShare = async (entry) => {
    setBusyId(entry.id);
    setError('');
    try {
      const res = section === 'decks'
        ? await api.updateWorkflowDeck(clientId, workflowId, entry.id, { shared: !entry.shared })
        : await api.updateInfluencerPlan(clientId, workflowId, entry.id, { shared: !entry.shared });
      if (res?.workflow) onWorkflowUpdated?.(res.workflow);
    } catch (err) {
      setError(err.message || 'Could not update share setting.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div data-testid={`section-workflow-${section}`} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-sm font-bold text-slate-900">{title}</h4>
          {subtitle && <p className="text-xs text-slate-500">{subtitle}</p>}
        </div>
        {canUpload && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid={`button-upload-${section}`}
              onClick={() => { resetForm(); setDialog('upload'); }}
              className={btnPrimary}
            >
              <Upload size={12} /> Upload file
            </button>
            <button
              type="button"
              data-testid={`button-link-${section}`}
              onClick={() => { resetForm(); setDialog('link'); }}
              className={btnGhost}
            >
              <Link2 size={12} /> Add link
            </button>
          </div>
        )}
      </div>

      {error && !dialog && <ErrorBanner message={error} />}

      {entries.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-5 text-center text-xs text-slate-500">
          No {title.toLowerCase()} added yet.
        </div>
      ) : (
        <ul className="space-y-2">
          {entries.map(entry => {
            const isPreviewable = entry.source === 'upload' && ['pdf', 'image', 'video'].includes(entry.mediaKind);
            const catLabel = section === 'inputs'
              ? (WORKFLOW_INPUT_CATEGORIES.find(c => c.id === entry.category)?.label || entry.category)
              : section === 'influencerPlans'
                ? (INFLUENCER_PLAN_KINDS.find(k => k.id === entry.planKind)?.label || entry.planKind)
                : null;
            return (
              <li
                key={entry.id}
                data-testid={`workflow-entry-${section}-${entry.id}`}
                className="rounded-xl border border-slate-200 bg-white p-3 flex flex-col @3xl:flex-row @3xl:items-center gap-2.5"
              >
                <div className="flex items-start gap-2.5 flex-1 min-w-0">
                  <span className="w-8 h-8 rounded-lg bg-slate-100 flex items-center justify-center shrink-0 mt-0.5">
                    {fileIconFor(entry)}
                  </span>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="text-sm font-bold text-slate-900 break-words">{entry.title}</p>
                      {catLabel && (
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-bold">
                          {catLabel}
                        </span>
                      )}
                      {entry.source === 'upload' && entry.sizeBytes > 0 && (
                        <span className="text-[10px] text-slate-400 font-semibold">{formatBytes(entry.sizeBytes)}</span>
                      )}
                      {section !== 'inputs' && (
                        <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                          entry.shared ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-slate-100 text-slate-500'
                        }`}>
                          {entry.shared ? 'Shared with client' : 'Internal only'}
                        </span>
                      )}
                    </div>
                    {entry.description && <p className="text-xs text-slate-600 break-words">{entry.description}</p>}
                    <StampMeta
                      prefix={entry.source === 'upload' ? 'Uploaded' : 'Linked'}
                      at={entry.uploadedAt || entry.uploadedAtIso}
                      actorName={entry.uploadedByName}
                      actorSide={entry.uploadedBySide}
                      tz={tz}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {entry.source === 'link' && isHttps(entry.url) && (
                    <a
                      href={entry.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`${btnGhost} !py-1.5 !px-2.5 text-[11px]`}
                    >
                      <ExternalLink size={11} /> Open link
                    </a>
                  )}
                  {entry.source === 'upload' && isPreviewable && (
                    <button
                      type="button"
                      data-testid={`button-preview-${section}-${entry.id}`}
                      disabled={busyId === entry.id}
                      onClick={() => handleDownload(entry, true)}
                      className={`${btnGhost} !py-1.5 !px-2.5 text-[11px]`}
                    >
                      <Maximize2 size={11} /> Full-screen
                    </button>
                  )}
                  {entry.source === 'upload' && (
                    <button
                      type="button"
                      data-testid={`button-download-${section}-${entry.id}`}
                      disabled={busyId === entry.id}
                      onClick={() => handleDownload(entry, false)}
                      className={`${btnGhost} !py-1.5 !px-2.5 text-[11px]`}
                    >
                      <Download size={11} /> {busyId === entry.id ? 'Loading...' : 'Download'}
                    </button>
                  )}
                  {canManageShare && section !== 'inputs' && (
                    <button
                      type="button"
                      data-testid={`button-share-${section}-${entry.id}`}
                      disabled={busyId === entry.id}
                      onClick={() => handleToggleShare(entry)}
                      className={`${btnGhost} !py-1.5 !px-2.5 text-[11px]`}
                    >
                      <Share2 size={11} /> {entry.shared ? 'Unshare' : 'Share'}
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {dialog === 'upload' && (
        <Sheet
          title={`Upload to ${title}`}
          onClose={busy ? undefined : () => setDialog(null)}
          footer={
            <>
              <button type="button" disabled={busy} onClick={() => setDialog(null)} className={btnGhost}>Cancel</button>
              <button type="submit" form={`upload-form-${section}`} disabled={busy || !file} className={btnPrimary}>
                <Upload size={12} /> {busy ? `Uploading ${progress}%` : 'Upload'}
              </button>
            </>
          }
        >
          <form id={`upload-form-${section}`} onSubmit={handleUpload} className="space-y-3">
            <Field label="File (Excel, Word, PPT, PDF, PNG, JPG, MP4, WebM)">
              <input
                data-testid={`input-file-${section}`}
                type="file"
                accept={WORKFLOW_FILE_ACCEPT}
                disabled={busy}
                onChange={e => {
                  const picked = e.target.files?.[0] || null;
                  setFile(picked);
                  if (picked && !entryTitle) setEntryTitle(picked.name.replace(/\.[^.]+$/, ''));
                  setError('');
                }}
                className={`${inputCls} file:mr-2 file:py-1 file:px-2 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-indigo-50 file:text-indigo-700`}
              />
            </Field>
            <Field label="Title">
              <input value={entryTitle} maxLength={200} onChange={e => setEntryTitle(e.target.value)} className={inputCls} placeholder="Document or file title" />
            </Field>
            {section === 'inputs' && (
              <Field label="Input category">
                <select value={category} onChange={e => setCategory(e.target.value)} className={inputCls}>
                  {WORKFLOW_INPUT_CATEGORIES.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
                </select>
              </Field>
            )}
            {section === 'influencerPlans' && (
              <Field label="Plan kind">
                <select value={planKind} onChange={e => setPlanKind(e.target.value)} className={inputCls}>
                  {INFLUENCER_PLAN_KINDS.map(k => <option key={k.id} value={k.id}>{k.label}</option>)}
                </select>
              </Field>
            )}
            <Field label="Description (optional)">
              <textarea rows={2} value={description} maxLength={2000} onChange={e => setDescription(e.target.value)} className={inputCls} />
            </Field>
            {canManageShare && section !== 'inputs' && (
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700">
                <input type="checkbox" checked={shared} onChange={e => setShared(e.target.checked)} />
                Share with client immediately
              </label>
            )}
            {busy && (
              <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                <div className="h-full bg-indigo-600 transition-all" style={{ width: `${progress}%` }} />
              </div>
            )}
            {error && <ErrorBanner message={error} />}
          </form>
        </Sheet>
      )}

      {dialog === 'link' && (
        <Sheet
          title={`Add HTTPS link to ${title}`}
          onClose={busy ? undefined : () => setDialog(null)}
          footer={
            <>
              <button type="button" disabled={busy} onClick={() => setDialog(null)} className={btnGhost}>Cancel</button>
              <button type="submit" form={`link-form-${section}`} disabled={busy} className={btnPrimary}>
                {busy ? 'Saving...' : 'Save link'}
              </button>
            </>
          }
        >
          <form id={`link-form-${section}`} onSubmit={handleSaveLink} className="space-y-3">
            <Field label="Title">
              <input value={entryTitle} maxLength={200} onChange={e => setEntryTitle(e.target.value)} className={inputCls} placeholder="e.g. SharePoint Content Sheet" />
            </Field>
            <Field label="HTTPS link (SharePoint, OneDrive, NAS, or web)">
              <input value={url} onChange={e => setUrl(e.target.value)} className={inputCls} placeholder="https://" />
            </Field>
            {section === 'inputs' && (
              <Field label="Input category">
                <select value={category} onChange={e => setCategory(e.target.value)} className={inputCls}>
                  {WORKFLOW_INPUT_CATEGORIES.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
                </select>
              </Field>
            )}
            {section === 'influencerPlans' && (
              <Field label="Plan kind">
                <select value={planKind} onChange={e => setPlanKind(e.target.value)} className={inputCls}>
                  {INFLUENCER_PLAN_KINDS.map(k => <option key={k.id} value={k.id}>{k.label}</option>)}
                </select>
              </Field>
            )}
            <Field label="Description (optional)">
              <textarea rows={2} value={description} maxLength={2000} onChange={e => setDescription(e.target.value)} className={inputCls} />
            </Field>
            {canManageShare && section !== 'inputs' && (
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700">
                <input type="checkbox" checked={shared} onChange={e => setShared(e.target.checked)} />
                Share with client immediately
              </label>
            )}
            {error && <ErrorBanner message={error} />}
          </form>
        </Sheet>
      )}
    </div>
  );
}

/**
 * Complete Client -> Campaign / BAU -> Assets track workspace panel.
 * Reused in both Staff Workspace and Desktop Client Portal (and Read-Only Staff Client Preview).
 */
export function WorkflowDetailPanel({
  api,
  boot,
  workflow,
  deliverables = [],
  allWorkflows = [],
  editable = false,
  clientName = '',
  isClientView = false,
  readOnly = false,
  uid = null,
  selectedDeliverableId = null,
  onWorkflowUpdated,
  onReloadDeliverables,
  onOpenDeliverable,
  onCreateDeliverable,
  onOpenCalendarImport,
  onEditWorkflow,
}) {
  const [subTab, setSubTab] = useState('overview'); // overview | assets | inputs | decks | influencer | tracker
  const [trackerEvents, setTrackerEvents] = useState(null);
  const [trackerLoading, setTrackerLoading] = useState(false);
  const [trackerError, setTrackerError] = useState('');
  const [actionDialog, setActionDialog] = useState(null); // { type: 'submit_calendar' | 'submit_deck' | 'merge' | 'decide_calendar' | 'decide_deck' }
  const [approverUid, setApproverUid] = useState('');
  const [targetBauId, setTargetBauId] = useState('');
  const [submitWithMerge, setSubmitWithMerge] = useState(true);
  const [decisionFeedback, setDecisionFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [filePreview, setFilePreview] = useState(null);

  const clientId = workflow.clientId;
  const tz = boot?.configs?.[clientId]?.timezone || 'Asia/Kolkata';
  const color = resolveWorkflowColor(workflow.color);
  const isBau = workflow.workflowType === 'bau';
  const approvers = (boot?.approvers || []).filter(a => a.clientIds?.includes(clientId));
  const bauTracks = (allWorkflows || []).filter(w => w.clientId === clientId && w.workflowType === 'bau' && !w.archived);

  const pendingInfo = countWorkflowPendingApprovals(workflow, deliverables, { uid, external: isClientView, readOnly });

  const loadTracker = useCallback(async () => {
    setTrackerLoading(true);
    setTrackerError('');
    try {
      const res = await api.workflowTracker(clientId, workflow.id, { previewClient: isClientView && readOnly });
      setTrackerEvents(res?.tracker || []);
    } catch (e) {
      setTrackerError(e.message || 'Could not load workflow tracker.');
    } finally {
      setTrackerLoading(false);
    }
  }, [api, clientId, workflow.id, isClientView, readOnly]);

  useEffect(() => {
    if (subTab === 'tracker') loadTracker();
  }, [subTab, loadTracker, workflow.revision]);

  useEffect(() => {
    setSubTab('overview');
    setError('');
    setNotice('');
  }, [workflow.id]);

  const closeFilePreview = useCallback(() => {
    setFilePreview(prev => {
      if (prev?.url) URL.revokeObjectURL(prev.url);
      return null;
    });
  }, []);

  const runAction = async (body, successMsg) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await api.workflowAction(clientId, workflow.id, { revision: workflow.revision, ...body });
      if (res?.workflow) onWorkflowUpdated?.(res.workflow);
      if (body.action === 'merge_to_calendar') onReloadDeliverables?.();
      setNotice(successMsg);
      setActionDialog(null);
      setDecisionFeedback('');
    } catch (e) {
      setError(e.message || 'Workflow action failed.');
    } finally {
      setBusy(false);
    }
  };

  const openSubmitDialog = (type) => {
    setApproverUid(
      (type === 'submit_calendar' ? workflow.approvals?.calendar?.approverUid : workflow.approvals?.deck?.approverUid)
      || approvers[0]?.uid
      || ''
    );
    setError('');
    setActionDialog({ type });
  };

  const renderApprovalCard = (target) => {
    const isCal = target === 'calendar';
    const approval = workflow.approvals?.[target] || null;
    const isPending = approval?.status === 'pending';
    const canClientDecide = isClientView && !readOnly && isPending && approval.approverUid === uid;
    const approverName = approvers.find(a => a.uid === approval?.approverUid)?.name || 'Designated client approver';
    const title = isCal ? 'Content Calendar approval' : (isBau ? 'BAU Deck approval' : 'Campaign Deck approval');

    // Gating checks for staff submit buttons
    const deckApproved = workflow.approvals?.deck?.status === 'approved';
    const calApproved = workflow.approvals?.calendar?.status === 'approved';
    const merged = Boolean(workflow.mergedIntoCalendar);
    const activeCalItems = (deliverables || []).filter(d => d && !d.archived);
    const calReadiness = bauCalendarReadiness(activeCalItems);
    const submitDisabledReason = isCal
      ? (isBau
          ? (!calReadiness.ready ? calReadiness.reason : '')
          : (!deckApproved ? 'Approve the Campaign Deck first.' : !merged ? 'Merge campaign assets into the calendar first.' : ''))
      : (isBau && !calApproved ? 'Approve the Content Calendar first (BAU order).' : (workflow.decks || []).length === 0 ? 'Upload or link a deck first.' : '');

    return (
      <div
        key={target}
        data-testid={`card-workflow-approval-${target}`}
        className={`rounded-2xl border p-3.5 space-y-2.5 transition-colors ${
          isPending
            ? 'border-amber-300 bg-amber-50 ring-1 ring-amber-200'
            : approval?.status === 'approved'
              ? 'border-emerald-200 bg-white'
              : approval?.status === 'changes_requested'
                ? 'border-red-200 bg-white'
                : 'border-slate-200 bg-white'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h4 className="text-sm font-bold text-slate-900">{title}</h4>
            {isPending && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 border border-amber-300 text-[10px] font-black uppercase text-amber-900">
                <AlertCircle size={10} /> Pending approval
              </span>
            )}
          </div>
          <span className={`text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full border ${
            approval?.status === 'approved'
              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
              : approval?.status === 'changes_requested'
                ? 'bg-red-50 text-red-700 border-red-200'
                : isPending
                  ? 'bg-amber-100 text-amber-900 border-amber-300'
                  : 'bg-slate-100 text-slate-500 border-slate-200'
          }`}>
            {approval ? (approval.status === 'changes_requested' ? 'Changes requested' : approval.status) : 'Not submitted'}
          </span>
        </div>

        {approval ? (
          <div className="space-y-1.5 text-xs text-slate-600">
            {!isClientView && <p>Assigned approver: <b className="text-slate-800">{approverName}</b></p>}
            {approval.requestedAt && (
              <div>
                <StampMeta
                  prefix="Submitted"
                  at={approval.requestedAt || approval.requestedAtIso}
                  actorName={approval.requestedByName}
                  actorSide={approval.requestedBySide}
                  tz={tz}
                />
              </div>
            )}
            {approval.decidedAt && (
              <div>
                <StampMeta
                  prefix={approval.status === 'approved' ? 'Approved' : 'Changes requested'}
                  at={approval.decidedAt || approval.decidedAtIso}
                  actorName={approval.decidedByName}
                  actorSide={approval.decidedBySide}
                  tz={tz}
                />
              </div>
            )}
            {approval.feedback && (
              <p className={`rounded-xl bg-white border px-3 py-2 whitespace-pre-wrap text-xs ${
                approval.status === 'approved' ? 'border-emerald-200 text-emerald-900' : 'border-red-200 text-red-800'
              }`}>
                {approval.feedback}
              </p>
            )}
            {approval.approvalSource === 'offline_email' && (
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-[10px] font-bold text-emerald-800">
                  Offline email approval
                </span>
                {approval.emailLink && isHttps(approval.emailLink) && (
                  <a
                    href={approval.emailLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-700 hover:underline"
                  >
                    Open approval email <ExternalLink size={11} />
                  </a>
                )}
                {approval.emailFileId && (
                  <button
                    type="button"
                    onClick={() => api.downloadWorkflowFile?.(clientId, workflow.id, 'inputs', approval.emailFileId, approval.emailFileName || 'approval-email', { download: true })}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-700 hover:underline"
                  >
                    <Download size={11} /> {approval.emailFileName || 'Attached email'}
                  </button>
                )}
              </div>
            )}
          </div>
        ) : (
          <p className="text-xs text-slate-500">
            {isCal
              ? 'Attach your content calendar with at least one asset or asset idea, then share or submit it for client sign-off.'
              : 'Upload or link the deck, then submit it for client sign-off.'}
          </p>
        )}

        {/* Attached Content Calendar summary directly on the Calendar stage */}
        {isCal && (
          <div data-testid="section-stage-attached-calendar" className={`rounded-xl border p-2.5 space-y-2 ${calReadiness.ready ? 'border-slate-200 bg-slate-50' : 'border-amber-200 bg-amber-50'}`}>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 font-bold text-slate-800">
                <CalendarDays size={13} className="text-indigo-600 shrink-0" />
                Attached Calendar
              </span>
              {calReadiness.postCount === 0 ? (
                <span className="text-[11px] font-bold text-amber-800">No calendar attached</span>
              ) : (
                <span className={`text-[11px] font-bold ${calReadiness.ready ? 'text-emerald-700' : 'text-amber-800'}`}>
                  {calReadiness.postCount} post{calReadiness.postCount === 1 ? '' : 's'} · {calReadiness.readyPostCount} with asset / idea
                </span>
              )}
            </div>
            {calReadiness.postCount === 0 ? (
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-[11px] text-amber-900 flex-1 min-w-[180px]">
                  Import an Excel calendar or add posts with an asset or asset idea to attach a calendar to this stage.
                </p>
                {!isClientView && editable && onOpenCalendarImport && (
                  <button type="button" onClick={() => onOpenCalendarImport(workflow)} className={`${btnGhost} !py-1 !px-2.5 text-[11px]`}>
                    <FileSpreadsheet size={12} /> Import Excel
                  </button>
                )}
              </div>
            ) : (
              <ul className="divide-y divide-slate-200/70 rounded-lg border border-slate-200 bg-white overflow-hidden">
                {activeCalItems.slice(0, 5).map(item => {
                  const hasAssets = (item.assets || []).length > 0 || Boolean(String(item.assetLink || '').trim());
                  const hasIdea = hasAssetOrIdea(item);
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => onOpenDeliverable?.(item.id)}
                        className="w-full text-left px-2.5 py-1.5 hover:bg-slate-50 flex items-center justify-between gap-2 text-xs"
                      >
                        <span className="font-semibold text-slate-800 truncate">{item.title}</span>
                        <span className={`shrink-0 px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                          hasAssets ? 'bg-emerald-50 text-emerald-700' : hasIdea ? 'bg-indigo-50 text-indigo-700' : 'bg-amber-50 text-amber-800'
                        }`}>
                          {hasAssets ? 'Asset attached' : hasIdea ? 'Asset idea' : 'Needs asset / idea'}
                        </span>
                      </button>
                    </li>
                  );
                })}
                {activeCalItems.length > 5 && (
                  <li className="px-2.5 py-1.5 text-[11px] font-semibold text-indigo-700 bg-slate-50">
                    <button type="button" onClick={() => setSubTab('assets')} className="hover:underline">
                      View all {activeCalItems.length} calendar posts -&gt;
                    </button>
                  </li>
                )}
              </ul>
            )}
          </div>
        )}

        {/* Staff actions */}
        {!isClientView && editable && !workflow.archived && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {isCal && !workflow.calendarShared && (
              <button
                type="button"
                data-testid="button-share-calendar"
                disabled={busy || (isBau && !calReadiness.ready)}
                onClick={() => runAction({ action: 'share_calendar' }, 'Content calendar shared with client.')}
                className={btnGhost}
                title={isBau && !calReadiness.ready ? calReadiness.reason : undefined}
              >
                <Share2 size={12} /> Share calendar
              </button>
            )}
            <button
              type="button"
              data-testid={`button-submit-${target}-approval`}
              disabled={busy || Boolean(submitDisabledReason)}
              onClick={() => openSubmitDialog(isCal ? 'submit_calendar' : 'submit_deck')}
              className={btnPrimary}
            >
              <Share2 size={12} /> {approval ? `Resubmit ${target}` : `Submit ${target} for approval`}
            </button>
            {submitDisabledReason && (
              <span className="text-[11px] text-slate-500">{submitDisabledReason}</span>
            )}
          </div>
        )}

        {/* Client approval actions */}
        {canClientDecide && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              data-testid={`button-client-approve-${target}`}
              disabled={busy}
              onClick={() => runAction({ action: 'decide', target, decision: 'approved' }, `${title} approved.`)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-50"
            >
              <CheckCircle2 size={13} /> Approve {isCal ? 'calendar' : 'deck'}
            </button>
            <button
              type="button"
              data-testid={`button-client-changes-${target}`}
              disabled={busy}
              onClick={() => { setDecisionFeedback(''); setError(''); setActionDialog({ type: `decide_${target}` }); }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-red-50 text-red-700 border border-red-200 text-xs font-bold hover:bg-red-100 disabled:opacity-50"
            >
              Request changes
            </button>
          </div>
        )}
      </div>
    );
  };

  const tabs = [
    ['overview', 'Overview & approvals'],
    ['assets', `Assets (${deliverables.length})`],
    ['inputs', `Inputs (${(workflow.inputs || []).length})`],
    ['decks', `Decks (${(workflow.decks || []).length})`],
    ...(!isBau ? [['influencer', `Influencer plans (${(workflow.influencerPlans || []).length})`]] : []),
    ['tracker', 'Tracker'],
  ];

  return (
    <div data-testid={`panel-workflow-detail-${workflow.id}`} className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
      {/* Colour-coded Hierarchy Header */}
      <div className="p-4 border-b border-slate-200 space-y-3" style={{ borderTopWidth: '4px', borderTopColor: color }}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <WorkflowColorDot color={color} size="w-3 h-3" />
              <span className="text-[11px] font-bold text-slate-500">{clientName}</span>
              <span className="text-slate-300">/</span>
              <WorkflowTypeBadge workflowType={workflow.workflowType} />
              <span className={`inline-flex items-center px-2 py-0.5 rounded-full border text-[10px] font-bold ${workflowStageTone(workflow.stage)}`}>
                {workflowStageLabel(workflow.stage)}
              </span>
              <PendingApprovalBadge count={pendingInfo.total} testid={`badge-workflow-pending-${workflow.id}`} />
            </div>
            <h3 data-testid="text-workflow-title" className="text-lg font-black text-slate-900 break-words">
              {workflow.name}
            </h3>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {!isClientView && editable && !workflow.archived && (
              <>
                {onEditWorkflow && (
                  <button type="button" data-testid="button-edit-workflow" onClick={() => onEditWorkflow(workflow)} className={btnGhost}>
                    <Pencil size={12} /> Edit track
                  </button>
                )}
                {onOpenCalendarImport && (
                  <button type="button" data-testid="button-workflow-import-calendar" onClick={() => onOpenCalendarImport(workflow)} className={btnGhost}>
                    <FileSpreadsheet size={12} /> Import Excel/CSV
                  </button>
                )}
                {onCreateDeliverable && (
                  <button type="button" data-testid="button-workflow-add-asset" onClick={() => onCreateDeliverable(workflow)} className={btnPrimary}>
                    <Plus size={12} /> Add asset
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {/* Workflow Pipeline Stepper */}
        <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2.5">
          <WorkflowStepper workflow={workflow} deliverables={deliverables} />
        </div>

        {/* Prominent Pending Approval Banner */}
        {pendingInfo.total > 0 && (
          <div
            data-testid="banner-workflow-pending-approvals"
            className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900"
          >
            <div className="flex items-center gap-2">
              <AlertCircle size={15} className="text-amber-700 shrink-0" />
              <span>
                <b>{pendingInfo.total} item{pendingInfo.total === 1 ? '' : 's'} awaiting approval:</b> {pendingInfo.reasons.join(' · ')}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setSubTab(pendingInfo.calendarPending || pendingInfo.deckPending ? 'overview' : 'assets')}
              className="text-[11px] font-bold text-amber-900 underline"
            >
              Review now
            </button>
          </div>
        )}

        {error && !actionDialog && <ErrorBanner message={error} />}
        {notice && (
          <p data-testid="status-workflow-notice" className="text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2 flex items-center gap-1.5">
            <CheckCircle2 size={13} /> {notice}
          </p>
        )}
      </div>

      {/* Sub-navigation tabs */}
      <nav className="flex items-center gap-1 px-3 pt-2.5 pb-1.5 border-b border-slate-100 overflow-x-auto" role="tablist">
        {tabs.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={subTab === id}
            data-testid={`tab-workflow-${id}`}
            onClick={() => setSubTab(id)}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-colors ${
              subTab === id ? 'bg-indigo-50 text-indigo-700' : 'text-slate-500 hover:bg-slate-100'
            }`}
          >
            {label}
          </button>
        ))}
      </nav>

      {/* Sub-tab body */}
      <div className="p-4 space-y-4">
        {subTab === 'overview' && (
          <div className="space-y-4">
            {/* Ordered approvals: BAU = Calendar then Deck; Campaign = Deck, Merge, then Calendar */}
            {isBau ? (
              <div className="grid @3xl:grid-cols-2 gap-3">
                {renderApprovalCard('calendar')}
                {renderApprovalCard('deck')}
              </div>
            ) : (
              <div className="space-y-3">
                <div className="grid @3xl:grid-cols-2 gap-3">
                  {renderApprovalCard('deck')}
                  {renderApprovalCard('calendar')}
                </div>
                {/* Campaign-to-Calendar Merge Card */}
                <div data-testid="card-campaign-merge" className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <GitMerge size={15} className="text-indigo-600 shrink-0" />
                      <h4 className="text-sm font-bold text-slate-900">Merge campaign into Content Calendar</h4>
                    </div>
                    {workflow.mergedIntoCalendar ? (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-black uppercase">
                        Merged ({workflow.mergedIntoCalendar.mergedCount} asset{workflow.mergedIntoCalendar.mergedCount === 1 ? '' : 's'})
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 text-[10px] font-bold uppercase">Not merged yet</span>
                    )}
                  </div>
                  {workflow.mergedIntoCalendar ? (
                    <StampMeta
                      prefix="Merged"
                      at={workflow.mergedIntoCalendar.at || workflow.mergedIntoCalendar.atIso}
                      actorName={workflow.mergedIntoCalendar.actorName}
                      actorSide={workflow.mergedIntoCalendar.actorSide}
                      tz={tz}
                    />
                  ) : (
                    <p className="text-xs text-slate-500">
                      After the Campaign Deck is approved and campaign assets are created, merge them into the client's Content Calendar and submit for calendar approval.
                    </p>
                  )}
                  {!isClientView && editable && !workflow.archived && (
                    <div className="pt-1 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        data-testid="button-open-merge-calendar"
                        disabled={busy || workflow.approvals?.deck?.status !== 'approved' || deliverables.filter(d => !d.archived).length === 0}
                        onClick={() => {
                          setApproverUid(workflow.approvals?.calendar?.approverUid || approvers[0]?.uid || '');
                          setTargetBauId(bauTracks[0]?.id || '');
                          setSubmitWithMerge(true);
                          setError('');
                          setActionDialog({ type: 'merge' });
                        }}
                        className={btnPrimary}
                      >
                        <GitMerge size={12} /> {workflow.mergedIntoCalendar ? 'Re-merge assets to calendar' : 'Merge into calendar'}
                      </button>
                      {workflow.approvals?.deck?.status !== 'approved' && (
                        <span className="text-[11px] text-slate-500">Requires Campaign Deck approval first.</span>
                      )}
                      {workflow.approvals?.deck?.status === 'approved' && deliverables.filter(d => !d.archived).length === 0 && (
                        <span className="text-[11px] text-slate-500">Add at least one campaign asset first.</span>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {subTab === 'assets' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-slate-500">
                Deliverables inside <b>{workflow.name}</b>. Highlighted rows are awaiting approval.
              </p>
              {!isClientView && editable && !workflow.archived && (
                <div className="flex items-center gap-1.5">
                  {onOpenCalendarImport && (
                    <button type="button" onClick={() => onOpenCalendarImport(workflow)} className={btnGhost}>
                      <FileSpreadsheet size={12} /> Import Excel/CSV
                    </button>
                  )}
                  {onCreateDeliverable && (
                    <button type="button" onClick={() => onCreateDeliverable(workflow)} className={btnPrimary}>
                      <Plus size={12} /> Add asset
                    </button>
                  )}
                </div>
              )}
            </div>
            {deliverables.length === 0 ? (
              <EmptyState
                icon={<Sparkles size={18} />}
                title="No assets in this track yet"
                body={isClientView ? 'Shared deliverables for this track will appear here.' : 'Add a deliverable or import from an Excel/CSV calendar sheet.'}
              />
            ) : (
              <div className="space-y-2">
                {deliverables.map(item => {
                  const needsApproval = pendingInfo.pendingDeliverableIds.has(item.id) || isDeliverablePendingApproval(item);
                  const active = selectedDeliverableId === item.id;
                  return (
                    <div
                      key={item.id}
                      role="button"
                      tabIndex={0}
                      data-testid={`workflow-asset-row-${item.id}`}
                      onClick={() => onOpenDeliverable?.(item.id)}
                      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpenDeliverable?.(item.id); } }}
                      className={`cursor-pointer rounded-xl border p-3 flex flex-col @3xl:flex-row @3xl:items-center justify-between gap-2.5 transition-colors ${
                        active
                          ? 'border-indigo-600 bg-indigo-50 ring-1 ring-indigo-200'
                          : needsApproval
                            ? 'border-amber-300 bg-amber-50 hover:border-amber-400'
                            : 'border-slate-200 bg-white hover:bg-slate-50'
                      }`}
                      style={{ borderLeftWidth: '4px', borderLeftColor: color }}
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-bold uppercase">{item.type}</span>
                          <p className="text-sm font-bold text-slate-900 truncate">{item.title}</p>
                          {needsApproval && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 border border-amber-300 text-[10px] font-black uppercase text-amber-900">
                              <AlertCircle size={10} /> Needs approval
                            </span>
                          )}
                          {item.inCalendar && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 text-[10px] font-bold">
                              <CalendarDays size={10} /> In calendar
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                          <StageBadge stage={item.stage} />
                          <span>{(item.platforms || []).join(', ') || 'No platforms'}</span>
                          <span>· {(item.assets || []).length} file{(item.assets || []).length === 1 ? '' : 's'}</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <StageStepper item={item} compact onSelectStage={() => onOpenDeliverable?.(item.id)} />
                        <span className="text-xs font-bold text-indigo-600 inline-flex items-center gap-1">
                          <Eye size={12} /> Open
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {subTab === 'inputs' && (
          <WorkflowFileSection
            title="Workflow inputs"
            subtitle="Excel content sheets, Word briefs, PowerPoint timelines/range boards, media files, or SharePoint/OneDrive/NAS links. Both agency staff and clients can upload."
            section="inputs"
            entries={workflow.inputs || []}
            canUpload={!workflow.archived && (isClientView ? !readOnly : editable)}
            canManageShare={false}
            api={api}
            clientId={clientId}
            workflowId={workflow.id}
            onWorkflowUpdated={onWorkflowUpdated}
            onPreviewFile={setFilePreview}
            tz={tz}
          />
        )}

        {subTab === 'decks' && (
          <WorkflowFileSection
            title={isBau ? 'BAU Decks' : 'Campaign Decks'}
            subtitle={isClientView ? 'Shared decks for review and download.' : 'Upload PowerPoint/PDF decks or save links, share with client, and submit for approval.'}
            section="decks"
            entries={workflow.decks || []}
            canUpload={!isClientView && editable && !workflow.archived}
            canManageShare={!isClientView && editable && !workflow.archived}
            api={api}
            clientId={clientId}
            workflowId={workflow.id}
            onWorkflowUpdated={onWorkflowUpdated}
            onPreviewFile={setFilePreview}
            tz={tz}
          />
        )}

        {subTab === 'influencer' && !isBau && (
          <WorkflowFileSection
            title="Influencer plans"
            subtitle={isClientView ? 'Shared campaign influencer sheets and decks.' : 'Upload influencer Excel sheets or PowerPoint/PDF decks and share them with the client.'}
            section="influencerPlans"
            entries={workflow.influencerPlans || []}
            canUpload={!isClientView && editable && !workflow.archived}
            canManageShare={!isClientView && editable && !workflow.archived}
            api={api}
            clientId={clientId}
            workflowId={workflow.id}
            onWorkflowUpdated={onWorkflowUpdated}
            onPreviewFile={setFilePreview}
            tz={tz}
          />
        )}

        {subTab === 'tracker' && (
          <TrackerTable
            events={trackerEvents}
            loading={trackerLoading}
            error={trackerError}
            onRetry={loadTracker}
            title={`${workflow.name} — Upload & approval tracker`}
            tz={tz}
            testid="table-workflow-tracker"
          />
        )}
      </div>

      {/* Submit Calendar / Deck for Approval Dialog */}
      {(actionDialog?.type === 'submit_calendar' || actionDialog?.type === 'submit_deck') && (
        <Sheet
          title={actionDialog.type === 'submit_calendar' ? 'Submit Content Calendar for approval' : 'Submit Deck for approval'}
          onClose={busy ? undefined : () => setActionDialog(null)}
          footer={
            <>
              <button type="button" disabled={busy} onClick={() => setActionDialog(null)} className={btnGhost}>Cancel</button>
              <button
                type="button"
                data-testid="button-confirm-workflow-submit"
                disabled={busy || !approverUid}
                onClick={() => runAction(
                  { action: actionDialog.type, approverUid },
                  actionDialog.type === 'submit_calendar' ? 'Content Calendar submitted for approval.' : 'Deck submitted for approval.'
                )}
                className={btnPrimary}
              >
                {busy ? 'Submitting...' : 'Submit for approval'}
              </button>
            </>
          }
        >
          <div className="space-y-3">
            <p className="text-xs text-slate-600">
              Select the designated external client approver who will review and approve this {actionDialog.type === 'submit_calendar' ? 'Content Calendar' : 'Deck'}.
            </p>
            {approvers.length === 0 ? (
              <ErrorBanner message="No verified active client members for this client. Invite members in Control Center." />
            ) : (
              <Field label="Client approver">
                <select data-testid="select-workflow-approver" value={approverUid} onChange={e => setApproverUid(e.target.value)} className={inputCls}>
                  {approvers.map(a => <option key={a.uid} value={a.uid}>{a.name}</option>)}
                </select>
              </Field>
            )}
            {error && <ErrorBanner message={error} />}
          </div>
        </Sheet>
      )}

      {/* Campaign Merge-to-Calendar Dialog */}
      {actionDialog?.type === 'merge' && (
        <Sheet
          title="Merge campaign into Content Calendar"
          onClose={busy ? undefined : () => setActionDialog(null)}
          footer={
            <>
              <button type="button" disabled={busy} onClick={() => setActionDialog(null)} className={btnGhost}>Cancel</button>
              <button
                type="button"
                data-testid="button-confirm-merge-calendar"
                disabled={busy || (submitWithMerge && !approverUid)}
                onClick={() => runAction(
                  {
                    action: 'merge_to_calendar',
                    ...(targetBauId ? { targetBauWorkflowId: targetBauId } : {}),
                    submitForApproval: submitWithMerge,
                    ...(submitWithMerge ? { approverUid } : {}),
                  },
                  submitWithMerge ? 'Merged into calendar and submitted for client approval.' : 'Merged campaign deliverables into the Content Calendar.'
                )}
                className={btnPrimary}
              >
                {busy ? 'Merging...' : 'Merge into calendar'}
              </button>
            </>
          }
        >
          <div className="space-y-3">
            <p className="text-xs text-slate-600">
              Marks all {deliverables.filter(d => !d.archived).length} active deliverable(s) in <b>{workflow.name}</b> as merged into the client's Content Calendar and shared with the client.
            </p>
            {bauTracks.length > 0 && (
              <Field label="Target BAU calendar track (optional)">
                <select value={targetBauId} onChange={e => setTargetBauId(e.target.value)} className={inputCls}>
                  <option value="">None (standalone campaign calendar)</option>
                  {bauTracks.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </Field>
            )}
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700">
              <input type="checkbox" checked={submitWithMerge} onChange={e => setSubmitWithMerge(e.target.checked)} />
              Also submit the Content Calendar for client approval now
            </label>
            {submitWithMerge && (
              approvers.length === 0 ? (
                <ErrorBanner message="No verified active client members for this client." />
              ) : (
                <Field label="Client approver">
                  <select value={approverUid} onChange={e => setApproverUid(e.target.value)} className={inputCls}>
                    {approvers.map(a => <option key={a.uid} value={a.uid}>{a.name}</option>)}
                  </select>
                </Field>
              )
            )}
            {error && <ErrorBanner message={error} />}
          </div>
        </Sheet>
      )}

      {/* Client Request Changes Dialog (Calendar or Deck) */}
      {(actionDialog?.type === 'decide_calendar' || actionDialog?.type === 'decide_deck') && (
        <Sheet
          title={actionDialog.type === 'decide_calendar' ? 'Request calendar changes' : 'Request deck changes'}
          onClose={busy ? undefined : () => setActionDialog(null)}
          footer={
            <>
              <button type="button" disabled={busy} onClick={() => setActionDialog(null)} className={btnGhost}>Cancel</button>
              <button
                type="button"
                data-testid="button-confirm-workflow-changes"
                disabled={busy || !decisionFeedback.trim()}
                onClick={() => runAction(
                  {
                    action: 'decide',
                    target: actionDialog.type === 'decide_calendar' ? 'calendar' : 'deck',
                    decision: 'changes_requested',
                    feedback: decisionFeedback.trim(),
                  },
                  'Change request sent to the agency.'
                )}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-xl bg-red-600 text-white text-xs font-bold hover:bg-red-700 disabled:opacity-50"
              >
                {busy ? 'Sending...' : 'Send change request'}
              </button>
            </>
          }
        >
          <div className="space-y-3">
            <Field label="Requested changes">
              <textarea
                data-testid="textarea-workflow-feedback"
                rows={4}
                value={decisionFeedback}
                onChange={e => setDecisionFeedback(e.target.value)}
                placeholder="Describe what needs to be updated..."
                className={inputCls}
                autoFocus
              />
            </Field>
            {error && <ErrorBanner message={error} />}
          </div>
        </Sheet>
      )}

      <WorkflowFilePreviewModal preview={filePreview} onClose={closeFilePreview} />
    </div>
  );
}
