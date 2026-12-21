import { z } from "zod";
import { format, isValid, parse } from "date-fns";
import type { FieldBehaviour } from "../types";

export const PMT_TASK_SCHEMA_VERSION = "2026-12-18.1";

export const PMT_TASK_STATUSES = ["Pending", "WIP", "Done", "On Hold"] as const;
export const PMT_REPEAT_FREQUENCIES = ["Once", "Daily", "Weekly", "Monthly"] as const;
export const PMT_MONTHLY_MODES = ["nth-weekday", "specific-date"] as const;
export const PMT_WEEKEND_RULES = ["none", "previous-friday", "next-monday"] as const;
export const PMT_VISIBILITIES = ["internal", "client"] as const;
export const SYNTHETIC_CLIENT_IDS = ["__personal__", "__ethinos__"] as const;
export const DEFAULT_TIMEZONE = "Asia/Kolkata";

export function isSyntheticClientId(clientId: string): boolean {
  return clientId === "__personal__" || clientId === "__ethinos__";
}

/**
 * Parse either ISO (`yyyy-MM-dd`) or PMT display (`do MMM yyyy`, `d MMM yyyy`) dates.
 */
export function parsePmtDate(raw: unknown): Date | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  for (const pattern of ["yyyy-MM-dd", "do MMM yyyy", "d MMM yyyy", "dd MMM yyyy"]) {
    const parsed = parse(trimmed, pattern, new Date(2000, 0, 1));
    if (isValid(parsed)) {
      if (pattern === "yyyy-MM-dd" && format(parsed, "yyyy-MM-dd") !== trimmed) {
        continue;
      }
      return parsed;
    }
  }
  return null;
}

/**
 * Normalize a valid date string to PMT's canonical storage format (`do MMM yyyy`, e.g. `18th Dec 2026`).
 */
export function normalizePmtDate(raw: unknown): string | null {
  const d = parsePmtDate(raw);
  return d ? format(d, "do MMM yyyy") : null;
}

/**
 * Normalize a valid date string to ISO `yyyy-MM-dd` for range filtering and API responses.
 */
export function toIsoDateKey(raw: unknown): string | null {
  const d = parsePmtDate(raw);
  return d ? format(d, "yyyy-MM-dd") : null;
}

const pmtDateString = z
  .string()
  .trim()
  .refine((v) => parsePmtDate(v) !== null, {
    message: "Must be a valid date in YYYY-MM-DD or 'do MMM yyyy' format.",
  });

const time24hString = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Must be 24-hour HH:mm format.");

const stepSchema = z.object({
  id: z.string().min(1).optional(),
  label: z.string().trim().min(1).max(500),
  checked: z.boolean().default(false),
});

/**
 * Authoritative runtime Zod schema for creating a valid Ethinos Flow Pro task.
 * Mirrors actual PMT Add Task validation rules without inventing non-existent fields.
 */
export const PmtTaskInputSchema = z
  .object({
    clientId: z.string().trim().min(1, "Client is required."),
    name: z.string().trim().min(1, "Task name is required.").max(200),
    comment: z.string().trim().min(1, "Task description is required.").max(4000),
    category: z.string().trim().min(1, "Category is required.").max(120),
    assigneeId: z.union([z.string().trim().min(1), z.number()]),
    date: pmtDateString.optional(),
    dueDate: pmtDateString.nullable().optional(),
    status: z.enum(PMT_TASK_STATUSES).default("Pending"),
    repeatFrequency: z.enum(PMT_REPEAT_FREQUENCIES).default("Once"),
    repeatEnd: pmtDateString.nullable().optional(),
    repeatDays: z.array(z.number().int().min(0).max(6)).nullable().optional(),
    repeatMonthlyMode: z.enum(PMT_MONTHLY_MODES).nullable().optional(),
    repeatMonthlyWeek: z
      .number()
      .int()
      .refine((v) => [1, 2, 3, 4, -1].includes(v), "Must be 1, 2, 3, 4, or -1 (last).")
      .nullable()
      .optional(),
    repeatMonthlyDay: z.number().int().min(0).max(6).nullable().optional(),
    repeatDayOfMonth: z.number().int().min(1).max(28).nullable().optional(),
    repeatWeekendRule: z.enum(PMT_WEEKEND_RULES).nullable().optional(),
    departments: z.array(z.string().trim().min(1)).nullable().optional(),
    billable: z.boolean().optional(),
    estimatedMs: z.number().int().positive().max(1000 * 3600 * 1000).nullable().optional(),
    qcEnabled: z.boolean().default(false),
    qcAssigneeId: z.union([z.string().trim().min(1), z.number()]).nullable().optional(),
    reminderOffsets: z
      .array(z.string().regex(/^-?\d+$/, "Reminder offset must be an integer day offset string."))
      .nullable()
      .optional(),
    reminderTime: time24hString.nullable().optional(),
    reminderTimezone: z.string().trim().min(1).nullable().optional(),
    visibility: z.enum(PMT_VISIBILITIES).default("internal"),
    clientDescription: z.string().trim().max(4000).nullable().optional(),
    steps: z.array(stepSchema).max(50).optional(),
  })
  .superRefine((data, ctx) => {
    const startIso = data.date ? toIsoDateKey(data.date) : format(new Date(), "yyyy-MM-dd");
    if (data.dueDate) {
      const dueIso = toIsoDateKey(data.dueDate);
      if (startIso && dueIso && dueIso < startIso) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["dueDate"],
          message: "Due date cannot be earlier than the task start date.",
        });
      }
    }
    if (data.repeatFrequency !== "Once" && data.repeatEnd) {
      const endIso = toIsoDateKey(data.repeatEnd);
      if (startIso && endIso && endIso < startIso) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["repeatEnd"],
          message: "Recurrence end date cannot be earlier than the task start date.",
        });
      }
    }
    if (
      data.repeatFrequency === "Monthly" &&
      data.repeatMonthlyMode === "specific-date" &&
      !data.repeatDayOfMonth
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["repeatDayOfMonth"],
        message: "Day of month (1-28) is required for specific-date monthly repeats.",
      });
    }
    if (
      Array.isArray(data.reminderOffsets) &&
      data.reminderOffsets.length > 0 &&
      !data.dueDate
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["dueDate"],
        message: "A due date is required when reminder offsets are configured.",
      });
    }
    if (data.visibility === "client" && isSyntheticClientId(data.clientId)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["visibility"],
        message: "Personal and Ethinos Internal tasks cannot be shared with external clients.",
      });
    }
  });

export type PmtTaskInput = z.infer<typeof PmtTaskInputSchema>;

export interface TaskFieldDescriptor {
  field: string;
  label: string;
  type: string;
  required: boolean;
  behaviour: FieldBehaviour;
  description: string;
  defaultValue?: unknown;
  conditionalOn?: string;
  allowedValues?: readonly unknown[];
  dependencies?: string[];
}

export const PMT_TASK_FIELD_DESCRIPTORS: TaskFieldDescriptor[] = [
  {
    field: "clientId",
    label: "Client / Workspace",
    type: "string",
    required: true,
    behaviour: "resolve_from_pmt",
    description: "Authorised client ID resolved via search_clients, or '__personal__' / '__ethinos__'.",
    dependencies: ["assigneeId", "visibility", "billable"],
  },
  {
    field: "name",
    label: "Task Name",
    type: "string",
    required: true,
    behaviour: "generate_automatically",
    description: "Concise, action-oriented task title (1-200 characters).",
  },
  {
    field: "comment",
    label: "Task Description",
    type: "string",
    required: true,
    behaviour: "generate_automatically",
    description: "Clear operational task description and deliverables (1-4000 characters).",
  },
  {
    field: "category",
    label: "Category",
    type: "string",
    required: true,
    behaviour: "resolve_from_pmt",
    description: "Valid PMT task category from get_task_categories (universal or matching department).",
    dependencies: ["departments"],
  },
  {
    field: "assigneeId",
    label: "Assignee",
    type: "string | number",
    required: true,
    behaviour: "apply_approved_default",
    defaultValue: "authenticated employee",
    description:
      "Active staff member eligible for assignment to the selected client (resolved via search_users). Defaults to the authenticated employee when unspecified.",
    dependencies: ["clientId"],
  },
  {
    field: "date",
    label: "Task Start Date",
    type: "date (YYYY-MM-DD or 'do MMM yyyy')",
    required: true,
    behaviour: "apply_approved_default",
    defaultValue: "today (Asia/Kolkata)",
    description: "Start date for the task. Defaults to today in the employee's timezone.",
  },
  {
    field: "dueDate",
    label: "Due Date",
    type: "date (YYYY-MM-DD or 'do MMM yyyy') | null",
    required: false,
    behaviour: "conditionally_required",
    conditionalOn: "Required when reminderOffsets are set; never invent a deadline if unstated.",
    defaultValue: null,
    description: "Target completion date.",
    dependencies: ["reminderOffsets"],
  },
  {
    field: "status",
    label: "Status",
    type: "enum",
    required: true,
    behaviour: "apply_approved_default",
    defaultValue: "Pending",
    allowedValues: PMT_TASK_STATUSES,
    description: "Initial task status.",
  },
  {
    field: "repeatFrequency",
    label: "Repeat Frequency",
    type: "enum",
    required: true,
    behaviour: "apply_approved_default",
    defaultValue: "Once",
    allowedValues: PMT_REPEAT_FREQUENCIES,
    description: "Recurrence cadence.",
    dependencies: ["repeatEnd", "repeatDays", "repeatMonthlyMode", "repeatDayOfMonth"],
  },
  {
    field: "repeatEnd",
    label: "Repeat End Date",
    type: "date | null",
    required: false,
    behaviour: "optional",
    conditionalOn: "Applies when repeatFrequency is not 'Once'; must be on or after date.",
    defaultValue: null,
    description: "Final date for generating recurring occurrences.",
  },
  {
    field: "repeatDays",
    label: "Weekly Repeat Days",
    type: "number[] | null",
    required: false,
    behaviour: "conditionally_required",
    conditionalOn: "Applies when repeatFrequency is 'Weekly' (0=Mon..6=Sun, default Mon-Fri).",
    defaultValue: null,
    description: "Weekdays for weekly recurring tasks.",
  },
  {
    field: "repeatDayOfMonth",
    label: "Monthly Specific Day",
    type: "integer (1-28) | null",
    required: false,
    behaviour: "conditionally_required",
    conditionalOn: "Required when repeatFrequency is 'Monthly' and repeatMonthlyMode is 'specific-date'.",
    defaultValue: null,
    description: "Day of month (1-28) for specific-date monthly repeats.",
  },
  {
    field: "departments",
    label: "Departments",
    type: "string[] | null",
    required: false,
    behaviour: "apply_approved_default",
    description: "Departments with visibility on this task; defaults to the authenticated employee's department.",
  },
  {
    field: "billable",
    label: "Billable",
    type: "boolean",
    required: true,
    behaviour: "apply_approved_default",
    defaultValue: true,
    conditionalOn: "Always false for '__ethinos__' internal workspace.",
    description: "Whether time logged against this task is billable.",
  },
  {
    field: "estimatedMs",
    label: "Estimated Duration (ms)",
    type: "integer | null",
    required: false,
    behaviour: "optional",
    defaultValue: null,
    description: "Optional estimated duration in milliseconds.",
  },
  {
    field: "qcEnabled",
    label: "QC Review Enabled",
    type: "boolean",
    required: true,
    behaviour: "apply_approved_default",
    defaultValue: false,
    description: "Whether internal Quality Check review is required before completion.",
  },
  {
    field: "qcAssigneeId",
    label: "QC Reviewer",
    type: "string | number | null",
    required: false,
    behaviour: "optional",
    conditionalOn: "Applies only when qcEnabled is true.",
    defaultValue: null,
    description: "Staff member assigned to perform QC review.",
  },
  {
    field: "visibility",
    label: "Client Visibility",
    type: "enum",
    required: true,
    behaviour: "apply_approved_default",
    defaultValue: "internal",
    allowedValues: PMT_VISIBILITIES,
    conditionalOn: "Forced 'internal' for '__personal__' and '__ethinos__'.",
    description: "Controls whether the task is internal-only or shared to the Client Portal.",
  },
  {
    field: "clientDescription",
    label: "Client-Facing Description",
    type: "string | null",
    required: false,
    behaviour: "optional",
    conditionalOn: "Applies only when visibility is 'client'; never copied from internal comment.",
    defaultValue: null,
    description: "Optional description shown in the Client Portal.",
  },
  {
    field: "steps",
    label: "Subtask Steps",
    type: "Array<{ label: string, checked?: boolean }>",
    required: false,
    behaviour: "optional",
    defaultValue: [],
    description: "Optional checklist sub-steps within the task.",
  },
  {
    field: "id",
    label: "Task ID",
    type: "string",
    required: true,
    behaviour: "system_generated",
    description: "Firebase push key generated atomically on creation (id === taskKey).",
  },
  {
    field: "creatorId",
    label: "Creator",
    type: "string | number",
    required: true,
    behaviour: "system_generated",
    description: "Derived strictly from the authenticated OAuth employee record.",
  },
];
