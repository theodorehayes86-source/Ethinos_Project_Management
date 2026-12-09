// Structured Creative Feedback history & agency resolution manager (Phase 1).
// Used by agency staff in StudioWorkspace (editable statuses/notes/assignee)
// and in read-only mode in PortalStudio so clients see prior feedback resolution.
// Duplicated in pmt-mobile; keep in sync.
import React, { useState } from 'react';
import { CheckCircle2, ShieldCheck, MapPin, Clock, Layers } from 'lucide-react';
import { FEEDBACK_PRIORITIES, RESOLUTION_STATUSES, REVIEW_ACTION_META } from './feedbackTaxonomy.js';
import { fmtStamp } from './core.js';
import { ErrorBanner } from './StudioUI.jsx';

function fmtSec(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export default function StudioFeedbackList({
  item,
  api,
  canEdit = false,
  owners = [],
  onChange,
  onReload,
  onJumpToAnnotation = null,
}) {
  const rounds = Array.isArray(item?.feedbackRounds) ? item.feedbackRounds : [];
  const [savingId, setSavingId] = useState('');
  const [notes, setNotes] = useState({});
  const [error, setError] = useState('');

  if (!rounds.length) return null;

  const saveUpdate = async (roundId, fbItem, patch) => {
    const nextStatus = patch.resolutionStatus ?? fbItem.resolutionStatus ?? 'open';
    const nextNote = patch.implementationNote !== undefined
      ? patch.implementationNote
      : (notes[fbItem.id] ?? fbItem.implementationNote ?? '');
    if (nextStatus === 'not_implemented' && !nextNote.trim()) {
      setError('Add a reason in the implementation note before marking as Not Implemented.');
      return;
    }
    setSavingId(fbItem.id);
    setError('');
    try {
      const res = await api.updateFeedbackItem(item.clientId, item.id, roundId, fbItem.id, {
        revision: item.revision,
        resolutionStatus: nextStatus,
        implementationNote: nextNote.trim(),
        ...(patch.assigneeUid !== undefined ? { assigneeUid: patch.assigneeUid || null } : {}),
      });
      onChange?.(res.deliverable);
    } catch (e) {
      setError(e.message || 'Could not update feedback item.');
      if (e.status === 409) onReload?.();
    } finally {
      setSavingId('');
    }
  };

  return (
    <div data-testid="panel-structured-feedback-history" className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[10px] font-black uppercase tracking-[0.14em] text-slate-400">
          Structured Client Reviews ({rounds.length})
        </p>
      </div>
      {error && <ErrorBanner message={error} />}
      {rounds.map(round => {
        const meta = REVIEW_ACTION_META[round.reviewAction] || REVIEW_ACTION_META.changes_requested;
        const roundItems = Array.isArray(round.items) ? round.items : [];
        return (
          <div key={round.id} data-testid={`feedback-round-${round.id}`} className="rounded-2xl border border-slate-200 bg-white p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold uppercase tracking-wide ${meta.tone}`}>
                  {meta.shortLabel}
                </span>
                <span className="text-[11px] font-bold text-slate-700 capitalize">{round.phase} · rev {round.revision}</span>
              </div>
              <span className="text-[10px] text-slate-400">
                {round.submittedByName || 'Client'} · {fmtStamp(round.submittedAt)}
              </span>
            </div>

            {round.comment && (
              <p className="text-xs text-slate-700 whitespace-pre-wrap rounded-xl bg-slate-50 border border-slate-200 px-2.5 py-2">
                {round.comment}
              </p>
            )}

            {round.elementsToRetain?.length > 0 && (
              <p className="text-[11px] text-emerald-700 flex items-center gap-1 flex-wrap">
                <ShieldCheck size={12} className="shrink-0" />
                <span className="font-bold">Retain:</span> {round.elementsToRetain.join(', ')}
              </p>
            )}

            {roundItems.length > 0 && (
              <ul className="space-y-2">
                {roundItems.map(fb => {
                  const prio = FEEDBACK_PRIORITIES.find(p => p.id === fb.priority) || FEEDBACK_PRIORITIES[0];
                  const statusMeta = RESOLUTION_STATUSES.find(s => s.id === fb.resolutionStatus) || RESOLUTION_STATUSES[0];
                  const draftNote = notes[fb.id] !== undefined ? notes[fb.id] : (fb.implementationNote || '');
                  const isSaving = savingId === fb.id;
                  return (
                    <li key={fb.id} data-testid={`feedback-item-${fb.id}`} className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className={`px-1.5 py-0.5 rounded border text-[9px] font-bold uppercase ${prio.tone}`}>{prio.shortLabel}</span>
                          <span className="text-[10px] font-bold uppercase text-slate-500">{fb.categoryLabel}</span>
                        </div>
                        <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${statusMeta.tone}`}>
                          {statusMeta.label}
                        </span>
                      </div>
                      <p className="text-xs font-bold text-slate-900">{fb.optionLabel}</p>
                      {(fb.slideNumber || fb.pin || typeof fb.timestampSec === 'number') && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {fb.slideNumber && (
                            <button
                              type="button"
                              onClick={() => onJumpToAnnotation?.({ assetId: fb.assetId, slideNumber: fb.slideNumber })}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-bold hover:bg-indigo-100"
                            >
                              <Layers size={10} /> Card #{fb.slideNumber}
                            </button>
                          )}
                          {fb.pin && (
                            <button
                              type="button"
                              onClick={() => onJumpToAnnotation?.({ assetId: fb.assetId, slideNumber: fb.slideNumber })}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold hover:bg-amber-100"
                            >
                              <MapPin size={10} /> Pin{fb.pin.number ? ` #${fb.pin.number}` : ''} ({fb.pin.xPct}%, {fb.pin.yPct}%)
                            </button>
                          )}
                          {typeof fb.timestampSec === 'number' && (
                            <button
                              type="button"
                              data-testid={`button-seek-ts-${fb.id}`}
                              onClick={() => onJumpToAnnotation?.({ assetId: fb.assetId, slideNumber: fb.slideNumber, timestampSec: fb.timestampSec })}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 text-[10px] font-bold hover:bg-blue-100"
                            >
                              <Clock size={10} /> @{fmtSec(fb.timestampSec)}{typeof fb.timestampEndSec === 'number' && fb.timestampEndSec > fb.timestampSec ? `–${fmtSec(fb.timestampEndSec)}` : ''}
                            </button>
                          )}
                        </div>
                      )}
                      {fb.followUps?.length > 0 && (
                        <p className="text-[11px] text-slate-600"><span className="font-semibold">Focus:</span> {fb.followUps.join(', ')}</p>
                      )}
                      {fb.instructions && (
                        <p className="text-[11px] text-slate-700 whitespace-pre-wrap">{fb.instructions}</p>
                      )}
                      {fb.replacementCopy && (
                        <p className="text-[11px] text-indigo-800 bg-indigo-50 rounded-lg px-2 py-1">
                          <span className="font-bold">Suggested copy:</span> {fb.replacementCopy}
                        </p>
                      )}
                      {!canEdit && fb.implementationNote && (
                        <p className="text-[11px] text-emerald-800 bg-emerald-50 rounded-lg px-2 py-1 flex items-center gap-1">
                          <CheckCircle2 size={11} className="shrink-0" />
                          <span><span className="font-bold">Agency note:</span> {fb.implementationNote}</span>
                        </p>
                      )}

                      {canEdit && (
                        <div className="pt-1.5 border-t border-slate-200 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <select
                              aria-label="Resolution status"
                              data-testid={`select-feedback-status-${fb.id}`}
                              disabled={isSaving}
                              value={fb.resolutionStatus || 'open'}
                              onChange={e => saveUpdate(round.id, fb, { resolutionStatus: e.target.value })}
                              className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-800"
                            >
                              {RESOLUTION_STATUSES.map(s => (
                                <option key={s.id} value={s.id}>{s.label}</option>
                              ))}
                            </select>
                            {owners.length > 0 && (
                              <select
                                aria-label="Assign feedback item"
                                disabled={isSaving}
                                value={fb.assigneeUid || ''}
                                onChange={e => saveUpdate(round.id, fb, { assigneeUid: e.target.value || null })}
                                className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-700"
                              >
                                <option value="">Unassigned</option>
                                {owners.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
                              </select>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={draftNote}
                              onChange={e => setNotes(prev => ({ ...prev, [fb.id]: e.target.value }))}
                              placeholder="Implementation note (required for Not Implemented)"
                              className="flex-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-800 outline-none focus:border-indigo-500"
                            />
                            <button
                              type="button"
                              disabled={isSaving}
                              onClick={() => saveUpdate(round.id, fb, { implementationNote: draftNote })}
                              className="px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-[11px] font-bold hover:bg-indigo-700 disabled:opacity-50"
                            >
                              {isSaving ? '...' : 'Save'}
                            </button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}
