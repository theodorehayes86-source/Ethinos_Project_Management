import {
  DEFAULT_TIMEZONE,
  PMT_MONTHLY_MODES,
  PMT_REPEAT_FREQUENCIES,
  PMT_TASK_FIELD_DESCRIPTORS,
  PMT_TASK_SCHEMA_VERSION,
  PMT_TASK_STATUSES,
  PMT_VISIBILITIES,
  PMT_WEEKEND_RULES,
  isSyntheticClientId,
} from "../schemas/taskSchema";
import {
  canUserUpdateClient,
  filterCategoriesForDepartment,
  isManagementRole,
  normalizeCategories,
  normalizeCollection,
} from "./permissionService";
import {
  getDefaultAiConnectorConfig,
  resolveEffectivePolicy,
  type AiConnectorConfig,
} from "./configService";
import type { McpDataReader, PmtClient, PmtUser } from "../types";

export interface EffectiveTaskSchemaOptions {
  clientId?: string;
  department?: string;
  taskType?: "task" | "recurring";
  config?: AiConnectorConfig;
}

export async function getEffectiveTaskSchema(
  reader: McpDataReader,
  user: PmtUser,
  options: EffectiveTaskSchemaOptions = {},
) {
  const [rawCategories, rawDepartments, rawClients] = await Promise.all([
    reader.read("taskCategories"),
    reader.read("departments"),
    options.clientId ? reader.read("clients") : Promise.resolve(null),
  ]);

  const allCategories = normalizeCategories(rawCategories);
  const departments = Array.isArray(rawDepartments)
    ? rawDepartments.map((d) => String(d).trim()).filter(Boolean)
    : rawDepartments && typeof rawDepartments === "object"
      ? Object.values(rawDepartments as Record<string, unknown>)
          .map((d) => String(d).trim())
          .filter(Boolean)
      : [];

  let resolvedClient: PmtClient | null = null;
  if (options.clientId) {
    if (options.clientId === "__personal__") {
      resolvedClient = { id: "__personal__", name: "Personal", synthetic: true };
    } else if (options.clientId === "__ethinos__") {
      resolvedClient = { id: "__ethinos__", name: "Ethinos Internal", synthetic: true };
    } else {
      const clients = normalizeCollection<PmtClient>(rawClients);
      const found = clients.find((c) => String(c.id) === String(options.clientId));
      if (!found || !canUserUpdateClient(user, found)) {
        throw new Error("Requested client is unavailable or not authorised for updates by this employee.");
      }
      resolvedClient = found;
    }
  }

  const effectiveDepartment = options.department?.trim() || user.department || null;
  const allowedCategories = filterCategoriesForDepartment(allCategories, effectiveDepartment).map(
    (c) => c.name,
  );
  const isSynthetic = Boolean(options.clientId && isSyntheticClientId(options.clientId));
  const isEthinosInternal = options.clientId === "__ethinos__";
  const canAssignOthers = isManagementRole(user.role);
  const config = options.config ?? getDefaultAiConnectorConfig();
  const policy = resolveEffectivePolicy(config, {
    clientId: options.clientId ?? null,
    department: effectiveDepartment,
  });
  const canShareWithClient = !isSynthetic && policy.allowClientVisibility;

  const fields = PMT_TASK_FIELD_DESCRIPTORS.map((descriptor) => {
    const extraRequired = policy.extraRequiredFields.has(descriptor.field);
    if (descriptor.field === "category") {
      return { ...descriptor, allowedValues: allowedCategories };
    }
    if (descriptor.field === "departments") {
      return {
        ...descriptor,
        required: descriptor.required || extraRequired,
        allowedValues: departments,
        defaultValue: effectiveDepartment ? [effectiveDepartment] : [],
      };
    }
    if (descriptor.field === "billable") {
      return { ...descriptor, defaultValue: isEthinosInternal ? false : policy.defaultBillable };
    }
    if (descriptor.field === "qcEnabled") {
      return { ...descriptor, defaultValue: policy.defaultQcEnabled };
    }
    if (descriptor.field === "visibility" && !canShareWithClient) {
      return { ...descriptor, allowedValues: ["internal"] as const, defaultValue: "internal" };
    }
    if (descriptor.field === "assigneeId" && !canAssignOthers) {
      return {
        ...descriptor,
        behaviour: "apply_approved_default" as const,
        defaultValue: user.id,
        description: "Execution roles create tasks assigned to themselves.",
      };
    }
    if (extraRequired) {
      return {
        ...descriptor,
        required: true,
        behaviour: "required_from_employee" as const,
      };
    }
    return descriptor;
  });

  const requiredFields = fields
    .filter((f) => f.required && f.behaviour !== "system_generated")
    .map((f) => f.field);

  const optionalFields = fields.filter((f) => !f.required).map((f) => f.field);

  const conditionalRequirements = [
    {
      field: "dueDate",
      condition: "Required when reminderOffsets is non-empty.",
    },
    {
      field: "repeatEnd",
      condition: "When repeatFrequency is not 'Once' and repeatEnd is supplied, repeatEnd must be >= date.",
    },
    {
      field: "repeatDayOfMonth",
      condition: "Required (1-28) when repeatFrequency is 'Monthly' and repeatMonthlyMode is 'specific-date'.",
    },
    {
      field: "visibility",
      condition: "Must remain 'internal' for '__personal__' and '__ethinos__' workspaces.",
    },
    {
      field: "billable",
      condition: "Forced to false for '__ethinos__' internal workspace.",
    },
  ];

  return {
    schemaVersion: PMT_TASK_SCHEMA_VERSION,
    context: {
      clientId: resolvedClient?.id ?? null,
      clientName: resolvedClient?.name ?? null,
      department: effectiveDepartment,
      taskType: options.taskType ?? "task",
      timezone: user.timezone || DEFAULT_TIMEZONE,
    },
    permissions: {
      role: user.role,
      canAssignOthers,
      canShareWithClient,
      canDeleteTasks: false,
    },
    requiredFields,
    optionalFields,
    conditionalRequirements,
    defaults: {
      status: "Pending",
      repeatFrequency: "Once",
      billable: isEthinosInternal ? false : policy.defaultBillable,
      qcEnabled: policy.defaultQcEnabled,
      visibility: "internal",
      departments: effectiveDepartment ? [effectiveDepartment] : [],
      reminderTime: policy.defaultReminderTime,
      reminderTimezone: user.timezone || DEFAULT_TIMEZONE,
      ...(canAssignOthers ? {} : { assigneeId: user.id }),
    },
    allowedValues: {
      statuses: PMT_TASK_STATUSES,
      repeatFrequencies: PMT_REPEAT_FREQUENCIES,
      monthlyModes: PMT_MONTHLY_MODES,
      weekendRules: PMT_WEEKEND_RULES,
      visibilities: !canShareWithClient ? (["internal"] as const) : PMT_VISIBILITIES,
      categories: allowedCategories,
      departments,
    },
    fields,
  };
}
