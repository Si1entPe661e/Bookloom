import * as CFI from "foliate-js/epubcfi.js";
import type { Project, Workspace } from "./model";
import { activeLayout } from "./layout";
import { readerMedia } from "./media";
import { previewEpub } from "./export";
import { defaultTypography, designFor } from "./templates";
import type {
  LegacyReading,
  ReaderAnnotation,
  ReaderBookmark,
  ReaderEdition,
  ReadingPosition,
  ReadingState,
} from "./reader";

function textEdited(project: Project) {
  const baseline = project.sourceBaseline;
  if (!baseline) return false;
  return (
    baseline.length !== project.chapters.length ||
    project.chapters.some((chapter, i) => {
      const before = baseline[i];
      return (
        chapter.id !== before.id ||
        chapter.title !== before.title ||
        chapter.blocks.length !== before.blocks.length ||
        chapter.blocks.some((block, j) => block.text !== before.blocks[j].text)
      );
    })
  );
}

// An imported EPUB is read as published until Bookloom has made something of
// it: a layout, a style, illustrations, a cover or edited text.
export function readerEdition(
  project: Project,
  assetBytes: Workspace["assetBytes"],
): ReaderEdition {
  if (project.source.format !== "epub") return "made";
  const t = project.typography;
  const media = readerMedia(project, assetBytes);
  const made =
    !!activeLayout(project) ||
    !!project.stylePack ||
    project.templateId !== "press" ||
    t.fontSize !== defaultTypography.fontSize ||
    t.lineHeight !== defaultTypography.lineHeight ||
    t.paragraphGap !== defaultTypography.paragraphGap ||
    t.indent !== defaultTypography.indent ||
    !!media.illustrations.length ||
    !!media.cover ||
    textEdited(project);
  return made ? "made" : "source";
}

// The EPUB the reader opens for this edition.
export async function readerBook(
  workspace: Workspace,
  edition: ReaderEdition,
): Promise<Uint8Array> {
  return edition === "source"
    ? workspace.sourceBytes
    : previewEpub(workspace.project, workspace.assetBytes);
}

const objectKeys = new WeakMap<object, number>();
let lastObjectKey = 0;
const objectKey = (value: object | undefined) => {
  if (!value) return "";
  if (!objectKeys.has(value)) objectKeys.set(value, ++lastObjectKey);
  return String(objectKeys.get(value));
};

// Changes whenever the pages of the open book have to be made again: its text,
// pictures or structure. Colours, fonts and spacing are put on the open pages
// directly, and task records or progress updates change nothing in the book.
export function readerBookKey(
  project: Project,
  assetBytes: Workspace["assetBytes"],
) {
  const edition = readerEdition(project, assetBytes);
  if (edition === "source") return edition;
  const layout = activeLayout(project);
  const media = readerMedia(project, assetBytes);
  return [
    edition,
    project.title,
    project.author,
    project.language,
    objectKey(project.chapters),
    layout
      ? `${layout.record.id}:${layout.lastChapterId}`
      : designFor(project).ornament,
    media.cover?.id || "",
    ...media.illustrations.map((item) => objectKey(item)),
  ].join("\n");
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

// The chapter each section shows, worked out once per opened book. Made books
// name it in the spine; imported books are matched by the file each paragraph
// came from.
export function sectionChapters(
  project: Project,
  edition: ReaderEdition,
  sections: FoliateSection[],
): (string | undefined)[] {
  if (edition === "made")
    return sections.map(
      (section) => section.cfi?.match(/\[ir-c-([0-9a-f-]{36})(?:-\d+)?\]/)?.[1],
    );
  const byPath = new Map<string, string>();
  for (const chapter of project.chapters)
    for (const block of chapter.blocks) {
      const path = normalizedPath(block.source.path);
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
  const nodes: { node: Text; offsets: number[] }[] = [];
  let text = "";
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const value = node.nodeValue || "";
    const offsets: number[] = [];
    for (let i = 0; i < value.length; i++)
      if (!/\s/.test(value[i])) {
        offsets.push(i);
        text += value[i];
      }
    nodes.push({ node: node as Text, offsets });
  }
  const start = text.indexOf(needle);
  if (start < 0) return null;
  const locate = (position: number, end: boolean) => {
    let seen = 0;
    for (const { node, offsets } of nodes) {
      if (position < seen + offsets.length) {
        const offset = offsets[position - seen];
        return { node, offset: end ? offset + 1 : offset };
      }
      seen += offsets.length;
    }
    return null;
  };
  const from = locate(start, false),
    to = locate(start + needle.length - 1, true);
  if (!from || !to) return null;
  const range = doc.createRange();
  range.setStart(from.node, from.offset);
  range.setEnd(to.node, to.offset);
  return range;
}

// The text of a made-book paragraph between two character offsets.
function blockRange(
  doc: Document,
  blockId: string,
  start: number,
  end?: number,
) {
  const element = doc.getElementById(`b-${blockId}`);
  if (!element) return null;
  const walker = doc.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const range = doc.createRange();
  range.selectNodeContents(element);
  let seen = 0,
    started = false;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const length = node.nodeValue?.length || 0;
    if (!started && start <= seen + length) {
      range.setStart(node, start - seen);
      started = true;
      if (end === undefined) {
        range.collapse(true);
        return range;
      }
    }
    if (started && end !== undefined && end <= seen + length) {
      range.setEnd(node, end - seen);
      return range;
    }
    seen += length;
  }
  if (end === undefined) range.collapse(true);
  return range;
}

export const sameText = (a: string, b: string) => compact(a) === compact(b);
export const quoteAt = (range: Range | undefined | null) =>
  compact(range?.toString() || "").slice(0, 120);

interface Located {
  cfi: string;
  quote: string;
  chapterId: string;
}
type Documents = (index: number) => Promise<Document>;

async function locateQuote(
  documents: Documents,
  candidates: number[],
  quote: string,
): Promise<{ index: number; range: Range } | undefined> {
  for (const index of candidates) {
    const range = findText(await documents(index), quote);
    if (range) return { index, range };
  }
}

// Converts the earlier reader's paragraph addresses into positions in the book
// now shown. A note whose text cannot be found keeps its quote and stays in
// the notes list without a place on the page.
export async function convertLegacy(
  project: Project,
  edition: ReaderEdition,
  book: FoliateBook,
  documents: Documents,
  legacy: LegacyReading,
  chapters: (string | undefined)[],
): Promise<
  Pick<ReadingState, "bookmarks" | "annotations"> & {
    location?: ReadingPosition;
  }
> {
  const cfiFor = (index: number, range: Range) =>
    CFI.joinIndir(book.sections[index].cfi!, CFI.fromRange(range));
  const blockText = (chapterId: string, blockId: string) =>
    project.chapters
      .find((c) => c.id === chapterId)
      ?.blocks.find((b) => b.id === blockId)?.text || "";
  const place = async (
    chapterId: string,
    blockId: string,
    start: number,
    end: number | undefined,
    quote: string,
  ): Promise<Located | undefined> => {
    const sections = indexesOf(chapters, chapterId);
    if (!sections.length) return undefined;
    if (edition === "made" && blockId)
      for (const index of sections) {
        const range = blockRange(await documents(index), blockId, start, end);
        if (range && (end === undefined || sameText(range.toString(), quote)))
          return { cfi: cfiFor(index, range), quote, chapterId };
      }
    const found = quote
      ? await locateQuote(documents, sections, quote)
      : undefined;
    if (found) {
      if (end === undefined) found.range.collapse(true);
      return { cfi: cfiFor(found.index, found.range), quote, chapterId };
    }
    if (end !== undefined) return undefined;
    const doc = await documents(sections[0]);
    const range = doc.createRange();
    range.selectNodeContents(doc.body);
    range.collapse(true);
    return { cfi: cfiFor(sections[0], range), quote: "", chapterId };
  };
  const pointQuote = (chapterId: string, blockId: string, offset: number) =>
    compact(blockText(chapterId, blockId).slice(offset)).slice(0, 40);
  const location = legacy.location
    ? await place(
        legacy.location.chapterId,
        legacy.location.blockId,
        legacy.location.offset,
        undefined,
        pointQuote(
          legacy.location.chapterId,
          legacy.location.blockId,
          legacy.location.offset,
        ),
      )
    : undefined;
  const bookmarks: ReaderBookmark[] = [];
  for (const b of legacy.bookmarks) {
    const found = await place(
      b.chapterId,
      b.blockId,
      b.offset,
      undefined,
      pointQuote(b.chapterId, b.blockId, b.offset),
    );
    bookmarks.push({
      id: b.id,
      label: b.label,
      createdAt: b.createdAt,
      edition,
      fraction: 0,
      cfi: found?.cfi || "",
      quote: found?.quote || "",
      chapterId: b.chapterId,
    });
  }
  const annotations: ReaderAnnotation[] = [];
  for (const a of legacy.annotations) {
    const first = a.ranges[0],
      last = a.ranges.at(-1);
    const single = a.ranges.length === 1 && first;
    const found =
      first && last
        ? await place(
            a.chapterId,
            single ? first.blockId : "",
            single ? first.start : 0,
            single ? first.end : 0,
            a.quote,
          )
        : undefined;
    annotations.push({
      id: a.id,
      note: a.note,
      color: a.color,
      style: "highlight",
      createdAt: a.createdAt,
      label: project.chapters.find((c) => c.id === a.chapterId)?.title || "",
      edition,
      fraction: 0,
      cfi: found?.cfi || "",
      quote: a.quote,
      chapterId: a.chapterId,
    });
  }
  return {
    ...(location && {
      location: { ...location, edition, fraction: legacy.location!.fraction },
    }),
    bookmarks,
    annotations,
  };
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
    cfi: CFI.joinIndir(
      book.sections[found.index].cfi!,
      CFI.fromRange(found.range),
    ),
  };
}
