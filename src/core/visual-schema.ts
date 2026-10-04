import { z } from "zod";
import { positionSchema } from "./media-schema";

export const visualStateDataSchema = z.object({
  id: z.string().uuid(),
  entityId: z.string().uuid(),
  label: z.string().min(1).max(100),
  storyTime: z.string().max(300).nullable(),
  allowedFrom: positionSchema,
  allowedUntil: positionSchema.nullable(),
  factIds: z.array(z.string().uuid()).max(100),
  artChoiceIds: z.array(z.string().uuid()).max(100),
  version: z.number().int().min(1),
  confirmed: z.boolean(),
});
export const visualStateSchema = visualStateDataSchema.extend({
  history: z.array(visualStateDataSchema).max(100).default([]),
});
export const imageTaskSchema = z.object({
  id: z.string().uuid(),
  requestId: z.string().uuid(),
  kind: z.enum(["reference", "illustration", "cover", "revision"]),
  status: z.enum(["running", "completed", "failed", "cancelled", "unknown"]),
  boundary: positionSchema,
  entityId: z.string().uuid().nullable(),
  stateId: z.string().uuid().nullable(),
  model: z.string().min(1).max(150),
  composition: z.string().max(2000),
  inputHash: z.string().regex(/^[a-f0-9]{64}$/),
  inputText: z.string().max(60_000),
  inputBlocks: z
    .array(z.object({ id: z.string().uuid(), text: z.string().max(14_000) }))
    .max(1000),
  dependencies: z.object({
    entityVersion: z.number().int().min(1).nullable(),
    stateVersion: z.number().int().min(1).nullable(),
    facts: z
      .array(
        z.object({ id: z.string().uuid(), version: z.number().int().min(1) }),
      )
      .max(100),
    choices: z
      .array(
        z.object({ id: z.string().uuid(), version: z.number().int().min(1) }),
      )
      .max(100),
    references: z
      .array(
        z.object({
          id: z.string().uuid(),
          sha256: z.string().regex(/^[a-f0-9]{64}$/),
        }),
      )
      .max(3),
    style: z.string().max(50_000),
  }),
  resultAssetId: z.string().uuid().nullable(),
  createdAt: z.string().datetime(),
  finishedAt: z.string().datetime().nullable(),
  threadId: z.string().max(300).nullable(),
  turnId: z.string().max(300).nullable(),
  message: z.string().max(1000).nullable(),
  imageCalls: z.number().int().min(0).nullable(),
  review: z
    .object({
      checks: z.array(z.string()).length(6),
      at: z.string().datetime(),
      notes: z.string().max(1000),
    })
    .nullable()
    .default(null),
  usage: z
    .object({
      inputTokens: z.number().int().min(0).nullable(),
      outputTokens: z.number().int().min(0).nullable(),
      totalTokens: z.number().int().min(0).nullable(),
    })
    .nullable(),
});
export type VisualState = z.infer<typeof visualStateSchema>;
export type ImageTask = z.infer<typeof imageTaskSchema>;
