import { z } from "zod";
import {
  parseProject,
  PROJECT_VERSION,
  type DesignFiles,
  type Project,
  type FigureSize,
} from "./model";

export interface LegacyDesign {
  layout: unknown;
  records: unknown[];
  stylePack: unknown;
  templateId: string | undefined;
  typography: unknown;
}
export type DesignFrom = (old: LegacyDesign) => DesignFiles | null;

const legacyAsset = z.looseObject({
  id: z.uuid(),
  sha256: z.string(),
  role: z.string().optional(),
  source: z.string().optional(),
  revealedAt: z.unknown().optional(),
});
const legacy = z.looseObject({
  schemaVersion: z.number().int().min(1).max(11),
  source: z.looseObject({ format: z.string() }),
  chapters: z.array(
    z.looseObject({
      id: z.uuid(),
      title: z.string(),
      originalTitle: z.string().optional(),
      blocks: z.array(
        z.looseObject({
          id: z.uuid(),
          text: z.string(),
          sourceText: z.string().optional(),
          source: z
            .object({
              path: z.string(),
              start: z.number().int().nonnegative().optional(),
              end: z.number().int().nonnegative().optional(),
            })
            .refine(
              ({ start, end }) =>
                start === undefined || end === undefined || start <= end,
            )
            .optional(),
        }),
      ),
    }),
  ),
  templateId: z.string().optional(),
  creation: z
    .looseObject({ records: z.array(z.unknown()).default([]) })
    .optional(),
  assets: z.array(legacyAsset).default([]),
  illustrations: z
    .array(
      z.looseObject({
        id: z.uuid(),
        assetId: z.uuid(),
        review: z.string(),
        position: z.looseObject({
          chapterId: z.uuid(),
          blockId: z.uuid().optional(),
        }),
      }),
    )
    .default([]),
  exports: z
    .array(z.looseObject({ assetSnapshot: z.array(legacyAsset).optional() }))
    .default([]),
});

function hasData(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0;
  if (value && typeof value === "object")
    return Object.values(value).some(hasData);
  return value != null && value !== "";
}
function figureSize(pack: unknown): FigureSize {
  const result = z
    .object({ design: z.object({ imageWidth: z.number() }) })
    .safeParse(pack);
  const width = result.data?.design.imageWidth ?? 100;
  // Choose the nearest of the three inline widths (45%, 70%, 100%).
  return width < 57.5 ? "small" : width < 85 ? "medium" : "large";
}

export function migrateProject(
  input: unknown,
  designFrom?: DesignFrom,
): Project {
  if (input && typeof input === "object" && "version" in input)
    return parseProject(input);
  const result = legacy.safeParse(input);
  if (!result.success)
    throw new Error("无法读取旧版书籍，请检查项目文件或重新导入。");
  const old = result.data;
  if (
    new Set(old.illustrations.map((i) => i.id)).size !==
    old.illustrations.length
  )
    throw new Error("插图记录重复，请检查项目文件。");
  const raw = input as Record<string, unknown>;
  const archive: Record<string, unknown> = {};
  for (const key of [
    "knowledge",
    "production",
    "diagrams",
    "creation",
    "layout",
    "stylePack",
    "styleImports",
    "activeStyleImportId",
    "templateId",
    "typography",
    "sourceHistory",
    "sourceHeadId",
    "revisions",
    "exports",
    "spoilerMode",
    "assets",
    "illustrations",
    "importWarnings",
  ])
    if (hasData(raw[key])) archive[key] = raw[key];
  // Compare the raw snapshots before schema parsing changes field order.
  const baseline = raw.sourceBaseline;
  const current = raw.chapters as unknown[];
  if (
    Array.isArray(baseline) &&
    baseline.length &&
    (baseline.length !== current.length ||
      baseline.some((c, i) => JSON.stringify(c) !== JSON.stringify(current[i])))
  )
    archive.sourceBaseline = baseline;

  const owners = new Map<string, string>();
  const chapters = old.chapters.map(
    ({ id, title, originalTitle, volume, blocks }) => {
      const files = new Set<string>();
      const converted = blocks.map(
        ({ id: blockId, kind, text, sourceText, source }) => {
          owners.set(blockId, id);
          if (
            old.source.format === "epub" &&
            source?.path &&
            source.path !== "chapter-title" &&
            source.path !== "source/original"
          )
            files.add(source.path);
          return {
            id: blockId,
            kind,
            text,
            ...(sourceText !== undefined && text !== sourceText
              ? { original: sourceText }
              : {}),
          };
        },
      );
      return {
        id,
        title,
        volume,
        blocks: converted,
        ...(files.size ? { files: [...files] } : {}),
        ...(originalTitle !== undefined && originalTitle !== title
          ? { originalTitle }
          : {}),
      };
    },
  );

  // An export snapshot can be the only remaining reference to picture bytes.
  const all = new Map(old.assets.map((a) => [a.id, a]));
  if (all.size !== old.assets.length)
    throw new Error("图片记录重复，请检查项目文件。");
  for (const snapshot of old.exports) {
    for (const asset of snapshot.assetSnapshot ?? []) {
      const previous = all.get(asset.id);
      if (previous && previous.sha256 !== asset.sha256)
        throw new Error("图片和导出记录不一致，请检查项目文件。");
      if (!previous) all.set(asset.id, asset);
    }
  }
  const assets = Array.from(all.values(), (a) => ({
    ...a,
    kind:
      a.role === "relationship" ? "chart" : a.role === "map" ? "map" : "image",
    origin:
      a.creation ||
      a.diagram ||
      a.reference ||
      /生成|generated|Codex/i.test(a.source ?? "")
        ? "drawn"
        : "import",
    ...(a.revealedAt ? { upTo: a.revealedAt } : {}),
  }));
  const size = figureSize(old.stylePack);
  const figures = old.illustrations.flatMap(
    ({ id, assetId, review, position, caption }) => {
      if (!all.has(assetId)) throw new Error("插图文件缺失，请检查项目文件。");
      if (review !== "confirmed") return [];
      const { blockId, chapterId, edge } = position;
      return [
        {
          id,
          assetId,
          caption,
          edge,
          blockId,
          size,
          slot: blockId ? "text" : "opening",
          chapterId: blockId ? (owners.get(blockId) ?? chapterId) : chapterId,
        },
      ];
    },
  );
  const { layout, stylePack, templateId, typography } = old;
  const design =
    designFrom?.({
      layout,
      stylePack,
      templateId,
      typography,
      records: old.creation?.records ?? [],
    }) ?? null;
  return parseProject({
    ...old,
    version: PROJECT_VERSION,
    chapters,
    assets,
    figures,
    design,
    ...(old.coverAssetId ? { coverId: old.coverAssetId } : {}),
    ...(Object.keys(archive).length ? { archive } : {}),
  });
}
