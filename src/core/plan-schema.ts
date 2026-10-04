import { z } from "zod";
import { positionSchema } from "./media-schema";

const common = {
  id: z.string().uuid(),
  label: z.string().min(1).max(500),
  model: z.string().min(1).max(150),
  inputHash: z.string().regex(/^[a-f0-9]{64}$/),
  status: z.enum([
    "queued",
    "running",
    "review",
    "completed",
    "failed",
    "unknown",
    "stale",
    "skipped",
  ]),
  taskId: z.string().uuid().nullable(),
  attemptIds: z.array(z.string().uuid()).max(100),
  message: z.string().max(1000).nullable(),
  repeatApproved: z.boolean().default(false),
};
export const planItemSchema = z.discriminatedUnion("kind", [
  z.object({
    ...common,
    kind: z.literal("analysis"),
    chapterId: z.string().uuid(),
    fromBlockId: z.string().uuid(),
    toBlockId: z.string().uuid(),
    sourceHash: z.string().regex(/^[a-f0-9]{64}$/),
    characters: z.number().int().min(1).max(14_000),
  }),
  z.object({
    ...common,
    kind: z.enum(["reference", "illustration", "cover", "revision"]),
    boundary: positionSchema,
    entityId: z.string().uuid().optional(),
    stateId: z.string().uuid().optional(),
    referenceIds: z.array(z.string().uuid()).max(3),
    composition: z.string().max(2000),
  }),
]);
export const planSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1).max(150),
  status: z.enum([
    "draft",
    "ready",
    "running",
    "paused",
    "review",
    "completed",
    "cancelled",
  ]),
  chapterOrder: z.array(z.string().uuid()).max(50_000),
  items: z.array(planItemSchema).max(10_000),
  attemptLimit: z.number().int().min(1).max(10_000),
  durationMinutes: z.number().int().min(1).max(1440).default(30),
  runStartedAt: z.string().datetime().nullable().default(null),
  createdAt: z.string().datetime(),
  approvedAt: z.string().datetime().nullable(),
  message: z.string().max(1000).nullable(),
});
export type ProductionPlan = z.infer<typeof planSchema>;
export type PlanItem = z.infer<typeof planItemSchema>;
