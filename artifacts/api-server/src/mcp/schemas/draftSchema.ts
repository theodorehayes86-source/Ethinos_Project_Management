import { z } from "zod";
import {
  PMT_MONTHLY_MODES,
  PMT_REPEAT_FREQUENCIES,
  PMT_TASK_STATUSES,
  PMT_VISIBILITIES,
  PMT_WEEKEND_RULES,
} from "./taskSchema";

export const DRAFT_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const CONFIRMATION_TTL_MS = 15 * 60 * 1000; // 15 minutes
export const IDEMPOTENCY_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export const DRAFT_SOURCE_TYPES = [
  "email",
  "message",
  "transcript",
  "brief",
  "document",
  "instruction",
] as const;

export type DraftSourceType = (typeof DRAFT_SOURCE_TYPES)[number];

export const DraftTaskStepSchema = z.object({
  id: z.string().min(1).optional(),
  label: z.string().trim().min(1).max(500),
  checked: z.boolean().optional(),
});

/**
 * Partial/incomplete task item stored inside a conversational draft before all mandatory
 * PMT fields are collected and resolved.
 */
export const DraftTaskItemInputSchema = z.object({
  tempId: z.string().trim().min(1).max(64).optional(),
  clientId: z.string().trim().max(120).nullable().optional(),
  clientName: z.string().trim().max(200).nullable().optional(),
  name: z.string().trim().max(200).nullable().optional(),
  comment: z.string().trim().max(4000).nullable().optional(),
  category: z.string().trim().max(120).nullable().optional(),
  assigneeId: z.union([z.string().trim().max(120), z.number()]).nullable().optional(),
  assigneeName: z.string().trim().max(200).nullable().optional(),
  date: z.string().trim().max(64).nullable().optional(),
  dueDate: z.string().trim().max(64).nullable().optional(),
  status: z.enum(PMT_TASK_STATUSES).nullable().optional(),
  repeatFrequency: z.enum(PMT_REPEAT_FREQUENCIES).nullable().optional(),
  repeatEnd: z.string().trim().max(64).nullable().optional(),
  repeatDays: z.array(z.number().int().min(0).max(6)).nullable().optional(),
  repeatMonthlyMode: z.enum(PMT_MONTHLY_MODES).nullable().optional(),
  repeatMonthlyWeek: z.number().int().nullable().optional(),
  repeatMonthlyDay: z.number().int().min(0).max(6).nullable().optional(),
  repeatDayOfMonth: z.number().int().min(1).max(28).nullable().optional(),
  repeatWeekendRule: z.enum(PMT_WEEKEND_RULES).nullable().optional(),
  departments: z.array(z.string().trim().min(1)).nullable().optional(),
  department: z.string().trim().max(120).nullable().optional(),
  billable: z.boolean().nullable().optional(),
  estimatedMs: z.number().int().positive().nullable().optional(),
  qcEnabled: z.boolean().nullable().optional(),
  qcAssigneeId: z.union([z.string().trim().max(120), z.number()]).nullable().optional(),
  reminderOffsets: z.array(z.string().trim().min(1)).nullable().optional(),
  reminderTime: z.string().trim().max(16).nullable().optional(),
  reminderTimezone: z.string().trim().max(64).nullable().optional(),
  visibility: z.enum(PMT_VISIBILITIES).nullable().optional(),
  clientDescription: z.string().trim().max(4000).nullable().optional(),
  steps: z.array(DraftTaskStepSchema).max(50).nullable().optional(),
  removed: z.boolean().optional(),
});

export type DraftTaskItem = z.infer<typeof DraftTaskItemInputSchema> & {
  tempId: string;
};

export const DraftSharedFieldsSchema = z.object({
  clientId: z.string().trim().max(120).nullable().optional(),
  clientName: z.string().trim().max(200).nullable().optional(),
  department: z.string().trim().max(120).nullable().optional(),
  departments: z.array(z.string().trim().min(1)).nullable().optional(),
  category: z.string().trim().max(120).nullable().optional(),
  assigneeId: z.union([z.string().trim().max(120), z.number()]).nullable().optional(),
  assigneeName: z.string().trim().max(200).nullable().optional(),
  date: z.string().trim().max(64).nullable().optional(),
  dueDate: z.string().trim().max(64).nullable().optional(),
  repeatFrequency: z.enum(PMT_REPEAT_FREQUENCIES).nullable().optional(),
  repeatEnd: z.string().trim().max(64).nullable().optional(),
  billable: z.boolean().nullable().optional(),
  qcEnabled: z.boolean().nullable().optional(),
  qcAssigneeId: z.union([z.string().trim().max(120), z.number()]).nullable().optional(),
  visibility: z.enum(PMT_VISIBILITIES).nullable().optional(),
});

export type DraftSharedFields = z.infer<typeof DraftSharedFieldsSchema>;

export interface DraftConfirmationRecord {
  tokenHash: string;
  revision: number;
  selectedTempIds: string[];
  confirmedAt: number;
  expiresAt: number;
  confirmedVia: "mcp_confirmation" | "pmt_review_page";
}

export interface CreatedTaskSummary {
  tempId: string;
  clientId: string;
  clientName: string;
  taskKey: string;
  id: string;
  name: string;
  assigneeName: string;
  dueDate: string | null;
}

export interface TaskDraftRecord {
  draftId: string;
  ownerUid: string;
  ownerUserId: string | number;
  ownerEmail: string;
  schemaVersion: string;
  revision: number;
  status: "open" | "confirmed" | "created" | "cancelled" | "expired";
  sourceType: DraftSourceType;
  sourceSummary: string | null;
  referenceDate: string | null;
  sharedFields: DraftSharedFields;
  tasks: DraftTaskItem[];
  confirmation: DraftConfirmationRecord | null;
  createdTasks: CreatedTaskSummary[] | null;
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
}

export interface IdempotencyRecord {
  keyHash: string;
  ownerUid: string;
  draftId: string;
  revision: number;
  status: "in_progress" | "completed";
  createdTasks: CreatedTaskSummary[];
  createdAt: number;
  expiresAt: number;
}

export interface ValidationIssue {
  tempId: string;
  taskName: string | null;
  field: string;
  dependencyOrder: number;
  kind: "missing" | "invalid" | "ambiguous";
  message: string;
  candidates?: Array<{ id?: string | number; name: string; extra?: string | null }>;
  allowedValues?: string[];
}

export interface DuplicateWarning {
  tempId: string;
  draftTaskName: string;
  clientId: string;
  existingTaskId: string;
  existingTaskName: string;
  existingStatus: string;
  existingAssigneeName: string | null;
  existingDueDate: string | null;
  similarity: number;
  reason: string;
}
