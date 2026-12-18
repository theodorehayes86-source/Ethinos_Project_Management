import { isTaskVisibleToUser } from "./permissionService";
import type { DuplicateWarning } from "../schemas/draftSchema";
import type { McpDataReader, PmtUser } from "../types";

function tokenize(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((t) => t.length >= 2),
  );
}

export function computeNameSimilarity(a: string, b: string): number {
  const normA = a.trim().toLowerCase();
  const normB = b.trim().toLowerCase();
  if (!normA || !normB) return 0;
  if (normA === normB) return 1;
  const tokA = tokenize(normA);
  const tokB = tokenize(normB);
  if (tokA.size === 0 || tokB.size === 0) return 0;
  let intersection = 0;
  for (const t of tokA) {
    if (tokB.has(t)) intersection += 1;
  }
  const union = tokA.size + tokB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export interface DuplicateCheckCandidate {
  tempId: string;
  clientId: string;
  name: string;
  assigneeId?: string | number | null;
  dueDate?: string | null;
}

export async function detectPotentialDuplicates(
  reader: McpDataReader,
  user: PmtUser,
  candidates: DuplicateCheckCandidate[],
): Promise<DuplicateWarning[]> {
  const uniqueClientIds = [...new Set(candidates.map((c) => c.clientId).filter(Boolean))];
  if (uniqueClientIds.length === 0) return [];

  const buckets = new Map<string, Record<string, unknown>>();
  await Promise.all(
    uniqueClientIds.map(async (cid) => {
      const raw = await reader.read<Record<string, unknown> | null>(`clientLogs/${cid}`);
      if (raw && typeof raw === "object") {
        buckets.set(cid, raw);
      }
    }),
  );

  const warnings: DuplicateWarning[] = [];
  for (const cand of candidates) {
    const bucket = buckets.get(cand.clientId);
    if (!bucket || !cand.name.trim()) continue;

    for (const [key, val] of Object.entries(bucket)) {
      if (!val || typeof val !== "object") continue;
      const existing = val as Record<string, unknown>;
      if (!isTaskVisibleToUser(existing, cand.clientId, user)) continue;
      if (String(existing.status ?? "") === "Done") continue;

      const existingName = String(existing.name ?? "");
      const similarity = computeNameSimilarity(cand.name, existingName);
      if (similarity < 0.65) continue;

      const sameAssignee =
        cand.assigneeId !== undefined &&
        cand.assigneeId !== null &&
        String(existing.assigneeId ?? "") === String(cand.assigneeId);
      const sameDueDate =
        Boolean(cand.dueDate) && String(existing.dueDate ?? "") === String(cand.dueDate);

      const reasons: string[] = [
        similarity === 1
          ? "Identical active task title in the same client"
          : `Similar active task title (${Math.round(similarity * 100)}% overlap)`,
      ];
      if (sameAssignee) reasons.push("same assignee");
      if (sameDueDate) reasons.push("same due date");

      warnings.push({
        tempId: cand.tempId,
        draftTaskName: cand.name,
        clientId: cand.clientId,
        existingTaskId: String(existing.id ?? key),
        existingTaskName: existingName,
        existingStatus: String(existing.status ?? "Pending"),
        existingAssigneeName: existing.assigneeName ? String(existing.assigneeName) : null,
        existingDueDate: existing.dueDate ? String(existing.dueDate) : null,
        similarity: Number(similarity.toFixed(2)),
        reason: reasons.join("; "),
      });
    }
  }

  return warnings;
}
