// Shared Creative Studio explicit date/time attribution badges & chronological tracker table.
import React, { useMemo, useState } from 'react';
import { Clock, RefreshCw, Upload, CheckCircle2, Layers } from 'lucide-react';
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

/**
 * Scannable chronological tracker table for workflow-level and deliverable-level upload & approval history.
 */
export function TrackerTable({
  events = null,
  loading = false,
  error = '',
  onRetry = null,
  title = 'Upload & approval tracker',
  emptyText = 'No uploads or approval actions recorded yet.',
  tz,
  testid = 'table-studio-tracker',
}) {
  const [catFilter, setCatFilter] = useState('all'); // 'all' | 'upload' | 'approval'

  const filtered = useMemo(() => {
    const list = Array.isArray(events) ? events : [];
    const byCat = catFilter === 'all'
      ? list
      : list.filter(ev => ev.category === catFilter);
    return [...byCat].sort((a, b) => Number(b.at || 0) - Number(a.at || 0));
  }, [events, catFilter]);

  return (
    <section data-testid={testid} className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
      <div className="px-3.5 py-2.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Clock size={14} className="text-indigo-600 shrink-0" />
          <h4 className="text-xs font-black uppercase tracking-wider text-slate-800">{title}</h4>
          {Array.isArray(events) && (
            <span className="text-[11px] font-semibold text-slate-400">({filtered.length})</span>
          )}
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          <div className="flex p-0.5 rounded-lg bg-slate-100 text-[11px] font-bold">
            {[
              ['all', 'All'],
              ['upload', 'Uploads'],
              ['approval', 'Approvals'],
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
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
              aria-label="Refresh tracker"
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
        <p className="p-4 text-xs text-slate-400 text-center">{emptyText}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-black uppercase tracking-wider text-slate-500">
                <th className="px-3 py-2 whitespace-nowrap">Date &amp; time</th>
                <th className="px-3 py-2 whitespace-nowrap">Action</th>
                <th className="px-3 py-2">Item</th>
                <th className="px-3 py-2 whitespace-nowrap">By</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((ev, idx) => {
                const isApproval = ev.category === 'approval';
                const isUpload = ev.category === 'upload';
                return (
                  <tr key={ev.id || idx} data-testid={`tracker-row-${ev.id || idx}`} className="hover:bg-slate-50">
                    <td className="px-3 py-2 whitespace-nowrap font-semibold text-slate-700 tabular-nums">
                      {fmtDateTime(ev.at || ev.atIso, tz)}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-bold ${
                        isApproval
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : isUpload
                            ? 'bg-blue-50 text-blue-700 border-blue-200'
                            : 'bg-slate-100 text-slate-600 border-slate-200'
                      }`}>
                        {isApproval ? <CheckCircle2 size={10} /> : isUpload ? <Upload size={10} /> : <Layers size={10} />}
                        {formatTrackerAction(ev.action)}
                      </span>
                    </td>
                    <td className="px-3 py-2 min-w-[140px]">
                      <span className="font-semibold text-slate-900 break-words">{ev.targetLabel || ev.targetType}</span>
                      {ev.details?.feedback && (
                        <p className="text-[11px] text-slate-500 mt-0.5 line-clamp-2">{ev.details.feedback}</p>
                      )}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="font-semibold text-slate-800">{ev.actorName || 'User'}</span>
                        <ActorSideBadge side={ev.actorSide} />
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
