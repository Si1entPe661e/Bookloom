import { z } from "zod";

// A book in the making: its text, the design that lays it out, and its
// pictures. Text is only ever changed by the person working on the book.
export const PROJECT_VERSION = 12;

const id = z.uuid();
const hash = z.string().regex(/^[a-f0-9]{64}$/);

export const blockSchema = z.object({
  id,
  kind: z.enum(["paragraph", "scene-break", "heading"]),
  text: z.string().max(2_000_000),
  // The imported wording, kept only where it was changed.
  original: z.string().max(2_000_000).optional(),
});
export const chapterSchema = z.object({
  id,
  title: z.string().max(500),
  originalTitle: z.string().max(500).optional(),
  // Enclosing volumes from the outermost in, joined by " · ".
  volume: z.string().max(500),
  // Files of an imported EPUB this chapter came from.
  files: z.array(z.string()).optional(),
  blocks: z.array(blockSchema).max(200_000),
});
export const sourceSchema = z.object({
  name: z.string(),
  format: z.enum(["txt", "epub"]),
  encoding: z.string(),
  sha256: hash,
  byteLength: z.number().int().min(1),
});

// How far into the book something is: after a paragraph, or after the title of
// a chapter when no paragraph is named.
export const pointSchema = z.object({
  chapterId: id,
  blockId: id.optional(),
});

export const pictureTypes = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
] as const;
export const assetSchema = z.object({
  id,
  name: z.string().max(500),
  mime: z.enum(pictureTypes),
  sha256: hash,
  byteLength: z.number().int().min(1),
  width: z.number().int().min(1),
  height: z.number().int().min(1),
  createdAt: z.string(),
  kind: z.enum(["image", "map", "chart"]).default("image"),
  // "book": came with the imported EPUB. "drawn": made here on request.
  origin: z.enum(["import", "book", "drawn"]).default("import"),
  // What was asked for and what the picture shows.
  request: z.string().max(4000).default(""),
  note: z.string().max(4000).default(""),
  // The text a drawn picture knows about ends here.
  upTo: pointSchema.optional(),
  // The data a map or chart is drawn from, checked by its own module.
  spec: z.unknown().optional(),
});

export const figureSizes = ["small", "medium", "large", "page"] as const;
export const figureSchema = z.object({
  id,
  assetId: id,
  // text: beside a paragraph. opening: at the head of a chapter. volume: on the
  // page that opens the volume this chapter begins.
  slot: z.enum(["text", "opening", "volume"]),
  chapterId: id,
  blockId: id.optional(),
  edge: z.enum(["before", "after"]).default("after"),
  caption: z.string().max(1000).default(""),
  size: z.enum(figureSizes).default("large"),
});

// The design is a small set of files, described in typeset/SPEC.md.
export const designFilesSchema = z.record(
  z.string().max(80),
  z.string().max(200_000),
);
export const designEntrySchema = z.object({
  id,
  at: z.string(),
  // The person's own words, or the name of the look they picked.
  request: z.string().max(4000),
  reply: z.string().max(8000),
  files: designFilesSchema.nullable(),
});

// What pictures should remember about the story, each backed by a passage.
export const storyNoteSchema = z.object({
  id,
  subject: z.string().max(100),
  detail: z.string().max(1000),
  quote: z.string().max(500),
  at: pointSchema,
});

export const projectSchema = z.object({
  version: z.literal(PROJECT_VERSION),
  id,
  title: z.string().max(500),
  author: z.string().max(500),
  language: z
    .string()
    .max(35)
    .regex(/^[a-zA-Z]{2,8}(?:-[a-zA-Z0-9]{1,8})*$/),
  createdAt: z.string(),
  updatedAt: z.string(),
  source: sourceSchema,
  chapters: z.array(chapterSchema).min(1).max(50_000),
  // Without a design an EPUB shows as published, and a TXT in the plain look.
  design: designFilesSchema.nullable().default(null),
  designLog: z.array(designEntrySchema).max(200).default([]),
  assets: z.array(assetSchema).max(5000).default([]),
  figures: z.array(figureSchema).max(20_000).default([]),
  coverId: id.optional(),
  storyNotes: z.array(storyNoteSchema).max(5000).default([]),
  // Records of earlier versions that nothing here uses, kept as they were.
  archive: z.unknown().optional(),
});

export type Project = z.infer<typeof projectSchema>;
export type Chapter = Project["chapters"][number];
export type Block = Chapter["blocks"][number];
export type Asset = Project["assets"][number];
export type Figure = Project["figures"][number];
export type FigureSize = Figure["size"];
export type Point = z.infer<typeof pointSchema>;
export type DesignFiles = z.infer<typeof designFilesSchema>;
export type DesignEntry = z.infer<typeof designEntrySchema>;
export type StoryNote = z.infer<typeof storyNoteSchema>;

export interface Book {
  project: Project;
  // The file the book was imported from.
  source: Uint8Array;
  // Picture bytes by asset id.
  pictures: Record<string, Uint8Array>;
}

export const newId = () => crypto.randomUUID();

export const countWords = (text: string) =>
  (text.match(/[\p{Script=Han}]|[\p{L}\p{N}]+/gu) ?? []).length;
const words = new WeakMap<Chapter, number>();
export function chapterWords(chapter: Chapter) {
  let count = words.get(chapter);
  if (count === undefined) {
    count = chapter.blocks.reduce((sum, b) => sum + countWords(b.text), 0);
    words.set(chapter, count);
  }
  return count;
}
export const bookWords = (project: Project) =>
  project.chapters.reduce((sum, chapter) => sum + chapterWords(chapter), 0);

export const volumePath = (chapter: Pick<Chapter, "volume">) =>
  chapter.volume ? chapter.volume.split(" · ") : [];

// A name for the book that is safe as a file name on macOS and Windows.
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
  const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

// Reads a stored project of this version and checks what its parts refer to.
export function parseProject(input: unknown): Project {
  const parsed = projectSchema.safeParse(input);
  if (!parsed.success) throw new Error("书籍数据不完整，无法打开。");
  const project = parsed.data;
  const ids = new Set<string>();
  for (const item of [
    ...project.chapters.flatMap((c) => [c, ...c.blocks]),
    ...project.assets,
    ...project.figures,
  ]) {
    if (ids.has(item.id)) throw new Error("书籍数据有重复内容，无法打开。");
    ids.add(item.id);
  }
  const assets = new Set(project.assets.map((asset) => asset.id));
  if (project.coverId && !assets.has(project.coverId))
    throw new Error("封面图片缺失，无法打开。");
  if (project.figures.some((figure) => !assets.has(figure.assetId)))
    throw new Error("插图文件缺失，无法打开。");
  return project;
}

// The order of points in the book: a point is after another when its order is
// larger. Paragraph ids survive splitting and merging chapters.
export function pointOrder(project: Project, point: Point): number | undefined {
  let offset = 0;
  let byChapter: number | undefined;
  for (const chapter of project.chapters) {
    if (point.blockId) {
      const index = chapter.blocks.findIndex((b) => b.id === point.blockId);
      if (index >= 0) return offset + index + 1;
    }
    if (chapter.id === point.chapterId) byChapter = offset;
    offset += chapter.blocks.length + 1;
  }
  return byChapter;
}
export function chapterOf(project: Project, point: Point) {
  return (
    (point.blockId &&
      project.chapters.find((c) =>
        c.blocks.some((b) => b.id === point.blockId),
      )) ||
    project.chapters.find((c) => c.id === point.chapterId)
  );
}
