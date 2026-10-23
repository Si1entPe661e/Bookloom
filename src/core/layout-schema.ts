import { z } from "zod";

export const layoutMoods = [
  "auto",
  "classic",
  "modern",
  "wuxia",
  "fantasy",
  "scifi",
  "suspense",
  "light",
] as const;
// What the user picked or wrote. The model turns these into a layout plan.
export const layoutChoicesSchema = z.object({
  mood: z.enum(layoutMoods),
  titlePage: z.boolean(),
  intro: z.boolean(),
  volumePages: z.boolean(),
  twoLineHeadings: z.boolean(),
  endMark: z.boolean(),
  description: z.string().max(1000),
});
export const defaultLayoutChoices: LayoutChoices = {
  mood: "auto",
  titlePage: true,
  intro: true,
  volumePages: true,
  twoLineHeadings: true,
  endMark: true,
  description: "",
};
const chapterRef = z.string().max(40);
// The model's decisions. Bookloom renders them with fixed markup and verifies
// that the source text survives unchanged.
export const layoutPlanSchema = z
  .object({
    summary: z.string().min(1).max(200),
    author: z.string().max(100),
    stylesheet: z.string().min(1).max(30000),
    leadingSpaces: z.enum(["remove", "keep"]),
    titlePage: z
      .object({ include: z.boolean(), authorLine: z.string().max(200) })
      .strict(),
    intro: z
      .object({
        chapterId: chapterRef.nullable(),
        heading: z.string().max(40),
        omitBlockIds: z.array(chapterRef).max(12),
      })
      .strict(),
    headings: z
      .object({ twoLine: z.boolean(), pattern: z.string().max(300).nullable() })
      .strict(),
    volumes: z
      .object({ pages: z.boolean(), pattern: z.string().max(300).nullable() })
      .strict(),
    ornament: z.string().max(8),
    ending: z
      .object({
        include: z.boolean(),
        chapterId: chapterRef.nullable(),
        text: z.string().max(20),
      })
      .strict(),
  })
  .strict();
export const layoutStateSchema = z.object({
  choices: layoutChoicesSchema,
  // The plan in use and the last chapter when it was chosen. Chapters appended
  // later never receive an end mark meant for the earlier ending.
  active: z
    .object({
      recordId: z.string().uuid(),
      lastChapterId: z.string().uuid(),
    })
    .nullable(),
});
export type LayoutChoices = z.infer<typeof layoutChoicesSchema>;
export type LayoutPlan = z.infer<typeof layoutPlanSchema>;
export type LayoutState = z.infer<typeof layoutStateSchema>;
