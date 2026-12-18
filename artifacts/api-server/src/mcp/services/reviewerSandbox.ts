import { createInMemoryDraftStore, type McpDraftStore } from "./draftService";
import { createInMemoryActivityStore, type McpActivityStore } from "./activityService";
import {
  createInMemoryChecklistDraftStore,
  type ChecklistDraftStore,
} from "../tools/checklistTools";
import {
  createInMemoryTemplateDraftStore,
  type TemplateDraftStore,
} from "../tools/templateTools";
import type { McpTaskWriter } from "./taskCreationService";
import type { McpDataReader, PmtClient, PmtUser } from "../types";

export const REVIEWER_SANDBOX_UID = "mcp-reviewer-sandbox";
export const REVIEWER_SANDBOX_EMAIL = "reviewer.sandbox@ethinos.com";

export interface ReviewerSandboxRuntime {
  reader: McpDataReader;
  draftStore: McpDraftStore;
  checklistDraftStore: ChecklistDraftStore;
  templateDraftStore: TemplateDraftStore;
  taskWriter: McpTaskWriter;
  activityStore: McpActivityStore;
  reviewerUser: PmtUser;
  reset(): void;
}

function buildInitialSyntheticDb(): Record<string, unknown> {
  const users: PmtUser[] = [
    {
      id: "syn-u1",
      name: "Maya Patel (Reviewer)",
      email: REVIEWER_SANDBOX_EMAIL,
      role: "Manager",
      department: "Digital Strategy",
      region: "India",
      assignedProjects: ["Northstar Outdoor Gear", "Harborline Coffee Roasters"],
      active: true,
      timezone: "Asia/Kolkata",
    },
    {
      id: "syn-u2",
      name: "Arjun Rao",
      email: "arjun.sandbox@ethinos.com",
      role: "Executive",
      department: "Digital Strategy",
      region: "India",
      assignedProjects: ["Northstar Outdoor Gear", "Harborline Coffee Roasters"],
      active: true,
      timezone: "Asia/Kolkata",
    },
    {
      id: "syn-u3",
      name: "Clara Chen",
      email: "clara.sandbox@ethinos.com",
      role: "Snr Executive",
      department: "Content",
      region: "India",
      assignedProjects: ["Northstar Outdoor Gear"],
      active: true,
      timezone: "Asia/Kolkata",
    },
  ];

  const clients: PmtClient[] = [
    {
      id: "syn-northstar",
      name: "Northstar Outdoor Gear",
      entityName: "Northstar Retail Synthetic Ltd",
    },
    {
      id: "syn-harborline",
      name: "Harborline Coffee Roasters",
      entityName: "Harborline Foods Synthetic Inc",
    },
  ];

  return {
    users,
    clients,
    departments: ["Digital Strategy", "Content", "Analytics"],
    taskCategories: [
      { name: "General", departments: [] },
      { name: "Campaign Brief", departments: ["Digital Strategy", "Content"] },
      { name: "Analytics Report", departments: ["Digital Strategy", "Analytics"] },
    ],
    "clientLogs/syn-northstar": {
      "syn-task-1": {
        id: "syn-task-1",
        taskKey: "syn-task-1",
        name: "Q1 Campaign Performance Report",
        comment: "Compile synthetic Q1 channel metrics for Northstar Outdoor Gear",
        category: "Analytics Report",
        status: "Pending",
        assigneeId: "syn-u2",
        assigneeName: "Arjun Rao",
        creatorId: "syn-u1",
        creatorName: "Maya Patel (Reviewer)",
        creatorRole: "Manager",
        date: "18th Dec 2026",
        dueDate: "23rd Dec 2026",
        departments: ["Digital Strategy"],
        visibility: "internal",
      },
    },
    "clientLogs/syn-harborline": {},
    "clientLogs/__personal__": {},
    "clientLogs/__ethinos__": {},
  };
}

/**
 * Create an isolated synthetic-data runtime for OpenAI Plugin Directory reviewers.
 * Guarantees ZERO access to live Ethinos Firebase clients, staff, or task logs.
 */
export function createReviewerSandboxRuntime(): ReviewerSandboxRuntime {
  let db = buildInitialSyntheticDb();
  let keySeq = 0;
  const draftStore = createInMemoryDraftStore();
  const checklistDraftStore = createInMemoryChecklistDraftStore();
  const templateDraftStore = createInMemoryTemplateDraftStore();
  const activityStore = createInMemoryActivityStore();

  const reader: McpDataReader = {
    async read<T = unknown>(path: string): Promise<T> {
      return (db[path] ?? null) as T;
    },
  };

  const taskWriter: McpTaskWriter = {
    generatePushKey(clientId: string) {
      return `-Ksyn_${clientId}_${++keySeq}`;
    },
    async commitMultiPathUpdate(updates: Record<string, unknown>) {
      for (const [path, val] of Object.entries(updates)) {
        const parts = path.split("/");
        if (parts[0] === "clientLogs" && parts.length === 3) {
          const bucketKey = `clientLogs/${parts[1]}`;
          const bucket = (db[bucketKey] as Record<string, unknown>) ?? {};
          bucket[parts[2]] = val;
          db[bucketKey] = bucket;
        }
      }
    },
  };

  const reviewerUser = (db.users as PmtUser[])[0];

  return {
    reader,
    draftStore,
    checklistDraftStore,
    templateDraftStore,
    taskWriter,
    activityStore,
    reviewerUser,
    reset() {
      db = buildInitialSyntheticDb();
      keySeq = 0;
    },
  };
}
