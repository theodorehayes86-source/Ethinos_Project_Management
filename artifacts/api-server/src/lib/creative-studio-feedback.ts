import { randomUUID } from "node:crypto";

export type ReviewAction = "approved" | "approved_with_minor_changes" | "changes_requested" | "rework_requested";
export type FeedbackPriority = "mandatory" | "suggestion" | "question";
export type ResolutionStatus = "open" | "in_progress" | "addressed" | "clarification_required" | "not_implemented";

export interface AnnotationPin {
  xPct: number;
  yPct: number;
  number?: number;
}

export interface StructuredFeedbackItem {
  id: string;
  categoryId: string;
  categoryLabel: string;
  optionId: string;
  optionLabel: string;
  followUps: string[];
  instructions: string;
  replacementCopy: string;
  priority: FeedbackPriority;
  assetId: string | null;
  slideNumber?: number | null;
  pin?: AnnotationPin | null;
  timestampSec?: number | null;
  timestampEndSec?: number | null;
  resolutionStatus: ResolutionStatus;
  implementationNote: string;
  assigneeUid: string | null;
  updatedAt: number;
  updatedBy: string | null;
}

export interface StructuredReviewRound {
  id: string;
  phase: "reference" | "final";
  revision: number;
  reviewAction: ReviewAction;
  requiresReReview: boolean;
  comment: string;
  items: StructuredFeedbackItem[];
  elementsToRetain: string[];
  submittedBy: string;
  submittedByName: string;
  submittedAt: number;
}

export const REVIEW_ACTIONS: ReviewAction[] = [
  "approved",
  "approved_with_minor_changes",
  "changes_requested",
  "rework_requested",
];

export const FEEDBACK_PRIORITIES: FeedbackPriority[] = ["mandatory", "suggestion", "question"];

export const RESOLUTION_STATUSES: ResolutionStatus[] = [
  "open",
  "in_progress",
  "addressed",
  "clarification_required",
  "not_implemented",
];

const REVIEW_ACTION_LABELS: Record<ReviewAction, string> = {
  approved: "Approved Creative",
  approved_with_minor_changes: "Approved with Minor Changes",
  changes_requested: "Changes Requested",
  rework_requested: "Creative Rework Requested",
};

const cleanStr = (v: unknown, max: number): string =>
  typeof v === "string" ? v.trim().slice(0, max) : "";

const clampNum = (v: unknown, min: number, max: number): number | null => {
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return Math.round(Math.min(max, Math.max(min, n)) * 10) / 10;
};

export function formatTimestampSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${String(rem).padStart(2, "0")}`;
}

const cleanStrArray = (v: unknown, maxItems: number, maxLen: number): string[] => {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const entry of v) {
    const s = cleanStr(entry, maxLen);
    if (s && !out.includes(s)) out.push(s);
    if (out.length >= maxItems) break;
  }
  return out;
};

export function normalizeStructuredReview(input: {
  rawReview: unknown;
  decision: string;
  feedbackText: string;
  phase: "reference" | "final";
  revision: number;
  uid: string;
  reviewerName: string;
  now: number;
}): { ok: true; round: StructuredReviewRound; summaryText: string } | { ok: false; error: string } {
  const { rawReview, decision, feedbackText, phase, revision, uid, reviewerName, now } = input;
  const raw = rawReview && typeof rawReview === "object" && !Array.isArray(rawReview)
    ? (rawReview as Record<string, unknown>)
    : null;

  const actionCandidate = (raw?.reviewAction ?? decision) as string;
  if (!REVIEW_ACTIONS.includes(actionCandidate as ReviewAction)) {
    return { ok: false, error: "Invalid review action." };
  }
  const reviewAction = actionCandidate as ReviewAction;
  const requiresReReview = reviewAction === "approved_with_minor_changes"
    ? raw?.requiresReReview === true
    : reviewAction !== "approved";

  const comment = cleanStr(raw?.comment ?? feedbackText, 3000);
  const elementsToRetain = cleanStrArray(raw?.elementsToRetain, 20, 120);

  const rawItems = Array.isArray(raw?.items) ? raw.items : [];
  if (rawItems.length > 40) {
    return { ok: false, error: "At most 40 feedback items can be submitted in one review." };
  }

  const items: StructuredFeedbackItem[] = [];
  for (const entry of rawItems) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const obj = entry as Record<string, unknown>;
    const categoryId = cleanStr(obj.categoryId, 60) || "general";
    const categoryLabel = cleanStr(obj.categoryLabel, 100) || "General";
    const optionId = cleanStr(obj.optionId, 80) || "custom";
    const optionLabel = cleanStr(obj.optionLabel, 160);
    if (!optionLabel) continue;
    const priorityRaw = cleanStr(obj.priority, 20);
    const priority: FeedbackPriority = FEEDBACK_PRIORITIES.includes(priorityRaw as FeedbackPriority)
      ? (priorityRaw as FeedbackPriority)
      : "mandatory";
    const followUps = cleanStrArray(obj.followUps, 10, 120);
    const instructions = cleanStr(obj.instructions, 1500);
    const replacementCopy = cleanStr(obj.replacementCopy, 2000);
    const assetId = cleanStr(obj.assetId, 100) || null;
    const rawSlide = Number(obj.slideNumber);
    const slideNumber = Number.isInteger(rawSlide) && rawSlide >= 1 && rawSlide <= 20 ? rawSlide : null;
    let pin: AnnotationPin | null = null;
    if (obj.pin && typeof obj.pin === "object" && !Array.isArray(obj.pin)) {
      const p = obj.pin as Record<string, unknown>;
      const xPct = clampNum(p.xPct, 0, 100);
      const yPct = clampNum(p.yPct, 0, 100);
      if (xPct !== null && yPct !== null) {
        const num = Number(p.number);
        pin = { xPct, yPct, ...(Number.isInteger(num) && num > 0 ? { number: num } : {}) };
      }
    }
    const timestampSec = obj.timestampSec !== undefined && obj.timestampSec !== null ? clampNum(obj.timestampSec, 0, 36000) : null;
    const timestampEndSec = timestampSec !== null && obj.timestampEndSec !== undefined && obj.timestampEndSec !== null
      ? clampNum(obj.timestampEndSec, timestampSec, 36000)
      : null;

    if (optionId.endsWith("_other") && !instructions && !replacementCopy) {
      return { ok: false, error: `Additional instructions are required for "${categoryLabel}: Other".` };
    }

    items.push({
      id: randomUUID(),
      categoryId,
      categoryLabel,
      optionId,
      optionLabel,
      followUps,
      instructions,
      replacementCopy,
      priority,
      assetId,
      ...(slideNumber !== null ? { slideNumber } : {}),
      ...(pin ? { pin } : {}),
      ...(timestampSec !== null ? { timestampSec } : {}),
      ...(timestampEndSec !== null ? { timestampEndSec } : {}),
      resolutionStatus: "open",
      implementationNote: "",
      assigneeUid: null,
      updatedAt: now,
      updatedBy: null,
    });
  }

  if (reviewAction === "approved_with_minor_changes" && items.length === 0 && !comment) {
    return { ok: false, error: "Specify at least one minor change or note." };
  }
  if (reviewAction === "changes_requested" && items.length === 0 && !comment) {
    return { ok: false, error: "Select at least one feedback item or describe the changes needed." };
  }
  if (reviewAction === "rework_requested" && !comment && !items.some(i => i.instructions)) {
    return { ok: false, error: "Explain why the overall creative direction needs rework." };
  }

  const round: StructuredReviewRound = {
    id: randomUUID(),
    phase,
    revision,
    reviewAction,
    requiresReReview,
    comment,
    items,
    elementsToRetain,
    submittedBy: uid,
    submittedByName: reviewerName || "Client",
    submittedAt: now,
  };

  return { ok: true, round, summaryText: formatReviewChatSummary(round) };
}

export function formatReviewChatSummary(round: StructuredReviewRound): string {
  const lines: string[] = [];
  const phaseLabel = round.phase === "reference" ? "Reference" : "Final";
  const decisionLine = REVIEW_ACTION_LABELS[round.reviewAction] || round.reviewAction;
  lines.push(`Review Decision (${phaseLabel} · rev ${round.revision}): ${decisionLine}`);
  if (round.reviewAction === "approved_with_minor_changes") {
    lines.push(round.requiresReReview ? "Re-review required after implementing minor changes." : "Authorised to proceed after implementing minor changes.");
  }

  const byPriority: Array<[FeedbackPriority, string]> = [
    ["mandatory", "Mandatory Changes"],
    ["suggestion", "Suggestions"],
    ["question", "Questions"],
  ];

  for (const [prio, heading] of byPriority) {
    const group = round.items.filter(i => i.priority === prio);
    if (!group.length) continue;
    lines.push("", `${heading}:`);
    for (const item of group) {
      const details: string[] = [];
      if (item.slideNumber) details.push(`Card #${item.slideNumber}`);
      if (item.pin) details.push(`Pin${item.pin.number ? ` #${item.pin.number}` : ""} (${item.pin.xPct}%, ${item.pin.yPct}%)`);
      if (typeof item.timestampSec === "number") {
        const ts = typeof item.timestampEndSec === "number" && item.timestampEndSec > item.timestampSec
          ? `@ ${formatTimestampSec(item.timestampSec)}–${formatTimestampSec(item.timestampEndSec)}`
          : `@ ${formatTimestampSec(item.timestampSec)}`;
        details.push(ts);
      }
      if (item.followUps.length) details.push(`Focus: ${item.followUps.join(", ")}`);
      if (item.instructions) details.push(item.instructions);
      if (item.replacementCopy) details.push(`Suggested copy: "${item.replacementCopy}"`);
      lines.push(`- ${item.categoryLabel}: ${item.optionLabel}${details.length ? ` — ${details.join(" | ")}` : ""}`);
    }
  }

  if (round.elementsToRetain.length) {
    lines.push("", `Elements to Retain: ${round.elementsToRetain.join(", ")}`);
  }
  if (round.comment) {
    lines.push("", `Note: ${round.comment}`);
  }
  return lines.join("\n").slice(0, 4900);
}

export interface CustomTaxonomyOption {
  id: string;
  label: string;
  requiresInstructions?: boolean;
  allowReplacementCopy?: boolean;
}

export interface CustomTaxonomyCategory {
  id: string;
  label: string;
  formats: string[];
  options: CustomTaxonomyOption[];
}

export interface FeedbackTaxonomyOverrides {
  disabledOptionIds: string[];
  customOptions: Record<string, CustomTaxonomyOption[]>;
  customCategories: CustomTaxonomyCategory[];
  updatedAt: number;
  updatedBy?: string;
}

const VALID_TAX_FORMATS = new Set(["all", "caption", "video", "carousel"]);
const TAX_ID_RE = /^[a-zA-Z0-9_-]{2,64}$/;

const cleanTax = (v: unknown, max: number) => String(v || "").replace(/\s+/g, " ").trim().slice(0, max);

export function normalizeTaxonomyOverrides(raw: any, updatedBy?: string): FeedbackTaxonomyOverrides {
  const src = raw && typeof raw === "object" ? raw : {};
  const disabledOptionIds: string[] = Array.isArray(src.disabledOptionIds)
    ? [...new Set<string>(src.disabledOptionIds.map((x: any) => String(x || "").trim()).filter((x: string) => TAX_ID_RE.test(x)))].slice(0, 200)
    : [];

  const customOptions: Record<string, CustomTaxonomyOption[]> = {};
  if (src.customOptions && typeof src.customOptions === "object" && !Array.isArray(src.customOptions)) {
    for (const [catId, list] of Object.entries(src.customOptions)) {
      if (!TAX_ID_RE.test(catId) || !Array.isArray(list)) continue;
      const cleaned: CustomTaxonomyOption[] = [];
      const seen = new Set<string>();
      for (const opt of list.slice(0, 20)) {
        const id = String(opt?.id || "").trim();
        const label = cleanTax(opt?.label, 120);
        if (!TAX_ID_RE.test(id) || !label || seen.has(id)) continue;
        seen.add(id);
        cleaned.push({
          id,
          label,
          ...(opt?.requiresInstructions ? { requiresInstructions: true } : {}),
          ...(opt?.allowReplacementCopy ? { allowReplacementCopy: true } : {}),
        });
      }
      if (cleaned.length) customOptions[catId] = cleaned;
    }
  }

  const customCategories: CustomTaxonomyCategory[] = [];
  if (Array.isArray(src.customCategories)) {
    const seenCats = new Set<string>();
    for (const cat of src.customCategories.slice(0, 10)) {
      const id = String(cat?.id || "").trim();
      const label = cleanTax(cat?.label, 80);
      if (!TAX_ID_RE.test(id) || !label || seenCats.has(id)) continue;
      seenCats.add(id);
      const formats = Array.isArray(cat?.formats)
        ? cat.formats.map((f: any) => String(f || "")).filter((f: string) => VALID_TAX_FORMATS.has(f))
        : ["all"];
      const options: CustomTaxonomyOption[] = [];
      const seenOpts = new Set<string>();
      for (const opt of (Array.isArray(cat?.options) ? cat.options : []).slice(0, 20)) {
        const oid = String(opt?.id || "").trim();
        const olabel = cleanTax(opt?.label, 120);
        if (!TAX_ID_RE.test(oid) || !olabel || seenOpts.has(oid)) continue;
        seenOpts.add(oid);
        options.push({
          id: oid,
          label: olabel,
          ...(opt?.requiresInstructions ? { requiresInstructions: true } : {}),
          ...(opt?.allowReplacementCopy ? { allowReplacementCopy: true } : {}),
        });
      }
      if (options.length) {
        customCategories.push({ id, label, formats: formats.length ? formats : ["all"], options });
      }
    }
  }

  return {
    disabledOptionIds,
    customOptions,
    customCategories,
    updatedAt: Date.now(),
    ...(updatedBy ? { updatedBy } : {}),
  };
}
