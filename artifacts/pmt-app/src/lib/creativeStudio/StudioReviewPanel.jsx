// Client-facing structured Creative Review & Approval panel (Phase 1).
// Supports 4 approval actions, dynamic collapsed-by-default checklist, guided follow-ups,
// priority tags, elements to retain, draft persistence, and consolidated pre-submit summary.
// Duplicated in pmt-mobile; keep in sync.
import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2, ChevronDown, ChevronRight, AlertTriangle, RotateCcw, Sparkles, X, ShieldCheck, MapPin, Clock, Layers, Plus, ListChecks, Crosshair,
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
  isVideoAsset = false,
  onJumpToAnnotation = null,
  onRequestAssetLocation = null,
  targetingOptionId = null,
}) {
  const storageKey = draftKey(item, phase);
  const saved = useMemo(() => loadDraft(storageKey), [storageKey]);

  const [action, setAction] = useState(() => saved?.action || null); // 'approved' | 'approved_with_minor_changes' | 'changes_requested' | 'rework_requested'
  const [requiresReReview, setRequiresReReview] = useState(() => saved?.requiresReReview ?? false);
  const [comment, setComment] = useState(() => saved?.comment || '');
  const [selectedItems, setSelectedItems] = useState(() => Array.isArray(saved?.selectedItems) ? saved.selectedItems : []);
  const [retain, setRetain] = useState(() => Array.isArray(saved?.retain) ? saved.retain : []);
  const [listModeOpen, setListModeOpen] = useState(() => Array.isArray(saved?.selectedItems) && saved.selectedItems.length > 0);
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
  // If targetingOptionId is set (user clicked "Select on video/asset" on a list item),
  // attach the pin/timestamp directly to that item instead of creating a separate row.
  useEffect(() => {
    if (!pendingAnnotation) return;
    setLocalError('');
    setAction(prev => (prev && prev !== 'approved' ? prev : 'changes_requested'));
    setListModeOpen(true);
    setSelectedItems(prev => {
      const targetId = pendingAnnotation.targetOptionId || targetingOptionId || null;
      if (targetId && prev.some(x => x.optionId === targetId)) {
        const existingPinCount = prev.filter(x => x.pin && x.optionId !== targetId).length;
        return prev.map(x => {
          if (x.optionId !== targetId) return x;
          if (pendingAnnotation.kind === 'pin') {
            const number = x.pin?.number || existingPinCount + 1;
            return {
              ...x,
              assetId: pendingAnnotation.assetId || activeAssetId || x.assetId || null,
              slideNumber: pendingAnnotation.slideNumber || x.slideNumber || null,
              pin: { xPct: pendingAnnotation.xPct, yPct: pendingAnnotation.yPct, number },
            };
          }
          if (pendingAnnotation.kind === 'timestamp') {
            return {
              ...x,
              assetId: pendingAnnotation.assetId || activeAssetId || x.assetId || null,
              slideNumber: pendingAnnotation.slideNumber || x.slideNumber || null,
              timestampSec: pendingAnnotation.timestampSec,
            };
          }
          return x;
        });
      }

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
  }, [pendingAnnotation, activeAssetId, targetingOptionId, onAnnotationConsumed]);

  const addChangeListItem = () => {
    setLocalError('');
    setListModeOpen(true);
    const defaultCat = categories[0] || { id: 'visual_design', label: 'Visual Design & Layout', options: [] };
    const defaultOpt = defaultCat.options?.[0] || { id: 'custom', label: 'General change' };
    const uid = `chg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setSelectedItems(prev => [
      ...prev,
      {
        categoryId: defaultCat.id,
        categoryLabel: defaultCat.label,
        optionId: uid,
        presetOptionId: defaultOpt.id,
        optionLabel: defaultOpt.label,
        followUps: [],
        instructions: '',
        replacementCopy: '',
        priority: 'mandatory',
        assetId: activeAssetId || null,
        slideNumber: totalSlides > 1 ? activeSlideNumber : null,
        requiresInstructions: false,
        allowReplacementCopy: Boolean(defaultOpt.allowReplacementCopy),
        followUpKey: defaultOpt.followUpKey || null,
      },
    ]);
  };

  const changeItemCategory = (optionId, nextCatId) => {
    const cat = categories.find(c => c.id === nextCatId);
    if (!cat) return;
    const firstOpt = cat.options?.[0] || { id: 'custom', label: 'General change' };
    updateItem(optionId, {
      categoryId: cat.id,
      categoryLabel: cat.label,
      presetOptionId: firstOpt.id,
      optionLabel: firstOpt.label,
      followUps: [],
      allowReplacementCopy: Boolean(firstOpt.allowReplacementCopy),
      followUpKey: firstOpt.followUpKey || null,
    });
  };

  const changeItemOption = (optionId, catId, nextPresetId) => {
    const cat = categories.find(c => c.id === catId);
    if (!cat) return;
    if (nextPresetId === '__custom__') {
      updateItem(optionId, {
        presetOptionId: '__custom__',
        optionLabel: 'Custom change',
        followUps: [],
        allowReplacementCopy: false,
        followUpKey: null,
      });
      return;
    }
    const opt = cat.options?.find(o => o.id === nextPresetId);
    if (!opt) return;
    updateItem(optionId, {
      presetOptionId: opt.id,
      optionLabel: opt.label,
      followUps: [],
      allowReplacementCopy: Boolean(opt.allowReplacementCopy),
      followUpKey: opt.followUpKey || null,
    });
  };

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

          {/* 1. Chat Box First */}
          <Field label={
            <span className="text-slate-700 font-bold">
              {action === 'rework_requested'
                ? 'Tell the team why creative rework is needed (required)'
                : 'Describe the changes you want'}
            </span>
          }>
            <textarea
              data-testid="input-portal-feedback"
              rows={3}
              value={comment}
              onChange={e => { setComment(e.target.value); setLocalError(''); }}
              placeholder={action === 'rework_requested' ? 'Explain direction changes, references, or new brief guidance...' : 'Type your feedback or change notes here...'}
              className={inputCls}
            />
          </Field>

          {/* 2. Create List Option */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-extrabold text-slate-800 flex items-center gap-1.5">
                  <ListChecks size={14} className="text-indigo-600 shrink-0" />
                  Change List {selectedItems.length > 0 ? `(${selectedItems.length})` : '(optional)'}
                </p>
                <p className="text-[11px] text-slate-500">
                  Break feedback into numbered items, pick a feedback category, and pinpoint where on the video or asset.
                </p>
              </div>
              <button
                type="button"
                data-testid="button-create-change-list"
                onClick={addChangeListItem}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold transition-colors shrink-0"
              >
                <Plus size={13} /> {selectedItems.length === 0 ? 'Create list' : 'Add list item'}
              </button>
            </div>

            {/* Numbered Change List Items */}
            {(listModeOpen || selectedItems.length > 0) && selectedItems.length > 0 && (
              <div className="space-y-2.5" data-testid="list-change-items">
                {selectedItems.map((sel, idx) => {
                  const followUp = guidedFollowUpFor(sel);
                  const currentCat = categories.find(c => c.id === sel.categoryId) || categories[0];
                  const isTargeting = targetingOptionId === sel.optionId;
                  return (
                    <div
                      key={sel.optionId}
                      data-testid={`selected-feedback-${sel.optionId}`}
                      className={`rounded-xl border p-3 space-y-2.5 transition-colors ${
                        isTargeting ? 'border-indigo-500 bg-indigo-50/50 ring-1 ring-indigo-300' : 'border-slate-200 bg-white'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-slate-800">
                          <span className="h-5 w-5 rounded-md bg-indigo-100 text-indigo-700 flex items-center justify-center text-[10px] font-black">
                            {idx + 1}
                          </span>
                          Change #{idx + 1}
                        </span>
                        <button
                          type="button"
                          onClick={() => setSelectedItems(prev => prev.filter(x => x.optionId !== sel.optionId))}
                          className="p-1 rounded-lg hover:bg-slate-100 text-slate-500"
                          aria-label={`Remove change #${idx + 1}`}
                        >
                          <X size={13} />
                        </button>
                      </div>

                      {/* Feedback Category & Sub-Issue Selectors */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                            Feedback Category
                          </label>
                          <select
                            data-testid={`select-feedback-category-${sel.optionId}`}
                            value={sel.categoryId}
                            onChange={e => changeItemCategory(sel.optionId, e.target.value)}
                            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-800 outline-none focus:border-indigo-500"
                          >
                            {categories.map(cat => (
                              <option key={cat.id} value={cat.id}>{cat.label}</option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                            Feedback Item
                          </label>
                          <select
                            data-testid={`select-feedback-option-${sel.optionId}`}
                            value={sel.presetOptionId || (currentCat?.options?.some(o => o.label === sel.optionLabel) ? currentCat.options.find(o => o.label === sel.optionLabel).id : '__custom__')}
                            onChange={e => changeItemOption(sel.optionId, sel.categoryId, e.target.value)}
                            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-800 outline-none focus:border-indigo-500"
                          >
                            {(currentCat?.options || []).map(opt => (
                              <option key={opt.id} value={opt.id}>{opt.label}</option>
                            ))}
                            <option value="__custom__">Other / Custom change</option>
                          </select>
                        </div>
                      </div>

                      {/* Select where on the video / asset + Priority & Pin/Timestamp Badges */}
                      <div className="flex flex-wrap items-center gap-1.5">
                        {onRequestAssetLocation && (
                          <button
                            type="button"
                            data-testid={`button-select-on-asset-${sel.optionId}`}
                            onClick={() => onRequestAssetLocation(sel.optionId, idx + 1)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors ${
                              isTargeting
                                ? 'bg-indigo-600 text-white border-indigo-600'
                                : 'bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100'
                            }`}
                          >
                            <Crosshair size={11} />
                            {isTargeting
                              ? (isVideoAsset ? 'Capture timestamp on video above...' : 'Click on asset above to pin...')
                              : (sel.pin || typeof sel.timestampSec === 'number')
                                ? (isVideoAsset ? 'Re-select on video' : 'Re-select on asset')
                                : (isVideoAsset ? 'Select on video' : 'Select on video / asset')}
                          </button>
                        )}

                        {sel.pin && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold">
                            <MapPin size={9} /> Pin #{sel.pin.number} ({sel.pin.xPct}%, {sel.pin.yPct}%)
                          </span>
                        )}
                        {typeof sel.timestampSec === 'number' && (
                          <button
                            type="button"
                            onClick={() => onJumpToAnnotation?.({ assetId: sel.assetId, slideNumber: sel.slideNumber, timestampSec: sel.timestampSec })}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-bold hover:bg-indigo-100"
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

                        <div className="flex items-center gap-1 ml-auto">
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
                        </div>
                      </div>

                      {/* Conditional Guided Follow-up for Subjective Feedback */}
                      {followUp && (
                        <div className="rounded-lg bg-slate-50 border border-slate-200 p-2 space-y-1.5">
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
                                    picked ? 'bg-indigo-50 text-indigo-700 border-indigo-300' : 'bg-white text-slate-600 border-slate-200'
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
                        placeholder="Describe this specific change..."
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 outline-none focus:border-indigo-500"
                      />
                    </div>
                  );
                })}
              </div>
            )}
          </div>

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
