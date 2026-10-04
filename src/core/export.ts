import JSZip from "jszip";
import { newId, sha256, type Project } from "./model";
import { bookCss, chapterHtml } from "./templates";

export interface ExportOptions {
  chapterIds?: string[];
}
export interface ExportIssue {
  level: "error" | "warning";
  message: string;
  chapterId?: string;
}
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
      chapter.blocks.some((block) =>
        /[\x00-\x08\x0b\x0c\x0e-\x1f\uFFFD]/.test(block.text),
      )
    )
      issues.push({
        level: "error",
        message: `「${chapter.title}」含乱码或无效字符，请检查原文编码。`,
        chapterId: chapter.id,
      });
  }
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
  const { default: imported } = await import("epub-gen-memory/bundle");
  // This UMD bundle exposes a nested default in browser bundlers, while Node unwraps it.
  const epub =
    typeof imported === "function"
      ? imported
      : (imported as unknown as { default: typeof imported }).default;
  const chapters = options.chapterIds
    ? project.chapters.filter((chapter) =>
        options.chapterIds!.includes(chapter.id),
      )
    : project.chapters;
  const blob = await epub(
    {
      title: project.title,
      author: project.author || [],
      lang: project.language,
      version: 3,
      tocTitle: "目录",
      numberChaptersInTOC: false,
      prependChapterTitles: false,
      css: bookCss(project),
      verbose: false,
      publisher: "",
      date: project.createdAt.slice(0, 10),
    },
    chapters.map((chapter) => ({
      title: chapter.title,
      content: chapterHtml(chapter),
    })),
  );
  // The upstream template inserts a copyright assertion even when none was supplied.
  // Remove that assertion and empty author metadata; Bookloom cannot infer source rights.
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  const opfPath = Object.keys(zip.files).find((path) => path.endsWith(".opf"))!;
  const opf = new DOMParser().parseFromString(
    await zip.file(opfPath)!.async("string"),
    "application/xml",
  );
  for (const element of Array.from(
    opf.getElementsByTagNameNS("http://purl.org/dc/elements/1.1/", "rights"),
  ))
    element.remove();
  opf
    .querySelectorAll('meta[property="dcterms:rights"]')
    .forEach((element) => element.remove());
  if (!project.author.trim()) {
    Array.from(
      opf.getElementsByTagNameNS("http://purl.org/dc/elements/1.1/", "creator"),
    ).forEach((element) => element.remove());
    opf
      .querySelectorAll('meta[refines="#creator"]')
      .forEach((element) => element.remove());
  }
  for (const element of Array.from(opf.querySelector("metadata")!.children)) {
    if (!element.textContent?.trim()) element.remove();
  }
  zip.file(opfPath, new XMLSerializer().serializeToString(opf));
  zip.file("mimetype", "application/epub+zip", { compression: "STORE" });
  const bytes = await zip.generateAsync({
    type: "uint8array",
    compression: "DEFLATE",
  });
  await validateEpub(bytes, chapters.length);
  return bytes;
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
    if (item.getAttribute("media-type") === "application/xhtml+xml")
      parse(await resource.async("string"));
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
  return {
    id: newId(),
    at: new Date().toISOString(),
    fileName,
    chapterIds: chapters.map((chapter) => chapter.id),
    title: project.title,
    author: project.author,
    templateId: project.templateId,
    typography: { ...project.typography },
    contentHash: await sha256(
      new TextEncoder().encode(JSON.stringify(chapters)),
    ),
    contentSnapshot: structuredClone(chapters),
  };
}
