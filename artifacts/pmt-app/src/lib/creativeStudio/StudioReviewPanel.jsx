// Client-facing structured Creative Review & Approval panel (Phase 1).
// Supports 4 approval actions, dynamic collapsed-by-default checklist, guided follow-ups,
// priority tags, elements to retain, draft persistence, and consolidated pre-submit summary.
// Duplicated in pmt-mobile; keep in sync.
import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2, ChevronDown, ChevronRight, AlertTriangle, RotateCcw, Sparkles, X, ShieldCheck, MapPin, Clock, Layers,
} from 'lucide-react';
import {
  categoriesForDeliverable, ELEMENTS_TO_RETAIN, FEEDBACK_PRIORITIES, guidedFollowUpFor, REVIEW_ACTION_META,
} from './feedbackTaxonomy.js';
import { btnAccent, btnGhost, ErrorBanner, Field, inputCls } from './StudioUI.jsx';
import { fmtStamp, newKey } from './core.js';

const draftKey = (item, phase) => `flowpro_cs_review_draft_${item?.id || 'x'}_${item?.revision || 1}_${phase || 'p'}`;

function loadDraft(key) {
  try {
    const raw = sessionStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

function fmtTs(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export default function StudioReviewPanel({
  item,
  phase,
  busy,
  error,
  onSubmit,
  taxonomy = null,
  pendingAnnotation = null,
  onAnnotationConsumed = null,
  onDraftPinsChange = null,
  activeAssetId = null,
  activeSlideNumber = null,
  totalSlides = 1,
  onJumpToAnnotation = null,
}) {
  const storageKey = draftKey(item, phase);
  const saved = useMemo(() => loadDraft(storageKey), [storageKey]);

  const [action, setAction] = useState(() => saved?.action || null); // 'approved' | 'approved_with_minor_changes' | 'changes_requested' | 'rework_requested'
  const [requiresReReview, setRequiresReReview] = useState(() => saved?.requiresReReview ?? false);
  const [comment, setComment] = useState(() => saved?.comment || '');
  const [selectedItems, setSelectedItems] = useState(() => Array.isArray(saved?.selectedItems) ? saved.selectedItems : []);
  const [retain, setRetain] = useState(() => Array.isArray(saved?.retain) ? saved.retain : []);
  const [openCatId, setOpenCatId] = useState(null);
  const [retainOpen, setRetainOpen] = useState(false);
  const [localError, setLocalError] = useState('');
  const [submitKey] = useState(() => newKey());

  const categories = useMemo(() => categoriesForDeliverable(item, taxonomy), [item, taxonomy]);

  // Persist draft while navigating between assets.
  useEffect(() => {
    try {
      sessionStorage.setItem(storageKey, JSON.stringify({ action, requiresReReview, comment, selectedItems, retain }));
    } catch { /* ignore */ }
  }, [storageKey, action, requiresReReview, comment, selectedItems, retain]);

  // Sync live draft pins back to StudioCreativePreview overlay.
  useEffect(() => {
    if (!onDraftPinsChange) return;
    const pins = selectedItems
      .filter(i => i.pin)
      .map(i => ({
        optionId: i.optionId,
        assetId: i.assetId || null,
        slideNumber: i.slideNumber || null,
        xPct: i.pin.xPct,
        yPct: i.pin.yPct,
        number: i.pin.number,
        label: `${i.categoryLabel}: ${i.optionLabel}`,
        instructions: i.instructions,
      }));
    onDraftPinsChange(pins);
  }, [selectedItems, onDraftPinsChange]);

  // Accept incoming pin or video timestamp annotation from StudioCreativePreview.
  useEffect(() => {
    if (!pendingAnnotation) return;
    setLocalError('');
    setAction(prev => (prev && prev !== 'approved' ? prev : 'changes_requested'));
    setSelectedItems(prev => {
      const pinCount = prev.filter(x => x.pin).length;
      const uid = `ann_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      if (pendingAnnotation.kind === 'pin') {
        const number = pinCount + 1;
        return [
          ...prev,
          {
            categoryId: 'visual_design',
            categoryLabel: 'Visual Design & Layout',
            optionId: uid,
            optionLabel: `Visual annotation #${number}`,
            followUps: [],
            instructions: '',
            replacementCopy: '',
            priority: 'mandatory',
            assetId: pendingAnnotation.assetId || activeAssetId || null,
            slideNumber: pendingAnnotation.slideNumber || null,
            pin: { xPct: pendingAnnotation.xPct, yPct: pendingAnnotation.yPct, number },
            requiresInstructions: false,
            allowReplacementCopy: false,
            followUpKey: null,
          },
        ];
      }
      if (pendingAnnotation.kind === 'timestamp') {
        return [
          ...prev,
          {
            categoryId: 'video_pacing',
            categoryLabel: 'Editing, Pacing & Audio',
            optionId: uid,
            optionLabel: `Video feedback at ${fmtTs(pendingAnnotation.timestampSec)}`,
            followUps: [],
            instructions: '',
            replacementCopy: '',
            priority: 'mandatory',
            assetId: pendingAnnotation.assetId || activeAssetId || null,
            slideNumber: pendingAnnotation.slideNumber || null,
            timestampSec: pendingAnnotation.timestampSec,
            timestampEndSec: null,
            requiresInstructions: false,
            allowReplacementCopy: false,
            followUpKey: null,
          },
        ];
      }
      return prev;
    });
    onAnnotationConsumed?.();
  }, [pendingAnnotation, activeAssetId, onAnnotationConsumed]);

  const toggleOption = (cat, opt) => {
    setLocalError('');
    setSelectedItems(prev => {
      const exists = prev.some(x => x.optionId === opt.id);
      if (exists) return prev.filter(x => x.optionId !== opt.id);
      return [
        ...prev,
        {
          categoryId: cat.id,
          categoryLabel: cat.label,
          optionId: opt.id,
          optionLabel: opt.label,
          followUps: [],
          instructions: '',
          replacementCopy: '',
          priority: 'mandatory',
          assetId: activeAssetId || null,
          slideNumber: totalSlides > 1 && cat.id === 'carousel_flow' ? activeSlideNumber : null,
          requiresInstructions: Boolean(opt.requiresInstructions),
          allowReplacementCopy: Boolean(opt.allowReplacementCopy),
          followUpKey: opt.followUpKey || null,
        },
      ];
    });
  };

  const updateItem = (optionId, patch) => {
    setLocalError('');
    setSelectedItems(prev => prev.map(x => (x.optionId === optionId ? { ...x, ...patch } : x)));
  };

  const toggleFollowUp = (optionId, label) => {
    setSelectedItems(prev => prev.map(x => {
      if (x.optionId !== optionId) return x;
      const has = x.followUps.includes(label);
      return { ...x, followUps: has ? x.followUps.filter(f => f !== label) : [...x.followUps, label] };
    }));
  };

  const toggleRetain = (label) => {
    setRetain(prev => (prev.includes(label) ? prev.filter(r => r !== label) : [...prev, label]));
  };

  const handleSubmit = async (chosenAction) => {
    const finalAction = chosenAction || action;
    if (!finalAction) return;
    setLocalError('');

    if (finalAction === 'approved_with_minor_changes' && selectedItems.length === 0 && !comment.trim()) {
      setLocalError('Select at least one minor change or add a note.');
      return;
    }
    if (finalAction === 'changes_requested' && selectedItems.length === 0 && !comment.trim()) {
      setLocalError('Select at least one feedback item or describe the changes needed.');
      return;
    }
    if (finalAction === 'rework_requested' && !comment.trim() && !selectedItems.some(i => i.instructions.trim())) {
      setLocalError('Explain why the overall creative direction needs rework.');
      return;
    }
    for (const sel of selectedItems) {
      if (sel.requiresInstructions && !sel.instructions.trim() && !sel.replacementCopy.trim()) {
        setLocalError(`Please add brief instructions for "${sel.categoryLabel}: ${sel.optionLabel}".`);
        return;
      }
    }

    const ok = await onSubmit({
      decision: finalAction,
      idempotencyKey: submitKey,
      feedback: comment.trim(),
      structuredReview: {
        reviewAction: finalAction,
        requiresReReview: finalAction === 'approved_with_minor_changes' ? requiresReReview : finalAction !== 'approved',
        comment: comment.trim(),
        elementsToRetain: retain,
        items: selectedItems.map(i => ({
          categoryId: i.categoryId,
          categoryLabel: i.categoryLabel,
          optionId: i.optionId,
          optionLabel: i.optionLabel,
          followUps: i.followUps,
          instructions: i.instructions.trim(),
          replacementCopy: i.replacementCopy.trim(),
          priority: i.priority,
          ...(i.assetId ? { assetId: i.assetId } : {}),
          ...(i.slideNumber ? { slideNumber: i.slideNumber } : {}),
          ...(i.pin ? { pin: i.pin } : {}),
          ...(typeof i.timestampSec === 'number' ? { timestampSec: i.timestampSec } : {}),
          ...(typeof i.timestampEndSec === 'number' ? { timestampEndSec: i.timestampEndSec } : {}),
        })),
      },
    });
    if (ok) {
      try { sessionStorage.removeItem(storageKey); } catch { /* ignore */ }
    }
  };

  const needsChecklist = action === 'approved_with_minor_changes' || action === 'changes_requested' || action === 'rework_requested';
  const mandatoryList = selectedItems.filter(i => i.priority === 'mandatory');
  const suggestionList = selectedItems.filter(i => i.priority === 'suggestion');
  const questionList = selectedItems.filter(i => i.priority === 'question');

  return (
    <div data-testid="panel-portal-decision" className="rounded-2xl bg-white border border-slate-200 text-slate-800 p-4 space-y-3.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="cs-display text-xl">{phase === 'reference' ? 'Reference approval' : 'Final post approval'}</p>
          <p className="text-xs text-slate-500">
            Requested {fmtStamp(item.approvals?.[phase]?.requestedAt)}. Your decision applies to revision {item.revision}.
          </p>
        </div>
        {selectedItems.length > 0 && (
          <span data-testid="badge-selected-feedback-count" className="px-2.5 py-1 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 text-[11px] font-bold">
            {selectedItems.length} feedback item{selectedItems.length === 1 ? '' : 's'} selected
          </span>
        )}
      </div>

      {/* 4 Primary Approval Actions */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2" role="group" aria-label="Review decision actions">
        <button
          type="button"
          data-testid="button-portal-approve"
          disabled={busy}
          onClick={() => { setAction('approved'); setLocalError(''); }}
          className={`flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-bold border transition-colors ${
            action === 'approved'
              ? 'bg-emerald-600 text-white border-emerald-600'
              : 'bg-emerald-600 text-white border-emerald-600 hover:bg-emerald-700'
          }`}
        >
          <CheckCircle2 size={14} /> Approve Creative
        </button>

        <button
          type="button"
          data-testid="button-portal-approve-minor"
          disabled={busy}
          onClick={() => { setAction('approved_with_minor_changes'); setLocalError(''); }}
          className={`flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-bold border transition-colors ${
            action === 'approved_with_minor_changes'
              ? 'bg-indigo-600 text-white border-indigo-600'
              : 'bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100'
          }`}
        >
          <Sparkles size={13} /> Approve with Minor Changes
        </button>

        <button
          type="button"
          data-testid="button-portal-request-changes"
          disabled={busy}
          onClick={() => { setAction('changes_requested'); setLocalError(''); }}
          className={`flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-bold border transition-colors ${
            action === 'changes_requested'
              ? 'bg-amber-600 text-white border-amber-600'
              : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
          }`}
        >
          <AlertTriangle size={13} /> Request Changes
        </button>

        <button
          type="button"
          data-testid="button-portal-request-rework"
          disabled={busy}
          onClick={() => { setAction('rework_requested'); setLocalError(''); }}
          className={`flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-bold border transition-colors ${
            action === 'rework_requested'
              ? 'bg-red-600 text-white border-red-600'
              : 'bg-red-50 text-red-700 border-red-200 hover:bg-red-100'
          }`}
        >
          <RotateCcw size={13} /> Request Creative Rework
        </button>
      </div>

      {/* Fast-path Approve Creative (under 15 seconds, no checklist required) */}
      {action === 'approved' && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 space-y-2.5">
          <p className="text-xs font-bold text-emerald-800">Ready to approve revision {item.revision} with no changes required.</p>
          <Field label={<span className="text-slate-600">Optional approval comment</span>}>
            <textarea
              data-testid="input-portal-feedback"
              rows={2}
              value={comment}
              onChange={e => setComment(e.target.value)}
              placeholder="Optional note for the creative team..."
              className={inputCls}
            />
          </Field>
          {(localError || error) && <ErrorBanner message={localError || error} />}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              data-testid="button-portal-confirm-approve"
              disabled={busy}
              onClick={() => handleSubmit('approved')}
              className={`${btnAccent} !bg-emerald-600 hover:!bg-emerald-700`}
            >
              <CheckCircle2 size={13} /> {busy ? 'Submitting...' : 'Confirm Approval'}
            </button>
            <button type="button" onClick={() => setAction(null)} className={btnGhost}>Cancel</button>
          </div>
        </div>
      )}

      {/* Structured Feedback Flow */}
      {needsChecklist && (
        <div data-testid="panel-structured-feedback" className="space-y-3 pt-1 border-t border-slate-100">
          {action === 'approved_with_minor_changes' && (
            <div className="rounded-xl border border-blue-200 bg-blue-50 p-3 space-y-1.5">
              <p className="text-xs font-bold text-blue-900">After these minor changes are implemented:</p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  data-testid="button-minor-proceed"
                  onClick={() => setRequiresReReview(false)}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border ${!requiresReReview ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-700 border-slate-200'}`}
                >
                  Agency can proceed / publish
                </button>
                <button
                  type="button"
                  data-testid="button-minor-rereview"
                  onClick={() => setRequiresReReview(true)}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border ${requiresReReview ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-700 border-slate-200'}`}
                >
                  Send revised version for re-review
                </button>
              </div>
            </div>
          )}

          {/* Collapsible Categories */}
          <div>
            <p className="text-[10px] font-black uppercase tracking-[0.14em] text-slate-400 mb-1.5">
              Select feedback categories (collapsed by default)
            </p>
            <div className="space-y-1.5">
              {categories.map(cat => {
                const isOpen = openCatId === cat.id;
                const count = selectedItems.filter(i => i.categoryId === cat.id).length;
                return (
                  <div key={cat.id} className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                    <button
                      type="button"
                      data-testid={`button-feedback-cat-${cat.id}`}
                      onClick={() => setOpenCatId(isOpen ? null : cat.id)}
                      className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left hover:bg-slate-50"
                    >
                      <span className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                        {isOpen ? <ChevronDown size={13} className="text-slate-400" /> : <ChevronRight size={13} className="text-slate-400" />}
                        {cat.label}
                      </span>
                      {count > 0 && (
                        <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 text-[10px] font-bold">
                          {count} selected
                        </span>
                      )}
                    </button>
                    {isOpen && (
                      <div className="px-3 pb-3 pt-1 border-t border-slate-100 flex flex-wrap gap-1.5">
                        {cat.options.map(opt => {
                          const active = selectedItems.some(i => i.optionId === opt.id);
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              data-testid={`chip-feedback-opt-${opt.id}`}
                              onClick={() => toggleOption(cat, opt)}
                              className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors ${
                                active
                                  ? 'bg-indigo-600 text-white border-indigo-600'
                                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-indigo-300'
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Selected Items Details (priority, guided follow-ups, instructions, replacement copy) */}
          {selectedItems.length > 0 && (
            <div className="space-y-2">
              <p className="text-[10px] font-black uppercase tracking-[0.14em] text-slate-400">
                Selected feedback items ({selectedItems.length})
              </p>
              {selectedItems.map(sel => {
                const followUp = guidedFollowUpFor(sel);
                return (
                  <div key={sel.optionId} data-testid={`selected-feedback-${sel.optionId}`} className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{sel.categoryLabel}</p>
                        <p className="text-xs font-bold text-slate-900">{sel.optionLabel}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedItems(prev => prev.filter(x => x.optionId !== sel.optionId))}
                        className="p-1 rounded-lg hover:bg-slate-200 text-slate-500"
                        aria-label={`Remove ${sel.optionLabel}`}
                      >
                        <X size={13} />
                      </button>
                    </div>

                    {/* Priority Selector + Annotation & Carousel Scope badges */}
                    <div className="flex flex-wrap items-center gap-1">
                      {FEEDBACK_PRIORITIES.map(p => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => updateItem(sel.optionId, { priority: p.id })}
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                            sel.priority === p.id ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-600 border-slate-200'
                          }`}
                        >
                          {p.label}
                        </button>
                      ))}
                      {sel.pin && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold">
                          <MapPin size={9} /> Pin #{sel.pin.number} ({sel.pin.xPct}%, {sel.pin.yPct}%)
                        </span>
                      )}
                      {typeof sel.timestampSec === 'number' && (
                        <button
                          type="button"
                          onClick={() => onJumpToAnnotation?.({ assetId: sel.assetId, slideNumber: sel.slideNumber, timestampSec: sel.timestampSec })}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 text-[10px] font-bold hover:bg-blue-100"
                        >
                          <Clock size={9} /> @{fmtTs(sel.timestampSec)}
                        </button>
                      )}
                      {totalSlides > 1 && (
                        <button
                          type="button"
                          data-testid={`button-scope-slide-${sel.optionId}`}
                          onClick={() => updateItem(sel.optionId, { slideNumber: sel.slideNumber ? null : (activeSlideNumber || 1) })}
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                            sel.slideNumber ? 'bg-indigo-50 text-indigo-700 border-indigo-200' : 'bg-white text-slate-500 border-slate-200'
                          }`}
                        >
                          <Layers size={9} /> {sel.slideNumber ? `Card #${sel.slideNumber}` : 'Entire carousel'}
                        </button>
                      )}
                    </div>

                    {/* Conditional Guided Follow-up for Subjective Feedback */}
                    {followUp && (
                      <div className="rounded-lg bg-white border border-slate-200 p-2 space-y-1.5">
                        <p className="text-[11px] font-bold text-slate-700">{followUp.prompt}</p>
                        <div className="flex flex-wrap gap-1">
                          {followUp.options.map(fOpt => {
                            const picked = sel.followUps.includes(fOpt);
                            return (
                              <button
                                key={fOpt}
                                type="button"
                                onClick={() => toggleFollowUp(sel.optionId, fOpt)}
                                className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                                  picked ? 'bg-indigo-50 text-indigo-700 border-indigo-300' : 'bg-slate-50 text-slate-600 border-slate-200'
                                }`}
                              >
                                {fOpt}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {sel.allowReplacementCopy && (
                      <input
                        type="text"
                        value={sel.replacementCopy}
                        onChange={e => updateItem(sel.optionId, { replacementCopy: e.target.value })}
                        placeholder="Exact replacement copy / preferred CTA (optional)"
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 outline-none focus:border-indigo-500"
                      />
                    )}

                    <input
                      type="text"
                      value={sel.instructions}
                      onChange={e => updateItem(sel.optionId, { instructions: e.target.value })}
                      placeholder={sel.requiresInstructions ? 'Additional instructions (required)' : 'Additional instructions (optional)'}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 outline-none focus:border-indigo-500"
                    />
                  </div>
                );
              })}
            </div>
          )}

          {/* Optional Collapsed Elements to Retain */}
          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <button
              type="button"
              data-testid="button-toggle-retain"
              onClick={() => setRetainOpen(v => !v)}
              className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left hover:bg-slate-50"
            >
              <span className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
                <ShieldCheck size={13} className="text-emerald-600" />
                What should we retain in the next version? (optional)
              </span>
              {retain.length > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-bold">
                  {retain.length} kept
                </span>
              )}
            </button>
            {retainOpen && (
              <div className="px-3 pb-3 pt-1 border-t border-slate-100 flex flex-wrap gap-1.5">
                {ELEMENTS_TO_RETAIN.map(el => {
                  const kept = retain.includes(el);
                  return (
                    <button
                      key={el}
                      type="button"
                      onClick={() => toggleRetain(el)}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border ${
                        kept ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-slate-50 text-slate-700 border-slate-200'
                      }`}
                    >
                      {el}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* General Note / Rework Reason */}
          <Field label={
            <span className="text-slate-500">
              {action === 'rework_requested'
                ? 'Why does the overall creative direction need rework? (required)'
                : 'Overall note or references (optional)'}
            </span>
          }>
            <textarea
              data-testid="input-portal-feedback"
              rows={2}
              value={comment}
              onChange={e => { setComment(e.target.value); setLocalError(''); }}
              placeholder={action === 'rework_requested' ? 'Explain direction changes, references, or new brief guidance...' : 'Add any overall context or reference links...'}
              className={inputCls}
            />
          </Field>

          {/* Consolidated Review Summary */}
          {(selectedItems.length > 0 || retain.length > 0) && (
            <div data-testid="panel-review-summary" className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1.5 text-xs">
              <p className="font-bold text-slate-900">
                Review Summary — {REVIEW_ACTION_META[action]?.label}
              </p>
              {mandatoryList.length > 0 && (
                <div>
                  <p className="text-[10px] font-black uppercase tracking-wider text-red-700">Mandatory Changes ({mandatoryList.length})</p>
                  <ul className="list-disc pl-4 text-slate-700">
                    {mandatoryList.map(i => <li key={i.optionId}>{i.categoryLabel}: {i.optionLabel}</li>)}
                  </ul>
                </div>
              )}
              {suggestionList.length > 0 && (
                <div>
                  <p className="text-[10px] font-black uppercase tracking-wider text-blue-700">Suggestions ({suggestionList.length})</p>
                  <ul className="list-disc pl-4 text-slate-700">
                    {suggestionList.map(i => <li key={i.optionId}>{i.categoryLabel}: {i.optionLabel}</li>)}
                  </ul>
                </div>
              )}
              {questionList.length > 0 && (
                <div>
                  <p className="text-[10px] font-black uppercase tracking-wider text-slate-600">Questions ({questionList.length})</p>
                  <ul className="list-disc pl-4 text-slate-700">
                    {questionList.map(i => <li key={i.optionId}>{i.categoryLabel}: {i.optionLabel}</li>)}
                  </ul>
                </div>
              )}
              {retain.length > 0 && (
                <p className="text-emerald-700 font-semibold">Retain: {retain.join(', ')}</p>
              )}
            </div>
          )}

          {(localError || error) && <ErrorBanner message={localError || error} />}

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              data-testid="button-portal-submit-review"
              disabled={busy}
              onClick={() => handleSubmit(action)}
              className={btnAccent}
            >
              {busy ? 'Submitting...' : `Submit ${REVIEW_ACTION_META[action]?.shortLabel || 'Review'}`}
            </button>
            <button type="button" onClick={() => setAction(null)} className={btnGhost}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}
