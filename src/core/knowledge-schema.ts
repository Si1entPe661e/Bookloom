import { z } from "zod";
import { positionSchema } from "./media-schema";
import { imageTaskSchema, visualStateSchema } from "./visual-schema";
import { planSchema } from "./plan-schema";

export const evidenceSchema = z.object({
  blockId: z.string().uuid(),
  quote: z.string().min(1).max(1000),
  start: z.number().int().min(0),
  end: z.number().int().min(1),
  anchorText: z.string().max(2_000_000),
});
const review = z.enum(["candidate", "confirmed", "rejected", "needs-review"]);
export const entitySchema = z.object({
  id: z.string().uuid(),
  kind: z.enum(["character", "place"]),
  name: z.string().min(1).max(100),
  firstSeen: positionSchema,
  version: z.number().int().min(1).default(1),
  aliases: z
    .array(
      z.object({
        name: z.string().min(1).max(100),
        revealedAt: positionSchema,
      }),
    )
    .max(100)
    .default([]),
});
const artChoiceDataSchema = z.object({
  id: z.string().uuid(),
  entityId: z.string().uuid().nullable(),
  label: z.string().min(1).max(100),
  value: z.string().min(1).max(1000),
  version: z.number().int().min(1),
  allowedFrom: positionSchema,
  confirmed: z.boolean(),
});
export const artChoiceSchema = artChoiceDataSchema.extend({
  history: z.array(artChoiceDataSchema).max(100).default([]),
});
export const factSchema = z.object({
  id: z.string().uuid(),
  entityId: z.string().uuid().nullable(),
  subject: z.string().min(1).max(100),
  entityKind: z.enum(["character", "place", "none"]),
  kind: z.enum(["identity", "state", "relationship", "location", "scene"]),
  value: z.string().min(1).max(1000),
  certainty: z.enum(["explicit", "uncertain"]),
  storyTime: z.string().max(300).nullable(),
  revealedAt: positionSchema,
  evidence: z.array(evidenceSchema).min(1).max(5),
  review,
  version: z.number().int().min(1),
  history: z
    .array(
      z.object({
        version: z.number().int().min(1),
        value: z.string(),
        review,
        at: z.string().datetime(),
      }),
    )
    .max(100),
  taskId: z.string().uuid().nullable(),
});
export const knowledgeSchema = z.object({
  entities: z.array(entitySchema).max(20_000).default([]),
  visualStates: z.array(visualStateSchema).max(20_000).default([]),
  facts: z.array(factSchema).max(100_000).default([]),
  artChoices: z.array(artChoiceSchema).max(20_000).default([]),
  identityChanges: z
    .array(
      z.object({
        id: z.string().uuid(),
        kind: z.enum(["merge", "split"]),
        sourceId: z.string().uuid(),
        targetId: z.string().uuid(),
        revealedAt: positionSchema,
        at: z.string().datetime(),
        entitiesBefore: z.array(entitySchema).min(1).max(2),
        factIds: z.array(z.string().uuid()).max(100_000),
        choiceIds: z.array(z.string().uuid()).max(20_000),
      }),
    )
    .max(20_000)
    .default([]),
});
export const taskSchema = z.object({
  id: z.string().uuid(),
  kind: z.literal("analysis"),
  status: z.enum(["running", "completed", "failed", "cancelled", "unknown"]),
  chapterId: z.string().uuid(),
  boundary: positionSchema,
  model: z.string().max(150),
  inputHash: z.string().regex(/^[a-f0-9]{64}$/),
  blockIds: z.array(z.string().uuid()).min(1).max(1000),
  inputBlocks: z
    .array(z.object({ id: z.string().uuid(), text: z.string().max(14_000) }))
    .min(1)
    .max(1000),
  dependencies: z
    .array(
      z.object({ factId: z.string().uuid(), version: z.number().int().min(1) }),
    )
    .max(100)
    .default([]),
  createdAt: z.string().datetime(),
  finishedAt: z.string().datetime().nullable(),
  requestId: z.string().uuid(),
  threadId: z.string().max(300).nullable(),
  turnId: z.string().max(300).nullable(),
  message: z.string().max(1000).nullable(),
  usage: z
    .object({
      inputTokens: z.number().int().min(0).nullable(),
      outputTokens: z.number().int().min(0).nullable(),
      totalTokens: z.number().int().min(0).nullable(),
    })
    .nullable(),
});
export const productionSchema = z.object({
  requestLimit: z.number().int().min(1).max(10_000),
  tasks: z.array(taskSchema).max(10_000),
  imageTasks: z.array(imageTaskSchema).max(10_000).default([]),
  plans: z.array(planSchema).max(100).default([]),
});
export type KnowledgeFact = z.infer<typeof factSchema>;
export type AnalysisTask = z.infer<typeof taskSchema>;

// The provider's structured output is separately validated against supplied source text.
export const analysisOutputSchema = z.strictObject({
  facts: z
    .array(
      z.strictObject({
        subject: z.string().min(1).max(100),
        entityKind: z.enum(["character", "place", "none"]),
        kind: z.enum([
          "identity",
          "state",
          "relationship",
          "location",
          "scene",
        ]),
        value: z.string().min(1).max(1000),
        certainty: z.enum(["explicit", "uncertain"]),
        storyTime: z.string().max(300).nullable(),
        evidence: z
          .array(
            z.strictObject({
              blockId: z.string().uuid(),
              quote: z.string().min(1).max(1000),
            }),
          )
          .min(1)
          .max(5),
      }),
    )
    .max(40),
});
