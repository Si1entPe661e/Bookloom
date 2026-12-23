import { z } from "zod";

export const typographySchema = z
  .object({
    fontSize: z.number().min(14).max(26),
    lineHeight: z.number().min(1.4).max(2.4),
    paragraphGap: z.number().min(0).max(1.5),
    indent: z.boolean(),
  })
  .strict();

export const designSchema = z
  .object({
    fontFamily: z.enum(["serif", "sans", "kai", "fangsong"]),
    paper: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    ink: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    accent: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    headingSize: z.number().min(1.1).max(2.4),
    headingSpace: z.number().min(0.5).max(4),
    headingAlign: z.enum(["center", "start"]),
    ornament: z
      .string()
      .max(12)
      .regex(/^[\p{L}\p{N}\p{P}\p{S} ]*$/u),
    imageWidth: z.number().min(40).max(100),
  })
  .strict();

export const stylePackSchema = z
  .object({
    formatVersion: z.literal(1),
    id: z.string().uuid(),
    name: z.string().trim().min(1).max(100),
    author: z.string().max(100),
    version: z.string().regex(/^\d+\.\d+\.\d+$/),
    description: z.string().max(1000),
    license: z.string().max(500),
    baseTemplateId: z.enum(["press", "modern", "night"]),
    typography: typographySchema,
    design: designSchema,
    visualDirection: z.string().max(8000),
    prompts: z
      .object({
        cover: z.string().max(8000),
        character: z.string().max(8000),
        scene: z.string().max(8000),
        revision: z.string().max(8000),
      })
      .strict(),
  })
  .strict();

export type BookTypography = z.infer<typeof typographySchema>;
export type BookDesign = z.infer<typeof designSchema>;
export type StylePack = z.infer<typeof stylePackSchema>;
