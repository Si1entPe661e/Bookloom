import { afterEach, describe, expect, it } from "vitest";
import JSZip from "jszip";
import * as CFI from "foliate-js/epubcfi.js";
import { importNovel } from "../src/core/import";
import { previewEpub } from "../src/core/export";
import {
  readReadingState,
  readSettings,
  readerThemes,
  defaultReaderSettings,
} from "../src/core/reader";
import {
  chapterSection,
  convertLegacy,
  findText,
  readerBook,
  readerBookKey,
  readerEdition,
  reanchor,
  sectionChapters,
} from "../src/core/reader-book";
import { bookStyles } from "../src/components/reader/book-styles";
import type { Project } from "../src/core/model";

afterEach(() => localStorage.clear());

const novel = () =>
  importNovel(
    "潮汐.txt",
    new TextEncoder().encode(
      "第一章 潮声\n　　海风吹过旧码头。海风带来了信。\n　　林遥把信折好。\n第二章 灯塔\n　　海风吹过灯塔。",
    ),
  );

// The book the reader opens, read the way foliate-js reads an EPUB: one
// section per spine item, addressed by its itemref CFI.
async function madeBook(project: Project) {
  const zip = await JSZip.loadAsync(await previewEpub(project, {}));
  const opf = new DOMParser().parseFromString(
    await zip.file("OEBPS/content.opf")!.async("string"),
    "application/xml",
  );
  const hrefs = new Map(
    [...opf.querySelectorAll("manifest > item")].map((item) => [
      item.getAttribute("id"),
      item.getAttribute("href"),
    ]),
  );
  const sections = [...opf.querySelectorAll("spine > itemref")].map(
    (ref, i) => {
      const href = hrefs.get(ref.getAttribute("idref"))!;
      return {
        id: `OEBPS/${href}`,
        cfi: `epubcfi(/6/${(i + 1) * 2}[${ref.getAttribute("id")}])`,
        size: 1,
        createDocument: async () =>
          new DOMParser().parseFromString(
            await zip.file(`OEBPS/${href}`)!.async("string"),
            "application/xhtml+xml",
          ),
      };
    },
  );
  const documents = (index: number) => sections[index].createDocument();
  const book: FoliateBook = {
    sections,
    resolveHref: () => null,
    // As foliate-js does: the spine step names the section, the rest is the range.
    resolveCFI: (cfi: string) => {
      const index = sections.findIndex((s) =>
        cfi.startsWith(s.cfi.slice(0, -1)),
      );
      const parts = CFI.parse(cfi) as { parent?: unknown[] } & unknown[];
      (parts.parent ?? parts).shift();
      return { index, anchor: (doc: Document) => CFI.toRange(doc, parts) };
    },
  };
  return { book, documents, sections };
}

describe("reader settings and saved reading", () => {
  it("uses defaults for corrupt storage and rejects invalid persisted settings", () => {
    localStorage.setItem("bookloom-reader-settings", '{"fontSize":10000}');
    expect(readSettings().fontSize).toBe(22);
    localStorage.setItem("bookloom-reading:book", "{invalid");
    expect(readReadingState("book").annotations).toEqual([]);
  });

  it("follows Readest: the book's own fonts, layout and colours apply unless overridden", () => {
    expect(defaultReaderSettings).toMatchObject({
      overrideFont: false,
      overrideLayout: false,
      overrideColor: false,
      columnWidth: 720,
      margin: 44,
      gap: 5,
    });
    const light = bookStyles(defaultReaderSettings, readerThemes.light);
    expect(light).toContain(":where(html) { font-family:");
    expect(light).not.toContain(
      'font-family: "LXGW WenKai GB Screen", "Noto Sans SC Variable", sans-serif !important',
    );
    expect(light).toContain("font-size: 22px !important");
    expect(light).not.toMatch(/line-height: 1\.6 !important/);
    const overridden = bookStyles(
      { ...defaultReaderSettings, overrideFont: true, overrideLayout: true },
      readerThemes.light,
    );
    expect(overridden).toMatch(
      /font-family: "LXGW WenKai GB Screen".* !important/,
    );
    expect(overridden).toContain("line-height: 1.6 !important");
    // Dark themes recolour the page so light book backgrounds do not glare.
    expect(bookStyles(defaultReaderSettings, readerThemes.dark)).toContain(
      "color: #e0e0e0 !important",
    );
  });

  it("keeps a place that foliate-js reports a little past the end", () => {
    localStorage.setItem(
      "bookloom-reading:book",
      JSON.stringify({
        progress: 1.03,
        location: {
          cfi: "epubcfi(/6/4!/4/2)",
          edition: "made",
          fraction: 1.04,
        },
      }),
    );
    const state = readReadingState("book");
    expect(state.location).toMatchObject({
      cfi: "epubcfi(/6/4!/4/2)",
      fraction: 1,
    });
    expect(state.progress).toBe(1);
  });

  it("keeps valid bookmarks and notes when one stored item is invalid, and holds earlier paragraph addresses for conversion", () => {
    const annotation = {
      id: "a1",
      cfi: "epubcfi(/6/4!/4/2/1:0)",
      edition: "made",
      quote: "海风",
      note: "保留",
      color: "yellow",
      style: "underline",
      createdAt: "2026-10-01T00:00:00.000Z",
    };
    localStorage.setItem(
      "bookloom-reading:book",
      JSON.stringify({
        progress: 0.4,
        location: { chapterId: "c1", blockId: "b1", offset: 3, fraction: 0.2 },
        bookmarks: [
          {
            id: "m1",
            chapterId: "c1",
            blockId: "b1",
            offset: 0,
            fraction: 0,
            label: "第一章",
            createdAt: "2026-10-01T00:00:00.000Z",
          },
        ],
        annotations: [
          annotation,
          { ...annotation, id: "a2", color: "orange" },
          {
            id: "old",
            chapterId: "c1",
            ranges: [{ blockId: "b1", start: 0, end: 2, quote: "海风" }],
            quote: "海风",
            note: "",
            color: "pink",
            createdAt: "2026-10-01T00:00:00.000Z",
          },
        ],
      }),
    );
    const state = readReadingState("book");
    expect(state.progress).toBe(0.4);
    expect(state.annotations.map((a) => a.id)).toEqual(["a1"]);
    expect(state.location).toBeUndefined();
    expect(state.legacy).toMatchObject({
      location: { chapterId: "c1", blockId: "b1", offset: 3 },
      bookmarks: [{ id: "m1" }],
      annotations: [{ id: "old", color: "red" }],
    });
  });
});

describe("which edition the reader shows", () => {
  it("reads an imported EPUB as published until Bookloom has made something of it", async () => {
    const { project } = await novel();
    expect(readerEdition(project, {})).toBe("made");
    const epub = {
      ...project,
      source: { ...project.source, format: "epub" as const },
    };
    expect(readerEdition(epub, {})).toBe("source");
    expect(readerEdition({ ...epub, templateId: "modern" }, {})).toBe("made");
    const edited = structuredClone(epub);
    edited.chapters[0].blocks[0].text = "改过的正文。";
    expect(readerEdition(edited, {})).toBe("made");
  });
});

describe("the 创作 preview opens the reader's book", () => {
  it("uses the imported EPUB itself until Bookloom has made something of it", async () => {
    const w = await novel();
    const epub = {
      ...w,
      project: {
        ...w.project,
        source: { ...w.project.source, format: "epub" as const },
      },
    };
    expect(await readerBook(epub, readerEdition(epub.project, {}))).toBe(
      epub.sourceBytes,
    );
    const made = await readerBook(w, readerEdition(w.project, {}));
    const zip = await JSZip.loadAsync(made);
    expect(zip.file("OEBPS/content.opf")).toBeTruthy();
  });

  it("is rebuilt when the book changes, not for task records", async () => {
    const { project } = await novel();
    const key = readerBookKey(project, {});
    expect(
      readerBookKey(
        {
          ...project,
          creation: { ...project.creation, records: [] },
        },
        {},
      ),
    ).toBe(key);
    expect(
      readerBookKey(
        { ...project, chapters: structuredClone(project.chapters) },
        {},
      ),
    ).not.toBe(key);
    expect(readerBookKey({ ...project, templateId: "modern" }, {})).not.toBe(
      key,
    );
    expect(readerBookKey({ ...project, title: "新书名" }, {})).not.toBe(key);
    const epub = {
      ...project,
      source: { ...project.source, format: "epub" as const },
    };
    expect(readerBookKey(epub, {})).toBe(
      readerBookKey({ ...epub, title: "新书名" }, {}),
    );
  });

  it("opens a chapter's page, or the next chapter's when it has none", async () => {
    const { project } = await novel();
    const [first, second] = project.chapters.map((c) => c.id);
    expect(chapterSection(project, [undefined, first, second], second)).toBe(2);
    expect(chapterSection(project, [undefined, second], first)).toBe(1);
    expect(chapterSection(project, [undefined], second)).toBe(-1);
  });
});

describe("finding saved places in the book shown", () => {
  it("finds text across element boundaries and whitespace", () => {
    const doc = new DOMParser().parseFromString(
      '<html xmlns="http://www.w3.org/1999/xhtml"><body><p>海风<b>吹过</b>\n 旧码头。</p></body></html>',
      "application/xhtml+xml",
    );
    const range = findText(doc, "风吹过旧码");
    expect(range?.toString().replace(/\s/g, "")).toBe("风吹过旧码");
    expect(findText(doc, "不存在")).toBeNull();
  });

  it("converts the earlier reader's paragraph addresses into CFIs of the made book", async () => {
    const { project } = await novel();
    const { book, documents } = await madeBook(project);
    const chapters = sectionChapters(project, "made", book.sections);
    const [first, second] = project.chapters;
    expect(chapters.filter(Boolean)).toEqual([first.id, second.id]);
    const block = first.blocks[0];
    const converted = await convertLegacy(
      project,
      "made",
      book,
      documents,
      {
        location: {
          chapterId: second.id,
          blockId: "",
          offset: 0,
          fraction: 0.5,
        },
        bookmarks: [
          {
            id: "m",
            chapterId: first.id,
            blockId: block.id,
            offset: 2,
            fraction: 0,
            label: "第一章 潮声",
            createdAt: "2026-10-01T00:00:00.000Z",
          },
        ],
        annotations: [
          {
            id: "a",
            chapterId: first.id,
            ranges: [
              {
                blockId: block.id,
                start: 2,
                end: 6,
                quote: block.text.slice(2, 6),
              },
            ],
            quote: block.text.slice(2, 6),
            note: "记住",
            color: "red",
            createdAt: "2026-10-01T00:00:00.000Z",
          },
          {
            id: "gone",
            chapterId: first.id,
            ranges: [{ blockId: "removed", start: 0, end: 2, quote: "雨夜" }],
            quote: "雨夜",
            note: "原文已改",
            color: "blue",
            createdAt: "2026-10-01T00:00:00.000Z",
          },
        ],
      },
      chapters,
    );
    const annotation = converted.annotations.find((a) => a.id === "a")!;
    expect(annotation.cfi).toContain(`[ir-c-${first.id}]`);
    expect(annotation).toMatchObject({
      edition: "made",
      label: "第一章 潮声",
      note: "记住",
    });
    const resolved = book.resolveCFI!(annotation.cfi);
    expect(resolved.anchor(await documents(resolved.index))?.toString()).toBe(
      block.text.slice(2, 6),
    );
    // A note whose text is gone stays in the list without a place.
    expect(converted.annotations.find((a) => a.id === "gone")).toMatchObject({
      cfi: "",
      note: "原文已改",
    });
    expect(converted.bookmarks[0].cfi).toContain(`[ir-c-${first.id}]`);
    expect(converted.location?.cfi).toContain(`[ir-c-${second.id}]`);
  });

  it("finds a highlight again by its text when it was made in the other edition", async () => {
    const { project } = await novel();
    const { book, documents } = await madeBook(project);
    const chapters = sectionChapters(project, "made", book.sections);
    const moved = await reanchor(
      "made",
      book,
      documents,
      {
        cfi: "epubcfi(/6/2[original]!/4/2/1:0)",
        edition: "source" as const,
        fraction: 0,
        quote: "林遥把信折好",
        chapterId: project.chapters[0].id,
      },
      true,
      chapters,
    );
    expect(moved.edition).toBe("made");
    const resolved = book.resolveCFI!(moved.cfi);
    expect(resolved.anchor(await documents(resolved.index))?.toString()).toBe(
      "林遥把信折好",
    );
  });
});
