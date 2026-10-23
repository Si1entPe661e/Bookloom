import JSZip from "jszip";
import { newId, sha256, type Project, type Workspace } from "./model";
import { bookCss, chapterHtml, designFor } from "./templates";
import {
  assetAllowedAt,
  illustrationReady,
  resolvePosition,
  validateAssets,
} from "./media";
import type { ImageAsset, Illustration } from "./media-schema";
import {
  packageEpub,
  parseBody,
  serializeBody,
  splitBody,
  type EpubDocument,
} from "./epub-package";
import {
  activeLayout,
  layoutCss,
  layoutDocuments,
  layoutTextIssue,
  navigationTree,
  volumePath,
  type LayoutDocument,
  type NavNode,
} from "./layout";

export interface ExportOptions {
  chapterIds?: string[];
  assetBytes?: Record<string, Uint8Array>;
}
export interface ExportIssue {
  level: "error" | "warning";
  message: string;
  chapterId?: string;
}

export function exportMedia(project: Project, options: ExportOptions = {}) {
  const chapterIds = new Set(
    options.chapterIds || project.chapters.map((chapter) => chapter.id),
  );
  const illustrations = project.illustrations.filter((item) =>
    chapterIds.has(
      resolvePosition(project, item.position)?.chapterId ||
        item.position.chapterId,
    ),
  );
  const ids = new Set(illustrations.map((item) => item.assetId));
  if (project.coverAssetId) ids.add(project.coverAssetId);
  return {
    illustrations,
    assets: project.assets.filter((asset) => ids.has(asset.id)),
  };
}
// Characters XML 1.0 cannot carry, unpaired surrogates, and U+FFFD from a failed decode.
const invalidCharacters =
  /[\x00-\x08\x0b\x0c\x0e-\x1f\uFFFD\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const invalidCharactersGlobal = new RegExp(invalidCharacters.source, "g");
export function checkExport(
  project: Project,
  options: ExportOptions = {},
): ExportIssue[] {
  const chapters = options.chapterIds
    ? project.chapters.filter((chapter) =>
        options.chapterIds!.includes(chapter.id),
      )
    : project.chapters;
  const issues: ExportIssue[] = [];
  if (!project.title.trim())
    issues.push({ level: "error", message: "请填写书名。" });
  if (!chapters.length)
    issues.push({ level: "error", message: "请选择至少一个章节。" });
  if (!project.author.trim())
    issues.push({
      level: "warning",
      message: "尚未填写作者，成品将不包含作者信息。",
    });
  for (const chapter of chapters) {
    if (!chapter.title.trim())
      issues.push({
        level: "error",
        message: "章节标题为空。",
        chapterId: chapter.id,
      });
    if (!chapter.blocks.some((block) => block.text.trim()))
      issues.push({
        level: "warning",
        message: `「${chapter.title}」没有正文，请检查是否需要合并章节。`,
        chapterId: chapter.id,
      });
    if (
      [
        chapter.title,
        chapter.volume,
        ...chapter.blocks.map((b) => b.text),
      ].some((text) => invalidCharacters.test(text))
    )
      issues.push({
        level: "error",
        message: `「${chapter.title}」含乱码或无效字符，请检查原文编码。`,
        chapterId: chapter.id,
      });
  }
  if (
    invalidCharacters.test(project.title) ||
    invalidCharacters.test(project.author)
  )
    issues.push({
      level: "error",
      message: "书名或作者含无效字符，请修改后导出。",
    });
  if (
    !chapters.some((chapter) =>
      chapter.blocks.some((block) => block.text.trim()),
    )
  )
    issues.push({ level: "error", message: "导出范围没有正文。" });
  issues.push(
    ...project.importWarnings.map((message) => ({
      level: "warning" as const,
      message,
    })),
  );
  const media = exportMedia(project, options);
  for (const asset of media.assets) {
    if (asset.review !== "confirmed" || asset.knowledge === "unreviewed")
      issues.push({
        level: "error",
        message: `图片「${asset.name}」尚未确认使用和剧情范围。`,
      });
    if (
      asset.id === project.coverAssetId &&
      !assetAllowedAt(project, asset, null)
    )
      issues.push({
        level: "error",
        message: "封面包含阅读前尚未揭示的信息，请更换封面或选择完整设定模式。",
      });
  }
  if (
    project.coverAssetId &&
    !media.assets.some((asset) => asset.id === project.coverAssetId)
  )
    issues.push({ level: "error", message: "封面资源缺失。" });
  if (project.layout.active && !activeLayout(project))
    issues.push({
      level: "warning",
      message: "排版方案无法使用，将按默认样式导出。",
    });
  for (const item of media.illustrations) {
    const asset = project.assets.find((asset) => asset.id === item.assetId);
    const location = resolvePosition(project, item.position);
    if (
      invalidCharacters.test(item.caption) ||
      invalidCharacters.test(item.alt)
    )
      issues.push({
        level: "error",
        message: "插图说明或替代文字含无效字符，请修改后导出。",
        chapterId: location?.chapterId || item.position.chapterId,
      });
    if (!asset || !location)
      issues.push({
        level: "error",
        message: "插图资源或插入位置缺失，请检查插图。",
        chapterId: item.position.chapterId,
      });
    else {
      if (!assetAllowedAt(project, asset, item.position))
        issues.push({
          level: "error",
          message: "插图的位置早于其剧情范围，请移动图片或重新审阅。",
          chapterId: location.chapterId,
        });
      if (
        item.review !== "confirmed" ||
        item.anchorText !== location.block?.text
      )
        issues.push({
          level: "error",
          message: "插图或其依据的正文需要复查，请确认后导出。",
          chapterId: location.chapterId,
        });
    }
  }
  return issues;
}

export async function generateEpub(
  project: Project,
  options: ExportOptions = {},
): Promise<Uint8Array> {
  const errors = checkExport(project, options).filter(
    (issue) => issue.level === "error",
  );
  if (errors.length)
    throw new Error(errors.map((issue) => issue.message).join("\n"));
  const media = exportMedia(project, options);
  await validateAssets(
    { ...project, assets: media.assets, exports: [] },
    options.assetBytes,
  );
  const { bytes, documents } = await buildEpub(project, {
    ...options,
    illustrations: media.illustrations,
    coverAssetId: project.coverAssetId,
  });
  await validateEpub(bytes, documents);
  return bytes;
}

// The book the reader shows: the same package as an export, with only the
// illustrations and cover that are ready, and without the export's checks.
export async function previewEpub(
  project: Project,
  assetBytes: Workspace["assetBytes"],
) {
  const cover = project.assets.find(
    (asset) =>
      asset.id === project.coverAssetId &&
      asset.review === "confirmed" &&
      assetAllowedAt(project, asset, null) &&
      assetBytes?.[asset.id],
  );
  const { bytes } = await buildEpub(project, {
    assetBytes,
    illustrations: project.illustrations.filter(
      (item) => illustrationReady(project, item) && assetBytes?.[item.assetId],
    ),
    coverAssetId: cover?.id,
    lenient: true,
  });
  return bytes;
}

async function buildEpub(
  project: Project,
  options: ExportOptions & {
    illustrations: Illustration[];
    coverAssetId?: string;
    // Replaces characters XML cannot carry instead of stopping the preview.
    lenient?: boolean;
  },
) {
  const clean = (text: string) =>
    options.lenient ? text.replace(invalidCharactersGlobal, "\uFFFD") : text;
  const chapters = (
    options.chapterIds
      ? project.chapters.filter((chapter) =>
          options.chapterIds!.includes(chapter.id),
        )
      : project.chapters
  ).map((chapter) =>
    options.lenient
      ? {
          ...chapter,
          title: clean(chapter.title),
          volume: clean(chapter.volume),
          blocks: chapter.blocks.map((b) => ({ ...b, text: clean(b.text) })),
        }
      : chapter,
  );
  const layout = activeLayout(project);
  // With a layout plan, the model's decisions add title, introduction and
  // volume pages around the chapters; without one, each chapter is one page.
  const design = designFor(project);
  const pages: LayoutDocument[] = layout
    ? layoutDocuments(project, layout.plan, chapters, layout.lastChapterId)
    : chapters.map((chapter, index) => ({
        kind: "chapter",
        filename: `chapter-${String(index + 1).padStart(4, "0")}.xhtml`,
        title: chapter.title,
        html: chapterHtml(chapter, design),
        path: volumePath(chapter),
        chapterId: chapter.id,
        heading: chapter.title,
        blocks: chapter.blocks,
      }));
  const imageHref = (asset: ImageAsset) =>
    `images/bookloom-${asset.id}.${asset.mime === "image/png" ? "png" : "jpg"}`;
  const assetIds = new Set(options.illustrations.map((item) => item.assetId));
  if (options.coverAssetId) assetIds.add(options.coverAssetId);
  const images = project.assets
    .filter((asset) => assetIds.has(asset.id))
    .map((asset) => ({
      asset,
      image: {
        id: `bookloom-image-${asset.id}`,
        href: imageHref(asset),
        mime: asset.mime,
        bytes: options.assetBytes![asset.id],
      },
    }));
  const illustrationsByChapter = new Map<string, Illustration[]>();
  for (const item of options.illustrations) {
    const chapterId = resolvePosition(project, item.position)!.chapterId;
    const list = illustrationsByChapter.get(chapterId) || [];
    list.push(item);
    illustrationsByChapter.set(chapterId, list);
  }
  const documents: EpubDocument[] = [];
  for (const page of pages) {
    let body = page.html;
    const illustrations = illustrationsByChapter.get(page.chapterId || "");
    if (illustrations?.length || (layout && page.kind !== "title")) {
      const document = parseBody(body);
      if (illustrations?.length)
        placeIllustrations(document, illustrations, (id) =>
          imageHref(project.assets.find((asset) => asset.id === id)!),
        );
      if (layout && page.kind !== "title") {
        const issue = layoutTextIssue(document, page);
        if (issue) throw new Error(`排版校验未通过：${issue}`);
      }
      body = serializeBody(document);
    }
    const id = page.chapterId
      ? `c-${page.chapterId}`
      : page.filename.replace(/\.xhtml$/, "");
    splitBody(body).forEach((part, i) => {
      const href = i
        ? page.filename.replace(/\.xhtml$/, `-${i + 1}.xhtml`)
        : page.filename;
      documents.push({
        id: i ? `${id}-${i + 1}` : id,
        href,
        title: page.title,
        body: part,
        ...(page.beforeToc && { beforeToc: true }),
      });
    });
  }
  const cover = images.find(({ asset }) => asset.id === options.coverAssetId);
  const bytes = await packageEpub(
    {
      identifier: `urn:uuid:${project.id}`,
      title: clean(project.title),
      author: clean(project.author),
      language: project.language,
      date: project.createdAt.slice(0, 10),
      modified: new Date().toISOString().replace(/\.\d+Z$/, "Z"),
      css: layout ? layoutCss(layout.plan) : bookCss(project),
      documents,
      images: images.map(({ image }) => image),
      toc: navigationTree(pages),
      ...(cover && {
        cover: {
          image: cover.image,
          width: cover.asset.width,
          height: cover.asset.height,
        },
      }),
    },
    options.lenient ? "STORE" : "DEFLATE",
  );
  return { bytes, documents: documents.length + (cover ? 1 : 0) };
}

const XHTML = "http://www.w3.org/1999/xhtml";
// Inserts each figure at its paragraph; several at one place keep their order.
function placeIllustrations(
  document: Document,
  illustrations: Illustration[],
  src: (assetId: string) => string,
) {
  const body = document.documentElement;
  const previousAtAnchor = new Map<string, Element>();
  for (const item of illustrations) {
    const figure = document.createElementNS(XHTML, "figure");
    figure.setAttribute("id", `illustration-${item.id}`);
    const image = document.createElementNS(XHTML, "img");
    image.setAttribute("src", src(item.assetId));
    image.setAttribute("alt", item.alt || "插图");
    figure.append(image);
    if (item.caption) {
      const caption = document.createElementNS(XHTML, "figcaption");
      caption.textContent = item.caption;
      figure.append(caption);
    }
    if (item.position.blockId) {
      const anchor = document.querySelector(
        `[id="b-${item.position.blockId}"]`,
      );
      if (!anchor) throw new Error("插图位置未进入成品，请检查章节结构。");
      const key = `${item.position.blockId}:${item.position.edge}`;
      const previous = previousAtAnchor.get(key);
      if (previous) previous.after(figure);
      else if (item.position.edge === "before") anchor.before(figure);
      else anchor.after(figure);
      previousAtAnchor.set(key, figure);
    } else if (item.position.edge === "before") {
      const previous = previousAtAnchor.get("start");
      if (previous) previous.after(figure);
      else body.prepend(figure);
      previousAtAnchor.set("start", figure);
    } else body.append(figure);
  }
}

// A fast structural check. EPUBCheck is still the independent release/CI validator.
export async function validateEpub(
  bytes: Uint8Array,
  expectedChapters: number,
): Promise<void> {
  const zip = await JSZip.loadAsync(bytes);
  if ((await zip.file("mimetype")?.async("string")) !== "application/epub+zip")
    throw new Error("EPUB 类型校验失败。");
  const containerText = await zip
    .file("META-INF/container.xml")
    ?.async("string");
  if (!containerText) throw new Error("EPUB 缺少容器信息。");
  const parse = (text: string) => {
    const document = new DOMParser().parseFromString(text, "application/xml");
    if (document.querySelector("parsererror"))
      throw new Error("EPUB XML 结构校验失败。");
    return document;
  };
  const container = parse(containerText);
  const path = container.querySelector("rootfile")?.getAttribute("full-path");
  const opfText = path ? await zip.file(path)?.async("string") : undefined;
  if (!opfText || !path) throw new Error("EPUB 缺少书籍清单。");
  const opf = parse(opfText);
  const items = Array.from(opf.querySelectorAll("manifest > item"));
  const spine = Array.from(opf.querySelectorAll("spine > itemref"));
  const contentIds = new Set(
    items
      .filter(
        (item) =>
          item.getAttribute("media-type") === "application/xhtml+xml" &&
          !item.getAttribute("properties")?.split(" ").includes("nav"),
      )
      .map((item) => item.getAttribute("id")),
  );
  if (
    spine.filter((item) => contentIds.has(item.getAttribute("idref")))
      .length !== expectedChapters
  )
    throw new Error("EPUB 章节数量校验失败。");
  if (
    spine.some(
      (item) =>
        !items.some(
          (resource) =>
            resource.getAttribute("id") === item.getAttribute("idref"),
        ),
    )
  )
    throw new Error("EPUB 阅读顺序引用了缺失章节。");
  if (
    !items.some((item) =>
      item.getAttribute("properties")?.split(" ").includes("nav"),
    )
  )
    throw new Error("EPUB 缺少导航目录。");
  const directory = path.includes("/")
    ? path.slice(0, path.lastIndexOf("/") + 1)
    : "";
  for (const item of items) {
    const href = item.getAttribute("href");
    const resource = href && zip.file(directory + decodeURIComponent(href));
    if (!resource) throw new Error(`EPUB 资源缺失：${href}`);
    if (item.getAttribute("media-type") === "application/xhtml+xml") {
      const document = parse(await resource.async("string"));
      for (const image of document.querySelectorAll("img")) {
        const url = new URL(
          image.getAttribute("src") || "",
          `https://bookloom.invalid/${directory + href}`,
        );
        if (
          url.origin !== "https://bookloom.invalid" ||
          !zip.file(decodeURIComponent(url.pathname.slice(1)))
        )
          throw new Error("EPUB 插图资源缺失。");
      }
    }
  }
}

export async function exportSnapshot(
  project: Project,
  fileName: string,
  options: ExportOptions = {},
) {
  const chapters = project.chapters.filter(
    (chapter) => !options.chapterIds || options.chapterIds.includes(chapter.id),
  );
  const media = exportMedia(project, options);
  return {
    id: newId(),
    at: new Date().toISOString(),
    fileName,
    chapterIds: chapters.map((chapter) => chapter.id),
    title: project.title,
    author: project.author,
    templateId: project.templateId,
    typography: { ...project.typography },
    stylePack: project.stylePack
      ? structuredClone(project.stylePack)
      : undefined,
    assetSnapshot: structuredClone(media.assets),
    illustrationSnapshot: structuredClone(media.illustrations),
    coverAssetId: project.coverAssetId,
    spoilerMode: project.spoilerMode,
    layoutRecordId: activeLayout(project)?.record.id,
    contentHash: await sha256(
      new TextEncoder().encode(
        JSON.stringify({
          chapters,
          typography: project.typography,
          templateId: project.templateId,
          spoilerMode: project.spoilerMode,
          stylePack: project.stylePack,
          assets: media.assets.map((asset) => ({
            id: asset.id,
            sha256: asset.sha256,
          })),
          illustrations: media.illustrations,
          layout: activeLayout(project)?.plan,
        }),
      ),
    ),
    contentSnapshot: structuredClone(chapters),
  };
}
// Records a finished export on the workspace that is current after saving.
export function recordExport(
  latest: Workspace | undefined,
  exported: Workspace,
  snapshot: Project["exports"][number],
): Workspace | undefined {
  if (latest?.project.id !== exported.project.id) return undefined;
  return {
    ...latest,
    project: {
      ...latest.project,
      updatedAt: snapshot.at,
      exports: [...latest.project.exports, snapshot],
    },
  };
}
