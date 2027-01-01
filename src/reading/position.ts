import * as CFI from "foliate-js/epubcfi.js";
import type { Project } from "../book/model";
import { blockElementId } from "../typeset/compile";
import type {
  LegacyAnnotation,
  LegacyLocation,
  LegacyReading,
  ReaderAnnotation,
  ReaderBookmark,
  ReaderEdition,
  ReadingPosition,
  ReadingState,
} from "./state";

export type { ReaderEdition } from "./state";

export function readerEdition(project: Project): ReaderEdition {
  if (project.source.format !== "epub" || project.design) return "made";
  if (project.figures.length) {
    const original = new Set(
      project.assets.filter((a) => a.origin === "book").map((a) => a.id),
    );
    if (project.figures.some((f) => !original.has(f.assetId))) return "made";
  }
  const edited = project.chapters.some(
    (chapter) =>
      !chapter.files?.length ||
      chapter.originalTitle !== undefined ||
      chapter.blocks.some((block) => block.original !== undefined),
  );
  return edited ? "made" : "source";
}

// Which screen of its file is open, given how far into the file it starts and
// how much of the file one screen shows.
export function sheetOf(fraction: number, size: number) {
  const total = Math.max(1, Math.ceil(1 / size - 0.001));
  return {
    page: Math.min(total, Math.floor(fraction / size + 0.001) + 1),
    total,
  };
}

// The first page of a chapter, or of the next chapter that has one: a chapter
// can be part of another page, such as a volume title on its volume page.
export function chapterSection(
  project: Project,
  sections: (string | undefined)[],
  chapterId: string,
) {
  const from = project.chapters.findIndex((c) => c.id === chapterId);
  for (const chapter of project.chapters.slice(Math.max(0, from))) {
    const index = sections.indexOf(chapter.id);
    if (index >= 0) return index;
  }
  return -1;
}

const normalizedPath = (value: string) => {
  try {
    return decodeURI(value).replace(/^\/+/, "");
  } catch {
    return value.replace(/^\/+/, "");
  }
};

// One published chapter can span several spine items. A shared file opens
// at the first chapter it contains.
export function sectionChapters(
  project: Project,
  edition: ReaderEdition,
  sections: Pick<FoliateSection, "id">[],
): (string | undefined)[] {
  if (edition === "made")
    return sections.map(({ id }) =>
      id.startsWith("c-") ? id.slice(2) : undefined,
    );
  const byPath = new Map<string, string>();
  for (const chapter of project.chapters)
    for (const file of chapter.files ?? []) {
      const path = normalizedPath(file);
      if (path && !byPath.has(path)) byPath.set(path, chapter.id);
    }
  const paths = [...byPath.keys()];
  return sections.map((section) => {
    const id = normalizedPath(section.id);
    const path = byPath.has(id)
      ? id
      : paths.find((p) => id.endsWith(`/${p}`) || p.endsWith(`/${id}`));
    return path && byPath.get(path);
  });
}
const indexesOf = (chapters: (string | undefined)[], chapterId: string) =>
  chapters.flatMap((id, index) => (id === chapterId ? [index] : []));

const compact = (text: string) => text.replace(/\s+/g, "");

// Finds text in a document regardless of whitespace and line breaks.
export function findText(doc: Document, quote: string): Range | null {
  const needle = compact(quote);
  if (!needle || !doc.body) return null;
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  const nodes: { node: Node; length: number }[] = [];
  let text = "";
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const part = compact(node.nodeValue || "");
    text += part;
    if (part) nodes.push({ node, length: part.length });
  }
  const start = text.indexOf(needle);
  if (start < 0) return null;
  // Count UTF-16 units just as DOM ranges do, skipping whitespace only for
  // matching. Scan the original offsets only in the two endpoint nodes.
  const locate = (position: number) => {
    for (const { node, length } of nodes) {
      if (position < length) {
        const value = node.nodeValue!;
        for (let i = 0; i < value.length; i++)
          if (!/\s/.test(value[i]) && position-- === 0)
            return { node, offset: i };
      }
      position -= length;
    }
  };
  const from = locate(start)!;
  const to = locate(start + needle.length - 1)!;
  const range = doc.createRange();
  range.setStart(from.node, from.offset);
  range.setEnd(to.node, to.offset + 1);
  return range;
}

// The text of a made-book paragraph between two character offsets.
export function blockRange(
  doc: Document,
  blockId: string,
  start: number,
  end?: number,
) {
  const element = doc.getElementById(blockElementId(blockId));
  if (!element) return null;
  const point = (offset: number) => {
    const walker = doc.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      const length = node.nodeValue!.length;
      const next = walker.nextNode();
      if (offset <= length || !next)
        return { node, offset: Math.min(offset, length) };
      offset -= length;
      node = next;
    }
    return { node: element, offset: 0 };
  };
  const range = doc.createRange();
  const from = point(start);
  range.setStart(from.node, from.offset);
  if (end !== undefined) {
    const to = point(end);
    range.setEnd(to.node, to.offset);
  } else range.collapse(true);
  return range;
}

export const sameText = (a: string, b: string) => compact(a) === compact(b);
export const quoteAt = (range: Range | undefined | null) =>
  compact(range?.toString() || "").slice(0, 120);

type Documents = (index: number) => Promise<Document>;

async function locateQuote(
  documents: Documents,
  candidates: number[],
  quote: string,
) {
  for (const index of candidates) {
    const range = findText(await documents(index), quote);
    if (range) return { index, range };
  }
}

function rangeCFI(book: FoliateBook, index: number, range: Range) {
  return CFI.joinIndir(book.sections[index].cfi!, CFI.fromRange(range));
}

// The first reader counted indentation and newlines. Compiled paragraphs
// are trimmed, with line breaks represented by br elements.
const shownOffset = (text: string, offset: number) =>
  text.slice(0, offset).trimStart().replace(/\n/g, "").length;

export async function convertLegacy(
  project: Project,
  edition: ReaderEdition,
  book: FoliateBook,
  documents: Documents,
  legacy: LegacyReading,
  chapters: (string | undefined)[],
): Promise<Pick<ReadingState, "location" | "bookmarks" | "annotations">> {
  const byId = new Map(project.chapters.map((c) => [c.id, c]));
  const blockText = (chapterId: string, blockId: string) =>
    byId.get(chapterId)?.blocks.find((b) => b.id === blockId)?.text || "";

  const point = async ({
    chapterId,
    blockId,
    offset,
    fraction,
  }: LegacyLocation): Promise<ReadingPosition> => {
    const sections = indexesOf(chapters, chapterId);
    const text = blockText(chapterId, blockId);
    const quote = compact(text.slice(offset)).slice(0, 40);
    const position = { chapterId, edition, fraction, quote };
    if (edition === "made" && blockId)
      for (const index of sections) {
        const range = blockRange(
          await documents(index),
          blockId,
          shownOffset(text, offset),
        );
        if (range) return { ...position, cfi: rangeCFI(book, index, range) };
      }
    const found = quote && (await locateQuote(documents, sections, quote));
    if (found) {
      found.range.collapse(true);
      return { ...position, cfi: rangeCFI(book, found.index, found.range) };
    }
    if (!sections.length) return { ...position, cfi: "" };
    const doc = await documents(sections[0]);
    const range = doc.createRange();
    range.selectNodeContents(doc.body);
    range.collapse(true);
    return { ...position, quote: "", cfi: rangeCFI(book, sections[0], range) };
  };

  const highlight = async ({ chapterId, ranges, quote }: LegacyAnnotation) => {
    const sections = indexesOf(chapters, chapterId);
    if (edition === "made" && ranges.length) {
      const first = ranges[0],
        last = ranges.at(-1)!;
      const start = shownOffset(
        blockText(chapterId, first.blockId),
        first.start,
      );
      const end = shownOffset(blockText(chapterId, last.blockId), last.end);
      for (const index of sections) {
        const doc = await documents(index);
        const range = blockRange(doc, first.blockId, start);
        const to = blockRange(doc, last.blockId, end);
        if (!range || !to) continue;
        range.setEnd(to.startContainer, to.startOffset);
        if (sameText(range.toString(), quote))
          return rangeCFI(book, index, range);
      }
    }
    const found = await locateQuote(documents, sections, quote);
    return found ? rangeCFI(book, found.index, found.range) : "";
  };

  const bookmarks: ReaderBookmark[] = [];
  for (const b of legacy.bookmarks)
    bookmarks.push({
      ...(await point(b)),
      id: b.id,
      label: b.label,
      createdAt: b.createdAt,
    });
  const annotations: ReaderAnnotation[] = [];
  for (const a of legacy.annotations)
    annotations.push({
      id: a.id,
      note: a.note,
      color: a.color,
      style: "highlight",
      createdAt: a.createdAt,
      label: byId.get(a.chapterId)?.title || "",
      edition,
      fraction: 0,
      cfi: await highlight(a),
      quote: a.quote,
      chapterId: a.chapterId,
    });
  const location = legacy.location && (await point(legacy.location));
  return { location, bookmarks, annotations };
}

// A highlight must cover the same text; a bookmark must still be followed by it.
function matches(range: Range, quote: string, exact: boolean) {
  if (exact) return sameText(range.toString(), quote);
  const rest = range.cloneRange();
  const body = range.startContainer.ownerDocument?.body;
  if (!body) return false;
  rest.setEnd(body, body.childNodes.length);
  return compact(rest.toString()).startsWith(compact(quote).slice(0, 12));
}

// Checks a saved position against the book shown and finds its text again when
// it was made in the other edition or the text around it changed.
export async function reanchor<T extends ReadingPosition>(
  edition: ReaderEdition,
  book: FoliateBook,
  documents: Documents,
  item: T,
  exact: boolean,
  chapters: (string | undefined)[],
): Promise<T> {
  // The earlier exporter split long chapters into numbered spine items.
  // Rebase by chapter id before trusting a numeric index or a repeated quote.
  const spine =
    item.edition === "made" && /\/6\/\d+\[ir-c-([^\]]+)\]/.exec(item.cfi);
  if (spine) {
    const id = spine[1];
    const chapterId = chapters.includes(id) ? id : id.replace(/-\d+$/, "");
    const section = book.sections[chapters.indexOf(chapterId)];
    const step = section?.cfi?.match(/\/6\/\d+\[ir-c-[^\]]+\]/)?.[0];
    if (edition === "made" && step)
      item = { ...item, chapterId, cfi: item.cfi.replace(spine[0], step) };
    else if (!item.chapterId || edition === "made")
      item = { ...item, chapterId, cfi: "" };
  }
  if (item.edition === edition && item.cfi) {
    try {
      const resolved = book.resolveCFI?.(item.cfi);
      const doc =
        resolved && resolved.index >= 0 && (await documents(resolved.index));
      const range = doc && resolved.anchor(doc);
      if (range && (!item.quote || matches(range, item.quote, exact)))
        return item;
    } catch {
      /* An unreadable position is searched for by its text below. */
    }
  }
  if (!item.quote)
    return item.edition === edition ? item : { ...item, cfi: "", edition };
  const sections = item.chapterId ? indexesOf(chapters, item.chapterId) : [];
  const found = await locateQuote(
    documents,
    sections.length ? sections : book.sections.map((_, i) => i),
    item.quote,
  );
  if (!found) return { ...item, cfi: "", edition };
  if (!exact) found.range.collapse(true);
  return {
    ...item,
    edition,
    cfi: rangeCFI(book, found.index, found.range),
  };
}
