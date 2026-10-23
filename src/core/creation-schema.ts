import { z } from "zod";
import { positionSchema } from "./media-schema";
import { layoutPlanSchema } from "./layout-schema";
import { structureReviewSchema } from "./structure-schema";

export const sourceSliceSchema = z.object({
  chapterId: z.string().uuid(),
  blockId: z.string().uuid(),
  start: z.number().int().min(0),
  text: z.string().min(1).max(14000),
  blockLength: z.number().int().min(1).max(2000000),
});
// Records saved before empty paragraphs were excluded may contain an empty
// slice; it still pins that paragraph as empty.
const storedSliceSchema = sourceSliceSchema
  .extend({
    text: z.string().max(14000),
    blockLength: z.number().int().min(0).max(2000000),
  })
  .refine((s) =>
    s.blockLength === 0 ? s.start === 0 && s.text === "" : s.text.length > 0,
  );
const evidence = z
  .object({
    blockId: z.string(),
    start: z.number().int().min(0),
    quote: z.string().min(1).max(1200),
  })
  .strict();
export const readingOutputSchema = z
  .object({
    observations: z
      .array(
        z
          .object({
            subject: z.string().min(1).max(100),
            category: z.enum([
              "appearance",
              "state",
              "setting",
              "geography",
              "style",
              "event",
            ]),
            key: z.string().min(1).max(100),
            detail: z.string().min(1).max(600),
            storyTime: z.string().max(200).nullable(),
            evidence: z.array(evidence).min(1).max(4),
          })
          .strict(),
      )
      .max(60),
  })
  .strict();
export const summaryOutputSchema = z
  .object({
    notes: z
      .array(
        z
          .object({
            subject: z.string().min(1).max(100),
            category: z.enum([
              "appearance",
              "state",
              "setting",
              "geography",
              "style",
              "event",
            ]),
            detail: z.string().min(1).max(600),
            sourceIds: z.array(z.string().max(100)).min(1).max(80),
          })
          .strict(),
      )
      .max(80),
  })
  .strict();
export const sceneOutputSchema = z
  .object({
    composition: z.string().min(1).max(3000),
    style: z.string().min(1).max(1000),
    sourceIds: z.array(z.string().max(100)).min(1).max(200),
    characters: z
      .array(
        z
          .object({
            subject: z.string().min(1).max(100),
            depiction: z.string().min(1).max(1000),
            appearanceSourceIds: z.array(z.string().max(100)).max(80),
            stateSourceIds: z.array(z.string().max(100)).max(80),
          })
          .strict(),
      )
      .max(20),
  })
  .strict();
export const critiqueOutputSchema = z
  .object({
    plot: z.boolean(),
    identity: z.boolean(),
    state: z.boolean(),
    spoilers: z.boolean(),
    style: z.boolean(),
    quality: z.boolean(),
    issues: z.array(z.string().max(500)).max(12),
  })
  .strict();
export const creationRecordSchema = z.object({
  id: z.string().uuid(),
  requestId: z.string().uuid(),
  role: z.enum([
    "read",
    "section",
    "book",
    "context",
    "scene",
    "paint",
    "critic",
    "layout",
    "structure",
  ]),
  key: z.string().regex(/^[a-f0-9]{64}$/),
  model: z.string().max(150),
  status: z.enum(["running", "completed", "failed", "unknown", "cancelled"]),
  label: z.string().max(500),
  createdAt: z.string().datetime(),
  dependencies: z.array(z.string().uuid()).max(10000),
  slices: z.array(storedSliceSchema).max(1000),
  structure: z
    .array(
      z.object({
        chapterId: z.string().uuid(),
        blockIds: z.array(z.string().uuid()).max(200000),
      }),
    )
    .max(50000),
  boundary: positionSchema.nullable(),
  imageHash: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  imageCalls: z.number().int().min(0).optional(),
  referenceHashes: z
    .array(
      z.object({
        id: z.string().uuid(),
        sha256: z.string().regex(/^[a-f0-9]{64}$/),
      }),
    )
    .max(2)
    .optional(),
  result: z
    .union([
      readingOutputSchema,
      summaryOutputSchema,
      sceneOutputSchema,
      critiqueOutputSchema,
      layoutPlanSchema,
      structureReviewSchema,
      z.object({ assetId: z.string().uuid() }).strict(),
    ])
    .nullable(),
  message: z.string().max(1000),
  threadId: z.string().nullable(),
  turnId: z.string().nullable(),
  usage: z
    .object({
      inputTokens: z.number().nullable(),
      outputTokens: z.number().nullable(),
      totalTokens: z.number().nullable(),
    })
    .nullable(),
});
export const creationSchema = z.object({
  records: z.array(creationRecordSchema).max(10000),
});
export type CreationRecord = z.infer<typeof creationRecordSchema>;
export type SourceSlice = z.infer<typeof sourceSliceSchema>;
export type ReadingOutput = z.infer<typeof readingOutputSchema>;
export type SummaryOutput = z.infer<typeof summaryOutputSchema>;
export type SceneOutput = z.infer<typeof sceneOutputSchema>;
export type CritiqueOutput = z.infer<typeof critiqueOutputSchema>;
