// Shared section: Assets / Brief / PPT Shared by Client.
// Rendered on BOTH the Client Page (Ethinos team view) and the Client Portal (where clients upload directly).
// Duplicated in pmt-mobile; keep in sync.
import React, { useMemo, useState } from 'react';
import {
  FolderUp, Upload, Link2, ExternalLink, Download, FileText, Presentation,
  Image as ImageIcon, FileSpreadsheet, Paperclip, Plus, ChevronDown, ChevronUp, CheckCircle2,
} from 'lucide-react';
import { formatBytes, isHttps } from './core.js';
import {
  WORKFLOW_INPUT_CATEGORIES, WORKFLOW_FILE_ACCEPT, validateWorkflowFile, fmtDateTime,
} from './workflows.js';
import { inputCls, btnPrimary, btnGhost, ErrorBanner } from './StudioUI.jsx';

const CATEGORY_SHORT = {
  assets: { label: 'Assets', icon: ImageIcon, tone: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  brief: { label: 'Brief', icon: FileText, tone: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  ppt: { label: 'PPT / Deck', icon: Presentation, tone: 'bg-amber-50 text-amber-800 border-amber-200' },
  content_sheet: { label: 'Content Sheet', icon: FileSpreadsheet, tone: 'bg-slate-100 text-slate-700 border-slate-200' },
  timeline: { label: 'Timeline', icon: Presentation, tone: 'bg-slate-100 text-slate-700 border-slate-200' },
  range_board: { label: 'Range Board', icon: ImageIcon, tone: 'bg-slate-100 text-slate-700 border-slate-200' },
  other: { label: 'Other', icon: Paperclip, tone: 'bg-slate-100 text-slate-600 border-slate-200' },
};

const FILTER_TABS = [
  { id: 'all', label: 'All' },
  { id: 'assets', label: 'Assets' },
  { id: 'brief', label: 'Brief' },
  { id: 'ppt', label: 'PPT / Deck' },
  { id: 'content_sheet', label: 'Sheet' },
  { id: 'other', label: 'Other' },
];

export default function ClientSharedInputsSection({
  api,
  clientId,
  clientName = '',
  workflow,
  workflows = [],
  canUpload = false,
  isClientPortal = false,
  readOnly = false,
  onEnsureWorkflow,
  onWorkflowUpdated,
}) {
  const [filter, setFilter] = useState('all');
  const [showForm, setShowForm] = useState(false);
  const [mode, setMode] = useState('upload'); // 'upload' | 'link'
  const [category, setCategory] = useState('assets');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [url, setUrl] = useState('');
  const [file, setFile] = useState(null);
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState(false);
  const [downloadingId, setDownloadingId] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Collect inputs across the active BAU workflow (and any other client workflows if passed)
  const allInputs = useMemo(() => {
    const sourceWfs = workflows.length > 0 ? workflows : (workflow ? [workflow] : []);
    const seen = new Set();
    const list = [];
    for (const wf of sourceWfs) {
      if (!wf || wf.archived) continue;
      for (const inp of wf.inputs || []) {
        if (!inp || seen.has(inp.id)) continue;
        seen.add(inp.id);
        list.push({ ...inp, _workflowId: wf.id, _clientId: wf.clientId || clientId });
      }
    }
    return list.sort((a, b) => Number(b.uploadedAt || 0) - Number(a.uploadedAt || 0));
  }, [workflow, workflows, clientId]);

  const filteredInputs = useMemo(() => {
    if (filter === 'all') return allInputs;
    if (filter === 'other') {
      return allInputs.filter(i => !['assets', 'brief', 'ppt', 'content_sheet'].includes(i.category));
    }
    return allInputs.filter(i => i.category === filter);
  }, [allInputs, filter]);

  const clientSideCount = allInputs.filter(i => i.uploadedBySide === 'client').length;

  const resolveTargetWorkflow = async () => {
    if (workflow && !workflow.archived) return workflow;
    const existing = workflows.find(w => w && !w.archived && w.workflowType === 'bau') || workflows.find(w => w && !w.archived);
    if (existing) return existing;
    if (onEnsureWorkflow) return await onEnsureWorkflow();
    if (api.ensureBauWorkflow && clientId) {
      const res = await api.ensureBauWorkflow(clientId);
      if (res?.workflow) {
        onWorkflowUpdated?.(res.workflow);
        return res.workflow;
      }
    }
    throw new Error('No active workspace track found yet. Please try again in a moment.');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (readOnly || !canUpload || busy) return;
    setError('');
    setSuccess('');

    if (mode === 'upload') {
      const check = validateWorkflowFile(file);
      if (!check.ok) { setError(check.error); return; }
    } else {
      if (!title.trim()) { setError('Enter a title for this link.'); return; }
      if (!isHttps(url.trim())) { setError('Enter a valid https:// link (Google Drive, Figma, Dropbox, Canva, Slides, etc.).'); return; }
    }

    setBusy(true);
    setProgress(0);
    try {
      const targetWf = await resolveTargetWorkflow();
      const targetClientId = targetWf.clientId || clientId;
      let res;
      if (mode === 'upload') {
        const effectiveTitle = title.trim() || file.name.replace(/\.[^.]+$/i, '');
        res = await api.uploadWorkflowInput(
          targetClientId,
          targetWf.id,
          { file, title: effectiveTitle, category, description: description.trim() },
          (pct) => setProgress(pct)
        );
      } else {
        res = await api.addWorkflowInputLink(targetClientId, targetWf.id, {
          title: title.trim(),
          url: url.trim(),
          category,
          description: description.trim(),
        });
      }
      if (res?.workflow) onWorkflowUpdated?.(res.workflow);
      setTitle('');
      setDescription('');
      setUrl('');
      setFile(null);
      setProgress(0);
      setShowForm(false);
      setSuccess(mode === 'upload' ? 'File uploaded and shared with the workspace.' : 'Link shared with the workspace.');
    } catch (err) {
      setError(err?.message || 'Could not share item. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const handleDownload = async (inp) => {
    if (!api.downloadWorkflowFile) return;
    setDownloadingId(inp.id);
    setError('');
    try {
      await api.downloadWorkflowFile(
        inp._clientId || clientId,
        inp._workflowId || workflow?.id,
        'inputs',
        inp.id,
        inp.fileName || inp.title || 'client-file',
        { previewClient: isClientPortal && readOnly }
      );
    } catch (err) {
      setError(err?.message || 'Could not download file.');
    } finally {
      setDownloadingId('');
    }
  };

  return (
    <section
      data-testid="section-client-shared-inputs"
      aria-label="Assets, Brief and PPT Shared by Client"
      className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3"
    >
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
              <FolderUp size={15} className="text-indigo-600 shrink-0" />
              Assets / Brief / PPT Shared by Client
            </h3>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700">
              {allInputs.length} item{allInputs.length === 1 ? '' : 's'}
            </span>
            {clientSideCount > 0 && (
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                {clientSideCount} from client
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            {isClientPortal
              ? 'Upload brand assets, campaign briefs, PPT decks, or Drive/Figma links directly for the Ethinos team.'
              : `Files and links uploaded by ${clientName || 'the client'} via the Client Portal (or added by the team).`}
          </p>
        </div>

        {canUpload && !readOnly && (
          <button
            type="button"
            data-testid="button-toggle-client-input-upload"
            onClick={() => { setShowForm(s => !s); setError(''); setSuccess(''); }}
            className={showForm ? btnGhost : btnPrimary}
          >
            {showForm ? <><ChevronUp size={13} /> Close</> : <><Plus size={13} /> {isClientPortal ? 'Upload Assets / Brief / PPT' : 'Add File or Link'}</>}
          </button>
        )}
      </div>

      {readOnly && isClientPortal && (
        <div className="rounded-xl border border-indigo-100 bg-indigo-50/70 px-3 py-2 text-[11px] text-indigo-700 font-medium">
          Clients see an <strong className="font-bold">Upload Assets / Brief / PPT</strong> button here in their Client Portal to upload PPTs, PDFs, Word briefs, brand assets, or Drive/Figma links directly to this Client Page.
        </div>
      )}

      {error && <ErrorBanner message={error} onDismiss={() => setError('')} />}
      {success && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 font-semibold">
            <CheckCircle2 size={14} className="text-emerald-600 shrink-0" />
            {success}
          </span>
          <button type="button" onClick={() => setSuccess('')} className="text-[11px] font-bold text-emerald-700 hover:underline">
            Dismiss
          </button>
        </div>
      )}

      {/* Upload / Share Link Form */}
      {showForm && canUpload && !readOnly && (
        <form
          onSubmit={handleSubmit}
          data-testid="form-client-shared-input"
          className="rounded-xl border border-indigo-200 bg-indigo-50/30 p-3.5 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex p-0.5 rounded-lg bg-white border border-slate-200">
              <button
                type="button"
                data-testid="button-client-input-mode-upload"
                onClick={() => { setMode('upload'); setError(''); }}
                className={`px-2.5 py-1 rounded-md text-xs font-bold inline-flex items-center gap-1 ${mode === 'upload' ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:text-slate-900'}`}
              >
                <Upload size={12} /> Upload File
              </button>
              <button
                type="button"
                data-testid="button-client-input-mode-link"
                onClick={() => { setMode('link'); setError(''); }}
                className={`px-2.5 py-1 rounded-md text-xs font-bold inline-flex items-center gap-1 ${mode === 'link' ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:text-slate-900'}`}
              >
                <Link2 size={12} /> Share Link
              </button>
            </div>
            <span className="text-[11px] text-slate-500">
              Supports PPT/PPTX, PDF, Word, Excel, PNG/JPG, MP4/WebM
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Category</label>
              <select
                data-testid="select-client-input-category"
                value={category}
                onChange={e => setCategory(e.target.value)}
                className={inputCls}
              >
                {WORKFLOW_INPUT_CATEGORIES.map(c => (
                  <option key={c.id} value={c.id}>{c.label}</option>
                ))}
              </select>
            </div>
            <div className="md:col-span-2">
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                Title {mode === 'upload' ? '(optional — defaults to file name)' : '*'}
              </label>
              <input
                type="text"
                data-testid="input-client-shared-title"
                value={title}
                onChange={e => setTitle(e.target.value)}
                placeholder={category === 'ppt' ? 'e.g. Q4 Brand Strategy Deck' : category === 'brief' ? 'e.g. Diwali Campaign Brief' : 'e.g. Product Shoot Raw Assets'}
                className={inputCls}
                maxLength={200}
              />
            </div>
          </div>

          {mode === 'upload' ? (
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Select File *</label>
              <input
                type="file"
                data-testid="input-client-shared-file"
                accept={WORKFLOW_FILE_ACCEPT}
                onChange={e => {
                  const f = e.target.files?.[0] || null;
                  setFile(f);
                  if (f && !title.trim()) setTitle(f.name.replace(/\.[^.]+$/i, ''));
                  setError('');
                }}
                className={`${inputCls} !py-1.5 text-xs`}
              />
              {file && (
                <p className="text-[11px] text-slate-500 mt-1">
                  Selected: <strong className="text-slate-700">{file.name}</strong> ({formatBytes(file.size)})
                </p>
              )}
              {busy && progress > 0 && (
                <div className="mt-2 h-1.5 rounded-full bg-slate-200 overflow-hidden">
                  <div className="h-full bg-indigo-600 transition-all" style={{ width: `${Math.min(100, progress)}%` }} />
                </div>
              )}
            </div>
          ) : (
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">External URL (https://) *</label>
              <input
                type="url"
                data-testid="input-client-shared-url"
                value={url}
                onChange={e => setUrl(e.target.value)}
                placeholder="https://drive.google.com/..., https://docs.google.com/presentation/..., https://www.figma.com/..."
                className={inputCls}
              />
            </div>
          )}

          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">Notes / Context (optional)</label>
            <input
              type="text"
              data-testid="input-client-shared-description"
              value={description}
              onChange={e => setDescription(e.target.value)}
              placeholder="Any key instructions, brand guidelines, or deadlines for the team..."
              className={inputCls}
              maxLength={2000}
            />
          </div>

          <div className="flex items-center justify-end gap-2">
            <button type="button" onClick={() => setShowForm(false)} className={btnGhost} disabled={busy}>
              Cancel
            </button>
            <button
              type="submit"
              data-testid="button-submit-client-shared-input"
              disabled={busy || (mode === 'upload' ? !file : (!title.trim() || !url.trim()))}
              className={btnPrimary}
            >
              {busy ? (mode === 'upload' ? `Uploading${progress ? ` (${progress}%)` : '...'}` : 'Sharing...') : (mode === 'upload' ? 'Upload & Share' : 'Share Link')}
            </button>
          </div>
        </form>
      )}

      {/* Category Filter Pills */}
      {allInputs.length > 0 && (
        <div className="flex items-center gap-1.5 flex-wrap">
          {FILTER_TABS.map(t => {
            const count = t.id === 'all'
              ? allInputs.length
              : t.id === 'other'
                ? allInputs.filter(i => !['assets', 'brief', 'ppt', 'content_sheet'].includes(i.category)).length
                : allInputs.filter(i => i.category === t.id).length;
            if (t.id !== 'all' && count === 0) return null;
            const active = filter === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setFilter(t.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors ${
                  active ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {t.label} ({count})
              </button>
            );
          })}
        </div>
      )}

      {/* Items List */}
      {filteredInputs.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-4 py-5 text-center space-y-1.5">
          <p className="text-xs font-bold text-slate-700">
            {allInputs.length === 0 ? 'No assets, briefs, or PPTs shared yet' : 'No items in this category'}
          </p>
          <p className="text-[11px] text-slate-500">
            {isClientPortal
              ? 'Use the Upload Assets / Brief / PPT button above to share brand files, briefs, presentations, or Drive links with Ethinos.'
              : 'When the client uploads brand assets, briefs, or PPT decks from their Client Portal, they appear here automatically.'}
          </p>
        </div>
      ) : (
        <ul data-testid="list-client-shared-inputs" className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white overflow-hidden">
          {filteredInputs.map(inp => {
            const meta = CATEGORY_SHORT[inp.category] || CATEGORY_SHORT.other;
            const CatIcon = meta.icon;
            const fromClient = inp.uploadedBySide === 'client';
            return (
              <li
                key={inp.id}
                data-testid={`card-client-shared-input-${inp.id}`}
                className="px-3.5 py-2.5 hover:bg-slate-50 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
              >
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  <span className={`mt-0.5 inline-flex items-center justify-center h-7 w-7 rounded-lg border shrink-0 ${meta.tone}`}>
                    <CatIcon size={13} />
                  </span>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <p className="text-xs font-extrabold text-slate-900 break-words">{inp.title}</p>
                      <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold border ${meta.tone}`}>
                        {meta.label}
                      </span>
                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                        fromClient ? 'bg-emerald-100 text-emerald-800' : 'bg-indigo-100 text-indigo-800'
                      }`}>
                        {fromClient ? 'Client' : 'Ethinos'}
                      </span>
                    </div>
                    {inp.description && (
                      <p className="text-[11px] text-slate-600 break-words">{inp.description}</p>
                    )}
                    <p className="text-[11px] text-slate-400 truncate">
                      {inp.source === 'upload'
                        ? `${inp.fileName || 'Uploaded file'}${inp.sizeBytes ? ` · ${formatBytes(inp.sizeBytes)}` : ''}`
                        : inp.url}
                      {' · '}By {inp.uploadedByName || (fromClient ? 'Client' : 'Ethinos')}
                      {inp.uploadedAt ? ` · ${fmtDateTime(inp.uploadedAt)}` : ''}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0 sm:pl-2">
                  {inp.source === 'link' && inp.url && isHttps(inp.url) ? (
                    <a
                      href={inp.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:border-indigo-400 text-[11px] font-bold text-indigo-700 shrink-0"
                    >
                      <ExternalLink size={11} /> Open link
                    </a>
                  ) : (
                    <button
                      type="button"
                      disabled={downloadingId === inp.id}
                      onClick={() => handleDownload(inp)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:border-indigo-400 text-[11px] font-bold text-indigo-700 shrink-0 disabled:opacity-50"
                    >
                      <Download size={11} /> {downloadingId === inp.id ? 'Downloading...' : 'Download'}
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
