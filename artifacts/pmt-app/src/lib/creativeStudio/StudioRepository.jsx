// Staff-only Creative Studio asset repository: saved HTTPS links and private PDF uploads.
// Never exposed to external clients or client preview. Duplicated in pmt-mobile; keep in sync.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FolderOpen, Link2, FileText, Upload, Search, RefreshCw, ExternalLink, Download,
  Pencil, Trash2, RotateCcw, Plus, Tag, AlertTriangle, CheckCircle2, Archive, Shield, ShieldOff, Clock,
  Eye, Film, Image as ImageIcon,
} from 'lucide-react';
import { ALWAYS_ON_CAMPAIGN_ID, ALWAYS_ON_CAMPAIGN_LABEL, CREATIVE_ACCEPT, formatBytes, fmtStamp, isHttps, MAX_PDF_BYTES, newKey, validateCreativeFile } from './core.js';
import CampaignPicker from './CampaignPicker.jsx';
import { inputCls, btnPrimary, btnAccent, btnGhost, Field, Sheet, ErrorBanner, SkeletonList, EmptyState } from './StudioUI.jsx';

export function filterRepoEntries(entries, { query = '', campaignFilter = 'all', showTrashed = false } = {}) {
  const q = String(query || '').trim().toLowerCase();
  return (entries || []).filter(e => {
    if (!showTrashed && e.status === 'trashed') return false;
    if (campaignFilter === 'unassigned' && e.campaignId) return false;
    if (campaignFilter !== 'all' && campaignFilter !== 'unassigned' && e.campaignId !== campaignFilter) return false;
    if (q) {
      const hay = `${e.title || ''} ${e.description || ''} ${e.fileName || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function groupRepoByCampaign(entries, campaignsByClient, clientNames) {
  const groups = new Map();
  for (const entry of entries || []) {
    const isAlwaysOn = entry.campaignId === ALWAYS_ON_CAMPAIGN_ID;
    const camps = campaignsByClient?.[entry.clientId] || [];
    const camp = !isAlwaysOn && entry.campaignId ? camps.find(c => c.id === entry.campaignId) : null;
    const key = isAlwaysOn
      ? `${entry.clientId}::${ALWAYS_ON_CAMPAIGN_ID}`
      : camp
        ? `${entry.clientId}::${camp.id}`
        : `${entry.clientId}::unassigned`;
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        clientId: entry.clientId,
        clientName: clientNames.get(entry.clientId) || 'Client',
        campaignId: isAlwaysOn ? ALWAYS_ON_CAMPAIGN_ID : (camp ? camp.id : null),
        campaignName: isAlwaysOn ? ALWAYS_ON_CAMPAIGN_LABEL : (camp ? camp.name : 'Unassigned'),
        isAlwaysOn,
        archived: camp ? camp.archived === true : false,
        entries: [],
      });
    }
    groups.get(key).entries.push(entry);
  }
  return [...groups.values()].sort((a, b) => {
    // Active campaigns first, then Always-on, then archived, then legacy Unassigned last
    const rank = (g) => (g.campaignId === null ? 3 : g.isAlwaysOn ? 1 : g.archived ? 2 : 0);
    if (rank(a) !== rank(b)) return rank(a) - rank(b);
    return a.campaignName.localeCompare(b.campaignName, undefined, { sensitivity: 'base' });
  });
}

export default function StudioRepository({
  api,
  boot,
  enabledClients,
  editable,
  clientFilter = 'all',
  onCampaignCreated,
}) {
  const [entries, setEntries] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [query, setQuery] = useState('');
  const [campaignF, setCampaignF] = useState('all');
  const [showTrashed, setShowTrashed] = useState(false);
  const [dialog, setDialog] = useState(null); // { mode: 'link' | 'pdf' | 'edit' | 'remove', entry? }
  const [downloadingId, setDownloadingId] = useState(null);
  const [restoringId, setRestoringId] = useState(null);
  const [retainingId, setRetainingId] = useState(null);
  const manageableSet = useMemo(() => new Set(boot?.capabilities?.manageableClientIds || []), [boot]);
  const seq = useRef(0);

  const visibleClients = useMemo(
    () => (clientFilter === 'all' ? enabledClients : enabledClients.filter(c => c.id === clientFilter)),
    [enabledClients, clientFilter]
  );
  const editableClients = useMemo(
    () => enabledClients.filter(c => editable.has(c.id)),
    [enabledClients, editable]
  );
  const clientNames = useMemo(
    () => new Map((boot?.clients || []).map(c => [c.id, c.name])),
    [boot]
  );
  const clientKey = visibleClients.map(c => c.id).join('|');

  // Campaigns available for the current client scope (active + archived for browsing)
  const filterCampaigns = useMemo(() => {
    const out = [];
    for (const c of visibleClients) {
      for (const camp of boot?.campaigns?.[c.id] || []) {
        out.push({ ...camp, clientName: c.name });
      }
    }
    return out;
  }, [visibleClients, boot]);

  useEffect(() => {
    if (campaignF !== 'all' && campaignF !== 'unassigned' && campaignF !== ALWAYS_ON_CAMPAIGN_ID && !filterCampaigns.some(c => c.id === campaignF)) {
      setCampaignF('all');
    }
  }, [campaignF, filterCampaigns]);

  const load = useCallback(async () => {
    const s = ++seq.current;
    setError('');
    if (!visibleClients.length) { setEntries([]); return; }
    const results = await Promise.allSettled(
      visibleClients.map(c => api.repository(c.id, { includeTrashed: showTrashed }).then(d => d.entries || []))
    );
    if (s !== seq.current) return;
    const ok = results.filter(r => r.status === 'fulfilled').flatMap(r => r.value);
    const bad = results.find(r => r.status === 'rejected');
    setEntries(ok.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)));
    if (bad) setError(bad.reason?.message || 'Could not load repository entries.');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, clientKey, showTrashed]);

  useEffect(() => {
    setEntries(null);
    load();
    return () => { seq.current += 1; };
  }, [load]);

  const filtered = useMemo(
    () => filterRepoEntries(entries, { query, campaignFilter: campaignF, showTrashed }),
    [entries, query, campaignF, showTrashed]
  );
  const grouped = useMemo(
    () => groupRepoByCampaign(filtered, boot?.campaigns, clientNames),
    [filtered, boot, clientNames]
  );

  const handleDownload = async (entry) => {
    setDownloadingId(entry.id);
    setError('');
    try {
      const { blob, fileName } = await api.downloadRepoPdf(entry.clientId, entry.id, entry.fileName || `${entry.title}.pdf`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (e) {
      setError(e.message || 'Could not download PDF.');
    } finally {
      setDownloadingId(null);
    }
  };

  const handleRestore = async (entry) => {
    setRestoringId(entry.id);
    setError('');
    setNotice('');
    try {
      const res = await api.restoreRepoEntry(entry.clientId, entry.id, entry.revision);
      setEntries(prev => (prev || []).map(x => (x.id === entry.id ? res.entry : x)));
      setNotice(`Restored "${entry.title}".`);
    } catch (e) {
      setError(e.message || 'Could not restore file.');
      if (e.status === 409) load();
    } finally {
      setRestoringId(null);
    }
  };

  const handleToggleRetain = async (entry) => {
    setRetainingId(entry.id);
    setError('');
    setNotice('');
    try {
      const nextRetained = !entry.retained;
      await api.updateRepoEntry(entry.clientId, entry.id, { revision: entry.revision, retained: nextRetained });
      setNotice(nextRetained ? `Authorized "${entry.title}" to keep (exempt from automatic expiry).` : `Removed retention exemption from "${entry.title}".`);
      await load();
    } catch (e) {
      setError(e.message || 'Could not update retention authorization.');
      if (e.status === 409) load();
    } finally {
      setRetainingId(null);
    }
  };

  const defaultClientId = clientFilter !== 'all' && editable.has(clientFilter) ? clientFilter : '';
  const multiClient = visibleClients.length > 1;

  return (
    <section aria-label="Asset repository" data-testid="section-studio-repository" className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <FolderOpen size={16} className="text-indigo-600 shrink-0" />
        <h3 className="text-lg @3xl:text-xl font-bold flex-1 min-w-0">Asset repository</h3>
        <span className="text-xs text-slate-400">{filtered.length} item{filtered.length === 1 ? '' : 's'}</span>
        <button data-testid="button-refresh-repo" onClick={load} className={btnGhost} aria-label="Refresh repository">
          <RefreshCw size={13} />
        </button>
        {editableClients.length > 0 && (
          <>
            <button data-testid="button-add-repo-link" onClick={() => setDialog({ mode: 'link' })} className={btnGhost}>
              <Link2 size={13} /> Save link
            </button>
            <button data-testid="button-upload-repo-pdf" onClick={() => setDialog({ mode: 'pdf' })} className={btnPrimary}>
              <Upload size={13} /> Upload creative
            </button>
          </>
        )}
      </div>

      <p className="text-xs text-slate-500">
        Staff-only reference decks, creatives (PNG, JPG, MP4, WebM, PDF) and briefs grouped by client campaign. Never shown to external clients or in client preview.
      </p>

      <div className="grid grid-cols-1 @3xl:flex @3xl:flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            data-testid="input-repo-search"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Search repository by title or description"
            className={`${inputCls} pl-8`}
          />
        </div>
        <select
          data-testid="select-repo-campaign-filter"
          value={campaignF}
          onChange={e => setCampaignF(e.target.value)}
          className={`${inputCls} @3xl:!w-auto !py-2 min-w-0`}
          aria-label="Filter repository by campaign"
        >
          <option value="all">All campaigns</option>
          <option value={ALWAYS_ON_CAMPAIGN_ID}>{ALWAYS_ON_CAMPAIGN_LABEL}</option>
          <option value="unassigned">Unassigned (legacy)</option>
          {filterCampaigns.map(c => (
            <option key={c.id} value={c.id}>
              {multiClient ? `${c.clientName} · ` : ''}{c.name}{c.archived ? ' (Archived)' : ''}
            </option>
          ))}
        </select>
        <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 min-h-[38px] px-1">
          <input
            data-testid="checkbox-repo-show-trash"
            type="checkbox"
            checked={showTrashed}
            onChange={e => setShowTrashed(e.target.checked)}
          />
          Show trash
        </label>
      </div>

      {error && <ErrorBanner message={error} onRetry={load} />}
      {notice && (
        <p data-testid="status-repo-notice" role="status" className="text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2 flex items-center gap-2">
          <CheckCircle2 size={13} /> {notice}
        </p>
      )}

      {entries === null ? (
        <SkeletonList rows={3} />
      ) : grouped.length === 0 ? (
        <EmptyState
          icon={<FolderOpen size={20} />}
          title={query || campaignF !== 'all' ? 'No matching repository assets' : 'Repository is empty'}
          body={
            query || campaignF !== 'all'
              ? 'Try clearing your search or campaign filter.'
              : 'Save an HTTPS reference link or upload a PDF deck (up to 20 MB) to start building your client repository.'
          }
        />
      ) : (
        <div className="space-y-5" data-testid="list-repo-groups">
          {grouped.map(group => (
            <div key={group.key} data-testid={`repo-group-${group.campaignId || 'unassigned'}`} className="space-y-2">
              <div className="flex items-center gap-2 flex-wrap">
                <Tag size={12} className={group.campaignId ? 'text-indigo-600' : 'text-slate-400'} />
                <h4 className="text-xs font-black uppercase tracking-wider text-slate-700">
                  {multiClient ? `${group.clientName} · ` : ''}{group.campaignName}
                </h4>
                {group.archived && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200">
                    <Archive size={10} /> Archived campaign
                  </span>
                )}
                <span className="text-[11px] text-slate-400">({group.entries.length})</span>
              </div>

              <div className="space-y-2">
                {group.entries.map(entry => {
                  const canEditEntry = editable.has(entry.clientId);
                  const isTrashed = entry.status === 'trashed';
                  const isStoredFile = ['pdf', 'image', 'video'].includes(entry.kind);
                  const kindLabel = entry.kind === 'pdf'
                    ? `PDF · ${formatBytes(entry.sizeBytes)}`
                    : entry.kind === 'image'
                      ? `Image · ${formatBytes(entry.sizeBytes)}`
                      : entry.kind === 'video'
                        ? `Video · ${formatBytes(entry.sizeBytes)}`
                        : 'HTTPS link';
                  const iconBoxCls = entry.kind === 'pdf'
                    ? 'bg-rose-50 text-rose-600'
                    : entry.kind === 'image'
                      ? 'bg-emerald-50 text-emerald-600'
                      : entry.kind === 'video'
                        ? 'bg-violet-50 text-violet-600'
                        : 'bg-indigo-50 text-indigo-600';
                  return (
                    <div
                      key={entry.id}
                      data-testid={`repo-entry-${entry.id}`}
                      className={`rounded-xl border p-3 transition-colors ${isTrashed ? 'border-amber-200 bg-amber-50/40' : 'border-slate-200 bg-white'}`}
                    >
                      <div className="flex flex-col @3xl:flex-row @3xl:items-center gap-2.5">
                        <div className="flex items-start gap-2.5 flex-1 min-w-0">
                          <span className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${iconBoxCls}`}>
                            {entry.kind === 'pdf' ? <FileText size={15} /> : entry.kind === 'image' ? <ImageIcon size={15} /> : entry.kind === 'video' ? <Film size={15} /> : <Link2 size={15} />}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <p className="text-sm font-bold text-slate-900 break-words">{entry.title}</p>
                              <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                                {kindLabel}
                              </span>
                              {isTrashed && (
                                <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
                                  In trash{entry.scheduledPurgeAt ? ` · deletes ${new Date(entry.scheduledPurgeAt).toISOString().slice(0, 10)}` : ''}
                                </span>
                              )}
                                {entry.retained && (
                                <span data-testid={`badge-retained-${entry.id}`} className="inline-flex items-center gap-0.5 text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                                  <Shield size={9} /> Authorized keep
                                </span>
                              )}
                              {!isTrashed && !entry.retained && entry.expiresAt && (
                                <span
                                  data-testid={`badge-expiry-${entry.id}`}
                                  className={`inline-flex items-center gap-0.5 text-[10px] font-bold uppercase px-1.5 py-0.5 rounded border ${
                                    entry.autoExpireActive && entry.expiresAt <= Date.now() + 7 * 86400000
                                      ? 'bg-red-50 text-red-700 border-red-200'
                                      : entry.autoExpireActive
                                        ? 'bg-amber-50 text-amber-800 border-amber-200'
                                        : 'bg-slate-100 text-slate-600 border-slate-200'
                                  }`}
                                >
                                  <Clock size={9} /> {entry.autoExpireActive ? 'Auto-deletes' : 'Expires'} {new Date(entry.expiresAt).toISOString().slice(0, 10)}
                                </span>
                              )}
                            </div>
                            {entry.description && (
                              <p className="text-xs text-slate-600 mt-0.5 break-words">{entry.description}</p>
                            )}
                            <p className="text-[11px] text-slate-400 mt-1">
                              {isStoredFile && entry.fileName ? `${entry.fileName} · ` : ''}
                              Updated {fmtStamp(entry.updatedAt)}
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          {entry.kind === 'link' && isHttps(entry.url) && (
                            <a
                              data-testid={`link-repo-open-${entry.id}`}
                              href={entry.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className={btnGhost}
                            >
                              <ExternalLink size={12} /> Open
                            </a>
                          )}
                          {isStoredFile && (
                            <>
                              <button
                                type="button"
                                data-testid={`button-repo-preview-${entry.id}`}
                                onClick={() => setDialog({ mode: 'preview', entry })}
                                className={btnGhost}
                              >
                                <Eye size={12} /> Preview
                              </button>
                              <button
                                type="button"
                                data-testid={`button-repo-download-${entry.id}`}
                                disabled={downloadingId === entry.id}
                                onClick={() => handleDownload(entry)}
                                className={btnGhost}
                              >
                                <Download size={12} /> {downloadingId === entry.id ? 'Downloading...' : 'Download'}
                              </button>
                            </>
                          )}
                          {isStoredFile && !isTrashed && manageableSet.has(entry.clientId) && (entry.expiresAt || entry.retained) && (
                            <button
                              type="button"
                              data-testid={`button-repo-retain-${entry.id}`}
                              disabled={retainingId === entry.id}
                              onClick={() => handleToggleRetain(entry)}
                              className={btnGhost}
                              title={entry.retained ? 'Remove exemption from automatic deletion' : 'Authorize keeping this file (exempt from automatic expiry deletion)'}
                            >
                              {entry.retained ? <><ShieldOff size={12} /> Remove keep</> : <><Shield size={12} /> Authorize keep</>}
                            </button>
                          )}
                          {canEditEntry && !isTrashed && (
                            <>
                              <button
                                type="button"
                                data-testid={`button-repo-edit-${entry.id}`}
                                onClick={() => setDialog({ mode: 'edit', entry })}
                                className={btnGhost}
                              >
                                <Pencil size={12} /> Edit
                              </button>
                              <button
                                type="button"
                                data-testid={`button-repo-remove-${entry.id}`}
                                onClick={() => setDialog({ mode: 'remove', entry })}
                                className={btnGhost}
                                aria-label={`Remove ${entry.title}`}
                              >
                                <Trash2 size={12} />
                              </button>
                            </>
                          )}
                          {canEditEntry && isTrashed && (
                            <button
                              type="button"
                              data-testid={`button-repo-restore-${entry.id}`}
                              disabled={restoringId === entry.id}
                              onClick={() => handleRestore(entry)}
                              className={btnPrimary}
                            >
                              <RotateCcw size={12} /> {restoringId === entry.id ? 'Restoring...' : 'Restore'}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      {dialog?.mode === 'link' && (
        <RepoLinkDialog
          api={api}
          boot={boot}
          clients={editableClients}
          defaultClientId={defaultClientId}
          onCampaignCreated={onCampaignCreated}
          onClose={() => setDialog(null)}
          onSaved={(entry) => {
            setEntries(prev => [entry, ...(prev || [])]);
            setNotice(`Saved "${entry.title}".`);
            setDialog(null);
          }}
        />
      )}

      {dialog?.mode === 'pdf' && (
        <RepoPdfDialog
          api={api}
          boot={boot}
          clients={editableClients}
          defaultClientId={defaultClientId}
          onCampaignCreated={onCampaignCreated}
          onClose={() => setDialog(null)}
          onSaved={(entry) => {
            setEntries(prev => [entry, ...(prev || [])]);
            setNotice(`Uploaded "${entry.title}".`);
            setDialog(null);
          }}
        />
      )}

      {dialog?.mode === 'edit' && (
        <RepoEditDialog
          api={api}
          boot={boot}
          entry={dialog.entry}
          onCampaignCreated={onCampaignCreated}
          onClose={() => setDialog(null)}
          onSaved={(entry) => {
            setEntries(prev => (prev || []).map(x => (x.id === entry.id ? entry : x)));
            setNotice(`Updated "${entry.title}".`);
            setDialog(null);
          }}
          onReload={load}
        />
      )}

      {dialog?.mode === 'preview' && (
        <RepoPreviewDialog
          api={api}
          entry={dialog.entry}
          onClose={() => setDialog(null)}
          onDownload={() => handleDownload(dialog.entry)}
        />
      )}

      {dialog?.mode === 'remove' && (
        <RepoRemoveDialog
          api={api}
          entry={dialog.entry}
          onClose={() => setDialog(null)}
          onRemoved={(res) => {
            if (res.trashed && showTrashed && res.entry) {
              setEntries(prev => (prev || []).map(x => (x.id === dialog.entry.id ? res.entry : x)));
            } else {
              setEntries(prev => (prev || []).filter(x => x.id !== dialog.entry.id));
            }
            setNotice(res.trashed ? `Moved "${dialog.entry.title}" to recoverable trash.` : `Removed "${dialog.entry.title}".`);
            setDialog(null);
          }}
          onReload={load}
        />
      )}
    </section>
  );
}

function RepoLinkDialog({ api, boot, clients, defaultClientId, onCampaignCreated, onClose, onSaved }) {
  const [clientId, setClientId] = useState(defaultClientId || (clients.length === 1 ? clients[0].id : ''));
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [description, setDescription] = useState('');
  const [campaignId, setCampaignId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    if (!clientId) { setError('Choose a client for this repository entry.'); return; }
    if (!campaignId) { setError('Choose a campaign or Always-on / Brand-wide.'); return; }
    if (!title.trim()) { setError('Enter a title.'); return; }
    if (!isHttps(url.trim())) { setError('Enter a valid https:// link without embedded credentials.'); return; }
    setBusy(true);
    setError('');
    try {
      const res = await api.createRepoLink(clientId, {
        title: title.trim(),
        url: url.trim(),
        description: description.trim(),
        campaignId,
      });
      onSaved(res.entry);
    } catch (err) {
      setError(err.message || 'Could not save link.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      title="Save HTTPS reference link"
      testid="dialog-repo-link"
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className={btnGhost}>Cancel</button>
          <button type="submit" form="repo-link-form" data-testid="button-submit-repo-link" disabled={busy} className={btnPrimary}>
            <Plus size={12} /> {busy ? 'Saving...' : 'Save link'}
          </button>
        </>
      }
    >
      <form id="repo-link-form" onSubmit={submit} className="space-y-3">
        <Field label="Client *">
          <select
            data-testid="select-repo-link-client"
            required
            value={clientId}
            onChange={e => { setClientId(e.target.value); setCampaignId(''); }}
            className={inputCls}
          >
            <option value="">Choose a client</option>
            {clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        <Field label="Campaign *">
          <CampaignPicker
            api={api}
            clientId={clientId}
            campaigns={boot?.campaigns?.[clientId] || []}
            value={campaignId}
            onChange={setCampaignId}
            onCreated={onCampaignCreated}
            required
            testid="select-repo-link-campaign"
          />
        </Field>
        <Field label="Title">
          <input data-testid="input-repo-link-title" value={title} maxLength={200} onChange={e => setTitle(e.target.value)} className={inputCls} placeholder="e.g. Q3 Brand Guidelines Deck" />
        </Field>
        <Field label="HTTPS URL" error={url && !isHttps(url.trim()) ? 'Use an https:// URL.' : ''}>
          <input data-testid="input-repo-link-url" value={url} maxLength={2048} onChange={e => setUrl(e.target.value)} className={inputCls} placeholder="https://" />
        </Field>
        <Field label="Description (optional)">
          <textarea data-testid="input-repo-link-desc" rows={3} maxLength={2000} value={description} onChange={e => setDescription(e.target.value)} className={inputCls} />
        </Field>
        {error && <ErrorBanner message={error} />}
      </form>
    </Sheet>
  );
}

function RepoPdfDialog({ api, boot, clients, defaultClientId, onCampaignCreated, onClose, onSaved }) {
  const [clientId, setClientId] = useState(defaultClientId || (clients.length === 1 ? clients[0].id : ''));
  const [file, setFile] = useState(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [campaignId, setCampaignId] = useState('');
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [errorCode, setErrorCode] = useState(null);
  const [retryCount, setRetryCount] = useState(0);
  const retryKeyRef = useRef(newKey());

  const onFilePick = (e) => {
    const picked = e.target.files?.[0] || null;
    setError('');
    setErrorCode(null);
    setProgress(0);
    setRetryCount(0);
    retryKeyRef.current = newKey();
    if (!picked) { setFile(null); return; }
    const check = validateCreativeFile(picked);
    if (!check.ok) {
      setFile(null);
      setError(check.error);
      return;
    }
    setFile(picked);
    if (!title.trim()) setTitle(picked.name.replace(/\.[^.]+$/i, ''));
  };

  const doUpload = async (e) => {
    if (e) e.preventDefault();
    if (!clientId) { setError('Choose a client for this file.'); return; }
    if (!campaignId) { setError('Choose a campaign or Always-on / Brand-wide.'); return; }
    if (!file) { setError('Choose a creative file to upload.'); return; }
    if (!title.trim()) { setError('Enter a title.'); return; }
    setBusy(true);
    setError('');
    setErrorCode(null);
    setProgress(5);
    try {
      const res = await api.uploadRepoPdf(
        clientId,
        {
          file,
          title: title.trim(),
          description: description.trim(),
          campaignId,
          idempotencyKey: retryKeyRef.current,
        },
        (pct) => setProgress(pct)
      );
      onSaved(res.entry);
    } catch (err) {
      setError(err.message || 'Upload failed.');
      setErrorCode(err.code || null);
      setProgress(0);
    } finally {
      setBusy(false);
    }
  };

  const canRetry = !busy && !!file && retryCount < 3 && (errorCode === null || errorCode === 'STORAGE_UNAVAILABLE');

  return (
    <Sheet
      title="Upload creative to repository"
      testid="dialog-repo-pdf"
      onClose={busy ? undefined : onClose}
      footer={
        <>
          <button type="button" disabled={busy} onClick={onClose} className={btnGhost}>Cancel</button>
          {error && canRetry && (
            <button
              type="button"
              data-testid="button-retry-repo-pdf"
              onClick={() => { setRetryCount(c => c + 1); doUpload(); }}
              className={btnGhost}
            >
              <RefreshCw size={12} /> Retry ({3 - retryCount} left)
            </button>
          )}
          <button type="submit" form="repo-pdf-form" data-testid="button-submit-repo-pdf" disabled={busy || !file} className={btnPrimary}>
            <Upload size={12} /> {busy ? `Uploading ${progress}%` : 'Upload creative'}
          </button>
        </>
      }
    >
      <form id="repo-pdf-form" onSubmit={doUpload} className="space-y-3">
        <Field label="Client *">
          <select
            data-testid="select-repo-pdf-client"
            disabled={busy}
            required
            value={clientId}
            onChange={e => { setClientId(e.target.value); setCampaignId(''); }}
            className={inputCls}
          >
            <option value="">Choose a client</option>
            {clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        <Field label="Campaign *">
          <CampaignPicker
            api={api}
            clientId={clientId}
            campaigns={boot?.campaigns?.[clientId] || []}
            value={campaignId}
            onChange={setCampaignId}
            onCreated={onCampaignCreated}
            disabled={busy}
            required
            testid="select-repo-pdf-campaign"
          />
        </Field>
        <Field label="Creative file (PNG/JPG/PDF max 20 MB · MP4/WebM max 100 MB)">
          <input
            data-testid="input-repo-pdf-file"
            type="file"
            accept={CREATIVE_ACCEPT}
            disabled={busy}
            onChange={onFilePick}
            className={`${inputCls} file:mr-3 file:py-1 file:px-2.5 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-indigo-50 file:text-indigo-700`}
          />
          {file && <p className="text-[11px] text-slate-500 mt-1">{file.name} ({formatBytes(file.size)})</p>}
        </Field>
        <Field label="Title">
          <input data-testid="input-repo-pdf-title" disabled={busy} value={title} maxLength={200} onChange={e => setTitle(e.target.value)} className={inputCls} />
        </Field>
        <Field label="Description (optional)">
          <textarea data-testid="input-repo-pdf-desc" disabled={busy} rows={2} maxLength={2000} value={description} onChange={e => setDescription(e.target.value)} className={inputCls} />
        </Field>
        {busy && (
          <div className="space-y-1" data-testid="progress-repo-upload">
            <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
              <div className="h-full bg-indigo-600 transition-all" style={{ width: `${progress}%` }} />
            </div>
            <p className="text-[11px] text-slate-500">Uploading private PDF... {progress}%</p>
          </div>
        )}
        {error && (
          <div data-testid="status-repo-upload-error" className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 space-y-1">
            <p className="font-semibold flex items-center gap-1.5"><AlertTriangle size={13} /> {error}</p>
            {(errorCode === 'STORAGE_UNAVAILABLE' || errorCode === 'APP_CAPACITY_EXCEEDED' || errorCode === 'PROVIDER_QUOTA_EXCEEDED') && (
              <p className="text-[11px] text-red-600">You can still save HTTPS reference links and download existing PDFs.</p>
            )}
          </div>
        )}
      </form>
    </Sheet>
  );
}

function RepoEditDialog({ api, boot, entry, onCampaignCreated, onClose, onSaved, onReload }) {
  const [title, setTitle] = useState(entry.title || '');
  const [description, setDescription] = useState(entry.description || '');
  const [url, setUrl] = useState(entry.url || '');
  const [campaignId, setCampaignId] = useState(entry.campaignId || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    if (!title.trim()) { setError('Title is required.'); return; }
    if (!campaignId) { setError('Choose a campaign or Always-on / Brand-wide.'); return; }
    if (entry.kind === 'link' && !isHttps(url.trim())) { setError('Enter a valid https:// URL.'); return; }
    setBusy(true);
    setError('');
    try {
      const body = {
        revision: entry.revision,
        title: title.trim(),
        description: description.trim(),
        campaignId,
        ...(entry.kind === 'link' ? { url: url.trim() } : {}),
      };
      const res = await api.updateRepoEntry(entry.clientId, entry.id, body);
      onSaved(res.entry);
    } catch (err) {
      setError(err.message || 'Could not update entry.');
      if (err.status === 409) onReload?.();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      title="Edit repository entry"
      testid="dialog-repo-edit"
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className={btnGhost}>Cancel</button>
          <button type="submit" form="repo-edit-form" data-testid="button-submit-repo-edit" disabled={busy} className={btnPrimary}>
            {busy ? 'Saving...' : 'Save changes'}
          </button>
        </>
      }
    >
      <form id="repo-edit-form" onSubmit={submit} className="space-y-3">
        <Field label="Title">
          <input data-testid="input-repo-edit-title" value={title} maxLength={200} onChange={e => setTitle(e.target.value)} className={inputCls} />
        </Field>
        {entry.kind === 'link' && (
          <Field label="HTTPS URL" error={url && !isHttps(url.trim()) ? 'Use an https:// URL.' : ''}>
            <input data-testid="input-repo-edit-url" value={url} maxLength={2048} onChange={e => setUrl(e.target.value)} className={inputCls} />
          </Field>
        )}
        <Field label="Campaign *">
          <CampaignPicker
            api={api}
            clientId={entry.clientId}
            campaigns={boot?.campaigns?.[entry.clientId] || []}
            value={campaignId}
            onChange={setCampaignId}
            onCreated={onCampaignCreated}
            required
            testid="select-repo-edit-campaign"
          />
        </Field>
        <Field label="Description">
          <textarea data-testid="input-repo-edit-desc" rows={3} maxLength={2000} value={description} onChange={e => setDescription(e.target.value)} className={inputCls} />
        </Field>
        {error && <ErrorBanner message={error} />}
      </form>
    </Sheet>
  );
}

function RepoRemoveDialog({ api, entry, onClose, onRemoved, onReload }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const confirm = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await api.removeRepoEntry(entry.clientId, entry.id, entry.revision);
      onRemoved(res);
    } catch (err) {
      setError(err.message || 'Could not remove entry.');
      if (err.status === 409) onReload?.();
    } finally {
      setBusy(false);
    }
  };

  const isStoredFile = ['pdf', 'image', 'video'].includes(entry.kind);
  return (
    <Sheet
      title={isStoredFile ? 'Move creative file to recoverable trash?' : 'Remove saved link?'}
      testid="dialog-repo-remove"
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className={btnGhost}>Cancel</button>
          <button type="button" data-testid="button-confirm-repo-remove" disabled={busy} onClick={confirm} className={btnAccent}>
            {busy ? 'Removing...' : isStoredFile ? 'Move to trash' : 'Remove link'}
          </button>
        </>
      }
    >
      <div className="space-y-2 text-sm text-slate-600">
        <p><b>{entry.title}</b></p>
        {isStoredFile ? (
          <p>This file will move to recoverable trash. You can restore it from the repository trash view or Control Centre. Trashed files still count toward the storage cap until purged.</p>
        ) : (
          <p>This removes the saved HTTPS reference link from the repository. The external destination is unaffected.</p>
        )}
        {error && <ErrorBanner message={error} />}
      </div>
    </Sheet>
  );
}

function RepoPreviewDialog({ api, entry, onClose, onDownload }) {
  const [url, setUrl] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    let objUrl = null;
    setLoading(true);
    setError('');
    api.downloadRepoPdf(entry.clientId, entry.id, entry.fileName || entry.title, { inline: true })
      .then(({ blob }) => {
        if (!alive) return;
        objUrl = URL.createObjectURL(blob);
        setUrl(objUrl);
        setLoading(false);
      })
      .catch(err => {
        if (!alive) return;
        setError(err?.message || 'Could not load preview.');
        setLoading(false);
      });
    return () => {
      alive = false;
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, [api, entry.clientId, entry.id, entry.fileName, entry.title]);

  return (
    <Sheet
      wide
      title={entry.title}
      testid="dialog-repo-preview"
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onDownload} className={btnGhost}><Download size={12} /> Download</button>
          <button type="button" onClick={onClose} className={btnPrimary}>Close</button>
        </>
      }
    >
      <div className="space-y-3">
        {loading && <p className="text-xs text-slate-500 py-8 text-center">Loading private creative…</p>}
        {error && <ErrorBanner message={error} />}
        {!loading && !error && url && (
          <div className="rounded-xl border border-slate-200 bg-slate-950 overflow-hidden flex items-center justify-center min-h-[260px]">
            {entry.kind === 'image' && <img src={url} alt={entry.title} className="max-h-[65vh] w-auto object-contain" />}
            {entry.kind === 'video' && <video src={url} controls playsInline className="max-h-[65vh] w-full" />}
            {entry.kind === 'pdf' && <iframe title={entry.title} src={url} className="w-full h-[65vh] bg-white border-0" />}
          </div>
        )}
        <p className="text-[11px] text-slate-500">
          {entry.fileName || entry.title} · {formatBytes(entry.sizeBytes)} · Streamed privately for authorized staff only.
        </p>
      </div>
    </Sheet>
  );
}
