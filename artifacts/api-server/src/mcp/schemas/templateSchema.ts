import { z } from "zod";

export const TEMPLATE_REPEAT_FREQUENCIES = [
  "Daily",
  "Weekly",
  "Monthly",
  "Once",
] as const;

export const TemplateTaskItemInputSchema = z.object({
  name: z.string().trim().min(1).max(200),
  comment: z.string().trim().max(1500).optional().default(""),
  category: z.string().trim().max(120).optional().default(""),
  repeatFrequency: z.enum(TEMPLATE_REPEAT_FREQUENCIES).optional().default("Monthly"),
  steps: z.array(z.string().trim().min(1).max(200)).max(30).optional().default([]),
});

export const TemplateDraftInputSchema = z.object({
  name: z.string().trim().max(160).optional(),
  description: z.string().trim().max(600).optional(),
  isHomeTemplate: z.boolean().optional(),
  targetRoles: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
  tasks: z.array(TemplateTaskItemInputSchema).max(40).optional(),
});

export type TemplateDraftInput = z.infer<typeof TemplateDraftInputSchema>;

export interface TemplateDraftRecord {
  draftId: string;
  ownerUid: string;
  ownerEmail: string;
  revision: number;
  status: "draft" | "ready" | "created" | "cancelled";
  name: string;
  description: string;
  isHomeTemplate: boolean;
  targetRoles: string[];
  tasks: Array<{
    name: string;
    comment: string;
    category: string;
    repeatFrequency: (typeof TEMPLATE_REPEAT_FREQUENCIES)[number];
    steps: string[];
  }>;
  confirmationTokenHash: string | null;
  confirmationRevision: number | null;
  confirmationExpiresAt: number | null;
  createdId: string | null;
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
}
