import JSZip from "jszip";
import type { NavItem } from "epubjs/types/navigation";
import {
  newId,
  sha256,
  type Block,
  type Chapter,
  type Workspace,
} from "./model";
import { defaultTypography } from "./templates";
import { defaultLayoutChoices } from "./layout-schema";

export const MAX_FILE_BYTES = 80 * 1024 * 1024;
const numeral =
  "〇零一二三四五六七八九十百千万两\\d０-９壹贰叁肆伍陆柒捌玖拾佰仟";
const heading = new RegExp(
  `^(?:第[${numeral}]+[章回节](?:\\s*.*)?|(?:序章|序言|前言|楔子|引子|尾声|后记|番外)(?:[\\s：:·].*)?|chapter\\s+\\d+(?:[\\s.:—-].*)?)$`,
  "i",
);
const volumeHeading = new RegExp(`^第[${numeral}]+[卷部篇集](\\s|$)?`);
const separatedChapterHeading = new RegExp(`^第[${numeral}]+[章回节]\\s+\\S`);
const volumeAndChapter = new RegExp(
  `^(第[${numeral}]+[卷部篇集].*?)\\s*(第[${numeral}]+[章回节].*)$`,
);
const sentenceEnd = /[。！？!?.…”」』，,、；;]$/;
const sceneBreak = /^(?:\*\s*){3,}$|^[—─－-]{3,}$|^[·•＊]{3,}$/;

// A heading line without a separator after its number must not read like a sentence.
const sentenceLike = (line: string) =>
  sentenceEnd.test(line) || line.includes("，");
const volumeLike = (line: string) => {
  const match = volumeHeading.exec(line);
  return (
    !!match &&
    line.length <= 70 &&
    !/[。！？!?]$/.test(line) &&
    (match[1] !== undefined || !sentenceLike(line))
  );
};
const chapterLike = (title: string, prefixed: boolean) =>
  title.length <= 70 &&
  heading.test(title) &&
  (prefixed ||
    separatedChapterHeading.test(title) ||
    /^chapter\s+\d+\W*$/i.test(title) ||
    !sentenceLike(title));

// UTF-8 and GB18030 text has no NUL bytes; UTF-16 stores line breaks as 0A 00 or 00 0A.
function utf16WithoutBom(bytes: Uint8Array) {
  let little = 0;
  let big = 0;
  for (let i = 0; i + 1 < Math.min(bytes.length, 65_536); i += 2) {
    if (bytes[i + 1] === 0 && (bytes[i] === 0x0a || bytes[i] === 0x0d))
      little++;
    else if (bytes[i] === 0 && (bytes[i + 1] === 0x0a || bytes[i + 1] === 0x0d))
      big++;
  }
  if (little >= 2 && !big) return "utf-16le";
  if (big >= 2 && !little) return "utf-16be";
}

function decodeLenientUtf8(bytes: Uint8Array) {
  const text = new TextDecoder("utf-8").decode(bytes);
  const replaced = text.match(/\uFFFD/g)?.length ?? 0;
  return {
    text,
    encoding: "utf-8",
    warning: `原文有 ${replaced} 处无法按 UTF-8 解码，已标记为 \uFFFD。导出前请修正这些位置，或选择其他编码重新导入。`,
  };
}

export function decodeText(
  bytes: Uint8Array,
  encoding = "auto",
): { text: string; encoding: string; warning?: string } {
  if (encoding !== "auto") {
    try {
      return {
        text: new TextDecoder(encoding, { fatal: true }).decode(bytes),
        encoding,
      };
    } catch {
      if (encoding === "utf-8") return decodeLenientUtf8(bytes);
      throw new Error(
        `无法按 ${encoding.toUpperCase()} 读取此文件，请选择其他编码。`,
      );
    }
  }
  if (bytes[0] === 0xff && bytes[1] === 0xfe)
    return decodeText(bytes, "utf-16le");
  if (bytes[0] === 0xfe && bytes[1] === 0xff)
    return decodeText(bytes, "utf-16be");
  for (const candidate of [utf16WithoutBom(bytes), "utf-8", "gb18030"]) {
    if (!candidate) continue;
    try {
      return {
        text: new TextDecoder(candidate, { fatal: true }).decode(bytes),
        encoding: candidate,
      };
    } catch {
      // Try the next likely encoding.
    }
  }
  return decodeLenientUtf8(bytes);
}

export function parseTxt(text: string): Chapter[] {
  const chapters: Chapter[] = [];
  let current: Chapter | undefined;
  let volume = "";
  const createChapter = (title: string, originalTitle = title) => {
    current = { id: newId(), title, originalTitle, volume, blocks: [] };
    chapters.push(current);
  };
  // Offsets refer to the unchanged decoded source, including its original CRLF line lengths.
  for (const match of text.matchAll(/([^\r\n]*)(\r\n|\r|\n|$)/g)) {
    const line = match[1];
    const trimmed = line.trim();
    const chapterTitle = trimmed.replace(/^正文(?:\s+|[：:]\s*)/, "");
    if (!trimmed) continue;
    const prefixed = chapterTitle !== trimmed;
    const combined = volumeAndChapter.exec(chapterTitle);
    if (
      trimmed.length <= 70 &&
      combined &&
      volumeLike(combined[1].trim()) &&
      chapterLike(combined[2], prefixed)
    ) {
      // 第一卷 第一章 风起: the volume applies to this and the following chapters.
      if (current?.title === "卷首" && current.blocks.length === 0)
        chapters.pop();
      volume = combined[1].trim();
      createChapter(combined[2], trimmed);
    } else if (volumeLike(trimmed)) {
      volume = trimmed;
      createChapter("卷首");
    } else if (trimmed.length <= 70 && chapterLike(chapterTitle, prefixed)) {
      if (current?.title === "卷首" && current.blocks.length === 0)
        chapters.pop();
      createChapter(chapterTitle, trimmed);
    } else {
      if (!current)
        createChapter(
          chapters.length ? `${volume || "未分章"} · 卷首` : "正文",
        );
      current!.blocks.push({
        id: newId(),
        kind: sceneBreak.test(trimmed) ? "scene-break" : "paragraph",
        text: line,
        sourceText: line,
        source: {
          path: "source/original",
          start: match.index!,
          end: match.index! + line.length,
        },
      });
    }
  }
  return chapters;
}

function extractBody(
  document: Document,
  path: string,
  chapterIds = new Set<string>(),
) {
  const body = document.querySelector("body");
  if (!body || document.querySelector("parsererror"))
    throw new Error(`无法读取 EPUB 正文：${path}`);
  const blocks: Block[] = [];
  const anchors = new Map<string, number>();
  let buffer = "";
  let cursor = 0;
  let kind: Block["kind"] = "paragraph";
  let volume = "";
  const flush = () => {
    const text = buffer.replace(/\s+/g, " ").trim();
    if (text) {
      blocks.push({
        id: newId(),
        kind: sceneBreak.test(text) ? "scene-break" : kind,
        text,
        sourceText: text,
        source: { path, start: cursor, end: cursor + text.length },
      });
      cursor += text.length;
    }
    buffer = "";
  };
  const boundary = new Set([
    "p",
    "div",
    "section",
    "article",
    "li",
    "blockquote",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "tr",
  ]);
  const excluded = new Set([
    "script",
    "style",
    "noscript",
    "svg",
    "img",
    "audio",
    "video",
    "object",
    "iframe",
    "math",
  ]);
  // Bookloom exports start a chapter with <p class="volume"> and its <h1>, after any
  // opening illustrations. Elsewhere a paragraph with this class is ordinary text.
  const ownVolume = (element: Element) => {
    if (
      element.parentElement !== body ||
      element.nextElementSibling?.localName !== "h1"
    )
      return false;
    for (
      let e = element.previousElementSibling;
      e;
      e = e.previousElementSibling
    )
      if (e.localName !== "figure") return false;
    return true;
  };
  function visit(node: Node) {
    if (node.nodeType === 3) {
      buffer += node.textContent ?? "";
      return;
    }
    if (node.nodeType !== 1) return;
    const element = node as Element;
    const tag = element.localName.toLowerCase();
    if (
      tag === "div" &&
      element.classList.contains("bookloom-ornament") &&
      element.getAttribute("aria-hidden") === "true"
    )
      return;
    // Title pages, volume pages without source text, ornaments and end marks
    // that Bookloom generated from a layout plan.
    if (element.classList.contains("bl-generated")) return;
    if (excluded.has(tag)) return;
    const id = element.getAttribute("id") || element.getAttribute("name");
    if (id && chapterIds.has(id)) {
      flush();
      anchors.set(id, blocks.length);
    }
    if (
      tag === "p" &&
      element.classList.contains("volume") &&
      ownVolume(element)
    ) {
      flush();
      volume = element.textContent?.trim() || "";
      return;
    }
    if (tag === "br") {
      if (kind === "heading") buffer += " ";
      else flush();
      return;
    }
    if (tag === "hr") {
      flush();
      buffer = "* * *";
      kind = "scene-break";
      flush();
      kind = "paragraph";
      return;
    }
    const isBoundary = boundary.has(tag);
    if (isBoundary) flush();
    const previousKind = kind;
    if (/^h[1-6]$/.test(tag)) {
      kind = "heading";
      // Some EPUB volume pages use an empty heading with its title in an attribute.
      if (!element.textContent?.trim())
        buffer = element.getAttribute("title") || "";
    }
    for (const child of Array.from(element.childNodes)) visit(child);
    if (isBoundary) flush();
    kind = previousKind;
  }
  visit(body);
  flush();
  return {
    volume,
    blocks,
    anchors,
    media: body.querySelectorAll("img, svg, audio, video, math, table").length,
  };
}

export function extractXhtml(
  document: Document,
  path: string,
): { title: string; volume: string; blocks: Block[]; media: number } {
  const content = extractBody(document, path);
  const title =
    content.blocks[0]?.kind === "heading" ? content.blocks.shift()!.text : "";
  return { ...content, title };
}

interface ChapterTarget {
  fragment: string;
  label: string;
  volume: string;
  depth: number;
}

// Links with a malformed escape such as "#100%" are matched as written.
const decodeLink = (value: string) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

// EPUB.js parses NCX and EPUB 3 navigation. Resolve their links relative to the
// navigation resource, which can be in a different directory from the OPF.
function navigationTargets(toc: NavItem[], navigationUrl: string) {
  const targets = new Map<string, ChapterTarget[]>();
  const walk = (items: NavItem[], parents: string[] = []) => {
    for (const item of items) {
      const label = item.label.replace(/\s+/g, " ").trim();
      if (item.href) {
        const url = new URL(item.href, navigationUrl);
        if (url.origin === new URL(navigationUrl).origin) {
          const path = decodeLink(url.pathname);
          const entries = targets.get(path) || [];
          entries.push({
            fragment: decodeLink(url.hash.slice(1)),
            label,
            volume: parents.join(" · "),
            depth: parents.length,
          });
          targets.set(path, entries);
        }
      }
      if (item.subitems?.length)
        walk(item.subitems, label ? [...parents, label] : parents);
    }
  };
  walk(toc);
  return targets;
}

function extractChapters(
  document: Document,
  path: string,
  targets: ChapterTarget[],
  fallbackTitle: string,
) {
  const content = extractBody(
    document,
    path,
    new Set(targets.map((target) => target.fragment).filter(Boolean)),
  );
  const starts = new Map<number, ChapterTarget[]>();
  let missingAnchors = 0;
  for (const target of targets) {
    const start = target.fragment ? content.anchors.get(target.fragment) : 0;
    if (start === undefined) missingAnchors++;
    else starts.set(start, [...(starts.get(start) || []), target]);
  }
  // Keep text before the first anchor; navigation never authorizes dropping it.
  if (!starts.has(0))
    starts.set(0, [{ fragment: "", label: "", volume: "", depth: 0 }]);
  const ordered = [...starts.entries()].sort(([a], [b]) => a - b);
  const compact = (text: string) => text.replace(/\s/g, "");
  const chapters: Chapter[] = [];
  for (let i = 0; i < ordered.length; i++) {
    const [start, shared] = ordered[i];
    // A volume entry and its first chapter can point to the same place. The deepest
    // entry names the chapter; a heading repeating an enclosing entry is its volume.
    const target = shared.reduce((a, b) => (b.depth > a.depth ? b : a));
    const enclosing = shared
      .filter((other) => other.depth < target.depth)
      .map((other) => compact(other.label));
    const blocks = content.blocks.slice(start, ordered[i + 1]?.[0]);
    while (
      blocks[0]?.kind === "heading" &&
      enclosing.includes(compact(blocks[0].text))
    )
      blocks.shift();
    const headingTitle = blocks[0]?.kind === "heading" ? blocks[0].text : "";
    const title = target.label || headingTitle || fallbackTitle;
    // Line wrapping and spacing in a heading do not create a second chapter title.
    // The unmodified extracted heading is still recorded in originalTitle.
    if (
      headingTitle &&
      (!target.label ||
        headingTitle.replace(/\s/g, "") === target.label.replace(/\s/g, ""))
    )
      blocks.shift();
    if (blocks.length || headingTitle)
      chapters.push({
        id: newId(),
        title,
        originalTitle: headingTitle || title,
        volume: content.volume || target.volume,
        blocks,
      });
  }
  return { chapters, missingAnchors, media: content.media };
}

async function parseEpub(
  bytes: Uint8Array,
  progress?: (message: string) => void,
) {
  const zip = await JSZip.loadAsync(bytes);
  if (!zip.file("META-INF/container.xml"))
    throw new Error("EPUB 缺少容器信息，无法导入。");
  const { default: ePub } = await import("epubjs");
  const book = ePub({
    replacements: "none",
    requestMethod: async () => {
      throw new Error("无法读取 EPUB 的外部资源。");
    },
  });
  // EPUB.js has a separate opened promise; consume errors there as well as at open().
  book.opened.catch(() => {});
  book.ready.catch(() => {});
  // EPUB.js never settles loaded.navigation when the navigation file is missing or
  // unreadable. Settle it without a table of contents and import in spine order.
  let navigationFailed = false;
  const internals = book as unknown as {
    loadNavigation(packaging: unknown): Promise<unknown>;
  };
  const loadNavigation = internals.loadNavigation.bind(book);
  internals.loadNavigation = (packaging) =>
    loadNavigation(packaging).catch(() => {
      navigationFailed = true;
    });
  try {
    await book.open(new Uint8Array(bytes).buffer, "binary");
    const metadata = await book.loaded.metadata;
    const navigation = await book.loaded.navigation;
    const navigationPath = book.packaging.navPath || book.packaging.ncxPath;
    const origin = "https://bookloom.invalid";
    const targets = navigationTargets(
      navigationFailed ? [] : navigation.toc,
      new URL(book.resolve(navigationPath || ""), origin).href,
    );
    const chapters: Chapter[] = [];
    const sections: ReturnType<typeof book.section>[] = [];
    // Documents outside the default reading order (often notes) follow the main text.
    const auxiliary: ReturnType<typeof book.section>[] = [];
    book.spine.each((section: ReturnType<typeof book.section>) => {
      if (!section.properties.includes("nav"))
        (section.linear ? sections : auxiliary).push(section);
    });
    sections.push(...auxiliary);
    const manifest = await book.loaded.manifest;
    let media = Object.values(manifest).filter((item) =>
      /^(image|audio|video)\//.test(item.type),
    ).length;
    let missingAnchors = 0;
    let previousTitle = "";
    for (let i = 0; i < sections.length; i++) {
      progress?.(`正在导入第 ${i + 1} / ${sections.length} 个章节`);
      const section = sections[i];
      await section.load(book.load.bind(book));
      const sectionTargets =
        targets.get(decodeLink(new URL(section.url, origin).pathname)) || [];
      const documentTitle =
        section.document.querySelector("head > title")?.textContent?.trim() ||
        "";
      const content = extractChapters(
        section.document,
        section.href,
        sectionTargets,
        documentTitle || `第 ${i + 1} 章`,
      );
      media += content.media;
      missingAnchors += content.missingAnchors;
      // A file split for size (Calibre, Bookloom) repeats the previous file's
      // title and has neither a heading nor a table of contents entry.
      const continued =
        targets.size > 0 &&
        !sectionTargets.length &&
        documentTitle &&
        documentTitle === previousTitle &&
        chapters.length &&
        content.chapters.length === 1 &&
        content.chapters[0].originalTitle === documentTitle &&
        content.chapters[0].blocks[0]?.kind !== "heading";
      if (continued)
        chapters.at(-1)!.blocks.push(...content.chapters[0].blocks);
      else chapters.push(...content.chapters);
      previousTitle = documentTitle;
      section.unload();
    }
    return {
      knowledge: {
        entities: [],
        visualStates: [],
        facts: [],
        artChoices: [],
        identityChanges: [],
      },
      production: { requestLimit: 10, tasks: [], imageTasks: [], plans: [] },
      chapters,
      title: metadata.title,
      author: metadata.creator,
      language: metadata.language,
      warnings: [
        ...(media
          ? [
              "原 EPUB 含图片、表格或媒体。本阶段重新排版正文，图片与媒体不随成品导出；原始 EPUB 完整保存在项目中。",
            ]
          : []),
        ...(missingAnchors
          ? [
              `目录中有 ${missingAnchors} 个位置未找到，已保留对应文件的正文，请检查章节结构。`,
            ]
          : []),
        ...(navigationFailed
          ? ["目录文件无法读取，已按阅读顺序导入正文，请检查章节结构。"]
          : []),
        ...(auxiliary.length
          ? [
              `原 EPUB 有 ${auxiliary.length} 个不在默认阅读顺序中的文件，已放在正文末尾，请检查位置。`,
            ]
          : []),
      ],
    };
  } finally {
    book.destroy();
  }
}

export async function importNovel(
  name: string,
  bytes: Uint8Array,
  encoding = "auto",
  progress?: (message: string) => void,
): Promise<Workspace> {
  if (!bytes.byteLength) throw new Error("文件为空，请选择包含正文的小说。");
  if (bytes.byteLength > MAX_FILE_BYTES)
    throw new Error("文件超过 80 MB，请先拆分或缩小文件。");
  const format = name.toLowerCase().endsWith(".epub")
    ? "epub"
    : name.toLowerCase().endsWith(".txt")
      ? "txt"
      : null;
  if (!format) throw new Error("请选择 TXT 或 EPUB 文件。");
  let chapters: Chapter[];
  let title = name.replace(/\.(txt|epub)$/i, "");
  let author = "";
  let sourceEncoding = "EPUB";
  let language = "zh-CN";
  let warnings: string[] = [];
  if (format === "txt") {
    const decoded = decodeText(bytes, encoding);
    sourceEncoding = decoded.encoding;
    chapters = parseTxt(decoded.text);
    if (decoded.warning) warnings.push(decoded.warning);
    if (sourceEncoding === "gb18030")
      warnings.push(
        "已按 GB18030 解码。请检查正文是否有乱码；需要时可选择编码重新导入。",
      );
  } else {
    const result = await parseEpub(bytes, progress);
    chapters = result.chapters;
    title = result.title || title;
    author = result.author || "";
    warnings = result.warnings;
    language = /^[a-zA-Z]{2,8}(?:-[a-zA-Z0-9]{1,8})*$/.test(
      result.language || "",
    )
      ? result.language
      : "und";
  }
  if (
    !chapters.length ||
    !chapters.some((chapter) =>
      chapter.blocks.some((block) => block.text.trim()),
    )
  ) {
    throw new Error("没有找到可导入的正文。请检查文件格式或编码。");
  }
  const now = new Date().toISOString();
  return {
    sourceBytes: new Uint8Array(bytes),
    project: {
      creation: { records: [] },
      layout: { choices: { ...defaultLayoutChoices }, active: null },
      schemaVersion: 10,
      id: newId(),
      title,
      author,
      language,
      createdAt: now,
      updatedAt: now,
      source: {
        name,
        format,
        encoding: sourceEncoding,
        sha256: await sha256(bytes),
        byteLength: bytes.byteLength,
      },
      sourceBaseline: structuredClone(chapters),
      sourceHistory: [],
      styleImports: [],
      templateId: "press",
      typography: { ...defaultTypography },
      assets: [],
      illustrations: [],
      spoilerMode: "position",
      diagrams: [],
      knowledge: {
        entities: [],
        visualStates: [],
        facts: [],
        artChoices: [],
        identityChanges: [],
      },
      production: { requestLimit: 10, tasks: [], imageTasks: [], plans: [] },
      chapters,
      importWarnings: warnings,
      revisions: [],
      exports: [],
    },
  };
}
