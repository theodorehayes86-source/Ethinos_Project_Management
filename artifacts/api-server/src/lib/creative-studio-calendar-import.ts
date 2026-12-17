import ExcelJS from "exceljs";
import { fromZonedTime } from "date-fns-tz";
import {
  fail,
  https,
  MAX_HASHTAGS,
  SUPPORTED_CTAS,
  SUPPORTED_PLACEMENTS,
  SUPPORTED_PLATFORMS,
  SUPPORTED_TYPES,
  timezone,
  type RecordData,
} from "./creative-studio";

export const MAX_CALENDAR_IMPORT_ROWS = 500;

export type CalendarImportFieldSpec = {
  key:
    | "title"
    | "type"
    | "platforms"
    | "placements"
    | "plannedDate"
    | "plannedTime"
    | "timezone"
    | "brief"
    | "caption"
    | "description"
    | "hashtags"
    | "productionDueDate"
    | "productionDueTime"
    | "adHeadline"
    | "adCta"
    | "destinationUrl"
    | "ownerEmail"
    | "assetFileNames"
    | "assetLink"
    | "firstComment"
    | "accountHandle";
  label: string;
  required: boolean;
  aliases: readonly string[];
  example: string;
  description: string;
};

export const CALENDAR_IMPORT_SCHEMA: readonly CalendarImportFieldSpec[] = [
  { key: "title", label: "Title", required: true, aliases: ["title", "post title", "deliverable", "content title", "name", "topic"], example: "Diwali Launch Hero Banner", description: "Deliverable title (max 240 chars)" },
  { key: "type", label: "Content Type", required: true, aliases: ["type", "content type", "format", "deliverable type"], example: "Banner", description: `One of: ${SUPPORTED_TYPES.join(", ")}` },
  { key: "platforms", label: "Platforms", required: false, aliases: ["platforms", "platform", "channel", "channels"], example: "Instagram, Facebook", description: `Comma-separated from: ${SUPPORTED_PLATFORMS.join(", ")}` },
  { key: "placements", label: "Placements", required: false, aliases: ["placements", "placement", "ad placement"], example: "meta_fb_page_cover", description: `Comma-separated placement IDs (e.g. meta_ig_feed_square, yt_channel_banner, x_header_banner)` },
  { key: "plannedDate", label: "Planned Date", required: false, aliases: ["planned date", "post date", "go live date", "live date", "date", "publish date", "plannedat"], example: "2026-11-01", description: "YYYY-MM-DD go-live date" },
  { key: "plannedTime", label: "Planned Time", required: false, aliases: ["planned time", "post time", "go live time", "time"], example: "10:00", description: "HH:MM 24-hour time in the row timezone (default 10:00)" },
  { key: "timezone", label: "Timezone", required: false, aliases: ["timezone", "tz", "time zone"], example: "Asia/Kolkata", description: "IANA timezone (defaults to client timezone)" },
  { key: "assetFileNames", label: "Asset File Name(s)", required: false, aliases: ["asset file name", "asset file names", "asset filename", "asset filenames", "file name", "file names", "filename", "filenames", "asset name", "asset names", "media file", "media files"], example: "diwali_hero_01.png", description: "Comma-separated media filenames to auto-match when uploading assets (e.g. post_01.png, slide_02.png)" },
  { key: "assetLink", label: "Asset / Reference Link", required: false, aliases: ["asset link", "asset / reference link", "reference link", "drive link", "figma link", "canva link", "creative link", "media link", "asset url"], example: "https://drive.google.com/file/d/example", description: "Optional HTTPS link to asset, Drive folder, Figma, or Canva file" },
  { key: "brief", label: "Brief", required: false, aliases: ["brief", "creative brief", "objective", "notes"], example: "Festive launch hero banner highlighting 20% offer", description: "Internal creative brief" },
  { key: "caption", label: "Caption", required: false, aliases: ["caption", "copy", "post copy", "post caption"], example: "Celebrate the festive season with us!", description: "Post caption / copy" },
  { key: "firstComment", label: "First Comment", required: false, aliases: ["first comment", "pinned comment", "comment"], example: "Shop the festive edit via link in bio!", description: "Optional first comment for future social auto-publishing" },
  { key: "description", label: "Description", required: false, aliases: ["description", "details", "alt description"], example: "Warm gold festive palette with product focus", description: "Deliverable description" },
  { key: "hashtags", label: "Hashtags", required: false, aliases: ["hashtags", "tags"], example: "#Diwali2026, #FestiveLaunch", description: `Comma-separated hashtags (up to ${MAX_HASHTAGS})` },
  { key: "accountHandle", label: "Account Handle", required: false, aliases: ["account handle", "handle", "social handle", "page handle", "profile handle", "channel handle"], example: "@ethinosbrand", description: "Target social handle for preview and future auto-publishing" },
  { key: "productionDueDate", label: "Production Due Date", required: false, aliases: ["production due date", "due date", "internal due date", "deadline"], example: "2026-10-28", description: "YYYY-MM-DD internal production deadline" },
  { key: "productionDueTime", label: "Production Due Time", required: false, aliases: ["production due time", "due time", "deadline time"], example: "17:00", description: "HH:MM internal deadline time" },
  { key: "adHeadline", label: "Ad Headline", required: false, aliases: ["ad headline", "headline"], example: "Shop the Festive Edit", description: "Optional paid ad headline" },
  { key: "adCta", label: "Ad CTA", required: false, aliases: ["ad cta", "cta", "call to action"], example: "SHOP_NOW", description: `Optional CTA from: ${SUPPORTED_CTAS.join(", ")}` },
  { key: "destinationUrl", label: "Destination URL", required: false, aliases: ["destination url", "landing page", "url", "link"], example: "https://example.com/festive", description: "Optional HTTPS landing URL" },
  { key: "ownerEmail", label: "Owner Email", required: false, aliases: ["owner email", "owner", "assignee", "assignee email"], example: "designer@ethinos.com", description: "Staff editor email (defaults to importer)" },
] as const;

export function normalizeAssetFileKey(name: string): { exact: string; stem: string } {
  const base = String(name || "").trim().split(/[\\/]/).pop() ?? "";
  const exact = base.toLowerCase();
  const stem = exact.replace(/\.[^.]+$/, "");
  return { exact, stem };
}

export function matchAssetFileName(uploadedName: string, expectedNames: readonly string[]): boolean {
  if (!uploadedName || !expectedNames?.length) return false;
  const up = normalizeAssetFileKey(uploadedName);
  if (!up.exact) return false;
  for (const raw of expectedNames) {
    const exp = normalizeAssetFileKey(raw);
    if (!exp.exact) continue;
    if (up.exact === exp.exact) return true;
    if (up.stem && exp.stem && up.stem === exp.stem) return true;
  }
  return false;
}

export type CalendarColumnMapping = Partial<Record<CalendarImportFieldSpec["key"], string>>;

function escapeCsvCell(val: string): string {
  if (/[",\r\n]/.test(val)) return `"${val.replace(/"/g, '""')}"`;
  return val;
}

export function generateCalendarTemplateCsv(): string {
  const headers = CALENDAR_IMPORT_SCHEMA.map(f => escapeCsvCell(f.label)).join(",");
  const example = CALENDAR_IMPORT_SCHEMA.map(f => escapeCsvCell(f.example)).join(",");
  return `${headers}\r\n${example}\r\n`;
}

export async function generateCalendarTemplateXlsx(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Ethinos Flow Pro — Creative Studio";
  wb.created = new Date();

  const sheet = wb.addWorksheet("Content Calendar");
  sheet.columns = CALENDAR_IMPORT_SCHEMA.map(f => ({
    header: f.label,
    key: f.key,
    width: Math.max(f.label.length + 4, 20),
  }));
  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true };
  const exampleObj: Record<string, string> = {};
  for (const f of CALENDAR_IMPORT_SCHEMA) exampleObj[f.key] = f.example;
  sheet.addRow(exampleObj);

  const guide = wb.addWorksheet("Schema Guide");
  guide.columns = [
    { header: "Column Name", key: "label", width: 22 },
    { header: "Field Key", key: "key", width: 20 },
    { header: "Required", key: "required", width: 12 },
    { header: "Example", key: "example", width: 32 },
    { header: "Accepted Values & Notes", key: "description", width: 65 },
  ];
  guide.getRow(1).font = { bold: true };
  for (const f of CALENDAR_IMPORT_SCHEMA) {
    guide.addRow({
      label: f.label,
      key: f.key,
      required: f.required ? "Yes" : "No",
      example: f.example,
      description: f.description,
    });
  }

  const arrBuf = await wb.xlsx.writeBuffer();
  return Buffer.from(arrBuf);
}

/** RFC-4180 CSV parser supporting quoted fields, escaped quotes, BOM, and CRLF/LF. */
export function parseCsvBuffer(buf: Buffer): { headers: string[]; rows: Record<string, string>[] } {
  let text = buf.toString("utf8");
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const records: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell.trim());
      cell = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell.trim());
      if (row.some(c => c !== "")) records.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell.trim());
    if (row.some(c => c !== "")) records.push(row);
  }

  if (records.length === 0) return { headers: [], rows: [] };
  const headers = records[0].map((h, idx) => h || `Column ${idx + 1}`);
  const rows: Record<string, string>[] = [];
  for (let r = 1; r < records.length; r++) {
    const rec = records[r];
    const obj: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]] = rec[c] ?? "";
    }
    rows.push(obj);
  }
  return { headers, rows };
}

function cellToString(val: unknown): string {
  if (val === null || val === undefined) return "";
  if (val instanceof Date) {
    return val.toISOString().slice(0, 10);
  }
  if (typeof val === "object") {
    const obj = val as Record<string, any>;
    if (typeof obj.text === "string") return obj.text.trim();
    if (Array.isArray(obj.richText)) return obj.richText.map((p: any) => String(p?.text ?? "")).join("").trim();
    if (obj.result !== undefined) return cellToString(obj.result);
    if (typeof obj.hyperlink === "string") return obj.hyperlink.trim();
  }
  return String(val).trim();
}

export async function parseSpreadsheetBuffer(
  buf: Buffer,
  formatKey: "xlsx" | "csv"
): Promise<{ headers: string[]; rows: Record<string, string>[] }> {
  if (formatKey === "csv") return parseCsvBuffer(buf);

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as any);
  const sheet = wb.worksheets[0];
  if (!sheet || sheet.rowCount === 0) return { headers: [], rows: [] };

  const headerRow = sheet.getRow(1);
  const headers: string[] = [];
  const maxCols = Math.min(headerRow.cellCount || sheet.columnCount || 0, 100);
  for (let c = 1; c <= maxCols; c++) {
    const label = cellToString(headerRow.getCell(c).value);
    if (label) headers.push(label);
    else headers.push(`Column ${c}`);
  }
  // Trim trailing empty placeholder headers
  while (headers.length > 0 && headers[headers.length - 1].startsWith("Column ") && !cellToString(headerRow.getCell(headers.length).value)) {
    headers.pop();
  }
  if (!headers.length) return { headers: [], rows: [] };

  const rows: Record<string, string>[] = [];
  for (let r = 2; r <= sheet.rowCount; r++) {
    const rowObj = sheet.getRow(r);
    const parsed: Record<string, string> = {};
    let hasAny = false;
    for (let c = 0; c < headers.length; c++) {
      const val = cellToString(rowObj.getCell(c + 1).value);
      if (val !== "") hasAny = true;
      parsed[headers[c]] = val;
    }
    if (hasAny) rows.push(parsed);
  }
  return { headers, rows };
}

const normHeader = (h: string) => h.trim().toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ");

export function suggestColumnMapping(headers: string[], override?: RecordData | null): {
  suggestedMapping: CalendarColumnMapping;
  appliedMapping: CalendarColumnMapping;
} {
  const suggested: CalendarColumnMapping = {};
  const headerByNorm = new Map<string, string>();
  for (const h of headers) {
    const n = normHeader(h);
    if (n && !headerByNorm.has(n)) headerByNorm.set(n, h);
  }

  for (const field of CALENDAR_IMPORT_SCHEMA) {
    const candidates = [field.key.toLowerCase(), normHeader(field.label), ...field.aliases.map(normHeader)];
    for (const cand of candidates) {
      const matched = headerByNorm.get(cand);
      if (matched) {
        suggested[field.key] = matched;
        break;
      }
    }
  }

  const applied: CalendarColumnMapping = { ...suggested };
  if (override && typeof override === "object" && !Array.isArray(override)) {
    const validKeys = new Set(CALENDAR_IMPORT_SCHEMA.map(f => f.key));
    const headerSet = new Set(headers);
    for (const [k, v] of Object.entries(override)) {
      if (!validKeys.has(k as any)) continue;
      if (v === null || v === "") {
        delete applied[k as CalendarImportFieldSpec["key"]];
      } else if (typeof v === "string" && headerSet.has(v)) {
        applied[k as CalendarImportFieldSpec["key"]] = v;
      } else {
        fail(400, `Mapped column "${String(v)}" for field "${k}" does not exist in the uploaded spreadsheet.`);
      }
    }
  }

  return { suggestedMapping: suggested, appliedMapping: applied };
}

export type ValidatedCalendarImportRow = {
  rowNumber: number;
  valid: boolean;
  errors: string[];
  raw: Record<string, string>;
  parsed: RecordData | null;
};

const TYPE_LOOKUP = new Map(SUPPORTED_TYPES.map(t => [t.toLowerCase(), t]));
const PLATFORM_LOOKUP = new Map(SUPPORTED_PLATFORMS.map(p => [p.toLowerCase(), p]));
const PLACEMENT_LOOKUP = new Map(SUPPORTED_PLACEMENTS.map(p => [p.toLowerCase(), p]));
const CTA_LOOKUP = new Map(SUPPORTED_CTAS.map(c => [c.toLowerCase(), c]));

function splitList(raw: string): string[] {
  return raw
    .split(/[,;|\n]+/)
    .map(s => s.trim())
    .filter(Boolean);
}

function isValidIsoDate(val: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) return false;
  const ts = Date.parse(val);
  return Number.isFinite(ts) && new Date(ts).toISOString().slice(0, 10) === val;
}

export function validateCalendarImportRows(
  rows: Record<string, string>[],
  mapping: CalendarColumnMapping,
  opts: {
    defaultTimezone: string;
    defaultOwnerId: string;
    authorizedEditorsByEmail: Map<string, string>;
  }
): ValidatedCalendarImportRow[] {
  if (rows.length > MAX_CALENDAR_IMPORT_ROWS) {
    fail(400, `Calendar import supports up to ${MAX_CALENDAR_IMPORT_ROWS} rows per upload.`);
  }

  const getVal = (row: Record<string, string>, key: CalendarImportFieldSpec["key"]): string => {
    const col = mapping[key];
    return col ? String(row[col] ?? "").trim() : "";
  };

  return rows.map((raw, idx) => {
    const rowNumber = idx + 2; // 1-based with header row at 1
    const errors: string[] = [];

    const title = getVal(raw, "title");
    if (!title) errors.push("Title is required.");
    else if (title.length > 240) errors.push("Title must be 240 characters or fewer.");

    const rawType = getVal(raw, "type");
    const matchedType = TYPE_LOOKUP.get(rawType.toLowerCase());
    if (!rawType) errors.push("Content Type is required.");
    else if (!matchedType) errors.push(`Unsupported content type "${rawType}". Use: ${SUPPORTED_TYPES.join(", ")}.`);

    const platforms: string[] = [];
    const rawPlatforms = getVal(raw, "platforms");
    if (rawPlatforms) {
      for (const token of splitList(rawPlatforms)) {
        const matched = PLATFORM_LOOKUP.get(token.toLowerCase());
        if (!matched) errors.push(`Unsupported platform "${token}".`);
        else if (!platforms.includes(matched)) platforms.push(matched);
      }
    }

    const placements: string[] = [];
    const rawPlacements = getVal(raw, "placements");
    if (rawPlacements) {
      for (const token of splitList(rawPlacements)) {
        const matched = PLACEMENT_LOOKUP.get(token.toLowerCase());
        if (!matched) errors.push(`Unsupported placement "${token}".`);
        else if (!placements.includes(matched)) placements.push(matched);
      }
    }

    let tz = opts.defaultTimezone || "Asia/Kolkata";
    const rawTz = getVal(raw, "timezone");
    if (rawTz) {
      try {
        tz = timezone(rawTz);
      } catch {
        errors.push(`Invalid timezone "${rawTz}".`);
      }
    }

    let plannedAt: string | null = null;
    const rawPlannedDate = getVal(raw, "plannedDate");
    const rawPlannedTime = getVal(raw, "plannedTime");
    if (rawPlannedDate) {
      if (/^\d{4}-\d{2}-\d{2}T.*Z$/.test(rawPlannedDate) && Number.isFinite(Date.parse(rawPlannedDate))) {
        plannedAt = rawPlannedDate;
      } else if (isValidIsoDate(rawPlannedDate)) {
        const timeStr = rawPlannedTime || "10:00";
        if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(timeStr)) {
          errors.push(`Invalid planned time "${timeStr}". Use HH:MM (24-hour).`);
        } else {
          try {
            plannedAt = fromZonedTime(`${rawPlannedDate}T${timeStr}:00`, tz).toISOString();
          } catch {
            errors.push(`Could not resolve planned date/time "${rawPlannedDate} ${timeStr}" in timezone "${tz}".`);
          }
        }
      } else {
        errors.push(`Invalid planned date "${rawPlannedDate}". Use YYYY-MM-DD.`);
      }
    } else if (rawPlannedTime) {
      errors.push("Provide a Planned Date when Planned Time is set.");
    }

    let productionDueDate: string | null = null;
    let productionDueTime: string | null = null;
    const rawDueDate = getVal(raw, "productionDueDate");
    const rawDueTime = getVal(raw, "productionDueTime");
    if (rawDueDate) {
      if (!isValidIsoDate(rawDueDate)) errors.push(`Invalid production due date "${rawDueDate}". Use YYYY-MM-DD.`);
      else productionDueDate = rawDueDate;
    }
    if (rawDueTime) {
      if (!productionDueDate) errors.push("Provide a Production Due Date with Production Due Time.");
      else if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(rawDueTime)) errors.push(`Invalid production due time "${rawDueTime}". Use HH:MM.`);
      else productionDueTime = rawDueTime;
    }

    const brief = getVal(raw, "brief");
    const caption = getVal(raw, "caption");
    const description = getVal(raw, "description");
    if (brief.length > 10000) errors.push("Brief exceeds 10,000 characters.");
    if (caption.length > 10000) errors.push("Caption exceeds 10,000 characters.");
    if (description.length > 5000) errors.push("Description exceeds 5,000 characters.");

    const hashtags: string[] = [];
    const rawHashtags = getVal(raw, "hashtags");
    if (rawHashtags) {
      const list = splitList(rawHashtags);
      if (list.length > MAX_HASHTAGS) errors.push(`Provide up to ${MAX_HASHTAGS} hashtags.`);
      for (const tag of list) {
        const cleaned = tag.startsWith("#") ? tag : `#${tag}`;
        if (cleaned.length > 100) errors.push(`Hashtag "${cleaned}" exceeds 100 characters.`);
        else if (!hashtags.includes(cleaned)) hashtags.push(cleaned);
      }
    }

    const adHeadline = getVal(raw, "adHeadline") || null;
    if (adHeadline && adHeadline.length > 200) errors.push("Ad Headline must be 200 characters or fewer.");

    let adCta: string | null = null;
    const rawCta = getVal(raw, "adCta");
    if (rawCta) {
      const matched = CTA_LOOKUP.get(rawCta.toLowerCase());
      if (!matched) errors.push(`Unsupported Ad CTA "${rawCta}".`);
      else adCta = matched;
    }

    let destinationUrl: string | null = null;
    const rawDestUrl = getVal(raw, "destinationUrl");
    if (rawDestUrl) {
      try {
        destinationUrl = https(rawDestUrl);
      } catch {
        errors.push(`Invalid destination URL "${rawDestUrl}". Use an HTTPS URL.`);
      }
    }

    const expectedAssetFileNames: string[] = [];
    const rawAssetFiles = getVal(raw, "assetFileNames");
    if (rawAssetFiles) {
      const list = splitList(rawAssetFiles);
      if (list.length > 20) errors.push("Provide up to 20 asset file names per row.");
      for (const name of list) {
        if (name.length > 200) errors.push(`Asset file name "${name.slice(0, 40)}..." exceeds 200 characters.`);
        else if (!expectedAssetFileNames.includes(name)) expectedAssetFileNames.push(name);
      }
    }

    let assetLink: string | null = null;
    const rawAssetLink = getVal(raw, "assetLink");
    if (rawAssetLink) {
      try {
        assetLink = https(rawAssetLink);
      } catch {
        errors.push(`Invalid asset link "${rawAssetLink}". Use an HTTPS URL.`);
      }
    }

    const firstComment = getVal(raw, "firstComment") || null;
    if (firstComment && firstComment.length > 2000) errors.push("First Comment exceeds 2,000 characters.");

    let profileHandle: string | null = null;
    const rawHandle = getVal(raw, "accountHandle");
    if (rawHandle) {
      if (rawHandle.length > 64) errors.push("Account Handle must be 64 characters or fewer.");
      else profileHandle = rawHandle.startsWith("@") ? rawHandle : `@${rawHandle}`;
    }

    let ownerId = opts.defaultOwnerId;
    const rawOwnerEmail = getVal(raw, "ownerEmail").toLowerCase();
    if (rawOwnerEmail) {
      const resolved = opts.authorizedEditorsByEmail.get(rawOwnerEmail);
      if (!resolved) errors.push(`Owner "${rawOwnerEmail}" is not an authorized active editor for this client.`);
      else ownerId = resolved;
    }

    if (errors.length > 0) {
      return { rowNumber, valid: false, errors, raw, parsed: null };
    }

    return {
      rowNumber,
      valid: true,
      errors: [],
      raw,
      parsed: {
        title,
        type: matchedType!,
        ownerId,
        brief,
        caption,
        description,
        hashtags,
        platforms,
        placements,
        previewSpecId: placements[0] ?? null,
        profileHandle,
        profileName: null,
        adHeadline,
        adCta,
        destinationUrl,
        displayUrl: null,
        productionDueDate,
        productionDueTime,
        plannedAt,
        timezone: tz,
        expectedAssetFileNames,
        assetLink,
        firstComment,
      },
    };
  });
}
