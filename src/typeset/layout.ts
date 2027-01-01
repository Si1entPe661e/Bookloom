import { z } from "zod";
import { className } from "./markup";

// layout.json: how the book is divided into kinds of pages and which
// paragraphs are set apart. SPEC.md explains every field to Codex.
const pattern = z.string().min(1).max(600);
const name = z.string().max(40).regex(className, "用字母开头的类名");
const classes = z
  .string()
  .max(200)
  .refine(
    (value) =>
      value
        .split(/\s+/)
        .filter(Boolean)
        .every((c) => className.test(c)),
    "用空格分开的类名",
  );
const html = z.string().max(4000);
const file = z.string().regex(/^[a-z][a-z0-9-]{0,40}\.html$/, "写成 名称.html");

const chapterWhen = z
  .object({
    title: pattern.optional(),
    volume: pattern.optional(),
    position: z.enum(["first", "last"]).optional(),
  })
  .strict();
const paragraphWhen = z
  .object({
    kind: z.enum(["paragraph", "heading", "scene-break"]).optional(),
    text: pattern.optional(),
    // A run of paragraphs from one that matches to one that matches.
    from: pattern.optional(),
    until: pattern.optional(),
    max: z.number().int().min(1).max(400).optional(),
    previous: pattern.optional(),
    next: pattern.optional(),
    at: z.enum(["first", "last"]).optional(),
    shorter: z.number().int().min(1).max(100_000).optional(),
    longer: z.number().int().min(0).max(100_000).optional(),
    paragraphs: z.array(z.string().max(40)).max(200).optional(),
    section: name.optional(),
    chapter: chapterWhen.optional(),
  })
  .strict();
const paragraphDo = z
  .object({
    class: classes.optional(),
    tag: z.enum(["p", "h2", "h3"]).optional(),
    wrap: classes.optional(),
    before: html.optional(),
    after: html.optional(),
    mark: z
      .array(z.object({ pattern, class: classes.optional() }).strict())
      .max(10)
      .optional(),
    replace: html.optional(),
    omit: z.boolean().optional(),
  })
  .strict();

export const layoutSchema = z
  .object({
    titles: z
      .object({ chapter: pattern.optional(), volume: pattern.optional() })
      .strict()
      .default({}),
    sections: z
      .array(
        z
          .object({
            name,
            when: chapterWhen,
            template: file.optional(),
            heading: z.string().trim().max(60).optional(),
            toc: z.boolean().optional(),
          })
          .strict(),
      )
      .max(20)
      .default([]),
    pages: z
      .array(
        z
          .object({
            file,
            at: z.enum(["start", "end"]),
            name: z.string().trim().min(1).max(60),
            toc: z.boolean().optional(),
          })
          .strict(),
      )
      .max(10)
      .default([]),
    rules: z
      .array(
        z.object({ id: name, when: paragraphWhen, do: paragraphDo }).strict(),
      )
      .max(80)
      .default([]),
  })
  .strict();
export type Layout = z.infer<typeof layoutSchema>;
export type Rule = Layout["rules"][number];
export type Section = Layout["sections"][number];
export type ChapterWhen = z.infer<typeof chapterWhen>;
