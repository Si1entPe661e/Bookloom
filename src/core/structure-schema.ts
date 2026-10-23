import { z } from "zod";

export const structureRoles = [
  "part",
  "volume",
  "chapter",
  "subtitle",
  "section",
  "body",
] as const;
export type StructureRole = (typeof structureRoles)[number];
export const structureRoleLabels: Record<StructureRole, string> = {
  part: "部名",
  volume: "卷名",
  chapter: "章节标题",
  subtitle: "标题第二行",
  section: "章内小标题",
  body: "正文段落",
};
export const MAX_STRUCTURE_CANDIDATES = 150;

// The model answers with short references; Bookloom stores the decisions
// against this book's paragraph and chapter ids.
export const structureOutputSchema = z
  .object({
    decisions: z
      .array(
        z
          .object({
            id: z.string().max(12),
            role: z.enum(structureRoles),
            reason: z.string().max(80),
          })
          .strict(),
      )
      .max(MAX_STRUCTURE_CANDIDATES),
  })
  .strict();
export const structureDecisionSchema = z
  .object({
    target: z.enum(["block", "chapter"]),
    id: z.string().uuid(),
    text: z.string().max(500),
    role: z.enum(structureRoles),
    reason: z.string().max(80),
  })
  .strict();
export const structureReviewSchema = z
  .object({
    decisions: z.array(structureDecisionSchema).max(MAX_STRUCTURE_CANDIDATES),
  })
  .strict();
export type StructureDecision = z.infer<typeof structureDecisionSchema>;
export type StructureReview = z.infer<typeof structureReviewSchema>;
