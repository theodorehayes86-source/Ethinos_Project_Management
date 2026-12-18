// Shared Creative Studio explicit date/time attribution badges & chronological Change Log timeline.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Clock, RefreshCw, Upload, CheckCircle2, Layers, XCircle, Share2, Search, ExternalLink, Mail, Archive, ArchiveRestore,
} from 'lucide-react';
import { isHttps } from './core.js';
import { fmtDateTime, formatTrackerAction } from './workflows.js';
import { ErrorBanner, SkeletonList } from './StudioUI.jsx';

export function ActorSideBadge({ side, testid }) {
  const isClient = side === 'client';
  return (
    <span
      data-testid={testid}
      className={`inline-flex items-center px-1.5 py-0.5 rounded-full border text-[9px] font-black uppercase tracking-wider whitespace-nowrap ${
        isClient
          ? 'bg-amber-50 text-amber-800 border-amber-200'
          : 'bg-indigo-50 text-indigo-700 border-indigo-200'
      }`}
    >
      {isClient ? 'Client' : 'Agency'}
    </span>
  );
}

/**
 * Explicit inline formatted date & time stamp alongside actor name and Client/Agency badge.
 * Never hides timestamps in hover tooltips or relative-only text.
 */
export function StampMeta({ at, actorName, actorSide, prefix = '', tz, className = '' }) {
  const formatted = fmtDateTime(at, tz);
  if (!formatted && !actorName) return null;
  return (
    <span className={`inline-flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 ${className}`}>
      <Clock size={11} className="text-slate-400 shrink-0" />
      {prefix && <span className="font-semibold text-slate-600">{prefix}</span>}
      {formatted && <span className="font-semibold text-slate-700 tabular-nums">{formatted}</span>}
      {actorName && (
        <>
          <span className="text-slate-400">by</span>
          <span className="font-semibold text-slate-800">{actorName}</span>
        </>
      )}
      {actorSide && <ActorSideBadge side={actorSide} />}
    </span>
  );
}

/** Classify any tracker event into a clear Change Log bucket: approval | rejection | upload | share | other. */
export function classifyChangelogEvent(ev) {
  const action = String(ev?.action || '').toLowerCase();
  const cat = String(ev?.category || '').toLowerCase();
  if (action.includes('changes_requested') || action.includes('rework') || action.includes('reject')) {
    return 'rejection';
  }
  if (action.includes('shared') || action.includes('unshared') || cat === 'share') {
    return 'share';
  }
  if (cat === 'upload' || action.includes('upload') || action.includes('linked') || action.includes('imported')) {
    return 'upload';
  }
  if (cat === 'approval' || action.includes('approv') || action.includes('submitted')) {
    return 'approval';
  }
  return 'other';
}

const BUCKET_META = {
  approval: {
    pill: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    dot: 'bg-emerald-500',
    Icon: CheckCircle2,
  },
  rejection: {
    pill: 'bg-red-50 text-red-700 border-red-200',
    dot: 'bg-red-500',
    Icon: XCircle,
  },
  upload: {
    pill: 'bg-blue-50 text-blue-700 border-blue-200',
    dot: 'bg-blue-500',
    Icon: Upload,
  },
  share: {
    pill: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    dot: 'bg-indigo-500',
    Icon: Share2,
  },
  other: {
    pill: 'bg-slate-100 text-slate-600 border-slate-200',
    dot: 'bg-slate-400',
    Icon: Layers,
  },
};

/**
 * Chronological Change Log timeline for workflow-level, deliverable-level, and client-wide history.
 * Covers all approvals, rejections/changes requested, uploads, and client shares with explicit timestamps.
 */
export function TrackerTable({
  events = null,
  loading = false,
  error = '',
  onRetry = null,
  onToggleArchive = null,
  archivingId = '',
  canArchive = false,
  title = 'Change Log & Timeline',
  emptyText = 'No approvals, rejections, uploads, or client shares recorded yet.',
  tz,
  testid = 'table-studio-tracker',
}) {
  const [catFilter, setCatFilter] = useState('all'); // 'all' | 'approval' | 'rejection' | 'upload' | 'share'
  const [archiveTab, setArchiveTab] = useState('active'); // 'active' | 'archived'
  const [query, setQuery] = useState('');

  const { activeCount, archivedCount } = useMemo(() => {
    const list = Array.isArray(events) ? events : [];
    let active = 0;
    let archived = 0;
    for (const ev of list) {
      if (ev?.archived) archived += 1;
      else active += 1;
    }
    return { activeCount: active, archivedCount: archived };
  }, [events]);

  const filtered = useMemo(() => {
    const list = Array.isArray(events) ? events : [];
    const q = query.trim().toLowerCase();
    const matched = list.filter(ev => {
      if (canArchive || archivedCount > 0) {
        const isArch = Boolean(ev?.archived);
        if (archiveTab === 'active' && isArch) return false;
        if (archiveTab === 'archived' && !isArch) return false;
      }
      if (catFilter !== 'all') {
        const bucket = classifyChangelogEvent(ev);
        if (bucket !== catFilter) return false;
      }
      if (q) {
        const hay = [
          formatTrackerAction(ev.action),
          ev.targetLabel,
          ev.contextLabel,
          ev.actorName,
          ev.details?.feedback,
          ev.details?.note,
        ].filter(Boolean).join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return [...matched].sort((a, b) => Number(b.at || 0) - Number(a.at || 0));
  }, [events, catFilter, archiveTab, query, canArchive, archivedCount]);

  return (
    <section data-testid={testid} className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <Clock size={14} className="text-indigo-600 shrink-0" />
          <h4 className="text-xs font-black uppercase tracking-wider text-slate-800">{title}</h4>
          {Array.isArray(events) && (
            <span className="text-[11px] font-semibold text-slate-400">({filtered.length})</span>
          )}
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {(canArchive || archivedCount > 0) && (
            <div className="flex p-0.5 rounded-lg bg-slate-100 text-[11px] font-bold">
              <button
                type="button"
                data-testid="button-tracker-tab-active"
                onClick={() => setArchiveTab('active')}
                className={`px-2 py-0.5 rounded-md transition-colors ${archiveTab === 'active' ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}
              >
                Active ({activeCount})
              </button>
              <button
                type="button"
                data-testid="button-tracker-tab-archived"
                onClick={() => setArchiveTab('archived')}
                className={`px-2 py-0.5 rounded-md transition-colors ${archiveTab === 'archived' ? 'bg-white text-amber-700 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}
              >
                Archived ({archivedCount})
              </button>
            </div>
          )}
          <div className="relative">
            <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              data-testid="input-tracker-search"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Search log..."
              className="pl-7 pr-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-800 outline-none focus:border-indigo-400 w-36 sm:w-44"
            />
          </div>
          <div className="flex p-0.5 rounded-lg bg-slate-100 text-[11px] font-bold flex-wrap">
            {[
              ['all', 'All'],
              ['approval', 'Approvals'],
              ['rejection', 'Rejections'],
              ['upload', 'Uploads'],
              ['share', 'Client Shares'],
            ].map(([id, label]) => (
              <button
                key={id}
                type="button"
                data-testid={`button-tracker-filter-${id}`}
                onClick={() => setCatFilter(id)}
                className={`px-2 py-0.5 rounded-md transition-colors ${catFilter === id ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}
              >
                {label}
              </button>
            ))}
          </div>
          {canArchive && onToggleArchive && archiveTab === 'active' && filtered.length > 0 && (
            <button
              type="button"
              data-testid="button-archive-all-changelog"
              disabled={archivingId === '__bulk__'}
              onClick={() => onToggleArchive(filtered.map(ev => ev.id).filter(Boolean), true, '__bulk__')}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-[11px] font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <Archive size={11} /> {archivingId === '__bulk__' ? 'Archiving...' : 'Archive All'}
            </button>
          )}
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
              aria-label="Refresh change log"
            >
              <RefreshCw size={12} />
            </button>
          )}
        </div>
      </div>

      {error ? (
        <div className="p-3"><ErrorBanner message={error} onRetry={onRetry} /></div>
      ) : loading || events === null ? (
        <div className="p-3"><SkeletonList rows={3} /></div>
      ) : filtered.length === 0 ? (
        <p className="p-6 text-xs text-slate-400 text-center">
          {archiveTab === 'archived' ? 'No archived change log entries.' : emptyText}
        </p>
      ) : (
        <ol className="p-4 space-y-0">
          {filtered.map((ev, idx) => {
            const bucket = classifyChangelogEvent(ev);
            const meta = BUCKET_META[bucket] || BUCKET_META.other;
            const Icon = meta.Icon;
            const isLast = idx === filtered.length - 1;
            const noteText = ev.details?.feedback || ev.details?.note || '';
            const emailLink = ev.details?.emailLink && isHttps(ev.details.emailLink) ? ev.details.emailLink : null;
            const isArch = Boolean(ev.archived);
            return (
              <li
                key={ev.id || idx}
                data-testid={`tracker-row-${ev.id || idx}`}
                className="relative pl-6 pb-4 last:pb-0"
              >
                {!isLast && (
                  <span aria-hidden="true" className="absolute left-[7px] top-3 bottom-0 w-px bg-slate-200" />
                )}
                <span
                  aria-hidden="true"
                  className={`absolute left-0 top-1.5 w-3.5 h-3.5 rounded-full ring-2 ring-white ${meta.dot}`}
                />
                <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 hover:border-slate-300 transition-colors space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-bold ${meta.pill}`}>
                        <Icon size={10} />
                        {formatTrackerAction(ev.action)}
                      </span>
                      <span className="text-xs font-bold text-slate-900 break-words">
                        {ev.targetLabel || ev.targetType}
                      </span>
                      {ev.contextLabel && ev.contextLabel !== ev.targetLabel && (
                        <span className="text-[11px] font-semibold text-slate-500 truncate">
                          ({ev.contextLabel})
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-[11px] font-semibold text-slate-600 tabular-nums">
                        {fmtDateTime(ev.at || ev.atIso, tz)}
                      </span>
                      {canArchive && onToggleArchive && ev.id && (
                        <button
                          type="button"
                          data-testid={`button-archive-event-${ev.id}`}
                          disabled={archivingId === ev.id}
                          onClick={() => onToggleArchive([ev.id], !isArch, ev.id)}
                          title={isArch ? 'Restore to Active Change Log' : 'Archive entry'}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-slate-200 bg-slate-50 text-[10px] font-bold text-slate-600 hover:bg-slate-100 disabled:opacity-50"
                        >
                          {isArch ? <ArchiveRestore size={10} /> : <Archive size={10} />}
                          {archivingId === ev.id ? '...' : isArch ? 'Restore' : 'Archive'}
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                    <span>
                      by <strong className="text-slate-800">{ev.actorName || 'User'}</strong>
                    </span>
                    <ActorSideBadge side={ev.actorSide} />
                    {ev.phase && (
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-semibold capitalize">
                        {ev.phase}
                      </span>
                    )}
                    {emailLink && (
                      <a
                        href={emailLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-indigo-700 font-bold hover:underline"
                      >
                        <Mail size={11} /> Approval Email <ExternalLink size={10} />
                      </a>
                    )}
                  </div>

                  {noteText && (
                    <p className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 whitespace-pre-wrap">
                      {noteText}
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

/** Full client-wide Change Log timeline panel for the Client Page. */
export function ClientChangeLog({ api, clientId, clientName, tz, canArchive = false }) {
  const [events, setEvents] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [archivingId, setArchivingId] = useState('');

  const load = useCallback(async () => {
    if (!clientId) return;
    setLoading(true);
    setError('');
    try {
      const res = await api.clientChangelog(clientId);
      setEvents(Array.isArray(res?.events) ? res.events : []);
    } catch (e) {
      setError(e?.message || 'Could not load change log.');
    } finally {
      setLoading(false);
    }
  }, [api, clientId]);

  useEffect(() => { load(); }, [load]);

  const handleToggleArchive = useCallback(async (eventIds, archived, busyKey) => {
    if (!clientId || !eventIds?.length) return;
    setArchivingId(busyKey);
    setError('');
    try {
      await api.archiveChangelogEvents(clientId, eventIds, archived);
      const idSet = new Set(eventIds);
      setEvents(prev => (Array.isArray(prev) ? prev.map(ev => (idSet.has(ev.id) ? { ...ev, archived } : ev)) : prev));
    } catch (e) {
      setError(e?.message || 'Could not update archive status.');
    } finally {
      setArchivingId('');
    }
  }, [api, clientId]);

  return (
    <TrackerTable
      events={events}
      loading={loading}
      error={error}
      onRetry={load}
      canArchive={canArchive}
      onToggleArchive={handleToggleArchive}
      archivingId={archivingId}
      title={`${clientName || 'Client'} — Change Log & Timeline`}
      emptyText="No approvals, rejections, uploads, or client shares have been logged for this client yet."
      tz={tz}
      testid="section-client-changelog"
    />
  );
}
