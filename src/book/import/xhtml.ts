import { newId, type Chapter, type Block } from "../model";
import { sceneBreak } from "./txt";
export interface Occurrence {
  href: string;
  chapterId: string;
  blockId?: string;
}
export const imageHref = (element: Element) =>
  element.getAttribute("src") ||
  element.getAttribute("href") ||
  element.getAttributeNS("http://www.w3.org/1999/xlink", "href");
function extractBody(document: Document, chapterIds = new Set<string>()) {
  const body = document.querySelector("body");
  if (!body || document.querySelector("parsererror"))
    throw new Error("无法读取 EPUB 正文，请检查文件是否完整。");
  const blocks: Block[] = [];
  const anchors = new Map<string, number>();
  let buffer = "";
  const images: { href: string; offset: number }[] = [];
  const imageStarts = new Map<string, number>();
  let kind: Block["kind"] = "paragraph";
  let volume = "";
  const flush = () => {
    const text = buffer.replace(/\s+/g, " ").trim();
    if (text) {
      blocks.push({
        id: newId(),
        kind: sceneBreak.test(text) ? "scene-break" : kind,
        text,
      });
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
    const id = element.getAttribute("id") || element.getAttribute("name");
    if (id && chapterIds.has(id)) {
      flush();
      anchors.set(id, blocks.length);
      imageStarts.set(id, images.length);
    }
    if (tag === "img" || tag === "svg" || tag === "image") {
      const items =
        tag === "svg"
          ? element.getElementsByTagNameNS("*", "image")
          : [element];
      for (const item of items) {
        const href = imageHref(item);
        if (href)
          images.push({
            href,
            offset: blocks.length + Number(!!buffer.trim()),
          });
      }
      return;
    }
    if (excluded.has(tag)) return;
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
    images,
    imageStarts,
  };
}

interface ChapterTarget {
  fragment: string;
  label: string;
  volume: string;
  depth: number;
}

export function navigationTargets(toc: FoliateTOCItem[]) {
  const targets = new Map<string, ChapterTarget[]>();
  function visit(items: FoliateTOCItem[], parents: string[]) {
    for (const item of items) {
      const label = (item.label || "").replace(/\s+/g, " ").trim();
      if (item.href) {
        const [path, fragment = ""] = item.href.split(/#(.*)/s);
        const entries = targets.get(path) || [];
        entries.push({
          label,
          fragment,
          volume: parents.join(" · "),
          depth: parents.length,
        });
        targets.set(path, entries);
      }
      if (item.subitems)
        visit(item.subitems, label ? [...parents, label] : parents);
    }
  }
  visit(toc, []);
  return targets;
}

export function extractChapters(
  document: Document,
  path: string,
  targets: ChapterTarget[],
  fallbackTitle: string,
) {
  const content = extractBody(
    document,
    new Set(targets.map((target) => target.fragment).filter(Boolean)),
  );
  const starts = new Map<number, ChapterTarget[]>();
  let missingAnchors = 0;
  for (const target of targets) {
    const start = target.fragment ? content.anchors.get(target.fragment) : 0;
    if (start === undefined) missingAnchors++;
    else if (starts.has(start)) starts.get(start)!.push(target);
    else starts.set(start, [target]);
  }
  // Keep text before the first anchor; navigation never authorizes dropping it.
  if (!starts.has(0))
    starts.set(0, [{ fragment: "", label: "", volume: "", depth: 0 }]);
  const ordered = [...starts.entries()].sort(([a], [b]) => a - b);
  const compact = (text: string) => text.replace(/\s/g, "");
  const chapters: Chapter[] = [];
  const pictures: Occurrence[] = [];
  let imageIndex = 0;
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
    if (
      headingTitle &&
      (!target.label ||
        headingTitle.replace(/\s/g, "") === target.label.replace(/\s/g, ""))
    )
      blocks.shift();
    if (!blocks.length && !headingTitle) continue;
    const chapter: Chapter = {
      id: newId(),
      title,
      files: [path],
      volume: content.volume || target.volume,
      blocks,
    };
    chapters.push(chapter);
    const next = ordered[i + 1];
    const end = next?.[0] ?? content.blocks.length;
    const until = next
      ? content.imageStarts.get(next[1][0].fragment)!
      : content.images.length;
    while (imageIndex < until) {
      const { href, offset } = content.images[imageIndex++];
      const block = blocks[offset - (end - blocks.length) - 1];
      pictures.push({ href, chapterId: chapter.id, blockId: block?.id });
    }
  }
  return { chapters, missingAnchors, pictures };
}
