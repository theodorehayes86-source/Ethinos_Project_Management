import { addDays, differenceInCalendarDays, format } from "date-fns";
import { toZonedTime } from "date-fns-tz";
import {
  DEFAULT_TIMEZONE,
  PmtTaskInputSchema,
  isSyntheticClientId,
  normalizePmtDate,
  parsePmtDate,
  toIsoDateKey,
} from "../schemas/taskSchema";
import type {
  DraftTaskItem,
  DuplicateWarning,
  TaskDraftRecord,
  ValidationIssue,
} from "../schemas/draftSchema";
import {
  filterCategoriesForDepartment,
  getAssignableUsers,
  getQcReviewersForClient,
  getWritableClients,
  isManagementRole,
  normalizeCategories,
  normalizeCollection,
} from "./permissionService";
import { detectPotentialDuplicates } from "./duplicateDetection";
import {
  getDefaultAiConnectorConfig,
  resolveEffectivePolicy,
  type AiConnectorConfig,
} from "./configService";
import type { AuthenticatedMcpContext, McpDataReader, PmtClient, PmtUser } from "../types";

export interface ResolvedDraftTask {
  tempId: string;
  clientId: string;
  clientName: string;
  name: string;
  comment: string;
  category: string;
  assigneeId: string | number;
  assigneeName: string;
  date: string; // canonical 'do MMM yyyy'
  dueDate: string | null;
  status: "Pending" | "WIP" | "Done" | "On Hold";
  repeatFrequency: "Once" | "Daily" | "Weekly" | "Monthly";
  repeatEnd: string | null;
  repeatDays: number[] | null;
  repeatMonthlyMode: "nth-weekday" | "specific-date" | null;
  repeatMonthlyWeek: number | null;
  repeatMonthlyDay: number | null;
  repeatDayOfMonth: number | null;
  repeatWeekendRule: "none" | "previous-friday" | "next-monday" | null;
  departments: string[] | null;
  billable: boolean;
  estimatedMs: number | null;
  qcEnabled: boolean;
  qcAssigneeId: string | number | null;
  qcAssigneeName: string | null;
  reminderOffsets: string[] | null;
  reminderTime: string | null;
  reminderTimezone: string | null;
  visibility: "internal" | "client";
  clientDescription: string | null;
  steps: Array<{ id: string; label: string; checked: boolean }>;
  appliedDefaults: string[];
}

export interface DraftValidationResult {
  valid: boolean;
  draftId: string;
  revision: number;
  schemaVersion: string;
  timezone: string;
  activeTaskCount: number;
  missingFields: ValidationIssue[];
  invalidFields: ValidationIssue[];
  ambiguousFields: ValidationIssue[];
  duplicateWarnings: DuplicateWarning[];
  resolvedTasks: ResolvedDraftTask[];
}

const WEEKDAY_NAMES = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
];

function resolveDateExpression(
  raw: string,
  timezone: string,
  nowMs: number,
  referenceDateIso: string | null,
): { formatted: string | null; ambiguousReason?: string } {
  const trimmed = raw.trim();
  const direct = normalizePmtDate(trimmed);
  if (direct) return { formatted: direct };

  const lower = trimmed.toLowerCase();
  const zonedToday = toZonedTime(new Date(nowMs), timezone);
  const refParsed = referenceDateIso ? parsePmtDate(referenceDateIso) : null;
  const isStaleReference =
    refParsed !== null && Math.abs(differenceInCalendarDays(zonedToday, refParsed)) > 1;

  if (lower === "today") {
    if (isStaleReference) {
      return {
        formatted: null,
        ambiguousReason: `Relative date "today" is ambiguous because the source reference date (${referenceDateIso}) is not today. Please confirm the exact date.`,
      };
    }
    return { formatted: format(zonedToday, "do MMM yyyy") };
  }

  if (lower === "tomorrow") {
    if (isStaleReference) {
      return {
        formatted: null,
        ambiguousReason: `Relative date "tomorrow" is ambiguous because the source reference date is ${referenceDateIso}. Please confirm the exact calendar date.`,
      };
    }
    return { formatted: format(addDays(zonedToday, 1), "do MMM yyyy") };
  }

  const nextMatch = lower.match(/^next\s+(sunday|monday|tuesday|wednesday|thursday|friday|saturday)$/);
  if (nextMatch) {
    if (isStaleReference) {
      return {
        formatted: null,
        ambiguousReason: `Relative date "${trimmed}" is ambiguous relative to source date ${referenceDateIso}. Please confirm the exact calendar date.`,
      };
    }
    const targetDay = WEEKDAY_NAMES.indexOf(nextMatch[1]);
    const currentDay = zonedToday.getDay();
    let delta = (targetDay - currentDay + 7) % 7;
    if (delta === 0) delta = 7;
    return { formatted: format(addDays(zonedToday, delta), "do MMM yyyy") };
  }

  return { formatted: null };
}

function mergeWithShared(item: DraftTaskItem, shared: TaskDraftRecord["sharedFields"]): DraftTaskItem {
  return {
    ...item,
    clientId: item.clientId ?? shared.clientId ?? null,
    clientName: item.clientName ?? shared.clientName ?? null,
    department: item.department ?? shared.department ?? null,
    departments: item.departments ?? shared.departments ?? null,
    category: item.category ?? shared.category ?? null,
    assigneeId: item.assigneeId ?? shared.assigneeId ?? null,
    assigneeName: item.assigneeName ?? shared.assigneeName ?? null,
    date: item.date ?? shared.date ?? null,
    dueDate: item.dueDate ?? shared.dueDate ?? null,
    repeatFrequency: item.repeatFrequency ?? shared.repeatFrequency ?? null,
    repeatEnd: item.repeatEnd ?? shared.repeatEnd ?? null,
    billable: item.billable ?? shared.billable ?? null,
    qcEnabled: item.qcEnabled ?? shared.qcEnabled ?? null,
    qcAssigneeId: item.qcAssigneeId ?? shared.qcAssigneeId ?? null,
    visibility: item.visibility ?? shared.visibility ?? null,
  };
}

export async function validateTaskDraft(
  reader: McpDataReader,
  ctx: AuthenticatedMcpContext,
  draft: TaskDraftRecord,
  now = () => Date.now(),
  config?: AiConnectorConfig,
): Promise<DraftValidationResult> {
  const effectiveConfig = config ?? getDefaultAiConnectorConfig();
  const [rawClients, rawUsers, rawDepartments, rawCategories] = await Promise.all([
    reader.read("clients"),
    reader.read("users"),
    reader.read("departments"),
    reader.read("taskCategories"),
  ]);

  const allClients = normalizeCollection<PmtClient>(rawClients);
  const authorisedClients = getWritableClients(ctx.user, allClients, true);
  const allUsers = normalizeCollection<PmtUser>(rawUsers);
  const allDepartments = Array.isArray(rawDepartments)
    ? rawDepartments.map((d) => String(d).trim()).filter(Boolean)
    : rawDepartments && typeof rawDepartments === "object"
      ? Object.values(rawDepartments as Record<string, unknown>)
          .map((d) => String(d).trim())
          .filter(Boolean)
      : [];
  const allCategories = normalizeCategories(rawCategories);

  const timezone = ctx.user.timezone || DEFAULT_TIMEZONE;
  const nowMs = now();
  const todayFormatted = format(toZonedTime(new Date(nowMs), timezone), "do MMM yyyy");
  const canAssignOthers = isManagementRole(ctx.user.role);

  const activeItems = draft.tasks.filter((t) => !t.removed);
  const issues: ValidationIssue[] = [];
  const resolvedTasks: ResolvedDraftTask[] = [];
  const duplicateCandidates: Array<{
    tempId: string;
    clientId: string;
    name: string;
    assigneeId?: string | number | null;
    dueDate?: string | null;
  }> = [];

  if (activeItems.length === 0) {
    issues.push({
      tempId: "draft",
      taskName: null,
      field: "tasks",
      dependencyOrder: 1,
      kind: "missing",
      message: "At least one task is required in the draft.",
    });
  }

  for (const rawItem of activeItems) {
    const item = mergeWithShared(rawItem, draft.sharedFields || {});
    const taskLabel = item.name?.trim() || null;
    const appliedDefaults: string[] = [];
    let hasTaskErrors = false;

    // ── Dependency 1: Client resolution ──────────────────────────────────────
    let resolvedClient: PmtClient | null = null;
    if (item.clientId) {
      resolvedClient =
        authorisedClients.find((c) => String(c.id) === String(item.clientId)) ?? null;
      if (!resolvedClient) {
        hasTaskErrors = true;
        issues.push({
          tempId: item.tempId,
          taskName: taskLabel,
          field: "clientId",
          dependencyOrder: 1,
          kind: "invalid",
          message: `You are not authorised to create tasks for client '${item.clientId}'. Only clients assigned to your account are permitted.`,
        });
      }
    } else if (item.clientName?.trim()) {
      const q = item.clientName.trim().toLowerCase();
      const exact = authorisedClients.find((c) => c.name.toLowerCase() === q) ?? null;
      if (exact) {
        resolvedClient = exact;
      } else {
        const partial = authorisedClients.filter(
          (c) =>
            c.name.toLowerCase().includes(q) ||
            (c.entityName || "").toLowerCase().includes(q),
        );
        if (partial.length === 1) {
          resolvedClient = partial[0];
        } else if (partial.length > 1) {
          hasTaskErrors = true;
          issues.push({
            tempId: item.tempId,
            taskName: taskLabel,
            field: "clientId",
            dependencyOrder: 1,
            kind: "ambiguous",
            message: `Multiple authorised clients match '${item.clientName}'. Please choose one.`,
            candidates: partial.slice(0, 8).map((c) => ({ id: c.id, name: c.name })),
          });
        } else {
          hasTaskErrors = true;
          issues.push({
            tempId: item.tempId,
            taskName: taskLabel,
            field: "clientId",
            dependencyOrder: 1,
            kind: "invalid",
            message: `No authorised client matched '${item.clientName}'.`,
          });
        }
      }
    } else {
      hasTaskErrors = true;
      issues.push({
        tempId: item.tempId,
        taskName: taskLabel,
        field: "clientId",
        dependencyOrder: 1,
        kind: "missing",
        message: "Which client or workspace should this task be created under?",
        candidates: authorisedClients.slice(0, 10).map((c) => ({ id: c.id, name: c.name })),
      });
    }

    // ── Dependency 2: Department resolution ──────────────────────────────────
    let resolvedDepartments: string[] = [];
    if (Array.isArray(item.departments) && item.departments.length > 0) {
      resolvedDepartments = item.departments.map((d) => d.trim()).filter(Boolean);
    } else if (item.department?.trim()) {
      resolvedDepartments = [item.department.trim()];
    } else if (ctx.user.department) {
      resolvedDepartments = [ctx.user.department];
      appliedDefaults.push(`departments: [${ctx.user.department}]`);
    }

    if (allDepartments.length > 0) {
      const invalidDepts = resolvedDepartments.filter(
        (d) => d !== "All" && !allDepartments.includes(d),
      );
      if (invalidDepts.length > 0) {
        hasTaskErrors = true;
        issues.push({
          tempId: item.tempId,
          taskName: taskLabel,
          field: "departments",
          dependencyOrder: 2,
          kind: "invalid",
          message: `Unknown department(s): ${invalidDepts.join(", ")}.`,
          allowedValues: allDepartments,
        });
      }
    }

    // ── Dependency 3: Category resolution ────────────────────────────────────
    const primaryDept = resolvedDepartments[0] ?? ctx.user.department ?? null;
    const validCategories = filterCategoriesForDepartment(allCategories, primaryDept).map(
      (c) => c.name,
    );
    let resolvedCategory: string | null = null;
    if (!item.category?.trim()) {
      hasTaskErrors = true;
      issues.push({
        tempId: item.tempId,
        taskName: taskLabel,
        field: "category",
        dependencyOrder: 3,
        kind: "missing",
        message: "Which PMT task category applies to this task?",
        allowedValues: validCategories,
      });
    } else {
      const match = validCategories.find(
        (c) => c.toLowerCase() === item.category!.trim().toLowerCase(),
      );
      if (match) {
        resolvedCategory = match;
      } else {
        hasTaskErrors = true;
        issues.push({
          tempId: item.tempId,
          taskName: taskLabel,
          field: "category",
          dependencyOrder: 3,
          kind: "invalid",
          message: `Category '${item.category}' is not valid for department '${primaryDept ?? "All"}'.`,
          allowedValues: validCategories,
        });
      }
    }

    // ── Dependency 4: Assignee resolution ────────────────────────────────────
    const assignableUsers = getAssignableUsers(ctx.user, allUsers, resolvedClient);
    let resolvedAssignee: PmtUser | null = null;
    if (item.assigneeId !== null && item.assigneeId !== undefined && String(item.assigneeId).trim() !== "") {
      resolvedAssignee =
        assignableUsers.find((u) => String(u.id) === String(item.assigneeId)) ?? null;
      if (!resolvedAssignee) {
        hasTaskErrors = true;
        issues.push({
          tempId: item.tempId,
          taskName: taskLabel,
          field: "assigneeId",
          dependencyOrder: 4,
          kind: "invalid",
          message: !canAssignOthers && String(item.assigneeId) !== String(ctx.user.id)
            ? "You do not have permission to assign tasks to other employees. Your role can only assign tasks to yourself."
            : `Assignee '${item.assigneeId}' is not eligible for assignment on this client.`,
          candidates: assignableUsers.slice(0, 8).map((u) => ({ id: u.id, name: u.name, extra: u.role })),
        });
      }
    } else if (item.assigneeName?.trim()) {
      const q = item.assigneeName.trim().toLowerCase();
      const exact = assignableUsers.find((u) => u.name.toLowerCase() === q) ?? null;
      if (exact) {
        resolvedAssignee = exact;
      } else {
        const partial = assignableUsers.filter(
          (u) => u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q),
        );
        if (partial.length === 1) {
          resolvedAssignee = partial[0];
        } else if (partial.length > 1) {
          hasTaskErrors = true;
          issues.push({
            tempId: item.tempId,
            taskName: taskLabel,
            field: "assigneeId",
            dependencyOrder: 4,
            kind: "ambiguous",
            message: `Multiple assignable employees match '${item.assigneeName}'. Please choose one.`,
            candidates: partial.slice(0, 8).map((u) => ({ id: u.id, name: u.name, extra: u.department ?? null })),
          });
        } else {
          hasTaskErrors = true;
          issues.push({
            tempId: item.tempId,
            taskName: taskLabel,
            field: "assigneeId",
            dependencyOrder: 4,
            kind: "invalid",
            message: !canAssignOthers
              ? `You do not have permission to assign tasks to '${item.assigneeName}'. Your role can only assign tasks to yourself.`
              : `No assignable employee matched '${item.assigneeName}' for this client.`,
            candidates: assignableUsers.slice(0, 8).map((u) => ({ id: u.id, name: u.name, extra: u.role })),
          });
        }
      }
    } else {
      resolvedAssignee = ctx.user;
      appliedDefaults.push(`assignee: ${ctx.user.name} (defaulted to authenticated employee)`);
    }

    // ── Dependency 5: Remaining fields (name, comment, dates, defaults) ─────
    const name = item.name?.trim() || "";
    if (!name) {
      hasTaskErrors = true;
      issues.push({
        tempId: item.tempId,
        taskName: taskLabel,
        field: "name",
        dependencyOrder: 5,
        kind: "missing",
        message: "Task name is required.",
      });
    }

    const comment = item.comment?.trim() || "";
    if (!comment) {
      hasTaskErrors = true;
      issues.push({
        tempId: item.tempId,
        taskName: taskLabel,
        field: "comment",
        dependencyOrder: 5,
        kind: "missing",
        message: "Task description is required.",
      });
    }

    let resolvedDate = todayFormatted;
    if (item.date?.trim()) {
      const r = resolveDateExpression(item.date, timezone, nowMs, draft.referenceDate);
      if (r.ambiguousReason) {
        hasTaskErrors = true;
        issues.push({
          tempId: item.tempId,
          taskName: taskLabel,
          field: "date",
          dependencyOrder: 5,
          kind: "ambiguous",
          message: r.ambiguousReason,
        });
      } else if (!r.formatted) {
        hasTaskErrors = true;
        issues.push({
          tempId: item.tempId,
          taskName: taskLabel,
          field: "date",
          dependencyOrder: 5,
          kind: "invalid",
          message: `Start date '${item.date}' is not a valid date.`,
        });
      } else {
        resolvedDate = r.formatted;
      }
    } else {
      appliedDefaults.push(`date: ${todayFormatted} (${timezone})`);
    }

    let resolvedDueDate: string | null = null;
    if (item.dueDate?.trim()) {
      const r = resolveDateExpression(item.dueDate, timezone, nowMs, draft.referenceDate);
      if (r.ambiguousReason) {
        hasTaskErrors = true;
        issues.push({
          tempId: item.tempId,
          taskName: taskLabel,
          field: "dueDate",
          dependencyOrder: 5,
          kind: "ambiguous",
          message: r.ambiguousReason,
        });
      } else if (!r.formatted) {
        hasTaskErrors = true;
        issues.push({
          tempId: item.tempId,
          taskName: taskLabel,
          field: "dueDate",
          dependencyOrder: 5,
          kind: "invalid",
          message: `Due date '${item.dueDate}' is not a valid date.`,
        });
      } else {
        resolvedDueDate = r.formatted;
      }
    }

    let resolvedRepeatEnd: string | null = null;
    if (item.repeatEnd?.trim()) {
      const r = resolveDateExpression(item.repeatEnd, timezone, nowMs, draft.referenceDate);
      if (!r.formatted) {
        hasTaskErrors = true;
        issues.push({
          tempId: item.tempId,
          taskName: taskLabel,
          field: "repeatEnd",
          dependencyOrder: 5,
          kind: r.ambiguousReason ? "ambiguous" : "invalid",
          message: r.ambiguousReason || `Repeat end date '${item.repeatEnd}' is not valid.`,
        });
      } else {
        resolvedRepeatEnd = r.formatted;
      }
    }

    const startIso = toIsoDateKey(resolvedDate);
    if (resolvedDueDate) {
      const dueIso = toIsoDateKey(resolvedDueDate);
      if (startIso && dueIso && dueIso < startIso) {
        hasTaskErrors = true;
        issues.push({
          tempId: item.tempId,
          taskName: taskLabel,
          field: "dueDate",
          dependencyOrder: 5,
          kind: "invalid",
          message: "Due date cannot be earlier than the task start date.",
        });
      }
    }

    if (resolvedRepeatEnd && (item.repeatFrequency ?? "Once") !== "Once") {
      const endIso = toIsoDateKey(resolvedRepeatEnd);
      if (startIso && endIso && endIso < startIso) {
        hasTaskErrors = true;
        issues.push({
          tempId: item.tempId,
          taskName: taskLabel,
          field: "repeatEnd",
          dependencyOrder: 5,
          kind: "invalid",
          message: "Recurrence end date cannot be earlier than the task start date.",
        });
      }
    }

    if (resolvedClient && name) {
      duplicateCandidates.push({
        tempId: item.tempId,
        clientId: resolvedClient.id,
        name,
        assigneeId: resolvedAssignee?.id ?? null,
        dueDate: resolvedDueDate,
      });
    }

    if (hasTaskErrors || !resolvedClient || !resolvedCategory || !resolvedAssignee) {
      continue;
    }

    const isSynthetic = isSyntheticClientId(resolvedClient.id);
    const taskPolicy = resolveEffectivePolicy(effectiveConfig, {
      clientId: resolvedClient.id,
      department: primaryDept,
    });

    // Enforce admin-configured stricter required fields (department / client / global).
    let policyError = false;
    if (taskPolicy.extraRequiredFields.has("dueDate") && !resolvedDueDate) {
      policyError = true;
      issues.push({
        tempId: item.tempId,
        taskName: taskLabel,
        field: "dueDate",
        dependencyOrder: 5,
        kind: "missing",
        message: "A due date is required by AI Connector policy for this client or department.",
      });
    }
    if (taskPolicy.extraRequiredFields.has("estimatedMs") && !item.estimatedMs) {
      policyError = true;
      issues.push({
        tempId: item.tempId,
        taskName: taskLabel,
        field: "estimatedMs",
        dependencyOrder: 5,
        kind: "missing",
        message: "Estimated duration is required by AI Connector policy for this client or department.",
      });
    }
    if (taskPolicy.extraRequiredFields.has("departments") && resolvedDepartments.length === 0) {
      policyError = true;
      issues.push({
        tempId: item.tempId,
        taskName: taskLabel,
        field: "departments",
        dependencyOrder: 2,
        kind: "missing",
        message: "At least one department is required by AI Connector policy.",
      });
    }
    if ((item.visibility ?? "internal") === "client" && !taskPolicy.allowClientVisibility) {
      policyError = true;
      issues.push({
        tempId: item.tempId,
        taskName: taskLabel,
        field: "visibility",
        dependencyOrder: 5,
        kind: "invalid",
        message: "Client visibility is disabled for this client by AI Connector policy.",
      });
    }
    if (policyError) {
      continue;
    }

    const status = item.status ?? "Pending";
    if (!item.status) appliedDefaults.push("status: Pending");

    const repeatFrequency = item.repeatFrequency ?? "Once";
    if (!item.repeatFrequency) appliedDefaults.push("repeatFrequency: Once");

    const billable =
      resolvedClient.id === "__ethinos__" ? false : (item.billable ?? taskPolicy.defaultBillable);
    if (item.billable === null || item.billable === undefined) {
      appliedDefaults.push(`billable: ${billable}`);
    }

    const qcEnabled = item.qcEnabled ?? taskPolicy.defaultQcEnabled;
    if (item.qcEnabled === null || item.qcEnabled === undefined) {
      appliedDefaults.push(`qcEnabled: ${qcEnabled}`);
    }

    const visibility = item.visibility ?? "internal";
    if (!item.visibility) appliedDefaults.push("visibility: internal");

    let qcAssignee: PmtUser | null = null;
    if (qcEnabled && item.qcAssigneeId !== null && item.qcAssigneeId !== undefined && String(item.qcAssigneeId).trim() !== "") {
      const eligibleReviewers = getQcReviewersForClient(allUsers, resolvedClient);
      qcAssignee =
        eligibleReviewers.find((u) => String(u.id) === String(item.qcAssigneeId)) ?? null;
      if (!qcAssignee) {
        issues.push({
          tempId: item.tempId,
          taskName: taskLabel,
          field: "qcAssigneeId",
          dependencyOrder: 6,
          kind: "invalid",
          message: `QC reviewer '${item.qcAssigneeId}' is not an eligible QC reviewer for this client.`,
          candidates: eligibleReviewers.slice(0, 12).map((u) => ({ id: u.id, name: u.name, extra: u.role })),
        });
        continue;
      }
    }

    const candidateForZod = {
      clientId: resolvedClient.id,
      name,
      comment,
      category: resolvedCategory,
      assigneeId: resolvedAssignee.id,
      date: resolvedDate,
      dueDate: resolvedDueDate,
      status,
      repeatFrequency,
      repeatEnd: repeatFrequency !== "Once" ? resolvedRepeatEnd : null,
      repeatDays:
        repeatFrequency === "Weekly"
          ? (item.repeatDays && item.repeatDays.length > 0 ? item.repeatDays : [0, 1, 2, 3, 4])
          : null,
      repeatMonthlyMode: repeatFrequency === "Monthly" ? (item.repeatMonthlyMode ?? "nth-weekday") : null,
      repeatMonthlyWeek:
        repeatFrequency === "Monthly" && (item.repeatMonthlyMode ?? "nth-weekday") === "nth-weekday"
          ? (item.repeatMonthlyWeek ?? 1)
          : null,
      repeatMonthlyDay:
        repeatFrequency === "Monthly" && (item.repeatMonthlyMode ?? "nth-weekday") === "nth-weekday"
          ? (item.repeatMonthlyDay ?? 0)
          : null,
      repeatDayOfMonth:
        repeatFrequency === "Monthly" && item.repeatMonthlyMode === "specific-date"
          ? (item.repeatDayOfMonth ?? null)
          : null,
      repeatWeekendRule:
        repeatFrequency === "Monthly" && item.repeatMonthlyMode === "specific-date"
          ? (item.repeatWeekendRule ?? "none")
          : null,
      departments: resolvedDepartments.length > 0 ? resolvedDepartments : null,
      billable,
      estimatedMs: item.estimatedMs ?? null,
      qcEnabled,
      qcAssigneeId: qcEnabled ? (qcAssignee?.id ?? null) : null,
      reminderOffsets: item.reminderOffsets && item.reminderOffsets.length > 0 ? item.reminderOffsets : null,
      reminderTime:
        item.reminderOffsets && item.reminderOffsets.length > 0
          ? (item.reminderTime ?? "09:00")
          : null,
      reminderTimezone:
        item.reminderOffsets && item.reminderOffsets.length > 0
          ? (item.reminderTimezone ?? timezone)
          : null,
      visibility: isSynthetic ? (item.visibility ?? "internal") : visibility,
      clientDescription: visibility === "client" ? (item.clientDescription?.trim() || null) : null,
      steps: (item.steps ?? []).map((s, idx) => ({
        id: s.id || `step-${idx + 1}`,
        label: s.label.trim(),
        checked: Boolean(s.checked),
      })),
    };

    const parsed = PmtTaskInputSchema.safeParse(candidateForZod);
    if (!parsed.success) {
      for (const zIssue of parsed.error.issues) {
        issues.push({
          tempId: item.tempId,
          taskName: taskLabel,
          field: zIssue.path.join(".") || "task",
          dependencyOrder: 6,
          kind: "invalid",
          message: zIssue.message,
        });
      }
      continue;
    }

    resolvedTasks.push({
      tempId: item.tempId,
      clientId: resolvedClient.id,
      clientName: resolvedClient.name,
      name: parsed.data.name,
      comment: parsed.data.comment,
      category: parsed.data.category,
      assigneeId: resolvedAssignee.id,
      assigneeName: resolvedAssignee.name,
      date: resolvedDate,
      dueDate: resolvedDueDate,
      status: parsed.data.status,
      repeatFrequency: parsed.data.repeatFrequency,
      repeatEnd: parsed.data.repeatEnd ? normalizePmtDate(parsed.data.repeatEnd) : null,
      repeatDays: parsed.data.repeatDays ?? null,
      repeatMonthlyMode: parsed.data.repeatMonthlyMode ?? null,
      repeatMonthlyWeek: parsed.data.repeatMonthlyWeek ?? null,
      repeatMonthlyDay: parsed.data.repeatMonthlyDay ?? null,
      repeatDayOfMonth: parsed.data.repeatDayOfMonth ?? null,
      repeatWeekendRule: parsed.data.repeatWeekendRule ?? null,
      departments: parsed.data.departments ?? null,
      billable: parsed.data.billable ?? billable,
      estimatedMs: parsed.data.estimatedMs ?? null,
      qcEnabled: parsed.data.qcEnabled,
      qcAssigneeId: qcEnabled ? (qcAssignee?.id ?? null) : null,
      qcAssigneeName: qcEnabled ? (qcAssignee?.name ?? null) : null,
      reminderOffsets: parsed.data.reminderOffsets ?? null,
      reminderTime: parsed.data.reminderTime ?? null,
      reminderTimezone: parsed.data.reminderTimezone ?? null,
      visibility: parsed.data.visibility,
      clientDescription: parsed.data.clientDescription ?? null,
      steps: (parsed.data.steps ?? []).map((s, idx) => ({
        id: s.id || `step-${idx + 1}`,
        label: s.label,
        checked: Boolean(s.checked),
      })),
      appliedDefaults,
    });
  }

  const sortedIssues = [...issues].sort((a, b) => a.dependencyOrder - b.dependencyOrder);
  const duplicateWarnings = await detectPotentialDuplicates(reader, ctx.user, duplicateCandidates);

  return {
    valid: sortedIssues.length === 0 && resolvedTasks.length === activeItems.length && activeItems.length > 0,
    draftId: draft.draftId,
    revision: draft.revision,
    schemaVersion: draft.schemaVersion,
    timezone,
    activeTaskCount: activeItems.length,
    missingFields: sortedIssues.filter((i) => i.kind === "missing"),
    invalidFields: sortedIssues.filter((i) => i.kind === "invalid"),
    ambiguousFields: sortedIssues.filter((i) => i.kind === "ambiguous"),
    duplicateWarnings,
    resolvedTasks,
  };
}
