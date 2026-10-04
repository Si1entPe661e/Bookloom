import { z } from "zod";

export const templateIds = ["press", "modern", "night"] as const;
export const typographySchema = z.object({
  fontSize: z.number().min(14).max(26),
  lineHeight: z.number().min(1.4).max(2.4),
  paragraphGap: z.number().min(0).max(1.5),
  indent: z.boolean(),
});
const blockSchema = z.object({
  id: z.string().uuid(),
  kind: z.enum(["paragraph", "scene-break", "heading"]),
  text: z.string().max(2_000_000),
  sourceText: z.string().max(2_000_000),
  source: z.object({
    path: z.string(),
    start: z.number().int().min(0),
    end: z.number().int().min(0),
  }),
});
const chapterSchema = z.object({
  id: z.string().uuid(),
  title: z.string().max(500),
  originalTitle: z.string().max(500),
  volume: z.string().max(500),
  blocks: z.array(blockSchema).max(200_000),
});
export const projectSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().uuid(),
  title: z.string().max(500),
  author: z.string().max(500),
  language: z
    .string()
    .max(35)
    .regex(/^[a-zA-Z]{2,8}(?:-[a-zA-Z0-9]{1,8})*$/),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  source: z.object({
    name: z.string(),
    format: z.enum(["txt", "epub"]),
    encoding: z.string(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    byteLength: z.number().int().min(1),
  }),
  templateId: z.enum(templateIds),
  typography: typographySchema,
  chapters: z.array(chapterSchema).min(1).max(50_000),
  importWarnings: z.array(z.string()),
  revisions: z.array(
    z.object({
      id: z.string().uuid(),
      at: z.string().datetime(),
      label: z.string(),
    }),
  ),
  exports: z.array(
    z.object({
      id: z.string().uuid(),
      at: z.string().datetime(),
      fileName: z.string(),
      chapterIds: z.array(z.string().uuid()),
      title: z.string(),
      author: z.string(),
      templateId: z.enum(templateIds),
      typography: typographySchema,
      contentHash: z.string(),
      contentSnapshot: z.array(chapterSchema),
    }),
  ),
});
export type Project = z.infer<typeof projectSchema>;
export type Chapter = Project["chapters"][number];
export type Block = Chapter["blocks"][number];
export type Typography = Project["typography"];
export type TemplateId = Project["templateId"];
export interface Workspace {
  project: Project;
  sourceBytes: Uint8Array;
}
export const newId = () => crypto.randomUUID();
export const countWords = (text: string) =>
  (text.match(/[\p{Script=Han}]|[\p{L}\p{N}]+/gu) ?? []).length;
export const chapterWords = (chapter: Chapter) =>
  chapter.blocks.reduce((sum, block) => sum + countWords(block.text), 0);
export const bookWords = (project: Project) =>
  project.chapters.reduce((sum, chapter) => sum + chapterWords(chapter), 0);
export function fileName(title: string) {
  const name =
    title
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
      .trim()
      .replace(/[. ]+$/, "")
      .slice(0, 100) || "未命名书籍";
  return /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)
    ? `_${name}`
    : name;
}
export async function sha256(bytes: Uint8Array) {
  const hash = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
  return Array.from(new Uint8Array(hash), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}
export function validateProject(input: unknown): Project {
  const parsed = projectSchema.safeParse(input);
  if (!parsed.success) {
    if (parsed.error.issues.some((issue) => issue.path[0] === "schemaVersion"))
      throw new Error(
        "此项目格式版本暂不支持，请使用对应版本的 Bookloom 打开。",
      );
    throw new Error("项目数据不完整或格式无效，请检查项目文件或重新导入小说。");
  }
  const project = parsed.data;
  const ids = project.chapters.flatMap((chapter) => [
    chapter.id,
    ...chapter.blocks.map((block) => block.id),
  ]);
  if (new Set(ids).size !== ids.length)
    throw new Error("项目中存在重复内容位置，无法打开。");
  if (
    project.chapters.some((chapter) =>
      chapter.blocks.some((block) => block.source.end < block.source.start),
    )
  ) {
    throw new Error("项目的原文位置无效。");
  }
  return project;
}
