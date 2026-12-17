import { randomUUID } from "node:crypto";
import { safeKey } from "./client-portal";

export type RecordData = Record<string, any>;
export class StudioError extends Error {
  constructor(public status: number, message: string, public code?: string) { super(message); }
}
export const fail = (status: number, message: string, code?: string): never => { throw new StudioError(status, message, code); };
export const MAX_PDF_BYTES = 20 * 1024 * 1024; // 20 MB
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024; // 20 MB
export const MAX_VIDEO_BYTES = 100 * 1024 * 1024; // 100 MB
export const MAX_OFFICE_BYTES = 25 * 1024 * 1024; // 25 MB
export const MAX_CSV_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_CREATIVE_UPLOAD_BYTES = MAX_VIDEO_BYTES;
export const MAX_CAROUSEL_SLIDES = 20;
export const MAX_HASHTAGS = 30;
export const PDF_MAGIC = Buffer.from("%PDF-", "ascii");
export const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
export const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff]);
export const WEBM_MAGIC = Buffer.from([0x1a, 0x45, 0xdf, 0xa3]);
export const MP4_FTYP = Buffer.from("ftyp", "ascii");
export const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]); // OOXML: .xlsx, .docx, .pptx
export const OLE2_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]); // Legacy Office: .xls, .doc, .ppt

export type CreativeMediaKind = "pdf" | "image" | "video" | "spreadsheet" | "document" | "presentation";
export type CreativeFormatKey = "pdf" | "png" | "jpeg" | "mp4" | "webm" | "xlsx" | "xls" | "csv" | "docx" | "doc" | "pptx" | "ppt";
export const STORED_MEDIA_KINDS: readonly CreativeMediaKind[] = ["pdf", "image", "video", "spreadsheet", "document", "presentation"] as const;
export type CreativeFormatSpec = {
  formatKey: CreativeFormatKey;
  mediaKind: CreativeMediaKind;
  ext: string;
  mimeType: string;
  maxBytes: number;
  minHeaderBytes: number;
};

export const CREATIVE_FORMATS: Record<CreativeFormatKey, CreativeFormatSpec> = {
  pdf: { formatKey: "pdf", mediaKind: "pdf", ext: "pdf", mimeType: "application/pdf", maxBytes: MAX_PDF_BYTES, minHeaderBytes: 5 },
  png: { formatKey: "png", mediaKind: "image", ext: "png", mimeType: "image/png", maxBytes: MAX_IMAGE_BYTES, minHeaderBytes: 8 },
  jpeg: { formatKey: "jpeg", mediaKind: "image", ext: "jpg", mimeType: "image/jpeg", maxBytes: MAX_IMAGE_BYTES, minHeaderBytes: 3 },
  mp4: { formatKey: "mp4", mediaKind: "video", ext: "mp4", mimeType: "video/mp4", maxBytes: MAX_VIDEO_BYTES, minHeaderBytes: 12 },
  webm: { formatKey: "webm", mediaKind: "video", ext: "webm", mimeType: "video/webm", maxBytes: MAX_VIDEO_BYTES, minHeaderBytes: 4 },
  xlsx: { formatKey: "xlsx", mediaKind: "spreadsheet", ext: "xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", maxBytes: MAX_OFFICE_BYTES, minHeaderBytes: 4 },
  xls: { formatKey: "xls", mediaKind: "spreadsheet", ext: "xls", mimeType: "application/vnd.ms-excel", maxBytes: MAX_OFFICE_BYTES, minHeaderBytes: 8 },
  csv: { formatKey: "csv", mediaKind: "spreadsheet", ext: "csv", mimeType: "text/csv", maxBytes: MAX_CSV_BYTES, minHeaderBytes: 1 },
  docx: { formatKey: "docx", mediaKind: "document", ext: "docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", maxBytes: MAX_OFFICE_BYTES, minHeaderBytes: 4 },
  doc: { formatKey: "doc", mediaKind: "document", ext: "doc", mimeType: "application/msword", maxBytes: MAX_OFFICE_BYTES, minHeaderBytes: 8 },
  pptx: { formatKey: "pptx", mediaKind: "presentation", ext: "pptx", mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation", maxBytes: MAX_OFFICE_BYTES, minHeaderBytes: 4 },
  ppt: { formatKey: "ppt", mediaKind: "presentation", ext: "ppt", mimeType: "application/vnd.ms-powerpoint", maxBytes: MAX_OFFICE_BYTES, minHeaderBytes: 8 },
};

export const WORKFLOW_TYPES = ["bau", "campaign"] as const;
export type WorkflowType = (typeof WORKFLOW_TYPES)[number];

export const WORKFLOW_COLOR_PALETTE = [
  "#2563EB", // Royal Blue
  "#7C3AED", // Violet
  "#0D9488", // Teal
  "#D97706", // Amber
  "#DB2777", // Pink
  "#059669", // Emerald
  "#EA580C", // Orange
  "#4F46E5", // Indigo
  "#0284C7", // Sky
  "#BE123C", // Rose
] as const;

export const WORKFLOW_INPUT_CATEGORIES = [
  "assets", "brief", "ppt", "content_sheet", "timeline", "range_board", "other",
] as const;
export type WorkflowInputCategory = (typeof WORKFLOW_INPUT_CATEGORIES)[number];

export const INFLUENCER_PLAN_KINDS = ["sheet", "deck", "other"] as const;
export type InfluencerPlanKind = (typeof INFLUENCER_PLAN_KINDS)[number];

export type ActorSide = "client" | "agency";
export type ActorInfo = {
  actorId: string;
  actorName: string;
  actorSide: ActorSide;
};
export type TrackerEvent = {
  id: string;
  at: number;
  atIso: string;
  actorId: string;
  actorName: string;
  actorSide: ActorSide;
  category: "upload" | "approval" | "workflow" | "schedule" | "share";
  action: string;
  targetType: "workflow" | "input" | "deck" | "influencer_plan" | "calendar" | "deliverable" | "asset";
  targetId: string;
  targetLabel: string;
  phase?: string | null;
  details?: RecordData | null;
};

export function makeTrackerEvent(params: {
  at: number;
  actor: ActorInfo;
  category: TrackerEvent["category"];
  action: string;
  targetType: TrackerEvent["targetType"];
  targetId: string;
  targetLabel: string;
  phase?: string | null;
  details?: RecordData | null;
  id?: string;
}): TrackerEvent {
  return {
    id: params.id ?? randomUUID(),
    at: params.at,
    atIso: new Date(params.at).toISOString(),
    actorId: params.actor.actorId,
    actorName: params.actor.actorName,
    actorSide: params.actor.actorSide,
    category: params.category,
    action: params.action,
    targetType: params.targetType,
    targetId: params.targetId,
    targetLabel: params.targetLabel,
    ...(params.phase ? { phase: params.phase } : {}),
    ...(params.details ? { details: structuredClone(params.details) } : {}),
  };
}

export function appendTrackerEvent(record: RecordData, event: TrackerEvent): TrackerEvent {
  record.tracker ??= {};
  record.tracker[event.id] = event;
  return event;
}

export function resolveWorkflowType(raw: unknown, defaultType: WorkflowType = "campaign"): WorkflowType {
  if (raw === undefined || raw === null || raw === "") return defaultType;
  const val = String(raw).trim().toLowerCase();
  if (val === "bau" || val === "campaign") return val;
  fail(400, "Workflow type must be 'bau' or 'campaign'.");
  return defaultType;
}

export function resolveWorkflowColor(raw: unknown, existingWorkflows: RecordData[] = []): string {
  if (raw === undefined || raw === null || raw === "") {
    const used = new Set(existingWorkflows.map(w => String(w.color || "").toUpperCase()).filter(Boolean));
    const unused = WORKFLOW_COLOR_PALETTE.find(c => !used.has(c));
    return unused ?? WORKFLOW_COLOR_PALETTE[existingWorkflows.length % WORKFLOW_COLOR_PALETTE.length];
  }
  if (typeof raw !== "string") return fail(400, "Choose a colour from the supported workflow palette.");
  const upper = raw.trim().toUpperCase();
  if (!(WORKFLOW_COLOR_PALETTE as readonly string[]).includes(upper)) {
    fail(400, "Choose a colour from the supported workflow palette.");
  }
  return upper;
}

export function computeWorkflowStage(raw: RecordData): string {
  const wfType: WorkflowType = raw.workflowType === "bau" ? "bau" : "campaign";
  const calStatus = raw.approvals?.calendar?.status;
  const deckStatus = raw.approvals?.deck?.status;
  const merged = Boolean(raw.mergedIntoCalendar);

  if (wfType === "bau") {
    if (deckStatus === "approved") return "ready_for_final_content";
    if (deckStatus === "pending") return "awaiting_deck_approval";
    if (deckStatus === "changes_requested") return "deck_changes";
    if (calStatus === "approved") return "calendar_approved";
    if (calStatus === "pending") return "awaiting_calendar_approval";
    if (calStatus === "changes_requested") return "calendar_changes";
    if (raw.calendarShared) return "calendar_shared";
    return "calendar_draft";
  }

  // Campaign: deck approval -> merge into calendar -> calendar approval -> final content
  if (deckStatus === "approved" && merged && calStatus === "approved") return "ready_for_final_content";
  if (calStatus === "pending") return "awaiting_calendar_approval";
  if (calStatus === "changes_requested") return "calendar_changes";
  if (deckStatus === "approved" && merged) return "merged_into_calendar";
  if (deckStatus === "approved") return "deck_approved";
  if (deckStatus === "pending") return "awaiting_deck_approval";
  if (deckStatus === "changes_requested") return "deck_changes";
  return "deck_draft";
}

export function assertWorkflowReadyForFinalContent(workflow: RecordData): void {
  const wfType: WorkflowType = workflow.workflowType === "bau" ? "bau" : "campaign";
  const calApproved = workflow.approvals?.calendar?.status === "approved";
  const deckApproved = workflow.approvals?.deck?.status === "approved";
  const merged = Boolean(workflow.mergedIntoCalendar);

  if (wfType === "bau") {
    if (!deckApproved) {
      fail(409, "BAU workflows require deck approval before sending final content to the client.", "WORKFLOW_STAGE_GATE");
    }
    return;
  }

  if (!deckApproved) {
    fail(409, "Campaign workflows require campaign deck approval before submitting final content.", "WORKFLOW_STAGE_GATE");
  }
  if (!merged) {
    fail(409, "Merge campaign deliverables into the content calendar before submitting final content.", "WORKFLOW_STAGE_GATE");
  }
  if (!calApproved) {
    fail(409, "Campaign workflows require content calendar approval before submitting final content.", "WORKFLOW_STAGE_GATE");
  }
}

export const SUPPORTED_PLATFORMS = [
  "Instagram", "Facebook", "Google Display", "YouTube", "YouTube Shorts", "LinkedIn",
  "X", "Pinterest", "Snapchat", "Threads", "TikTok",
] as const;

export type BannerPlacementSpec = {
  id: string;
  platform: "YouTube" | "Facebook" | "X";
  channelGroup: "YouTube" | "Meta" | "X";
  label: string;
  width: number;
  height: number;
  aspectRatio: string;
  safeZone?: { width: number; height: number; note: string };
};

export const BANNER_PLACEMENT_SPECS: readonly BannerPlacementSpec[] = [
  {
    id: "yt_channel_banner",
    platform: "YouTube",
    channelGroup: "YouTube",
    label: "YouTube Channel Banner",
    width: 2560,
    height: 1440,
    aspectRatio: "16:9",
    safeZone: { width: 1546, height: 423, note: "Text and logo safe area across TV, desktop, and mobile" },
  },
  {
    id: "meta_fb_page_cover",
    platform: "Facebook",
    channelGroup: "Meta",
    label: "Facebook Page Cover",
    width: 851,
    height: 315,
    aspectRatio: "2.7:1",
    safeZone: { width: 640, height: 315, note: "Centered safe area visible on mobile and desktop" },
  },
  {
    id: "meta_fb_event_cover",
    platform: "Facebook",
    channelGroup: "Meta",
    label: "Facebook Event Cover",
    width: 1920,
    height: 1005,
    aspectRatio: "1.91:1",
  },
  {
    id: "meta_fb_group_cover",
    platform: "Facebook",
    channelGroup: "Meta",
    label: "Facebook Group Cover",
    width: 1640,
    height: 856,
    aspectRatio: "1.91:1",
    safeZone: { width: 1640, height: 662, note: "Keep key elements inside center vertical safe area" },
  },
  {
    id: "x_header_banner",
    platform: "X",
    channelGroup: "X",
    label: "X Profile Header Banner",
    width: 1500,
    height: 500,
    aspectRatio: "3:1",
    safeZone: { width: 1500, height: 360, note: "Leave bottom-left clear for profile avatar overlap" },
  },
] as const;

export const SUPPORTED_PLACEMENTS = [
  // Meta — Instagram
  "meta_ig_feed_square", "meta_ig_feed_portrait", "meta_ig_carousel", "meta_ig_reel", "meta_ig_story",
  // Meta — Facebook
  "meta_fb_feed", "meta_fb_carousel", "meta_fb_sponsored", "meta_fb_right_column", "meta_fb_reel", "meta_fb_story",
  "meta_fb_page_cover", "meta_fb_event_cover", "meta_fb_group_cover",
  // Google Display & YouTube (Google Search Ads explicitly out of scope)
  "google_rda_landscape", "google_rda_square", "google_banner_300x250", "google_banner_728x90", "google_banner_160x600",
  "yt_shorts", "yt_instream", "yt_infeed", "yt_channel_banner",
  // LinkedIn (Organic & Ads)
  "li_feed", "li_carousel", "li_sponsored",
  // X
  "x_header_banner",
] as const;

export const SUPPORTED_CTAS = [
  "LEARN_MORE", "SHOP_NOW", "SIGN_UP", "DOWNLOAD", "GET_QUOTE", "CONTACT_US",
  "BOOK_NOW", "APPLY_NOW", "SUBSCRIBE", "WATCH_MORE", "SEND_MESSAGE",
  "INSTALL_NOW", "VISIT_SITE", "GET_OFFER", "ORDER_NOW",
] as const;

export const SUPPORTED_TYPES = ["Post", "Carousel", "Reel", "Story", "Video", "Document", "Banner"] as const;

export const SUPPORTED_ASSET_KINDS = [
  "thumbnail", "main", "video", "copy", "file", "image", "slide", "cover", "profile_photo", "document", "banner",
] as const;

export function detectCreativeUploadFormat(rawFileName: string, rawMime: string): CreativeFormatSpec | null {
  const lowerName = String(rawFileName || "").trim().toLowerCase();
  const mime = String(rawMime || "").trim().toLowerCase().split(";")[0].trim();
  if (lowerName.endsWith(".pdf") && mime === "application/pdf") return CREATIVE_FORMATS.pdf;
  if (lowerName.endsWith(".png") && mime === "image/png") return CREATIVE_FORMATS.png;
  if ((lowerName.endsWith(".jpg") || lowerName.endsWith(".jpeg")) && (mime === "image/jpeg" || mime === "image/jpg")) return CREATIVE_FORMATS.jpeg;
  if (lowerName.endsWith(".mp4") && mime === "video/mp4") return CREATIVE_FORMATS.mp4;
  if (lowerName.endsWith(".webm") && mime === "video/webm") return CREATIVE_FORMATS.webm;
  if (lowerName.endsWith(".xlsx") && ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/octet-stream"].includes(mime)) return CREATIVE_FORMATS.xlsx;
  if (lowerName.endsWith(".xls") && ["application/vnd.ms-excel", "application/octet-stream"].includes(mime)) return CREATIVE_FORMATS.xls;
  if (lowerName.endsWith(".csv") && ["text/csv", "application/csv", "application/vnd.ms-excel", "text/plain"].includes(mime)) return CREATIVE_FORMATS.csv;
  if (lowerName.endsWith(".docx") && ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/octet-stream"].includes(mime)) return CREATIVE_FORMATS.docx;
  if (lowerName.endsWith(".doc") && ["application/msword", "application/octet-stream"].includes(mime)) return CREATIVE_FORMATS.doc;
  if (lowerName.endsWith(".pptx") && ["application/vnd.openxmlformats-officedocument.presentationml.presentation", "application/octet-stream"].includes(mime)) return CREATIVE_FORMATS.pptx;
  if (lowerName.endsWith(".ppt") && ["application/vnd.ms-powerpoint", "application/octet-stream"].includes(mime)) return CREATIVE_FORMATS.ppt;
  return null;
}

export function validateCreativeMagic(header: Buffer, format: CreativeFormatSpec): boolean {
  if (header.length < format.minHeaderBytes) return false;
  switch (format.formatKey) {
    case "pdf":
      return header.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC);
    case "png":
      return header.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC);
    case "jpeg":
      return header.subarray(0, JPEG_MAGIC.length).equals(JPEG_MAGIC);
    case "webm":
      return header.subarray(0, WEBM_MAGIC.length).equals(WEBM_MAGIC);
    case "mp4":
      return header.subarray(4, 8).equals(MP4_FTYP);
    case "xlsx":
    case "docx":
    case "pptx":
      return header.subarray(0, ZIP_MAGIC.length).equals(ZIP_MAGIC);
    case "xls":
    case "doc":
    case "ppt":
      return header.subarray(0, OLE2_MAGIC.length).equals(OLE2_MAGIC);
    case "csv": {
      const sample = header.subarray(0, Math.min(header.length, 512));
      if (sample.includes(0x00)) return false;
      if (sample.length >= 4 && sample.subarray(0, 4).equals(ZIP_MAGIC)) return false;
      if (sample.length >= 5 && sample.subarray(0, 5).equals(PDF_MAGIC)) return false;
      if (sample.length >= 8 && sample.subarray(0, 8).equals(OLE2_MAGIC)) return false;
      if (sample.length >= 2 && sample[0] === 0x4d && sample[1] === 0x5a) return false; // MZ executable
      if (sample.length >= 4 && sample[0] === 0x7f && sample[1] === 0x45 && sample[2] === 0x4c && sample[3] === 0x46) return false; // ELF
      return true;
    }
    default:
      return false;
  }
}

export function isStoredRepoFile(entry: RecordData | null | undefined): boolean {
  if (!entry || typeof entry !== "object") return false;
  return (STORED_MEDIA_KINDS as readonly string[]).includes(String(entry.kind)) && Boolean(entry.objectPath);
}

export const ALWAYS_ON_CAMPAIGN_ID = "__always_on__";
export const ALWAYS_ON_CAMPAIGN_LABEL = "Always-on / Brand-wide";
export const EMPTY_CAMPAIGN_DEFAULTS = {
  platforms: [] as string[],
  hashtags: [] as string[],
  previewSpecId: null as string | null,
  profileHandle: null as string | null,
  profileName: null as string | null,
};

export function parseCampaignDefaults(raw: any): RecordData {
  if (raw === null || raw === undefined) return { ...EMPTY_CAMPAIGN_DEFAULTS, platforms: [], hashtags: [] };
  strict(raw, ["platforms", "hashtags", "previewSpecId", "profileHandle", "profileName"]);
  const out: RecordData = { platforms: [], hashtags: [], previewSpecId: null, profileHandle: null, profileName: null };
  if (raw.platforms !== undefined) {
    if (!Array.isArray(raw.platforms) || raw.platforms.length > SUPPORTED_PLATFORMS.length || raw.platforms.some((p: any) => !SUPPORTED_PLATFORMS.includes(p))) {
      fail(400, "Invalid default platforms.");
    }
    out.platforms = [...new Set(raw.platforms)];
  }
  if (raw.hashtags !== undefined) {
    if (!Array.isArray(raw.hashtags) || raw.hashtags.length > MAX_HASHTAGS) fail(400, `Provide up to ${MAX_HASHTAGS} default hashtags.`);
    const cleaned: string[] = [];
    for (const rawTag of raw.hashtags) {
      if (typeof rawTag !== "string") fail(400, "Default hashtags must be text.");
      const trimmed = rawTag.trim();
      if (!trimmed) continue;
      if (trimmed.length > 100) fail(400, "Each default hashtag must be 100 characters or fewer.");
      cleaned.push(trimmed.startsWith("#") ? trimmed : `#${trimmed}`);
    }
    out.hashtags = [...new Set(cleaned)];
  }
  if (raw.previewSpecId !== undefined) {
    if (raw.previewSpecId !== null && raw.previewSpecId !== "" && (typeof raw.previewSpecId !== "string" || !/^[a-z0-9_-]{1,64}$/i.test(raw.previewSpecId))) {
      fail(400, "Invalid default preview format.");
    }
    out.previewSpecId = raw.previewSpecId || null;
  }
  if (raw.profileHandle !== undefined) {
    if (raw.profileHandle !== null && raw.profileHandle !== "") {
      const handle = text(raw.profileHandle, 64, false);
      out.profileHandle = handle ? (handle.startsWith("@") ? handle : `@${handle}`) : null;
    } else {
      out.profileHandle = null;
    }
  }
  if (raw.profileName !== undefined) {
    out.profileName = raw.profileName !== null && raw.profileName !== "" ? text(raw.profileName, 100, false) || null : null;
  }
  return out;
}

export const normalizeCampaignName = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();
export function sanitizeCreativeFileName(raw: string, ext = "pdf"): string {
  const safeExt = ext.replace(/[^a-z0-9]/gi, "").toLowerCase() || "bin";
  const base = String(raw || `creative.${safeExt}`).replace(/[\r\n\0/\\:*?"<>|]/g, "_").trim();
  const clean = base.replace(/^_+/, "").slice(0, 180) || `creative.${safeExt}`;
  const lower = clean.toLowerCase();
  if (safeExt === "jpg" && (lower.endsWith(".jpg") || lower.endsWith(".jpeg"))) return clean;
  return lower.endsWith(`.${safeExt}`) ? clean : `${clean}.${safeExt}`;
}
export function sanitizePdfFileName(raw: string): string {
  return sanitizeCreativeFileName(raw || "document.pdf", "pdf");
}
export function projectWorkflowEntry(raw: RecordData, _external = false): RecordData {
  const source = raw.source === "upload" ? "upload" : "link";
  return {
    id: String(raw.id),
    source,
    title: String(raw.title ?? ""),
    description: String(raw.description ?? ""),
    ...(raw.category ? { category: String(raw.category) } : {}),
    ...(raw.planKind ? { planKind: String(raw.planKind) } : {}),
    ...(raw.shared !== undefined ? { shared: raw.shared === true } : {}),
    url: source === "link" ? (raw.url ? String(raw.url) : null) : null,
    fileName: source === "upload" ? (raw.fileName ? String(raw.fileName) : null) : null,
    mimeType: source === "upload" ? (raw.mimeType ? String(raw.mimeType) : null) : null,
    mediaKind: source === "upload" ? (raw.mediaKind ? String(raw.mediaKind) : null) : null,
    sizeBytes: source === "upload" && typeof raw.sizeBytes === "number" ? raw.sizeBytes : null,
    uploadedAt: Number(raw.uploadedAt ?? raw.createdAt ?? 0),
    uploadedAtIso: typeof raw.uploadedAtIso === "string"
      ? raw.uploadedAtIso
      : raw.uploadedAt || raw.createdAt
        ? new Date(Number(raw.uploadedAt ?? raw.createdAt)).toISOString()
        : null,
    uploadedBy: String(raw.uploadedBy ?? raw.createdBy ?? ""),
    uploadedByName: String(raw.uploadedByName ?? ""),
    uploadedBySide: raw.uploadedBySide === "client" ? "client" : "agency",
    updatedAt: Number(raw.updatedAt ?? raw.uploadedAt ?? raw.createdAt ?? 0),
  };
}

export function projectWorkflowApproval(raw: RecordData | null | undefined): RecordData | null {
  if (!raw || typeof raw !== "object") return null;
  return {
    status: String(raw.status ?? "pending"),
    revision: Number(raw.revision ?? 1),
    approverUid: raw.approverUid ? String(raw.approverUid) : null,
    requestedAt: typeof raw.requestedAt === "number" ? raw.requestedAt : null,
    requestedAtIso: typeof raw.requestedAtIso === "string"
      ? raw.requestedAtIso
      : typeof raw.requestedAt === "number"
        ? new Date(raw.requestedAt).toISOString()
        : null,
    requestedBy: raw.requestedBy ? String(raw.requestedBy) : null,
    requestedByName: raw.requestedByName ? String(raw.requestedByName) : null,
    requestedBySide: raw.requestedBySide === "client" ? "client" : "agency",
    decidedAt: typeof raw.decidedAt === "number" ? raw.decidedAt : null,
    decidedAtIso: typeof raw.decidedAtIso === "string"
      ? raw.decidedAtIso
      : typeof raw.decidedAt === "number"
        ? new Date(raw.decidedAt).toISOString()
        : null,
    decidedBy: raw.decidedBy ? String(raw.decidedBy) : null,
    decidedByName: raw.decidedByName ? String(raw.decidedByName) : null,
    decidedBySide: raw.decidedBySide === "client" ? "client" : raw.decidedBySide === "agency" ? "agency" : null,
    feedback: typeof raw.feedback === "string" ? raw.feedback : "",
    approvalSource: raw.approvalSource === "offline_email" ? "offline_email" : "portal",
    emailLink: typeof raw.emailLink === "string" && raw.emailLink ? raw.emailLink : null,
    emailFileId: typeof raw.emailFileId === "string" && raw.emailFileId ? raw.emailFileId : null,
    emailFileName: typeof raw.emailFileName === "string" && raw.emailFileName ? raw.emailFileName : null,
  };
}

export function parseFlightDate(raw: unknown, fieldName: string): string | null {
  if (raw === undefined || raw === null || raw === "") return null;
  if (typeof raw !== "string") fail(400, `${fieldName} must be a YYYY-MM-DD date string.`);
  const trimmed = String(raw).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) fail(400, `${fieldName} must be in YYYY-MM-DD format.`);
  const d = new Date(`${trimmed}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== trimmed) {
    fail(400, `${fieldName} is not a valid calendar date.`);
  }
  return trimmed;
}

export function projectWorkflow(raw: RecordData, external = false): RecordData {
  const rawDef = raw.defaults && typeof raw.defaults === "object" ? raw.defaults : {};
  const workflowType: WorkflowType = raw.workflowType === "bau" ? "bau" : "campaign";
  const color = typeof raw.color === "string" && (WORKFLOW_COLOR_PALETTE as readonly string[]).includes(raw.color.toUpperCase())
    ? raw.color.toUpperCase()
    : WORKFLOW_COLOR_PALETTE[0];
  const allInputs = values(raw.inputs).map(e => projectWorkflowEntry(e, external)).sort((a, b) => a.uploadedAt - b.uploadedAt);
  const allDecks = values(raw.decks)
    .filter(e => !external || e.shared === true)
    .map(e => projectWorkflowEntry(e, external))
    .sort((a, b) => a.uploadedAt - b.uploadedAt);
  const allInfluencerPlans = values(raw.influencerPlans)
    .filter(e => !external || e.shared === true)
    .map(e => projectWorkflowEntry(e, external))
    .sort((a, b) => a.uploadedAt - b.uploadedAt);
  const approvals = {
    calendar: projectWorkflowApproval(raw.approvals?.calendar),
    deck: projectWorkflowApproval(raw.approvals?.deck),
  };
  const merged = raw.mergedIntoCalendar && typeof raw.mergedIntoCalendar === "object"
    ? {
        at: Number(raw.mergedIntoCalendar.at ?? 0),
        atIso: typeof raw.mergedIntoCalendar.atIso === "string"
          ? raw.mergedIntoCalendar.atIso
          : new Date(Number(raw.mergedIntoCalendar.at ?? 0)).toISOString(),
        actorId: String(raw.mergedIntoCalendar.actorId ?? ""),
        actorName: String(raw.mergedIntoCalendar.actorName ?? ""),
        actorSide: raw.mergedIntoCalendar.actorSide === "client" ? "client" : "agency",
        mergedDeliverableIds: Array.isArray(raw.mergedIntoCalendar.mergedDeliverableIds)
          ? raw.mergedIntoCalendar.mergedDeliverableIds.map(String)
          : [],
        mergedCount: Number(raw.mergedIntoCalendar.mergedCount ?? (Array.isArray(raw.mergedIntoCalendar.mergedDeliverableIds) ? raw.mergedIntoCalendar.mergedDeliverableIds.length : 0)),
        targetBauWorkflowId: raw.mergedIntoCalendar.targetBauWorkflowId ? String(raw.mergedIntoCalendar.targetBauWorkflowId) : null,
      }
    : null;

  const base: RecordData = {
    id: String(raw.id),
    clientId: String(raw.clientId),
    name: String(raw.name ?? ""),
    workflowType,
    color,
    startDate: typeof raw.startDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.startDate) ? raw.startDate : null,
    endDate: typeof raw.endDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.endDate) ? raw.endDate : null,
    stage: computeWorkflowStage(raw),
    calendarShared: raw.calendarShared === true,
    archived: raw.archived === true,
    archivedAt: typeof raw.archivedAt === "number" ? raw.archivedAt : null,
    approvals,
    mergedIntoCalendar: merged,
    inputs: allInputs,
    decks: allDecks,
    influencerPlans: allInfluencerPlans,
    revision: Number(raw.revision ?? 1),
    createdAt: Number(raw.createdAt ?? 0),
    updatedAt: Number(raw.updatedAt ?? 0),
  };
  if (!external) {
    base.defaults = {
      platforms: Array.isArray(rawDef.platforms) ? rawDef.platforms.filter((p: any) => SUPPORTED_PLATFORMS.includes(p)) : [],
      hashtags: Array.isArray(rawDef.hashtags) ? rawDef.hashtags.map(String) : [],
      previewSpecId: typeof rawDef.previewSpecId === "string" && rawDef.previewSpecId ? rawDef.previewSpecId : null,
      profileHandle: typeof rawDef.profileHandle === "string" && rawDef.profileHandle ? rawDef.profileHandle : null,
      profileName: typeof rawDef.profileName === "string" && rawDef.profileName ? rawDef.profileName : null,
    };
    base.createdBy = String(raw.createdBy ?? "");
    base.updatedBy = String(raw.updatedBy ?? "");
  }
  return base;
}

export function projectCampaign(raw: RecordData): RecordData {
  return projectWorkflow(raw, false);
}
export function projectRepoEntry(raw: RecordData): RecordData {
  const kind = (STORED_MEDIA_KINDS as readonly string[]).includes(String(raw.kind)) ? String(raw.kind) : "link";
  const isFile = kind !== "link";
  return {
    id: String(raw.id),
    clientId: String(raw.clientId),
    kind,
    title: String(raw.title ?? ""),
    description: String(raw.description ?? ""),
    campaignId: raw.campaignId ? String(raw.campaignId) : null,
    url: kind === "link" ? (raw.url ? String(raw.url) : null) : null,
    fileName: isFile ? (raw.fileName ? String(raw.fileName) : null) : null,
    mimeType: isFile ? (raw.mimeType ? String(raw.mimeType) : (kind === "pdf" ? "application/pdf" : null)) : null,
    sizeBytes: isFile && typeof raw.sizeBytes === "number" ? raw.sizeBytes : null,
    width: isFile && typeof raw.width === "number" ? raw.width : null,
    height: isFile && typeof raw.height === "number" ? raw.height : null,
    status: raw.status === "trashed" ? "trashed" : "active",
    trashedAt: typeof raw.trashedAt === "number" ? raw.trashedAt : null,
    scheduledPurgeAt: typeof raw.scheduledPurgeAt === "number" ? raw.scheduledPurgeAt : null,
    retained: raw.retained === true,
    revision: Number(raw.revision ?? 1),
    createdAt: Number(raw.createdAt ?? 0),
    createdBy: String(raw.createdBy ?? ""),
    updatedAt: Number(raw.updatedAt ?? 0),
    updatedBy: String(raw.updatedBy ?? ""),
  };
}
export const values = (raw: any): RecordData[] => Object.entries(raw ?? {}).filter(([, v]) => v && typeof v === "object").map(([id, v]) => ({ ...v as object, id: String((v as RecordData).id ?? id) }));
export const ids = (raw: any): string[] => Array.isArray(raw) ? raw.map(String) : [];
export function strict(body: any, keys: string[]) {
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some(k => !keys.includes(k))) fail(400, "Invalid or unknown fields.");
}
export function text(value: any, max = 10000, required = false): string {
  if (typeof value !== "string" || value.length > max || (required && !value.trim())) fail(400, "Invalid text.");
  return value.trim();
}
export function timezone(value: any): string {
  if (typeof value !== "string") fail(400, "Invalid timezone.");
  try { new Intl.DateTimeFormat("en", { timeZone: value }).format(); } catch { fail(400, "Invalid IANA timezone."); }
  return value;
}
export function https(value: any): string {
  try { const url = new URL(value); if (url.protocol !== "https:" || url.username || url.password) throw Error(); }
  catch { fail(400, "Provide an HTTPS link without embedded credentials."); }
  return text(value, 2048, true);
}
export type ApprovalPhase = "reference" | "final";
export const DEFAULTS = {
  enabled: false, sendTime: "09:00", timezone: "Asia/Kolkata", cadenceDays: 1,
  reference: {
    enabled: true, escalationDays: 5,
    subject: "Action needed: approve references for {{post}}",
    body: "Hi {{recipientName}}, references for {{post}} going live on {{date}} are ready. Review the moodboard and thumbnail on SharePoint and approve in Creative Studio.",
  },
  final: {
    enabled: true, escalationDays: 2,
    subject: "Final approval needed: {{post}} goes live {{date}}",
    body: "Hi {{recipientName}}, the final {{type}} for {{post}} is ready. Approve by {{deadline}} so the team can schedule it on time.",
  },
};
/** Merge legacy records without losing phase defaults or inherited global settings. */
export function automationSettings(...layers: (RecordData | null | undefined)[]) {
  const out = { ...DEFAULTS, reference: { ...DEFAULTS.reference }, final: { ...DEFAULTS.final } };
  for (const layer of layers) if (layer) {
    Object.assign(out, layer, {
      reference: { ...out.reference, ...layer.reference },
      final: { ...out.final, ...layer.final },
    });
  }
  // Upgrade only a greeting token; company references elsewhere remain intact.
  for (const phase of ["reference", "final"] as const) out[phase].body = out[phase].body.replace(/^(\s*(?:hi|hello|dear)\s+){{client}}(?=\s*[,!:\n])/i, "$1{{recipientName}}");
  return out;
}
export function automation(body: any) {
  strict(body, ["enabled", "sendTime", "timezone", "cadenceDays", "reference", "final"]);
  if (typeof body.enabled !== "boolean" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(body.sendTime) || !Number.isInteger(body.cadenceDays) || body.cadenceDays < 1 || body.cadenceDays > 30) fail(400, "Invalid automation settings.");
  const phases: RecordData = {};
  for (const phase of ["reference", "final"] as const) if (body[phase] !== undefined) {
    const p = body[phase];
    strict(p, ["enabled", "escalationDays", "subject", "body"]);
    if (typeof p.enabled !== "boolean" || !Number.isInteger(p.escalationDays) || p.escalationDays < 0 || p.escalationDays > 365) fail(400, "Invalid phase automation settings.");
    const subject = text(p.subject, 240, true), templateBody = text(p.body, 10000, true);
    if (/[\r\n]/.test(subject)) fail(400, "Subject must be a single line.");
    if ([subject, templateBody].some(t => (t.match(/{{.*?}}/g) ?? []).some(token => !["{{client}}", "{{firstName}}", "{{lastName}}", "{{recipientName}}", "{{post}}", "{{date}}", "{{type}}", "{{deadline}}"].includes(token)))) fail(400, "Unsupported template placeholder.");
    phases[phase] = { enabled: p.enabled, escalationDays: p.escalationDays, subject, body: templateBody };
  }
  return { enabled: body.enabled, sendTime: body.sendTime, timezone: timezone(body.timezone), cadenceDays: body.cadenceDays, ...phases };
}
export const fields = [
  "title", "type", "ownerId", "brief", "caption", "description", "hashtags",
  "platforms", "placements", "previewSpecId", "profileHandle", "profileName",
  "adHeadline", "adCta", "destinationUrl", "displayUrl",
  "productionDueDate", "productionDueTime", "plannedAt", "timezone", "campaignId",
  "expectedAssetFileNames", "assetLink", "firstComment",
];
export function editable(body: any, creating = false): RecordData {
  strict(body, [...fields, ...(creating ? [] : ["revision"])]);
  const out: RecordData = creating ? {
    caption: "", description: "", hashtags: [], platforms: [], placements: [],
    previewSpecId: null, profileHandle: null, profileName: null,
    adHeadline: null, adCta: null, destinationUrl: null, displayUrl: null,
    productionDueDate: null, productionDueTime: null, plannedAt: null, timezone: "Asia/Kolkata", campaignId: null,
    expectedAssetFileNames: [], assetLink: null, firstComment: null,
  } : {};
  if (body.productionDueTime && !body.productionDueDate) fail(400, "Provide a production date with its deadline time.");
  if (creating && ["title", "type", "ownerId", "brief"].some(k => body[k] === undefined)) fail(400, "Title, type, owner and brief are required.");
  for (const k of fields) {
    if (body[k] === undefined) continue;
    const v = body[k];
    if (["title", "brief", "caption", "description"].includes(k)) {
      const maxLen = k === "title" ? 240 : k === "description" ? 5000 : 10000;
      out[k] = text(v, maxLen, k === "title");
    }
    else if (k === "hashtags") {
      if (!Array.isArray(v) || v.length > MAX_HASHTAGS) fail(400, `Provide up to ${MAX_HASHTAGS} hashtags.`);
      const cleaned: string[] = [];
      for (const rawTag of v) {
        if (typeof rawTag !== "string") fail(400, "Hashtags must be text.");
        const trimmed = rawTag.trim();
        if (!trimmed) continue;
        if (trimmed.length > 100) fail(400, "Each hashtag must be 100 characters or fewer.");
        cleaned.push(trimmed.startsWith("#") ? trimmed : `#${trimmed}`);
      }
      out[k] = [...new Set(cleaned)];
    }
    else if (k === "placements") {
      if (!Array.isArray(v) || v.length > 20 || v.some(p => !SUPPORTED_PLACEMENTS.includes(p))) fail(400, "Invalid placements.");
      out[k] = [...new Set(v)];
    }
    else if (k === "adHeadline") {
      out[k] = v !== null && v !== "" ? text(v, 200, false) || null : null;
    }
    else if (k === "adCta") {
      if (v !== null && v !== "" && !SUPPORTED_CTAS.includes(v)) fail(400, "Invalid CTA label.");
      out[k] = v || null;
    }
    else if (k === "destinationUrl") {
      out[k] = v !== null && v !== "" ? https(v) : null;
    }
    else if (k === "assetLink") {
      out[k] = v !== null && v !== "" ? https(v) : null;
    }
    else if (k === "firstComment") {
      out[k] = v !== null && v !== "" ? text(v, 2000, false) || null : null;
    }
    else if (k === "expectedAssetFileNames") {
      if (v === null) { out[k] = []; }
      else {
        if (!Array.isArray(v) || v.length > 20) fail(400, "Provide up to 20 asset file names.");
        const cleaned: string[] = [];
        for (const rawName of v) {
          if (typeof rawName !== "string") fail(400, "Asset file names must be text.");
          const trimmed = rawName.trim();
          if (!trimmed) continue;
          if (trimmed.length > 200) fail(400, "Each asset file name must be 200 characters or fewer.");
          if (!cleaned.includes(trimmed)) cleaned.push(trimmed);
        }
        out[k] = cleaned;
      }
    }
    else if (k === "displayUrl") {
      out[k] = v !== null && v !== "" ? text(v, 200, false) || null : null;
    }
    else if (k === "previewSpecId") {
      if (v !== null && (typeof v !== "string" || !/^[a-z0-9_-]{1,64}$/i.test(v))) fail(400, "Invalid preview format.");
      out[k] = v;
    }
    else if (k === "profileHandle") {
      if (v !== null && v !== "") {
        const handle = text(v, 64, false);
        out[k] = handle ? (handle.startsWith("@") ? handle : `@${handle}`) : null;
      } else out[k] = null;
    }
    else if (k === "profileName") {
      out[k] = v !== null && v !== "" ? text(v, 100, false) || null : null;
    }
    else if (k === "type") { if (!SUPPORTED_TYPES.includes(v)) fail(400, "Invalid content type."); out[k] = v; }
    else if (k === "ownerId") { if (!safeKey(v)) fail(400, "Invalid owner."); out[k] = v; }
    else if (k === "campaignId") {
      if (v !== null && !safeKey(v)) fail(400, "Invalid campaign.");
      out[k] = v;
    }
    else if (k === "timezone") out[k] = timezone(v);
    else if (k === "platforms") {
      if (!Array.isArray(v) || v.length > SUPPORTED_PLATFORMS.length || v.some(p => !SUPPORTED_PLATFORMS.includes(p))) fail(400, "Invalid platforms.");
      out[k] = [...new Set(v)];
    } else if (k === "productionDueTime") {
      if (v !== null && (typeof v !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v))) fail(400, "Invalid production deadline time.");
      out[k] = v;
    } else if (k === "plannedAt") {
      if (v !== null && (typeof v !== "string" || !/T.*Z$/.test(v) || !Number.isFinite(Date.parse(v)))) fail(400, "Use an ISO UTC posting instant.");
      out[k] = v;
    } else {
      if (v !== null && (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v) || !Number.isFinite(Date.parse(v)) || new Date(v).toISOString().slice(0, 10) !== v)) fail(400, "Invalid production deadline.");
      out[k] = v;
    }
  }
  if (body.productionDueDate === null) out.productionDueTime = null;
  return out;
}
export const hasStudioDepartmentAccess = (user: RecordData) =>
  ["social", "design"].includes(String(user.department ?? "").trim().toLowerCase());
export function permissions(user: RecordData, client: RecordData, config: RecordData) {
  const admin = ["Admin", "Super Admin"].includes(user.role);
  const owner = ["Business Head", "BH", "CSM"].includes(user.role) && ids(client.ownerIds).includes(String(user.id));
  const manager = admin || owner;
  const editor = manager || (ids(user.assignedProjects).includes(client.name) &&
    (hasStudioDepartmentAccess(user) || [...ids(config.editorIds), ...ids(config.ownerIds)].includes(String(user.id))));
  return { manager, editor, admin };
}
export function projectAsset(raw: RecordData, external: boolean): RecordData {
  const out: RecordData = {
    id: String(raw.id),
    phase: raw.phase,
    kind: raw.kind,
    source: raw.source === "upload" ? "upload" : "link",
    label: String(raw.label ?? ""),
    url: raw.url ?? null,
    revision: Number(raw.revision ?? 1),
  };
  if (raw.fileName !== undefined) out.fileName = raw.fileName;
  if (raw.mimeType !== undefined) out.mimeType = raw.mimeType;
  if (raw.mediaKind !== undefined) out.mediaKind = raw.mediaKind;
  if (raw.sizeBytes !== undefined) out.sizeBytes = raw.sizeBytes;
  if (typeof raw.slideOrder === "number") out.slideOrder = raw.slideOrder;
  if (typeof raw.altText === "string" && raw.altText) out.altText = raw.altText;
  if (typeof raw.previewUrl === "string" && raw.previewUrl) out.previewUrl = raw.previewUrl;
  if (typeof raw.width === "number") out.width = raw.width;
  if (typeof raw.height === "number") out.height = raw.height;
  // Exact upload timestamp and actor attribution visible on both agency and client views
  const uploadedAt = typeof raw.uploadedAt === "number" ? raw.uploadedAt : (typeof raw.updatedAt === "number" ? raw.updatedAt : undefined);
  if (uploadedAt !== undefined) {
    out.uploadedAt = uploadedAt;
    out.uploadedAtIso = typeof raw.uploadedAtIso === "string" ? raw.uploadedAtIso : new Date(uploadedAt).toISOString();
  }
  if (typeof raw.uploadedByName === "string" && raw.uploadedByName) out.uploadedByName = raw.uploadedByName;
  if (raw.uploadedBySide === "client" || raw.uploadedBySide === "agency") out.uploadedBySide = raw.uploadedBySide;
  if (!external) {
    if (typeof raw.slideNote === "string" && raw.slideNote) out.slideNote = raw.slideNote;
    if (raw.uploadedBy !== undefined) out.uploadedBy = raw.uploadedBy;
    if (raw.updatedAt !== undefined) out.updatedAt = raw.updatedAt;
    if (raw.updatedBy !== undefined) out.updatedBy = raw.updatedBy;
    if (raw.history !== undefined) {
      out.history = values(raw.history).map(h => {
        const { objectPath: _op, ...safeHistory } = h;
        return safeHistory;
      });
    }
  }
  return out;
}
function sortProjectedAssets(list: RecordData[]): RecordData[] {
  return list.sort((a, b) => {
    const ao = typeof a.slideOrder === "number" ? a.slideOrder : Number.MAX_SAFE_INTEGER;
    const bo = typeof b.slideOrder === "number" ? b.slideOrder : Number.MAX_SAFE_INTEGER;
    if (ao !== bo) return ao - bo;
    return Number(a.updatedAt ?? 0) - Number(b.updatedAt ?? 0);
  });
}
export const PUBLISH_STATUSES = ["draft", "ready_to_publish", "scheduled", "published", "failed"] as const;
export type PublishStatus = (typeof PUBLISH_STATUSES)[number];

export function buildPublishingPayload(item: RecordData): RecordData {
  const existing = item.publishing && typeof item.publishing === "object" ? item.publishing : {};
  const derivedStatus: PublishStatus =
    PUBLISH_STATUSES.includes(existing.status)
      ? existing.status
      : item.scheduled
        ? "scheduled"
        : item.stage === "final_approved"
          ? "ready_to_publish"
          : "draft";
  return {
    status: derivedStatus,
    platforms: Array.isArray(item.platforms) ? item.platforms : [],
    placements: Array.isArray(item.placements) ? item.placements : [],
    accountHandle: item.profileHandle ?? null,
    scheduledAt: item.plannedAt ?? null,
    timezone: item.timezone ?? "Asia/Kolkata",
    caption: typeof item.caption === "string" ? item.caption : "",
    hashtags: Array.isArray(item.hashtags) ? item.hashtags : [],
    firstComment: item.firstComment ?? null,
    adHeadline: item.adHeadline ?? null,
    adCta: item.adCta ?? null,
    destinationUrl: item.destinationUrl ?? null,
    externalPostId: existing.externalPostId ?? null,
    externalPostUrl: existing.externalPostUrl ?? null,
    publishedAt: existing.publishedAt ?? null,
    lastError: existing.lastError ?? null,
  };
}

export function project(item: RecordData, external: boolean): RecordData {
  const common = [
    "id", "clientId", "title", "type", "caption", "description", "hashtags",
    "platforms", "placements", "previewSpecId", "profileHandle", "profileName",
    "adHeadline", "adCta", "destinationUrl", "displayUrl", "assetLink", "firstComment",
    "plannedAt", "timezone", "revision", "stage", "shared", "archived", "scheduled", "createdAt", "updatedAt",
    "inCalendar", "mergedIntoCalendarAt", "mergedIntoCalendarAtIso", "mergedIntoCalendarByName", "mergedIntoCalendarBySide",
  ];
  const result = Object.fromEntries([...common, ...(!external ? ["ownerId", "brief", "productionDueDate", "productionDueTime", "campaignId", "expectedAssetFileNames", "importedAt", "importedAtIso", "importedBy", "importedByName", "importedBySide"] : [])].map(k => [k, item[k] ?? null]));
  result.inCalendar = item.inCalendar === true;
  result.platforms = item.platforms ?? [];
  result.placements = Array.isArray(item.placements) ? item.placements : [];
  result.hashtags = Array.isArray(item.hashtags) ? item.hashtags : [];
  result.description = typeof item.description === "string" ? item.description : "";
  if (!external) {
    result.expectedAssetFileNames = Array.isArray(item.expectedAssetFileNames) ? item.expectedAssetFileNames : [];
  }
  result.publishing = buildPublishingPayload(item);
  // A client sees submitted snapshots, never unpublished asset replacements or internal slide notes.
  // For shared BAU calendar items that do not yet have a reference approval snapshot, expose mapped
  // calendar reference assets so the client can click and preview them directly from the shared calendar.
  const externalAssets = (() => {
    const snapAssets = Object.entries(item.approvals ?? {}).flatMap(([phase, approval]) =>
      values((approval as RecordData).snapshot?.assets).map(a => projectAsset({ ...a, phase }, true))
    );
    const hasRefSnapshot = Boolean(item.approvals?.reference?.snapshot?.assets && Object.keys(item.approvals.reference.snapshot.assets).length > 0);
    if (item.inCalendar === true && item.shared === true && !hasRefSnapshot) {
      const calRefs = values(item.assets)
        .filter(a => a.phase === "reference")
        .map(a => projectAsset(a, true));
      return [...calRefs, ...snapAssets];
    }
    return snapAssets;
  })();
  result.assets = sortProjectedAssets(
    external ? externalAssets : values(item.assets).map(a => projectAsset(a, false))
  );
  result.approvals = Object.fromEntries(Object.entries(item.approvals ?? {}).map(([phase, a]) => {
    const approval = a as RecordData;
    const safeSnapshot = approval.snapshot
      ? {
          ...approval.snapshot,
          assets: sortProjectedAssets(values(approval.snapshot.assets).map(sa => projectAsset({ ...sa, phase }, external))),
        }
      : undefined;
    if (external) {
      const projectedApproval = Object.fromEntries(
        [
          "revision", "approverUid", "status", "reviewAction", "minorChanges", "requiresReReview", "rework", "feedback",
          "decidedAt", "decidedAtIso", "decidedByName", "decidedBySide",
          "requestedAt", "requestedAtIso", "requestedByName", "requestedBySide",
        ].filter(k => approval[k] !== undefined).map(k => [k, approval[k]])
      );
      if (safeSnapshot) projectedApproval.snapshot = safeSnapshot;
      return [phase, projectedApproval];
    }
    return [phase, safeSnapshot ? { ...approval, snapshot: safeSnapshot } : approval];
  }));
  result.feedbackRounds = values(item.feedbackRounds)
    .map((r: RecordData) => ({
      ...r,
      items: Array.isArray(r.items) ? r.items : values(r.items),
      elementsToRetain: Array.isArray(r.elementsToRetain) ? r.elementsToRetain : [],
    }))
    .sort((a: RecordData, b: RecordData) => Number(b.submittedAt ?? 0) - Number(a.submittedAt ?? 0));
  return result;
}
export function invalidate(item: RecordData, phase = "reference") {
  item.scheduled = null;
  if (phase === "reference") { item.approvals = {}; item.stage = "internal_draft"; }
  else { delete item.approvals?.final; item.stage = item.approvals?.reference?.status === "approved" ? "in_production" : "internal_draft"; }
}
export function audit(item: RecordData, actor: string, action: string, now: number, details?: RecordData) {
  item.activity ??= {};
  item.activity[randomUUID()] = { actor, action, at: now, revision: item.revision, ...(details ? { details: structuredClone(details) } : {}) };
}

/** Calendar-day urgency in the posting zone, without assuming every day is 24h. */
export function studioUrgency(item: RecordData, now = Date.now(), escalationDays = 3): "none" | "near" | "overdue" {
  if (!item.plannedAt || item.archived || item.scheduled || item.stage === "final_approved") return "none";
  const instant = Date.parse(item.plannedAt);
  if (!Number.isFinite(instant)) return "none";
  if (instant < now) return "overdue";
  const formatter = new Intl.DateTimeFormat("en-US", { timeZone: item.timezone ?? "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" });
  const ordinal = (timestamp: number) => {
    const parts = Object.fromEntries(formatter.formatToParts(timestamp).map(p => [p.type, p.value]));
    return Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)) / 86400000;
  };
  return ordinal(instant) - ordinal(now) <= escalationDays ? "near" : "none";
}
