import { z } from "zod";

export const CHECKLIST_CADENCES = [
  "Daily",
  "Weekly",
  "Monthly",
  "Fortnightly",
  "Quarterly",
  "Once",
] as const;

export const CHECKLIST_APPLICABILITIES = [
  "any_client",
  "personal",
  "ethinos_internal",
  "",
] as const;

export const ChecklistQuestionInputSchema = z.object({
  text: z.string().trim().min(1).max(300),
  requiresInput: z.boolean().optional().default(false),
  inputLabel: z.string().trim().max(120).optional().default(""),
});

export const ChecklistDraftInputSchema = z.object({
  name: z.string().trim().max(160).optional(),
  departmentId: z.string().trim().max(120).optional(),
  cadence: z.enum(CHECKLIST_CADENCES).optional(),
  applicability: z.enum(CHECKLIST_APPLICABILITIES).optional(),
  questions: z.array(ChecklistQuestionInputSchema).max(60).optional(),
});

export type ChecklistDraftInput = z.infer<typeof ChecklistDraftInputSchema>;

export interface ChecklistDraftRecord {
  draftId: string;
  ownerUid: string;
  ownerEmail: string;
  revision: number;
  status: "draft" | "ready" | "created" | "cancelled";
  name: string;
  departmentId: string;
  cadence: (typeof CHECKLIST_CADENCES)[number];
  applicability: (typeof CHECKLIST_APPLICABILITIES)[number];
  questions: Array<{ text: string; requiresInput: boolean; inputLabel: string }>;
  confirmationTokenHash: string | null;
  confirmationRevision: number | null;
  confirmationExpiresAt: number | null;
  createdId: string | null;
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
}
