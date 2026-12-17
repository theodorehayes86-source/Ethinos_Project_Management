// Desktop Control Centre -> Creative Studio: Repository Storage Health, Quotas,
// Reconciliation, Largest/Archived Review Queues & Recoverable Trash.
import React, { useCallback, useEffect, useState } from 'react';
import {
  HardDrive, RefreshCw, AlertTriangle, CheckCircle2, Trash2, RotateCcw,
  Shield, ShieldOff, Save, Info, Archive, ChevronDown, ChevronRight, Download, FolderOpen,
} from 'lucide-react';
import { formatBytes, fmtStamp } from './core.js';
import { inputCls, btnPrimary, btnAccent, btnGhost, Field, Sheet, ErrorBanner, SkeletonList, EmptyState } from './StudioUI.jsx';

const HEALTH_TONE = {
  healthy: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  degraded: 'bg-amber-50 text-amber-800 border-amber-200',
  unavailable: 'bg-red-50 text-red-700 border-red-200',
  unknown: 'bg-slate-100 text-slate-600 border-slate-200',
};

export default function StudioStoragePanel({ api, boot }) {
  const [overview, setOverview] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reconciling, setReconciling] = useState(false);
  const [tab, setTab] = useState('largest'); // largest | archived | trash
  const [selected, setSelected] = useState({}); // { [id]: { clientId, id, revision, title } }
  const [confirmAction, setConfirmAction] = useState(null); // { action, items }
  const [actionBusy, setActionBusy] = useState(false);
  const [expandedClients, setExpandedClients] = useState({}); // { [clientId]: boolean }
  const [downloadingId, setDownloadingId] = useState('');

  // Settings form state (Admin / Super Admin)
  const [capMb, setCapMb] = useState(500);
  const [targetPct, setTargetPct] = useState(50);
  const [archiveMonths, setArchiveMonths] = useState(12);
  const [autoExpire, setAutoExpire] = useState(false);
  const [confirmAutoExpire, setConfirmAutoExpire] = useState(false);
  const [trashDays, setTrashDays] = useState(30);
  const [autoPurge, setAutoPurge] = useState(false);
  const [confirmAutoPurge, setConfirmAutoPurge] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);

  const canManageGlobal = !!boot?.capabilities?.canManageDefaults;

  const applySettings = (s) => {
    if (!s) return;
    setCapMb(Math.max(1, Math.round((s.capacityCapBytes || 524288000) / (1024 * 1024))));
    setTargetPct(s.targetThresholdPct ?? 50);
    setArchiveMonths(s.archiveReviewMonths ?? 12);
    setAutoExpire(!!s.autoExpireArchivedEnabled);
    setConfirmAutoExpire(false);
    setTrashDays(s.trashRetentionDays ?? 30);
    setAutoPurge(!!s.autoPurgeEnabled);
    setConfirmAutoPurge(false);
  };

  const load = useCallback(async () => {
    setError('');
    try {
      const data = await api.storageOverview();
      setOverview(data);
      applySettings(data.settings);
      setSelected({});
    } catch (e) {
      setError(e.message || 'Could not load storage overview.');
    }
  }, [api]);

  useEffect(() => { load(); }, [load]);

  const handleReconcile = async () => {
    setReconciling(true);
    setError('');
    setNotice('');
    try {
      const data = await api.reconcileStorage();
      setOverview(data);
      applySettings(data.settings);
      setNotice('Reconciled storage counters against cloud objects.');
    } catch (e) {
      setError(e.message || 'Reconciliation failed.');
    } finally {
      setReconciling(false);
    }
  };

  const handleSaveSettings = async (e) => {
    e.preventDefault();
    setSavingSettings(true);
    setError('');
    setNotice('');
    try {
      const res = await api.saveStorageSettings({
        capacityCapBytes: Math.round(Number(capMb) * 1024 * 1024),
        targetThresholdPct: Number(targetPct),
        archiveReviewMonths: Number(archiveMonths),
        autoExpireArchivedEnabled: !!autoExpire,
        ...(autoExpire && !overview?.settings?.autoExpireArchivedEnabled ? { confirmAutoExpire: !!confirmAutoExpire } : {}),
        trashRetentionDays: Number(trashDays),
        autoPurgeEnabled: !!autoPurge,
        ...(autoPurge && !overview?.settings?.autoPurgeEnabled ? { confirmAutoPurge: !!confirmAutoPurge } : {}),
      });
      applySettings(res.settings);
      setNotice('Storage quota and retention settings saved.');
      await load();
    } catch (err) {
      setError(err.message || 'Could not save settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  const toggleItem = (file) => {
    setSelected(prev => {
      const next = { ...prev };
      if (next[file.id]) delete next[file.id];
      else next[file.id] = { clientId: file.clientId, id: file.id, revision: file.revision, title: file.title };
      return next;
    });
  };

  const selectedItems = Object.values(selected);

  const runCleanup = async (action, items, confirmed = false) => {
    setActionBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await api.storageCleanup({
        action,
        confirmed,
        items: items.map(({ clientId, id, revision }) => ({ clientId, id, revision })),
      });
      const okCount = res.succeeded?.length || 0;
      const failCount = res.failed?.length || 0;
      setNotice(
        `Completed "${action}" for ${okCount} file${okCount === 1 ? '' : 's'}${failCount ? ` (${failCount} failed)` : ''}.`
      );
      if (failCount) setError(res.failed.map(f => `${f.id}: ${f.error}`).join('; '));
      setConfirmAction(null);
      await load();
    } catch (e) {
      setError(e.message || 'Cleanup action failed.');
    } finally {
      setActionBusy(false);
    }
  };

  if (error && !overview) return <ErrorBanner message={error} onRetry={load} />;
  if (!overview) return <SkeletonList rows={4} />;

  const { health, settings, usage, warnings, largestFiles, archivedCampaignReview, trashFiles, uploadsByClient = [] } = overview;
  const activeRows = tab === 'largest' ? largestFiles : tab === 'archived' ? archivedCampaignReview : trashFiles;
  const pct = usage.usagePct;

  const toggleClientBucket = (clientId) => {
    setExpandedClients(prev => ({ ...prev, [clientId]: !prev[clientId] }));
  };

  const handleDownloadUpload = async (u) => {
    setDownloadingId(u.id);
    setError('');
    try {
      if (u.downloadType === 'repo') {
        await api.downloadRepoPdf(u.clientId, u.id, u.fileName || u.title || 'file');
      } else if (u.downloadType === 'workflow' && u.workflowId && u.workflowSection && u.assetId) {
        await api.downloadWorkflowFile(u.clientId, u.workflowId, u.workflowSection, u.assetId, u.fileName || u.title || 'file');
      } else if (u.downloadType === 'deliverable' && u.deliverableId && u.assetId) {
        const blob = await api.fetchDeliverableAssetBlob(u.clientId, u.deliverableId, u.assetId, { download: true });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = u.fileName || u.title || 'asset';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
      }
    } catch (e) {
      setError(e?.message || 'Could not download file.');
    } finally {
      setDownloadingId('');
    }
  };

  return (
    <div className="space-y-4" data-testid="panel-studio-storage">
      {/* Warnings banner */}
      {warnings?.length > 0 && (
        <div className="space-y-2" data-testid="list-storage-warnings">
          {warnings.map((w, idx) => (
            <div
              key={`${w.kind}-${idx}`}
              data-testid={`warning-${w.kind}`}
              role="alert"
              className={`rounded-xl border px-3.5 py-2.5 text-xs flex items-start gap-2 ${
                w.severity === 'critical'
                  ? 'bg-red-50 border-red-200 text-red-800'
                  : w.severity === 'warning'
                    ? 'bg-amber-50 border-amber-200 text-amber-800'
                    : 'bg-blue-50 border-blue-200 text-blue-800'
              }`}
            >
              <AlertTriangle size={14} className="shrink-0 mt-0.5" />
              <span className="font-medium">{w.message}</span>
            </div>
          ))}
        </div>
      )}

      {error && <ErrorBanner message={error} onRetry={load} />}
      {notice && (
        <p data-testid="status-storage-notice" role="status" className="text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2 flex items-center gap-2">
          <CheckCircle2 size={13} /> {notice}
        </p>
      )}

      {/* Health & Usage Overview */}
      <div className="grid @4xl:grid-cols-2 gap-4">
        <section className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <HardDrive size={15} className="text-indigo-600" />
              <h3 className="cs-display text-xl">Private PDF storage health</h3>
            </div>
            <span
              data-testid="status-storage-health"
              className={`px-2.5 py-0.5 rounded-full border text-[10px] font-bold uppercase ${HEALTH_TONE[health.status] || HEALTH_TONE.unknown}`}
            >
              {health.status}
            </span>
          </div>

          <dl className="grid grid-cols-2 gap-2.5 text-xs">
            <div><dt className="text-[10px] font-bold uppercase text-slate-400">Bucket</dt><dd className="font-semibold break-all">{health.bucketName || 'Not configured'}</dd></div>
            <div><dt className="text-[10px] font-bold uppercase text-slate-400">Region / Class</dt><dd className="font-semibold">{health.region || 'Unavailable'}{health.storageClass ? ` · ${health.storageClass}` : ''}</dd></div>
            <div><dt className="text-[10px] font-bold uppercase text-slate-400">Last reconciled</dt><dd data-testid="text-last-reconciled" className="font-semibold">{usage.lastReconciledAt ? fmtStamp(usage.lastReconciledAt) : 'Never'}</dd></div>
            <div><dt className="text-[10px] font-bold uppercase text-slate-400">Usage state</dt><dd data-testid="text-usage-state" className="font-semibold capitalize">{usage.state}</dd></div>
          </dl>

          <div className="rounded-xl bg-slate-50 border border-slate-200 p-2.5 text-[11px] text-slate-600 flex items-start gap-2">
            <Info size={13} className="shrink-0 mt-0.5 text-slate-400" />
            <span>{health.providerBillingNote}</span>
          </div>

          <div className="flex flex-wrap gap-2">
            <button type="button" data-testid="button-refresh-storage" onClick={load} className={btnGhost}>
              <RefreshCw size={12} /> Refresh
            </button>
            {canManageGlobal && (
              <button type="button" data-testid="button-reconcile-storage" disabled={reconciling} onClick={handleReconcile} className={btnPrimary}>
                <RefreshCw size={12} className={reconciling ? 'animate-spin' : ''} /> {reconciling ? 'Reconciling...' : 'Reconcile with bucket'}
              </button>
            )}
          </div>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="cs-display text-xl">Application capacity & usage</h3>
            <span className="text-xs font-bold text-slate-700" data-testid="text-usage-pct">
              {usage.state === 'unknown' ? 'Unknown usage' : `${pct}% of ${formatBytes(settings.capacityCapBytes)}`}
            </span>
          </div>

          <div className="relative h-3 rounded-full bg-slate-100 overflow-hidden">
            {usage.state !== 'unknown' && (
              <div
                className={`h-full transition-all ${
                  usage.alertLevel === 'blocked' || usage.alertLevel === 'critical'
                    ? 'bg-red-500'
                    : usage.alertLevel === 'warning' || usage.alertLevel === 'target'
                      ? 'bg-amber-500'
                      : 'bg-indigo-600'
                }`}
                style={{ width: `${Math.min(100, pct || 0)}%` }}
              />
            )}
            <div className="absolute top-0 bottom-0 w-px bg-indigo-700/70" style={{ left: `${settings.targetThresholdPct ?? 50}%` }} title={`${settings.targetThresholdPct ?? 50}% storage target`} />
            <div className="absolute top-0 bottom-0 left-[80%] w-px bg-amber-600/60" title="80% warning threshold" />
            <div className="absolute top-0 bottom-0 left-[90%] w-px bg-red-600/70" title="90% critical threshold" />
          </div>
          <p className="text-[11px] text-slate-500">
            Target below {settings.targetThresholdPct ?? 50}%; warnings at 80% and 90%; PDF uploads block at 100%. Saved HTTPS links and existing downloads remain usable.
          </p>

          <dl className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="rounded-xl bg-slate-50 p-2.5">
              <dt className="text-[10px] font-bold uppercase text-slate-400">Live PDFs</dt>
              <dd data-testid="text-live-bytes" className="text-sm font-bold text-slate-900 mt-0.5">{usage.state === 'unknown' ? 'Unknown' : formatBytes(usage.liveBytes)}</dd>
            </div>
            <div className="rounded-xl bg-amber-50/70 p-2.5">
              <dt className="text-[10px] font-bold uppercase text-amber-700">Recoverable trash</dt>
              <dd data-testid="text-trash-bytes" className="text-sm font-bold text-amber-900 mt-0.5">{usage.state === 'unknown' ? 'Unknown' : formatBytes(usage.trashBytes)}</dd>
            </div>
            <div className="rounded-xl bg-slate-50 p-2.5">
              <dt className="text-[10px] font-bold uppercase text-slate-400">In-flight reserved</dt>
              <dd className="text-sm font-bold text-slate-900 mt-0.5">{usage.state === 'unknown' ? 'Unknown' : formatBytes(usage.reservedBytes)}</dd>
            </div>
            <div className="rounded-xl bg-slate-50 p-2.5">
              <dt className="text-[10px] font-bold uppercase text-slate-400">Provider-retained copies</dt>
              <dd className="text-xs font-semibold text-slate-600 mt-0.5">Not exposed by provider</dd>
            </div>
          </dl>
          <p className="text-[11px] text-slate-500">{usage.providerRetainedNote}</p>
        </section>
      </div>

      {/* Per-client breakdown */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2.5">
        <h3 className="cs-display text-lg">Per-client usage</h3>
        {usage.perClient?.length === 0 ? (
          <p className="text-xs text-slate-400">No manageable clients.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs" data-testid="table-storage-per-client">
              <thead>
                <tr className="text-left text-[10px] uppercase tracking-wider text-slate-400 border-b border-slate-200">
                  <th className="py-2 pr-3">Client</th>
                  <th className="py-2 px-3">Live PDFs</th>
                  <th className="py-2 px-3">Trash PDFs</th>
                  <th className="py-2 pl-3">Total</th>
                </tr>
              </thead>
              <tbody>
                {usage.perClient.map(row => (
                  <tr key={row.clientId} className="border-b border-slate-100 last:border-0">
                    <td className="py-2 pr-3 font-semibold text-slate-900">{row.clientName}</td>
                    <td className="py-2 px-3">{formatBytes(row.liveBytes)} ({row.fileCount})</td>
                    <td className="py-2 px-3">{formatBytes(row.trashBytes)} ({row.trashCount})</td>
                    <td className="py-2 pl-3 font-semibold">{formatBytes(row.liveBytes + row.trashBytes)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* All Uploads by Client — Collapsible Repository Buckets with Expiry Dates */}
      <section data-testid="section-storage-uploads-by-client" className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="cs-display text-xl flex items-center gap-2">
              <FolderOpen size={16} className="text-indigo-600" />
              All uploads by client
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Every uploaded file across Creative Studio and preserved assets from deleted tracks, grouped by client with expiry dates.
            </p>
          </div>
          <span className="text-xs font-bold text-slate-600">
            {uploadsByClient.reduce((sum, b) => sum + b.fileCount, 0)} total upload{uploadsByClient.reduce((sum, b) => sum + b.fileCount, 0) === 1 ? '' : 's'}
          </span>
        </div>

        {uploadsByClient.length === 0 ? (
          <p className="text-xs text-slate-400">No manageable clients.</p>
        ) : (
          <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 overflow-hidden">
            {uploadsByClient.map(bucket => {
              const isOpen = !!expandedClients[bucket.clientId];
              return (
                <div key={bucket.clientId} data-testid={`bucket-storage-client-${bucket.clientId}`} className="bg-white">
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    data-testid={`button-toggle-client-uploads-${bucket.clientId}`}
                    onClick={() => toggleClientBucket(bucket.clientId)}
                    className="w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50 transition-colors"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {isOpen ? <ChevronDown size={15} className="text-slate-500 shrink-0" /> : <ChevronRight size={15} className="text-slate-500 shrink-0" />}
                      <span className="text-sm font-bold text-slate-900 truncate">{bucket.clientName}</span>
                      <span className="px-2 py-0.5 rounded-full bg-slate-100 text-[10px] font-bold text-slate-600 shrink-0">
                        {bucket.fileCount} file{bucket.fileCount === 1 ? '' : 's'}
                      </span>
                    </div>
                    <span className="text-xs font-semibold text-slate-600 shrink-0 tabular-nums">
                      {formatBytes(bucket.totalBytes)}
                    </span>
                  </button>

                  {isOpen && (
                    <div className="border-t border-slate-100 bg-slate-50/50 px-3.5 py-2.5">
                      {bucket.uploads.length === 0 ? (
                        <p className="text-xs text-slate-400 py-2">No uploaded files for this client yet.</p>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-xs">
                            <thead>
                              <tr className="text-left text-[10px] uppercase tracking-wider text-slate-400 border-b border-slate-200">
                                <th className="py-1.5 pr-3">File</th>
                                <th className="py-1.5 px-2">Source / Track</th>
                                <th className="py-1.5 px-2">Size</th>
                                <th className="py-1.5 px-2">Uploaded</th>
                                <th className="py-1.5 px-2">Expiry date</th>
                                <th className="py-1.5 pl-2 text-right">Action</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {bucket.uploads.map(u => (
                                <tr key={u.id} className="bg-white hover:bg-slate-50">
                                  <td className="py-2 pr-3">
                                    <p className="font-semibold text-slate-900">{u.title}</p>
                                    {u.fileName && <p className="text-[11px] text-slate-400">{u.fileName}</p>}
                                  </td>
                                  <td className="py-2 px-2">
                                    <span className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                      u.sourceKind === 'Preserved from deleted track'
                                        ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                        : 'bg-slate-100 text-slate-700'
                                    }`}>
                                      {u.sourceKind}
                                    </span>
                                    {u.trackName && <p className="text-[11px] text-slate-500 mt-0.5">{u.trackName}</p>}
                                  </td>
                                  <td className="py-2 px-2 whitespace-nowrap font-semibold tabular-nums">{formatBytes(u.sizeBytes)}</td>
                                  <td className="py-2 px-2 whitespace-nowrap text-slate-500 tabular-nums">{u.uploadedAt ? fmtStamp(u.uploadedAt) : '—'}</td>
                                  <td className="py-2 px-2 whitespace-nowrap tabular-nums">
                                    {u.retained ? (
                                      <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                                        <Shield size={9} /> Retained
                                      </span>
                                    ) : u.expiresAt ? (
                                      <span className="font-semibold text-slate-700">{new Date(u.expiresAt).toISOString().slice(0, 10)}</span>
                                    ) : (
                                      <span className="text-slate-400">—</span>
                                    )}
                                  </td>
                                  <td className="py-2 pl-2 text-right">
                                    <button
                                      type="button"
                                      disabled={downloadingId === u.id}
                                      onClick={() => handleDownloadUpload(u)}
                                      className={`${btnGhost} !py-1 !px-2 text-[11px]`}
                                    >
                                      <Download size={11} /> {downloadingId === u.id ? '...' : 'Download'}
                                    </button>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Quota & Retention Policy Settings (Admin / Super Admin) */}
      {canManageGlobal && (
        <section className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
          <h3 className="cs-display text-xl">Quota &amp; retention policy</h3>
          <form onSubmit={handleSaveSettings} className="grid @3xl:grid-cols-4 gap-3">
            <Field label="App capacity cap (MB)" hint="Application-level limit only (1 MB – 51,200 MB).">
              <input data-testid="input-storage-cap-mb" type="number" min={1} max={51200} value={capMb} onChange={e => setCapMb(e.target.value)} className={inputCls} />
            </Field>
            <Field label="Target usage limit (%)" hint="Warns when usage exceeds this target (default 50%).">
              <input data-testid="input-storage-target-pct" type="number" min={10} max={79} value={targetPct} onChange={e => setTargetPct(e.target.value)} className={inputCls} />
            </Field>
            <Field label="Archived campaign expiry (months)" hint="Sets the expiry date for PDFs in archived campaigns.">
              <input data-testid="input-archive-review-months" type="number" min={1} max={120} value={archiveMonths} onChange={e => setArchiveMonths(e.target.value)} className={inputCls} />
            </Field>
            <Field label="Trash retention (days)" hint="Minimum 7 days. Shortening never purges existing trashed files immediately.">
              <input data-testid="input-trash-retention-days" type="number" min={7} max={365} value={trashDays} onChange={e => setTrashDays(e.target.value)} className={inputCls} />
            </Field>
            <div className="@3xl:col-span-4 space-y-2 rounded-xl bg-slate-50 border border-slate-200 p-3">
              <label className="flex items-center gap-2 text-xs font-bold text-slate-800">
                <input data-testid="checkbox-auto-expire" type="checkbox" checked={autoExpire} onChange={e => { setAutoExpire(e.target.checked); if (!e.target.checked) setConfirmAutoExpire(false); }} />
                Automatically delete archived-campaign PDFs after {archiveMonths} month{Number(archiveMonths) === 1 ? '' : 's'} unless authorized to keep (Retained)
              </label>
              <p className="text-[11px] text-slate-500">
                Every PDF in an archived campaign displays its expiry date in the Repository and Control Centre. Active campaigns, Unassigned files, and files marked Retained are never auto-deleted, and an in-app warning appears at least 7 days before deletion.
              </p>
              {autoExpire && !settings.autoExpireArchivedEnabled && (
                <label className="flex items-start gap-2 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2">
                  <input data-testid="checkbox-confirm-auto-expire" type="checkbox" checked={confirmAutoExpire} onChange={e => setConfirmAutoExpire(e.target.checked)} className="mt-0.5" />
                  <span>I confirm enabling automatic deletion of unretained archived-campaign PDFs once their expiry date passes (with a 7-day advance warning).</span>
                </label>
              )}
            </div>
            <div className="@3xl:col-span-4 space-y-2 rounded-xl bg-slate-50 border border-slate-200 p-3">
              <label className="flex items-center gap-2 text-xs font-bold text-slate-800">
                <input data-testid="checkbox-auto-purge" type="checkbox" checked={autoPurge} onChange={e => { setAutoPurge(e.target.checked); if (!e.target.checked) setConfirmAutoPurge(false); }} />
                Enable automatic permanent deletion of trashed PDFs after {trashDays} days
              </label>
              <p className="text-[11px] text-slate-500">
                Disabled by default. Files with a retention hold or active files are never auto-deleted. An in-app warning is shown at least 7 days before any policy-driven deletion.
              </p>
              {autoPurge && !settings.autoPurgeEnabled && (
                <label className="flex items-start gap-2 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2">
                  <input data-testid="checkbox-confirm-auto-purge" type="checkbox" checked={confirmAutoPurge} onChange={e => setConfirmAutoPurge(e.target.checked)} className="mt-0.5" />
                  <span>I confirm enabling automatic permanent deletion of unretained trashed PDFs after the retention period.</span>
                </label>
              )}
            </div>
            <div className="@3xl:col-span-4 flex items-center gap-3">
              <button
                type="submit"
                data-testid="button-save-storage-settings"
                disabled={
                  savingSettings ||
                  (autoPurge && !settings.autoPurgeEnabled && !confirmAutoPurge) ||
                  (autoExpire && !settings.autoExpireArchivedEnabled && !confirmAutoExpire)
                }
                className={btnPrimary}
              >
                <Save size={12} /> {savingSettings ? 'Saving...' : 'Save storage policy'}
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Review queues & Recoverable Trash */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex p-1 rounded-xl bg-slate-100">
            {[
              ['largest', `Largest files (${largestFiles.length})`],
              ['archived', `Archived campaigns (${archivedCampaignReview.length})`],
              ['trash', `Recoverable trash (${trashFiles.length})`],
            ].map(([id, label]) => (
              <button
                key={id}
                type="button"
                data-testid={`tab-storage-${id}`}
                onClick={() => { setTab(id); setSelected({}); }}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${tab === id ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-600'}`}
              >
                {label}
              </button>
            ))}
          </div>

          {selectedItems.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5" data-testid="bar-storage-bulk-actions">
              <span className="text-xs font-semibold text-slate-600 mr-1">{selectedItems.length} selected</span>
              {tab !== 'trash' ? (
                <>
                  <button type="button" data-testid="button-bulk-retain" disabled={actionBusy} onClick={() => runCleanup('retain', selectedItems, true)} className={btnGhost}>
                    <Shield size={12} /> Authorize keep
                  </button>
                  <button type="button" data-testid="button-bulk-unretain" disabled={actionBusy} onClick={() => runCleanup('unretain', selectedItems, true)} className={btnGhost}>
                    <ShieldOff size={12} /> Remove keep
                  </button>
                  <button type="button" data-testid="button-bulk-trash" disabled={actionBusy} onClick={() => setConfirmAction({ action: 'trash', items: selectedItems })} className={btnAccent}>
                    <Trash2 size={12} /> Move to trash
                  </button>
                </>
              ) : (
                <>
                  <button type="button" data-testid="button-bulk-restore" disabled={actionBusy} onClick={() => runCleanup('restore', selectedItems, true)} className={btnPrimary}>
                    <RotateCcw size={12} /> Restore
                  </button>
                  <button type="button" data-testid="button-bulk-purge" disabled={actionBusy} onClick={() => setConfirmAction({ action: 'purge', items: selectedItems })} className={btnAccent}>
                    <Trash2 size={12} /> Permanently purge
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        {activeRows.length === 0 ? (
          <EmptyState
            icon={tab === 'archived' ? <Archive size={18} /> : <HardDrive size={18} />}
            title={tab === 'trash' ? 'Trash is empty' : tab === 'archived' ? 'No archived-campaign files past review period' : 'No PDF files stored yet'}
            body={tab === 'archived' ? `Files in campaigns archived more than ${settings.archiveReviewMonths} month(s) ago will appear here for manual review. Archiving never deletes files automatically.` : 'Uploaded repository PDFs will appear here.'}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs" data-testid={`table-storage-${tab}`}>
              <thead>
                <tr className="text-left text-[10px] uppercase tracking-wider text-slate-400 border-b border-slate-200">
                  <th className="py-2 pr-2 w-6"></th>
                  <th className="py-2 px-2">File</th>
                  <th className="py-2 px-2">Client / Campaign</th>
                  <th className="py-2 px-2">Size</th>
                  <th className="py-2 pl-2">{tab === 'trash' ? 'Scheduled deletion' : tab === 'archived' ? 'Expiry date' : 'Status'}</th>
                </tr>
              </thead>
              <tbody>
                {activeRows.map(f => (
                  <tr key={f.id} className="border-b border-slate-100 last:border-0">
                    <td className="py-2 pr-2">
                      <input
                        type="checkbox"
                        data-testid={`checkbox-storage-item-${f.id}`}
                        checked={!!selected[f.id]}
                        onChange={() => toggleItem(f)}
                        aria-label={`Select ${f.title}`}
                      />
                    </td>
                    <td className="py-2 px-2">
                      <p className="font-semibold text-slate-900">{f.title}</p>
                      <p className="text-[11px] text-slate-400">{f.fileName}</p>
                    </td>
                    <td className="py-2 px-2">
                      <p className="font-medium text-slate-700">{f.clientName}</p>
                      <p className="text-[11px] text-slate-500">{f.campaignName ? `${f.campaignName}${f.campaignArchived ? ' (Archived)' : ''}` : 'Unassigned'}</p>
                    </td>
                    <td className="py-2 px-2 whitespace-nowrap font-semibold">{formatBytes(f.sizeBytes)}</td>
                    <td className="py-2 pl-2">
                      {f.retained && (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold mr-1">
                          <Shield size={9} /> Authorized keep
                        </span>
                      )}
                      {tab === 'trash' ? (
                        <span className="text-slate-600">
                          {f.retained ? 'Protected by hold' : f.scheduledPurgeAt ? new Date(f.scheduledPurgeAt).toISOString().slice(0, 10) : 'Manual purge only'}
                        </span>
                      ) : tab === 'archived' ? (
                        <span className={f.autoExpireActive ? 'text-amber-700 font-semibold' : 'text-slate-600'}>
                          {f.retained
                            ? 'Exempt from expiry'
                            : f.expiresAt
                              ? `${f.autoExpireActive ? 'Auto-deletes' : 'Review date'} ${new Date(f.expiresAt).toISOString().slice(0, 10)}`
                              : 'No expiry'}
                        </span>
                      ) : (
                        <span className="text-slate-500">Uploaded {fmtStamp(f.createdAt)}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {confirmAction && (
        <Sheet
          title={confirmAction.action === 'purge' ? 'Permanently purge selected PDFs?' : 'Move selected PDFs to recoverable trash?'}
          testid="dialog-storage-confirm"
          onClose={() => setConfirmAction(null)}
          footer={
            <>
              <button type="button" onClick={() => setConfirmAction(null)} className={btnGhost}>Cancel</button>
              <button
                type="button"
                data-testid="button-confirm-storage-action"
                disabled={actionBusy}
                onClick={() => runCleanup(confirmAction.action, confirmAction.items, true)}
                className={btnAccent}
              >
                {actionBusy ? 'Working...' : confirmAction.action === 'purge' ? 'Permanently delete' : 'Move to trash'}
              </button>
            </>
          }
        >
          <div className="space-y-2 text-sm text-slate-600">
            <p>
              {confirmAction.action === 'purge'
                ? `This permanently deletes ${confirmAction.items.length} trashed PDF(s) from private cloud storage. Retained files are skipped. Cloud soft-delete or backups may still retain bytes according to bucket policy.`
                : `This moves ${confirmAction.items.length} PDF(s) to recoverable trash. They can be restored until purged.`}
            </p>
            <ul className="text-xs text-slate-500 list-disc pl-4 max-h-36 overflow-y-auto">
              {confirmAction.items.map(i => <li key={i.id}>{i.title}</li>)}
            </ul>
          </div>
        </Sheet>
      )}
    </div>
  );
}
