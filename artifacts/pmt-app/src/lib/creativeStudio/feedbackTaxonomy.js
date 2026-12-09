// Data-driven Creative Studio structured feedback taxonomy (Phase 1).
// Adapts dynamically to deliverable format (Static, Video/Reel, Carousel, Story) and caption presence.
// Duplicated in pmt-mobile; keep in sync.

export const REVIEW_ACTION_META = {
  approved: {
    id: 'approved',
    label: 'Approve Creative',
    shortLabel: 'Approved',
    tone: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  approved_with_minor_changes: {
    id: 'approved_with_minor_changes',
    label: 'Approve with Minor Changes',
    shortLabel: 'Approved (minor changes)',
    tone: 'bg-blue-50 text-blue-700 border-blue-200',
  },
  changes_requested: {
    id: 'changes_requested',
    label: 'Request Changes',
    shortLabel: 'Changes Requested',
    tone: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  rework_requested: {
    id: 'rework_requested',
    label: 'Request Creative Rework',
    shortLabel: 'Rework Requested',
    tone: 'bg-red-50 text-red-700 border-red-200',
  },
};

export const FEEDBACK_PRIORITIES = [
  { id: 'mandatory', label: 'Mandatory Change', shortLabel: 'Mandatory', tone: 'bg-red-50 text-red-700 border-red-200' },
  { id: 'suggestion', label: 'Suggestion', shortLabel: 'Suggestion', tone: 'bg-blue-50 text-blue-700 border-blue-200' },
  { id: 'question', label: 'Question', shortLabel: 'Question', tone: 'bg-slate-100 text-slate-700 border-slate-200' },
];

export const RESOLUTION_STATUSES = [
  { id: 'open', label: 'Open', tone: 'bg-amber-50 text-amber-800 border-amber-200' },
  { id: 'in_progress', label: 'In Progress', tone: 'bg-blue-50 text-blue-700 border-blue-200' },
  { id: 'addressed', label: 'Addressed', tone: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  { id: 'clarification_required', label: 'Clarification Required', tone: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  { id: 'not_implemented', label: 'Not Implemented — Reason Required', tone: 'bg-slate-100 text-slate-700 border-slate-300' },
];

export const ELEMENTS_TO_RETAIN = [
  'Overall creative concept',
  'Layout',
  'Colour palette',
  'Typography',
  'Imagery',
  'Product representation',
  'Headline',
  'Supporting copy',
  'CTA',
  'Music or audio',
  'Video editing style',
];

const GUIDED_FOLLOW_UPS = {
  visual_premium: {
    prompt: 'Which elements should feel more premium?',
    options: ['Typography', 'Colour palette', 'Imagery', 'Layout', 'Messaging', 'Styling', 'Overall visual direction'],
  },
  concept_engaging: {
    prompt: 'Which elements need more engagement?',
    options: ['Headline', 'Visual impact', 'Human element', 'Product prominence', 'Opening hook', 'Messaging', 'Storytelling'],
  },
  visual_cluttered: {
    prompt: 'How should we make it cleaner?',
    options: ['Reduce copy', 'Remove visual elements', 'Increase whitespace', 'Simplify background', 'Simplify colour palette', 'Improve visual hierarchy'],
  },
  brand_guidelines: {
    prompt: 'Which brand areas need alignment?',
    options: ['Colours', 'Typography', 'Imagery', 'Tone of voice', 'Logo usage', 'Brand positioning'],
  },
  product_prominence: {
    prompt: 'How should we give the product more focus?',
    options: ['Increase product size', 'Reposition product', 'Replace product image', 'Remove competing visual elements', 'Improve product lighting', 'Highlight product benefits'],
  },
};

export const FEEDBACK_CATEGORIES = [
  {
    id: 'visual_design',
    label: 'Visual Design & Layout',
    formats: ['all'],
    options: [
      { id: 'visual_cluttered', label: 'Design is too cluttered', followUpKey: 'visual_cluttered' },
      { id: 'visual_minimal', label: 'Design is too minimal' },
      { id: 'visual_layout', label: 'Layout needs improvement' },
      { id: 'visual_palette', label: 'Change colour palette' },
      { id: 'visual_typography', label: 'Change typography' },
      { id: 'visual_font_up', label: 'Increase font size' },
      { id: 'visual_font_down', label: 'Reduce font size' },
      { id: 'visual_readability', label: 'Improve text readability' },
      { id: 'visual_hierarchy', label: 'Improve visual hierarchy' },
      { id: 'visual_whitespace', label: 'Increase whitespace' },
      { id: 'visual_reposition', label: 'Reposition design elements' },
      { id: 'visual_remove', label: 'Remove unnecessary elements' },
      { id: 'visual_premium', label: 'Make the design more premium', followUpKey: 'visual_premium' },
      { id: 'visual_contemporary', label: 'Make the design more contemporary' },
      { id: 'visual_other', label: 'Other', requiresInstructions: true },
    ],
  },
  {
    id: 'copy_messaging',
    label: 'Copy & Messaging',
    formats: ['all'],
    options: [
      { id: 'copy_headline', label: 'Change headline', allowReplacementCopy: true },
      { id: 'copy_supporting', label: 'Change supporting copy', allowReplacementCopy: true },
      { id: 'copy_too_long', label: 'Copy is too long' },
      { id: 'copy_too_short', label: 'Copy is too short' },
      { id: 'copy_unclear', label: 'Message is unclear' },
      { id: 'copy_compelling', label: 'Message is not compelling enough' },
      { id: 'copy_tone', label: 'Incorrect tone of voice' },
      { id: 'copy_spelling', label: 'Spelling or grammatical error', allowReplacementCopy: true },
      { id: 'copy_incorrect_info', label: 'Incorrect information', allowReplacementCopy: true },
      { id: 'copy_missing_point', label: 'Missing key communication point', allowReplacementCopy: true },
      { id: 'copy_language', label: 'Change language' },
      { id: 'copy_simplify', label: 'Simplify messaging' },
      { id: 'copy_other', label: 'Other', requiresInstructions: true, allowReplacementCopy: true },
    ],
  },
  {
    id: 'brand_alignment',
    label: 'Brand Alignment',
    formats: ['all'],
    options: [
      { id: 'brand_logo', label: 'Incorrect logo' },
      { id: 'brand_logo_size', label: 'Logo size needs adjustment' },
      { id: 'brand_logo_place', label: 'Logo placement needs adjustment' },
      { id: 'brand_colours', label: 'Incorrect brand colours' },
      { id: 'brand_typography', label: 'Incorrect brand typography' },
      { id: 'brand_guidelines', label: 'Does not follow brand guidelines', followUpKey: 'brand_guidelines' },
      { id: 'brand_positioning', label: 'Does not reflect brand positioning' },
      { id: 'brand_tone', label: 'Incorrect brand tone' },
      { id: 'brand_inconsistent', label: 'Inconsistent with previous brand communication' },
      { id: 'brand_other', label: 'Other', requiresInstructions: true },
    ],
  },
  {
    id: 'product_service',
    label: 'Product & Service Representation',
    formats: ['all'],
    options: [
      { id: 'product_wrong', label: 'Incorrect product or service' },
      { id: 'product_image', label: 'Incorrect product image' },
      { id: 'product_prominence', label: 'Product is not prominent enough', followUpKey: 'product_prominence' },
      { id: 'product_size', label: 'Increase product size' },
      { id: 'product_position', label: 'Change product positioning' },
      { id: 'product_angle', label: 'Change product angle' },
      { id: 'product_variant', label: 'Incorrect product colour or variant' },
      { id: 'product_pricing', label: 'Incorrect pricing', allowReplacementCopy: true },
      { id: 'product_offer', label: 'Incorrect offer', allowReplacementCopy: true },
      { id: 'product_benefits', label: 'Product benefits are not communicated clearly' },
      { id: 'product_missing_info', label: 'Missing product information' },
      { id: 'product_other', label: 'Other', requiresInstructions: true },
    ],
  },
  {
    id: 'imagery_talent',
    label: 'Imagery & Talent',
    formats: ['all'],
    options: [
      { id: 'img_primary', label: 'Change primary image' },
      { id: 'img_bg', label: 'Change background image' },
      { id: 'img_talent', label: 'Change model or talent' },
      { id: 'img_expression', label: 'Change facial expression' },
      { id: 'img_styling', label: 'Change styling' },
      { id: 'img_setting', label: 'Change environment or setting' },
      { id: 'img_quality', label: 'Image quality needs improvement' },
      { id: 'img_relevant', label: 'Imagery is not relevant' },
      { id: 'img_brand', label: 'Imagery does not reflect the brand' },
      { id: 'img_audience', label: 'Imagery does not reflect the target audience' },
      { id: 'img_artificial', label: 'Image looks artificial' },
      { id: 'img_other', label: 'Other', requiresInstructions: true },
    ],
  },
  {
    id: 'cta',
    label: 'Call to Action',
    formats: ['all'],
    options: [
      { id: 'cta_missing', label: 'CTA is missing', allowReplacementCopy: true },
      { id: 'cta_incorrect', label: 'CTA is incorrect', allowReplacementCopy: true },
      { id: 'cta_unclear', label: 'CTA is unclear', allowReplacementCopy: true },
      { id: 'cta_prominence', label: 'CTA is not prominent enough' },
      { id: 'cta_wording', label: 'Change CTA wording', allowReplacementCopy: true },
      { id: 'cta_position', label: 'Change CTA positioning' },
      { id: 'cta_objective', label: 'CTA does not align with the campaign objective' },
      { id: 'cta_other', label: 'Other', requiresInstructions: true, allowReplacementCopy: true },
    ],
  },
  {
    id: 'concept_direction',
    label: 'Creative Concept & Direction',
    formats: ['all'],
    options: [
      { id: 'concept_brief', label: 'Creative does not align with the brief' },
      { id: 'concept_unclear', label: 'Creative concept is unclear' },
      { id: 'concept_engaging', label: 'Creative is not engaging enough', followUpKey: 'concept_engaging' },
      { id: 'concept_diff', label: 'Creative lacks differentiation' },
      { id: 'concept_generic', label: 'Creative is too generic' },
      { id: 'concept_audience', label: 'Creative direction is not suitable for the target audience' },
      { id: 'concept_objective', label: 'Creative does not communicate the campaign objective' },
      { id: 'concept_change_all', label: 'Overall creative direction needs to change', requiresInstructions: true },
      { id: 'concept_other', label: 'Other', requiresInstructions: true },
    ],
  },
  {
    id: 'platform_format',
    label: 'Platform & Format Suitability',
    formats: ['all'],
    options: [
      { id: 'plat_aspect', label: 'Incorrect aspect ratio' },
      { id: 'plat_crop', label: 'Creative is incorrectly cropped' },
      { id: 'plat_safe_zone', label: 'Important elements are outside safe zones' },
      { id: 'plat_mobile_text', label: 'Text is difficult to read on mobile' },
      { id: 'plat_unsuitable', label: 'Creative is unsuitable for the intended platform' },
      { id: 'plat_ui_obscured', label: 'Important elements are obscured by platform interface' },
      { id: 'plat_diff_format', label: 'Creative requires a different format' },
      { id: 'plat_other', label: 'Other', requiresInstructions: true },
    ],
  },
  {
    id: 'compliance',
    label: 'Compliance & Accuracy',
    formats: ['all'],
    options: [
      { id: 'comp_missing_disclaimer', label: 'Missing disclaimer' },
      { id: 'comp_wrong_disclaimer', label: 'Incorrect disclaimer', allowReplacementCopy: true },
      { id: 'comp_factual', label: 'Incorrect factual information', allowReplacementCopy: true },
      { id: 'comp_product_claim', label: 'Incorrect product claim' },
      { id: 'comp_unapproved_claim', label: 'Unapproved marketing claim' },
      { id: 'comp_offer_terms', label: 'Incorrect offer terms' },
      { id: 'comp_regulatory', label: 'Regulatory concern' },
      { id: 'comp_legal', label: 'Legal concern' },
      { id: 'comp_copyright', label: 'Copyright or usage rights concern' },
      { id: 'comp_mandatory', label: 'Missing mandatory communication' },
      { id: 'comp_other', label: 'Other', requiresInstructions: true },
    ],
  },
  {
    id: 'social_caption',
    label: 'Social Media Caption',
    formats: ['caption'],
    options: [
      { id: 'cap_rewrite', label: 'Rewrite caption', allowReplacementCopy: true },
      { id: 'cap_too_long', label: 'Caption is too long' },
      { id: 'cap_too_short', label: 'Caption is too short' },
      { id: 'cap_tone', label: 'Incorrect tone of voice' },
      { id: 'cap_info', label: 'Incorrect information', allowReplacementCopy: true },
      { id: 'cap_hashtags', label: 'Change hashtags', allowReplacementCopy: true },
      { id: 'cap_mentions', label: 'Change mentions or tags', allowReplacementCopy: true },
      { id: 'cap_emojis', label: 'Change emojis' },
      { id: 'cap_cta', label: 'Change caption CTA', allowReplacementCopy: true },
      { id: 'cap_link', label: 'Incorrect link', allowReplacementCopy: true },
      { id: 'cap_other', label: 'Other', requiresInstructions: true, allowReplacementCopy: true },
    ],
  },
  {
    id: 'video_hook',
    label: 'Opening & Hook (Video / Reel)',
    formats: ['video'],
    options: [
      { id: 'vid_hook_engaging', label: 'Opening is not engaging' },
      { id: 'vid_hook_slow', label: 'Opening is too slow' },
      { id: 'vid_brand_late', label: 'Brand appears too late' },
      { id: 'vid_product_late', label: 'Product appears too late' },
      { id: 'vid_opening_unclear', label: 'Opening message is unclear' },
    ],
  },
  {
    id: 'video_pacing',
    label: 'Editing, Pacing & Audio',
    formats: ['video'],
    options: [
      { id: 'vid_too_long', label: 'Video is too long' },
      { id: 'vid_too_short', label: 'Video is too short' },
      { id: 'vid_fast', label: 'Pacing is too fast' },
      { id: 'vid_slow', label: 'Pacing is too slow' },
      { id: 'vid_transitions', label: 'Change transitions' },
      { id: 'vid_scene_remove', label: 'Remove or replace a scene' },
      { id: 'vid_music', label: 'Change background music' },
      { id: 'vid_audio_mix', label: 'Adjust music / voiceover volume' },
      { id: 'vid_subtitles', label: 'Add or correct subtitles' },
      { id: 'vid_end_frame', label: 'Update end frame / duration' },
    ],
  },
  {
    id: 'carousel_flow',
    label: 'Carousel Cards & Flow',
    formats: ['carousel'],
    options: [
      { id: 'car_opening', label: 'Change opening card' },
      { id: 'car_individual', label: 'Change individual card' },
      { id: 'car_sequence', label: 'Change card sequence' },
      { id: 'car_remove', label: 'Remove card' },
      { id: 'car_add', label: 'Add card' },
      { id: 'car_flow', label: 'Improve narrative flow' },
      { id: 'car_consistency', label: 'Improve design consistency' },
      { id: 'car_final', label: 'Change final card / CTA' },
    ],
  },
];

export function guidedFollowUpFor(option) {
  return option?.followUpKey ? GUIDED_FOLLOW_UPS[option.followUpKey] || null : null;
}

/** Merge global and per-client admin taxonomy overrides onto the built-in FEEDBACK_CATEGORIES. */
export function mergeTaxonomyCategories(globalOverrides = null, clientOverrides = null) {
  const disabled = new Set([
    ...(Array.isArray(globalOverrides?.disabledOptionIds) ? globalOverrides.disabledOptionIds : []),
    ...(Array.isArray(clientOverrides?.disabledOptionIds) ? clientOverrides.disabledOptionIds : []),
  ]);
  const merged = FEEDBACK_CATEGORIES.map(cat => {
    const extras = [
      ...(Array.isArray(globalOverrides?.customOptions?.[cat.id]) ? globalOverrides.customOptions[cat.id] : []),
      ...(Array.isArray(clientOverrides?.customOptions?.[cat.id]) ? clientOverrides.customOptions[cat.id] : []),
    ];
    const seen = new Set();
    const options = [...cat.options, ...extras].filter(opt => {
      if (!opt?.id || disabled.has(opt.id) || seen.has(opt.id)) return false;
      seen.add(opt.id);
      return true;
    });
    return { ...cat, options };
  }).filter(cat => cat.options.length > 0);

  const customCats = [
    ...(Array.isArray(globalOverrides?.customCategories) ? globalOverrides.customCategories : []),
    ...(Array.isArray(clientOverrides?.customCategories) ? clientOverrides.customCategories : []),
  ];
  const seenCatIds = new Set(merged.map(c => c.id));
  for (const cat of customCats) {
    if (!cat?.id || seenCatIds.has(cat.id) || !Array.isArray(cat.options) || !cat.options.length) continue;
    const opts = cat.options.filter(o => o?.id && !disabled.has(o.id));
    if (!opts.length) continue;
    seenCatIds.add(cat.id);
    merged.push({
      id: cat.id,
      label: cat.label || cat.id,
      formats: Array.isArray(cat.formats) && cat.formats.length ? cat.formats : ['all'],
      options: opts,
      isCustom: true,
    });
  }
  return merged;
}

/** Return dynamically ordered & filtered feedback categories for a deliverable format. */
export function categoriesForDeliverable(item, taxonomyOverrides = null) {
  const baseCategories = taxonomyOverrides
    ? mergeTaxonomyCategories(taxonomyOverrides.global || taxonomyOverrides, taxonomyOverrides.client || null)
    : FEEDBACK_CATEGORIES;
  const type = String(item?.type || '').toLowerCase();
  const isVideo = type === 'video' || type === 'reel' || (item?.assets || []).some(a => a.mediaKind === 'video');
  const isCarousel = type === 'carousel' || (item?.assets || []).filter(a => a.kind === 'slide').length > 1;
  const isStory = type === 'story';
  const hasCaption = Boolean(String(item?.caption || '').trim());

  const list = baseCategories.filter(cat => {
    const fmts = Array.isArray(cat.formats) ? cat.formats : ['all'];
    if (fmts.includes('all')) return true;
    if (fmts.includes('caption') && hasCaption) return true;
    if (fmts.includes('video') && isVideo) return true;
    if (fmts.includes('carousel') && isCarousel) return true;
    return false;
  });

  // Prioritise format-relevant categories at the top without hiding general categories.
  if (isStory) {
    const priority = ['platform_format', 'visual_design', 'copy_messaging', 'cta'];
    return [...list].sort((a, b) => {
      const ia = priority.indexOf(a.id), ib = priority.indexOf(b.id);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
  }
  if (isVideo) {
    const priority = ['video_hook', 'video_pacing', 'copy_messaging', 'cta', 'brand_alignment'];
    return [...list].sort((a, b) => {
      const ia = priority.indexOf(a.id), ib = priority.indexOf(b.id);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
  }
  if (isCarousel) {
    const priority = ['carousel_flow', 'visual_design', 'copy_messaging', 'cta'];
    return [...list].sort((a, b) => {
      const ia = priority.indexOf(a.id), ib = priority.indexOf(b.id);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
  }
  return list;
}

/** Compute Creative Review & Approval analytics across a list of deliverables. */
export function computeReviewAnalytics(items = []) {
  const active = (items || []).filter(i => i && !i.archived);
  const actionCounts = { approved: 0, approved_with_minor_changes: 0, changes_requested: 0, rework_requested: 0 };
  const resolutionCounts = { open: 0, in_progress: 0, addressed: 0, clarification_required: 0, not_implemented: 0 };
  const categoryMap = new Map();
  const optionMap = new Map();

  let totalRounds = 0;
  let totalFeedbackItems = 0;
  let reviewedDeliverables = 0;
  let firstPassApproved = 0;
  let approvedDeliverables = 0;
  let revisionSum = 0;
  let turnaroundHoursSum = 0;
  let turnaroundCount = 0;

  for (const item of active) {
    const rounds = Array.isArray(item.feedbackRounds) ? item.feedbackRounds : [];
    if (rounds.length > 0) {
      reviewedDeliverables += 1;
      const earliest = rounds[rounds.length - 1]; // rounds are stored newest-first
      if (earliest?.reviewAction === 'approved' || (earliest?.reviewAction === 'approved_with_minor_changes' && !earliest.requiresReReview)) {
        firstPassApproved += 1;
      }
    }
    if (item.stage === 'final_approved' || item.approvals?.final?.status === 'approved') {
      approvedDeliverables += 1;
      revisionSum += Math.max(1, Number(item.revision) || 1);
    }
    for (const ph of ['reference', 'final']) {
      const ap = item.approvals?.[ph];
      if (ap?.requestedAt && ap?.decidedAt && ap.decidedAt >= ap.requestedAt) {
        turnaroundHoursSum += (ap.decidedAt - ap.requestedAt) / 3600000;
        turnaroundCount += 1;
      }
    }
    for (const round of rounds) {
      totalRounds += 1;
      if (round.reviewAction && actionCounts[round.reviewAction] !== undefined) {
        actionCounts[round.reviewAction] += 1;
      }
      for (const fb of round.items || []) {
        totalFeedbackItems += 1;
        const st = fb.resolutionStatus || 'open';
        if (resolutionCounts[st] !== undefined) resolutionCounts[st] += 1;
        const cKey = fb.categoryId || 'other';
        const cEntry = categoryMap.get(cKey) || { categoryId: cKey, categoryLabel: fb.categoryLabel || cKey, count: 0 };
        cEntry.count += 1;
        categoryMap.set(cKey, cEntry);

        const oKey = `${cKey}::${fb.optionLabel || fb.optionId}`;
        const oEntry = optionMap.get(oKey) || { optionId: fb.optionId || oKey, optionLabel: fb.optionLabel || fb.optionId, categoryLabel: fb.categoryLabel || cKey, count: 0 };
        oEntry.count += 1;
        optionMap.set(oKey, oEntry);
      }
    }
  }

  const topCategories = [...categoryMap.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, 6)
    .map(c => ({ ...c, pct: totalFeedbackItems > 0 ? Math.round((c.count / totalFeedbackItems) * 100) : 0 }));

  const topOptions = [...optionMap.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);

  return {
    totalDeliverables: active.length,
    reviewedDeliverables,
    approvedDeliverables,
    totalRounds,
    totalFeedbackItems,
    firstPassApproved,
    firstPassRate: reviewedDeliverables > 0 ? Math.round((firstPassApproved / reviewedDeliverables) * 100) : null,
    avgRevisionsToApprove: approvedDeliverables > 0 ? Math.round((revisionSum / approvedDeliverables) * 10) / 10 : null,
    avgTurnaroundHours: turnaroundCount > 0 ? Math.round((turnaroundHoursSum / turnaroundCount) * 10) / 10 : null,
    actionCounts,
    resolutionCounts,
    topCategories,
    topOptions,
  };
}
