import { z } from "zod";

export const positionSchema = z.object({
  chapterId: z.string().uuid(),
  blockId: z.string().uuid().optional(),
  edge: z.enum(["before", "after"]),
});

export const assetSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string().max(500),
    mime: z.enum(["image/png", "image/jpeg"]),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    byteLength: z
      .number()
      .int()
      .min(1)
      .max(20 * 1024 * 1024),
    width: z.number().int().min(1).max(30_000),
    height: z.number().int().min(1).max(30_000),
    role: z.enum(["cover", "illustration", "reference", "map", "relationship"]),
    review: z.enum(["candidate", "confirmed", "needs-review"]),
    knowledge: z.enum(["unreviewed", "no-spoilers", "position"]),
    revealedAt: positionSchema.nullable(),
    createdAt: z.string().datetime(),
    source: z.string().max(1000),
    license: z.string().max(1000),
    creation: z
      .object({
        recordId: z.string().uuid(),
        criticId: z.string().uuid().nullable(),
      })
      .optional(),
    styleImport: z
      .object({ id: z.string().uuid(), materialId: z.string().uuid() })
      .optional(),
    diagram: z
      .object({
        id: z.string().uuid(),
        version: z.number().int().min(1),
        theme: z.string().max(1000),
        reviewedAt: z.string().datetime().nullable(),
      })
      .optional(),
    reference: z
      .object({
        entityId: z.string().uuid(),
        stateId: z.string().uuid(),
        entityVersion: z.number().int().min(1),
        stateVersion: z.number().int().min(1),
        facts: z
          .array(
            z.object({
              id: z.string().uuid(),
              version: z.number().int().min(1),
            }),
          )
          .max(100),
        choices: z
          .array(
            z.object({
              id: z.string().uuid(),
              version: z.number().int().min(1),
            }),
          )
          .max(100),
        checks: z.array(z.string()).max(6),
        reviewedAt: z.string().datetime().nullable(),
        reboundFrom: z.string().uuid().optional(),
      })
      .optional(),
  })
  .refine(
    (asset) => asset.knowledge !== "position" || asset.revealedAt !== null,
    {
      message: "包含剧情信息的图片需要记录最早使用位置。",
    },
  );

export const illustrationSchema = z.object({
  id: z.string().uuid(),
  assetId: z.string().uuid(),
  position: positionSchema,
  caption: z.string().max(1000),
  alt: z.string().max(1000),
  review: z.enum(["candidate", "confirmed", "needs-review"]),
  anchorText: z.string().max(2_000_000).optional(),
});

export type ContentPosition = z.infer<typeof positionSchema>;
export type ImageAsset = z.infer<typeof assetSchema>;
export type Illustration = z.infer<typeof illustrationSchema>;
