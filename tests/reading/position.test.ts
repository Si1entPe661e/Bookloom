import { expect, it } from "vitest";
import * as CFI from "foliate-js/epubcfi.js";
import {
  editText,
  mergeWithPrevious,
  moveChapter,
  renameChapter,
  setVolume,
  splitChapter,
} from "../../src/book/edit";
import {
  assetSchema,
  figureSchema,
  newId,
  parseProject,
  type Project,
} from "../../src/book/model";
import { liveBook } from "../../src/reading/live-book";
import { defaultFiles } from "../../src/typeset/design";
import {
  blockRange,
  chapterSection,
  convertLegacy,
  findText,
  quoteAt,
  readerEdition,
  sheetOf,
  reanchor,
  sameText,
  sectionChapters,
} from "../../src/reading/position";
import type { LegacyReading, ReaderEdition } from "../../src/reading/state";

function novel() {
  return parseProject({
    id: newId(),
    version: 12,
    title: "潮汐",
    language: "zh",
    author: "",
    createdAt: "",
    updatedAt: "",
    source: {
      format: "epub",
      name: "潮汐.epub",
      encoding: "EPUB",
      sha256: "0".repeat(64),
      byteLength: 1,
    },
    chapters: ["第一章 潮声", "第二章 灯塔"].map((title, i) => ({
      id: newId(),
      title,
      volume: "第一卷",
      files: i ? ["text/章 2.xhtml", "text/章 2b.xhtml"] : ["text/章 1.xhtml"],
      blocks: ["　　海风吹过旧码头。", "林遥把信折好。"].map((text) => ({
        id: newId(),
        kind: "paragraph",
        text,
      })),
    })),
  });
}

it("uses published pages until there is a design, an edit or changed chapter structure", () => {
  const project = novel();
  const chapter = project.chapters[0];
  expect(readerEdition(project)).toBe("source");
  expect(
    readerEdition({ ...project, source: { ...project.source, format: "txt" } }),
  ).toBe("made");
  expect(readerEdition({ ...project, design: {} })).toBe("made");
  expect(readerEdition(renameChapter(project, chapter.id, "潮来"))).toBe(
    "made",
  );
  expect(readerEdition(editText(project, chapter.blocks[1].id, "新正文"))).toBe(
    "made",
  );
  for (const files of [undefined, []])
    expect(
      readerEdition({
        ...project,
        chapters: [chapter, { ...project.chapters[1], files }],
      }),
    ).toBe("made");
  chapter.blocks[0].original = "";
  expect(readerEdition(project)).toBe("made");
});

it("ignores a cover and the publisher's figures but counts added ones", () => {
  const project = novel();
  const asset = assetSchema.parse({
    id: newId(),
    name: "插图",
    mime: "image/png",
    width: 1,
    height: 1,
    createdAt: "",
    sha256: "0".repeat(64),
    byteLength: 1,
    origin: "drawn",
  });
  project.assets.push(asset);
  project.coverId = asset.id;
  expect(readerEdition(project)).toBe("source");
  project.figures.push(
    figureSchema.parse({
      id: newId(),
      slot: "opening",
      assetId: asset.id,
      chapterId: project.chapters[0].id,
    }),
  );
  expect(readerEdition(project)).toBe("made");
  asset.origin = "import";
  expect(readerEdition(project)).toBe("made");
  asset.origin = "book";
  expect(readerEdition(project)).toBe("source");
});

it("maps published file paths, including encoded paths and continuation files", () => {
  const project = novel();
  const [a, b] = project.chapters;
  const paths = [
    "nav.xhtml",
    "/text/章%201.xhtml",
    "OEBPS/text/章 2.xhtml",
    "章 2b.xhtml",
    "%bad",
  ];
  const chapters = sectionChapters(
    project,
    "source",
    paths.map((id) => ({ id })),
  );
  expect(chapters).toEqual([undefined, a.id, b.id, b.id, undefined]);
  expect(chapterSection(project, chapters, b.id)).toBe(2);
  expect(chapterSection(project, [undefined, b.id], a.id)).toBe(1);
  expect(chapterSection(project, [a.id], b.id)).toBe(-1);
});

const documentOf = (html: string) =>
  new DOMParser().parseFromString(
    `<html xmlns="http://www.w3.org/1999/xhtml"><head/><body>${html}</body></html>`,
    "application/xhtml+xml",
  );

it("finds text across inline elements, whitespace and paragraphs with DOM character offsets", () => {
  const doc = documentOf('<p id="b-a">潮🌊<b>海风</b>吹过</p>\n<p>　码头</p>');
  const range = findText(doc, "🌊海 风吹过码")!;
  expect(range.startOffset).toBe(1);
  expect(quoteAt(range)).toBe("🌊海风吹过码");
  expect(sameText(range.toString(), "🌊海风 吹过\n码")).toBe(true);
  expect(blockRange(doc, "a", 3, 6)?.toString()).toBe("海风吹");
  expect(blockRange(doc, "missing", 0)).toBeNull();
  const shortened = blockRange(doc, "a", 100, 120)!;
  expect(shortened.collapsed).toBe(true);
  expect(shortened.startContainer.nodeValue).toBe("吹过");
  expect(shortened.startOffset).toBe(2);
  expect(findText(doc, "  ")).toBeNull();
  expect(findText(doc, "不存在")).toBeNull();
  expect(quoteAt(null)).toBe("");
  expect(
    quoteAt(findText(documentOf("风".repeat(200)), "风".repeat(200))),
  ).toHaveLength(120);
});

// A published chapter may span multiple files in the spine.
function shown(project: Project, edition: ReaderEdition = "made") {
  const live =
    edition === "made" &&
    liveBook(
      { project, source: new Uint8Array(), pictures: {} },
      project.design ?? defaultFiles,
    );
  const sections = live
    ? live.sections
    : project.chapters
        .flatMap((c) =>
          c.files!.map((id, i) => ({
            id,
            html:
              i || c.files!.length === 1
                ? "<p>海风<b>吹过</b>旧码头。</p><p>林遥把信折好。</p>"
                : "<p>灯塔</p>",
          })),
        )
        .map(({ id, html }, i) => ({
          id,
          size: 1,
          cfi: `/6/${(i + 1) * 2}[ir-${id}]`,
          createDocument: async () => documentOf(html),
        }));
  const documents = (index: number) => sections[index].createDocument();
  const book: FoliateBook = live || {
    sections,
    resolveHref: () => null,
    resolveCFI: (cfi) => {
      const parts = CFI.parse(cfi) as { parent?: unknown[] } & unknown[];
      const steps = (parts.parent ?? parts) as { index: number }[][];
      const index = steps.shift()!.at(-1)!.index / 2 - 1;
      return { index, anchor: (doc) => CFI.toRange(doc, parts) };
    },
  };
  const at = async (cfi: string) => {
    const { index, anchor } = book.resolveCFI!(cfi);
    const doc = await documents(index);
    const range = anchor(doc)!;
    const rest = range.cloneRange();
    rest.setEnd(doc.body, doc.body.childNodes.length);
    return { index, text: range.toString(), following: quoteAt(rest) };
  };
  const chapters = sectionChapters(project, edition, sections);
  return { book, documents, at, chapters };
}

it("associates compiled chapter pages with chapters, skipping inserted title and volume pages", () => {
  const project = novel();
  project.design = {
    "volume.html": "<div>{{volume}}{{content}}</div>",
    "title.html": "<div>{{book}}</div>",
    "layout.json": JSON.stringify({
      pages: [{ at: "start", name: "扉页", file: "title.html" }],
    }),
  };
  expect(shown(project).chapters).toEqual([
    undefined,
    undefined,
    ...project.chapters.map((c) => c.id),
  ]);
});

it.each(["made", "source"] as const)(
  "converts paragraph addresses for %s, retaining unplaced notes",
  async (edition) => {
    const project = novel();
    const { book, documents, chapters, at } = shown(project, edition);
    const chapter = project.chapters[1];
    const [a, b] = chapter.blocks;
    const location = {
      chapterId: chapter.id,
      blockId: a.id,
      offset: 2,
      fraction: 0.42,
    };
    const note = {
      id: "a",
      chapterId: chapter.id,
      color: "red",
      createdAt: "",
      note: "记住",
      quote: "海风",
      ranges: [{ blockId: a.id, start: 2, end: 4, quote: "海风" }],
    } as const;
    const legacy: LegacyReading = {
      location,
      bookmarks: [
        {
          ...location,
          id: "b",
          offset: 4,
          label: chapter.title,
          createdAt: "",
        },
      ],
      annotations: [
        { ...note, ranges: [...note.ranges] },
        {
          ...note,
          id: "span",
          quote: "码头。\n林遥",
          ranges: [
            { blockId: a.id, start: 7, end: 10, quote: "码头。" },
            { blockId: b.id, start: 0, end: 2, quote: "林遥" },
          ],
        },
        {
          ...note,
          id: "gone",
          quote: "雨夜",
          ranges: [{ blockId: "gone", start: 0, end: 2, quote: "雨夜" }],
        },
      ],
    };
    const result = await convertLegacy(
      project,
      edition,
      book,
      documents,
      legacy,
      chapters,
    );
    const index = chapters.lastIndexOf(chapter.id);
    expect(result.location).toMatchObject({
      edition,
      fraction: 0.42,
      chapterId: chapter.id,
    });
    expect(await at(result.location!.cfi)).toMatchObject({
      index,
      following: expect.stringMatching(/^海风/),
    });
    expect(await at(result.bookmarks[0].cfi)).toMatchObject({
      index,
      following: expect.stringMatching(/^吹过/),
    });
    const [first, span, gone] = result.annotations;
    expect(first).toMatchObject({
      edition,
      label: chapter.title,
      note: "记住",
      color: "red",
      style: "highlight",
    });
    expect(await at(first.cfi)).toMatchObject({ index, text: "海风" });
    expect(sameText((await at(span.cfi)).text, span.quote)).toBe(true);
    expect(gone).toMatchObject({ cfi: "", quote: "雨夜", note: "记住" });
  },
);

it.each(["made", "source"] as const)(
  "reanchors a highlight in the correct chapter when switching to %s",
  async (edition) => {
    const project = novel();
    const { book, documents, chapters, at } = shown(project, edition);
    const chapterId = project.chapters[1].id;
    const item = {
      chapterId,
      cfi: "epubcfi(/6/2!/4/2)",
      quote: "海风吹过",
      fraction: 0.3,
      edition: edition === "made" ? ("source" as const) : ("made" as const),
      note: "保留",
    };
    const moved = await reanchor(
      edition,
      book,
      documents,
      item,
      true,
      chapters,
    );
    expect(moved).toMatchObject({ edition, note: "保留", fraction: 0.3 });
    expect(await at(moved.cfi)).toMatchObject({
      index: chapters.lastIndexOf(chapterId),
      text: item.quote,
    });
    expect(
      await reanchor(edition, book, documents, moved, true, chapters),
    ).toEqual(moved);
    const missing = await reanchor(
      edition,
      book,
      documents,
      { ...moved, quote: "雨夜" },
      true,
      chapters,
    );
    expect(missing).toEqual({ ...moved, quote: "雨夜", cfi: "" });
  },
);

it.each(["", "-2"])(
  "resolves an old made spine id%s after the page order changes even without a quote",
  async (suffix) => {
    const project = novel();
    const { book, documents, chapters, at } = shown(project);
    const chapterId = project.chapters[1].id;
    const range = findText(await documents(1), "海风")!;
    const cfi = CFI.joinIndir(
      `/6/2[ir-c-${chapterId}${suffix}]`,
      CFI.fromRange(range),
    );
    const saved = {
      cfi,
      edition: "made" as const,
      fraction: 0.4,
      quote: "",
      chapterId: "",
    };
    const moved = await reanchor(
      "made",
      book,
      documents,
      saved,
      false,
      chapters,
    );
    expect(await at(moved.cfi)).toMatchObject({ index: 1, text: "海风" });
    expect(moved.chapterId).toBe(chapterId);
  },
);

it.each([
  [
    "split",
    (p: Project) => splitChapter(p, p.chapters[0].blocks[1].id, "新章"),
  ],
  ["merged", (p: Project) => mergeWithPrevious(p, p.chapters[1].id)],
  ["moved", (p: Project) => moveChapter(p, p.chapters[1].id, 0)],
  ["put in a volume", (p: Project) => setVolume(p, [p.chapters[0].id], "上卷")],
])("leaves the published pages once a chapter is %s", (_, change) => {
  expect(readerEdition(change(novel()))).toBe("made");
});

it("counts the screens of a chapter from one, also when the last is half empty", () => {
  expect(sheetOf(0, 1)).toEqual({ page: 1, total: 1 });
  // Five columns shown two at a time.
  expect([0, 0.4, 0.8].map((fraction) => sheetOf(fraction, 0.4))).toEqual([
    { page: 1, total: 3 },
    { page: 2, total: 3 },
    { page: 3, total: 3 },
  ]);
  expect(sheetOf(0, 2)).toEqual({ page: 1, total: 1 });
});
