import { z } from "zod";
import { typographySchema, stylePackSchema } from "./style-schema";
import { assetSchema, illustrationSchema } from "./media-schema";
import { knowledgeSchema, productionSchema } from "./knowledge-schema";
import { diagramSchema } from "./diagram-schema";
import { styleImportSchema } from "./style-bundle-schema";
import { creationSchema } from "./creation-schema";
import { DEFAULT_REQUEST_LIMIT } from "./budget";
import { defaultLayoutChoices, layoutStateSchema } from "./layout-schema";
export { typographySchema } from "./style-schema";

export const templateIds = ["press", "modern", "night"] as const;
export const blockSchema = z.object({
  id: z.string().uuid(),
  kind: z.enum(["paragraph", "scene-break", "heading"]),
  text: z.string().max(2_000_000),
  sourceText: z.string().max(2_000_000),
  source: z.object({
    path: z.string(),
    start: z.number().int().min(0),
    end: z.number().int().min(0),
    fileHash: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
  }),
});
export const chapterSchema = z.object({
  id: z.string().uuid(),
  title: z.string().max(500),
  originalTitle: z.string().max(500),
  volume: z.string().max(500),
  blocks: z.array(blockSchema).max(200_000),
});
export const sourceSchema = z.object({
  name: z.string(),
  format: z.enum(["txt", "epub"]),
  encoding: z.string(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  byteLength: z.number().int().min(1),
});
export const sourceHistorySchema = z.object({
  id: z.string().uuid(),
  at: z.string().datetime(),
  source: sourceSchema,
  mode: z.enum(["full", "append"]),
  before: z.array(chapterSchema).max(50_000),
  addedChapterIds: z.array(z.string().uuid()).max(50_000),
  affectedChapterIds: z.array(z.string().uuid()).max(50_000),
  summary: z.object({
    added: z.number().int().min(0),
    changed: z.number().int().min(0),
    removed: z.number().int().min(0),
    kept: z.number().int().min(0),
  }),
});
export const projectSchema = z.object({
  schemaVersion: z.literal(11),
  id: z.string().uuid(),
  title: z.string().max(500),
  author: z.string().max(500),
  language: z
    .string()
    .max(35)
    .regex(/^[a-zA-Z]{2,8}(?:-[a-zA-Z0-9]{1,8})*$/),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  source: sourceSchema,
  sourceBaseline: z.array(chapterSchema).max(50_000).optional(),
  sourceHeadId: z.string().uuid().optional(),
  sourceHistory: z.array(sourceHistorySchema).max(100).default([]),
  templateId: z.enum(templateIds),
  typography: typographySchema,
  stylePack: stylePackSchema.optional(),
  styleImports: z.array(styleImportSchema).max(100).default([]),
  activeStyleImportId: z.string().uuid().optional(),
  assets: z.array(assetSchema).max(2000).default([]),
  illustrations: z.array(illustrationSchema).max(10_000).default([]),
  coverAssetId: z.string().uuid().optional(),
  spoilerMode: z.enum(["position", "full"]).default("position"),
  diagrams: z.array(diagramSchema).max(200).default([]),
  creation: creationSchema.default({ records: [] }),
  layout: layoutStateSchema.default({
    choices: defaultLayoutChoices,
    active: null,
  }),
  knowledge: knowledgeSchema.default({
    entities: [],
    visualStates: [],
    facts: [],
    artChoices: [],
    identityChanges: [],
  }),
  production: productionSchema.default({
    requestLimit: DEFAULT_REQUEST_LIMIT,
    tasks: [],
    imageTasks: [],
    plans: [],
  }),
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
      stylePack: stylePackSchema.optional(),
      assetSnapshot: z.array(assetSchema).default([]),
      illustrationSnapshot: z.array(illustrationSchema).default([]),
      coverAssetId: z.string().uuid().optional(),
      spoilerMode: z.enum(["position", "full"]).default("position"),
      layoutRecordId: z.string().uuid().optional(),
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
  assetBytes?: Record<string, Uint8Array>;
  sourceFiles?: Record<string, Uint8Array>;
}
export function sourceFilesMetadata(project: Project) {
  const files = new Map<string, Project["source"]>();
  for (const source of [
    project.source,
    ...project.sourceHistory.map((r) => r.source),
  ]) {
    if (
      files.has(source.sha256) &&
      files.get(source.sha256)!.byteLength !== source.byteLength
    )
      throw new Error("项目中的原文文件不一致，文件可能已损坏。");
    files.set(source.sha256, source);
  }
  return [...files.values()];
}
export function sourceFilesSize(project: Project) {
  return sourceFilesMetadata(project).reduce((n, s) => n + s.byteLength, 0);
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
  const version =
    input && typeof input === "object" && "schemaVersion" in input
      ? input.schemaVersion
      : undefined;
  const migrated =
    typeof version === "number" &&
    Number.isInteger(version) &&
    version >= 1 &&
    version <= 10
      ? { ...(input as Record<string, unknown>), schemaVersion: 11 }
      : input;
  const parsed = projectSchema.safeParse(migrated);
  if (!parsed.success) {
    if (parsed.error.issues.some((issue) => issue.path[0] === "schemaVersion"))
      throw new Error(
        "此项目格式版本暂不支持，请使用对应版本的 Bookloom 打开。",
      );
    throw new Error("项目数据不完整或格式无效，请检查项目文件或重新导入小说。");
  }
  const project = parsed.data;
  for (const d of project.diagrams)
    for (const data of [d, ...d.history]) {
      const ids = new Set(data.nodes.map((n) => n.id));
      if (
        data.id !== d.id ||
        data.kind !== d.kind ||
        ids.size !== data.nodes.length ||
        new Set(data.edges.map((e) => e.id)).size !== data.edges.length ||
        data.edges.some(
          (e) =>
            e.source === e.target || !ids.has(e.source) || !ids.has(e.target),
        )
      )
        throw new Error("图中存在重复节点或无效连线，无法打开。");
    }
  if (
    project.sourceHeadId &&
    !project.sourceHistory.some((r) => r.id === project.sourceHeadId)
  )
    throw new Error("来源更新记录缺失。");
  for (const chapters of [
    project.sourceBaseline || [],
    ...project.sourceHistory.map((r) => r.before),
  ]) {
    const positions = chapters.flatMap((c) => [
      c.id,
      ...c.blocks.map((b) => b.id),
    ]);
    if (new Set(positions).size !== positions.length)
      throw new Error("来源版本中存在重复内容位置。");
  }
  const hashes = new Set(sourceFilesMetadata(project).map((s) => s.sha256));
  const sourceChapters = [
    ...project.chapters,
    ...(project.sourceBaseline || []),
    ...project.sourceHistory.flatMap((r) => r.before),
  ];
  if (
    sourceChapters.some((c) =>
      c.blocks.some((b) => b.source.fileHash && !hashes.has(b.source.fileHash)),
    )
  )
    throw new Error("段落的来源版本缺失。");
  const ids = project.chapters.flatMap((chapter) => [
    chapter.id,
    ...chapter.blocks.map((block) => block.id),
  ]);
  ids.push(
    ...project.assets.map((asset) => asset.id),
    ...project.illustrations.map((item) => item.id),
    ...project.knowledge.entities.map((item) => item.id),
    ...project.knowledge.facts.map((item) => item.id),
    ...project.knowledge.artChoices.map((item) => item.id),
    ...project.knowledge.visualStates.map((item) => item.id),
    ...project.knowledge.identityChanges.map((item) => item.id),
    ...project.sourceHistory.map((item) => item.id),
    ...project.diagrams.flatMap((d) => [
      d.id,
      ...d.nodes.map((n) => n.id),
      ...d.edges.map((e) => e.id),
    ]),
    ...project.production.plans.flatMap((plan) => [
      plan.id,
      ...plan.items.map((item) => item.id),
    ]),
    ...project.production.imageTasks.flatMap((item) => [
      item.id,
      item.requestId,
    ]),
    ...project.production.tasks.flatMap((item) => [item.id, item.requestId]),
    ...project.creation.records.flatMap((item) => [item.id, item.requestId]),
  );
  if (new Set(ids).size !== ids.length)
    throw new Error("项目中存在重复内容位置，无法打开。");
  if (
    sourceChapters.some((chapter) =>
      chapter.blocks.some((block) => block.source.end < block.source.start),
    )
  ) {
    throw new Error("项目的原文位置无效。");
  }
  if (
    project.coverAssetId &&
    !project.assets.some((asset) => asset.id === project.coverAssetId)
  )
    throw new Error("项目封面资源缺失。");
  if (
    project.illustrations.some(
      (item) => !project.assets.some((asset) => asset.id === item.assetId),
    )
  )
    throw new Error("项目插图文件缺失。");
  return project;
}
