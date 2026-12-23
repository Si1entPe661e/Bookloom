import { afterEach, describe, expect, it } from "vitest";
import * as CFI from "foliate-js/epubcfi.js";
import { importNovel } from "../src/core/import";
import { generateEpub, previewEpub } from "../src/core/export";
import {
  readReadingState,
  readSettings,
  readerFonts,
  readerThemes,
  defaultReaderSettings,
  writeReadingState,
  type ReaderSettings,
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
import { readEpub } from "./support/epub";

afterEach(() => {
  localStorage.clear();
  document.head.innerHTML = "";
  document.body.innerHTML = "";
});

const novel = () =>
  importNovel(
    "潮汐.txt",
    new TextEncoder().encode(
      "第一章 潮声\n　　海风吹过旧码头。海风带来了信。\n　　林遥把信折好。\n第二章 灯塔\n　　海风吹过灯塔。",
    ),
  );

// An EPUB read the way foliate-js reads it: one section per spine item,
// addressed by its itemref CFI.
async function foliateBook(bytes: Uint8Array) {
  const epub = await readEpub(bytes);
  const refs = [...epub.opf.getElementsByTagName("itemref")];
  const sections = epub.spine.map((path, i) => ({
    id: path,
    cfi: `epubcfi(/6/${(i + 1) * 2}[${refs[i].getAttribute("id") || ""}])`,
    size: 1,
    createDocument: async () =>
      new DOMParser().parseFromString(
        (await epub.string(path))!,
        "application/xhtml+xml",
      ),
  }));
  const documents = (index: number) => sections[index].createDocument();
  const book: FoliateBook = {
    sections,
    resolveHref: () => null,
    // As foliate-js does: the spine step names the section, the rest is the range.
    resolveCFI: (cfi: string) => {
      const parts = CFI.parse(cfi) as { parent?: unknown[] } & unknown[];
      const steps = (parts.parent ?? parts) as { index: number }[][];
      const index = steps.shift()!.at(-1)!.index / 2 - 1;
      return { index, anchor: (doc: Document) => CFI.toRange(doc, parts) };
    },
  };
  return { book, documents, sections };
}
const madeBook = async (project: Project) =>
  foliateBook(await previewEpub(project, {}));

// The text a saved place points at, and the chapter of its section.
async function at(
  shown: Awaited<ReturnType<typeof foliateBook>>,
  chapters: (string | undefined)[],
  cfi: string,
) {
  const resolved = shown.book.resolveCFI!(cfi);
  const range = resolved.anchor(await shown.documents(resolved.index))!;
  const rest = range.cloneRange();
  const body = range.startContainer.ownerDocument!.body;
  rest.setEnd(body, body.childNodes.length);
  return {
    chapterId: chapters[resolved.index],
    text: range.toString(),
    following: rest.toString().replace(/\s/g, ""),
  };
}

describe("reader settings and saved reading", () => {
  it("uses defaults for corrupt storage and rejects invalid persisted settings", () => {
    localStorage.setItem("bookloom-reader-settings", '{"fontSize":10000}');
    expect(readSettings().fontSize).toBe(defaultReaderSettings.fontSize);
    localStorage.setItem("bookloom-reader-settings", "{invalid");
    expect(readSettings()).toEqual(defaultReaderSettings);
    localStorage.setItem("bookloom-reading:book", "{invalid");
    expect(readReadingState("book").annotations).toEqual([]);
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
    // The recovered state written back reads the same, earlier notes included,
    // so a second launch before conversion loses nothing.
    writeReadingState("book", state);
    expect(readReadingState("book")).toEqual(state);
  });

  it("does not take current places for earlier paragraph addresses", () => {
    const place = {
      cfi: "epubcfi(/6/4!/4/12)",
      edition: "made",
      fraction: 0.5,
      quote: "灯塔第十二级台阶上",
      chapterId: "c1",
    } as const;
    const state = {
      location: place,
      progress: 0.5,
      finished: false,
      lastRead: "",
      bookmarks: [
        {
          ...place,
          id: "m1",
          label: "第一章",
          createdAt: "2026-10-01T00:00:00.000Z",
        },
      ],
      annotations: [],
    };
    writeReadingState("book", state);
    expect(readReadingState("book")).toEqual(state);
  });
});

describe("reader settings applied to book pages", () => {
  // A book page with its own stylesheet and the reader's added after it, as
  // foliate-js does.
  function page(
    settings: Partial<ReaderSettings>,
    own = "",
    theme: keyof typeof readerThemes = "light",
  ) {
    const s = { ...defaultReaderSettings, ...settings };
    document.head.innerHTML = `<style>${own}</style><style>${bookStyles(s, readerThemes[theme])}</style>`;
    document.body.innerHTML = `<p class="own">海风吹过旧码头。</p><p>林遥把信折好。</p>`;
    const [styled, plain] = [...document.querySelectorAll("p")].map((p) =>
      getComputedStyle(p),
    );
    return { styled, plain, settings: s };
  }
  const font = (key: ReaderSettings["font"]) => readerFonts[key].value;
  const colour = (hex: string) => {
    const el = document.createElement("i");
    el.style.color = hex;
    return el.style.color;
  };

  it("puts the chosen size on body text, even over the book's own size", () => {
    const { plain, styled } = page(
      { fontSize: 27 },
      "html, body { font-size: 12px; }",
    );
    expect(plain.fontSize).toBe("27px");
    expect(styled.fontSize).toBe("27px");
  });

  it("follows Readest: the book's own font, line height and colours apply unless overridden", () => {
    expect(defaultReaderSettings).toMatchObject({
      overrideFont: false,
      overrideLayout: false,
      overrideColor: false,
      columnWidth: 720,
      margin: 44,
      gap: 5,
    });
    const own =
      "p.own { font-family: BookFace; line-height: 3; color: rgb(1, 2, 3); }";
    const fill = page({ font: "serif", lineHeight: 2.2 }, own);
    // The reader fills in what the book leaves open…
    expect(fill.plain.fontFamily).toBe(font("serif"));
    expect(fill.plain.lineHeight).toBe("2.2");
    // …and the book's own choices win.
    expect(fill.styled.fontFamily).toBe("BookFace");
    expect(fill.styled.lineHeight).toBe("3");
    expect(fill.styled.color).toBe("rgb(1, 2, 3)");

    const overridden = page(
      {
        font: "serif",
        lineHeight: 2.2,
        overrideFont: true,
        overrideLayout: true,
        overrideColor: true,
      },
      own,
    );
    expect(overridden.styled.fontFamily).toBe(font("serif"));
    expect(overridden.styled.lineHeight).toBe("2.2");
    expect(overridden.styled.color).toBe(colour(readerThemes.light.ink));
  });

  it("recolours the page in dark themes so light book backgrounds do not glare", () => {
    const { styled } = page(
      {},
      "p.own { color: rgb(1, 2, 3); background-color: rgb(255, 255, 255); }",
      "dark",
    );
    expect(styled.color).toBe(colour(readerThemes.dark.ink));
    expect(styled.backgroundColor).not.toBe("rgb(255, 255, 255)");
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
    const made = await readEpub(
      await readerBook(w, readerEdition(w.project, {})),
    );
    expect(made.blockIds).toEqual(
      w.project.chapters.flatMap((c) => c.blocks.map((b) => b.id)),
    );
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

  it("maps each section of the made book to the chapter it shows", async () => {
    const { project } = await novel();
    const shown = await madeBook(project);
    const chapters = sectionChapters(project, "made", shown.book.sections);
    expect(chapters.filter(Boolean)).toEqual(project.chapters.map((c) => c.id));
    for (const [index, chapterId] of chapters.entries()) {
      if (!chapterId) continue;
      const text = (await shown.documents(index)).body.textContent || "";
      for (const block of project.chapters.find((c) => c.id === chapterId)!
        .blocks)
        expect(text).toContain(block.text.trim());
    }
  });

  it("converts the earlier reader's paragraph addresses into CFIs of the made book", async () => {
    const { project } = await novel();
    const shown = await madeBook(project);
    const { book, documents } = shown;
    const chapters = sectionChapters(project, "made", book.sections);
    const [first, second] = project.chapters;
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
            label: first.title,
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
    expect(annotation).toMatchObject({
      edition: "made",
      label: first.title,
      note: "记住",
    });
    expect(await at(shown, chapters, annotation.cfi)).toMatchObject({
      chapterId: first.id,
      text: block.text.slice(2, 6),
    });
    // A note whose text is gone stays in the list without a place.
    expect(converted.annotations.find((a) => a.id === "gone")).toMatchObject({
      cfi: "",
      note: "原文已改",
    });
    const bookmark = await at(shown, chapters, converted.bookmarks[0].cfi);
    expect(bookmark.chapterId).toBe(first.id);
    expect(bookmark.following.startsWith(block.text.slice(2).trim())).toBe(
      true,
    );
    expect((await at(shown, chapters, converted.location!.cfi)).chapterId).toBe(
      second.id,
    );
  });

  it("finds a highlight again by its text when it was made in the other edition", async () => {
    const { project } = await novel();
    const shown = await madeBook(project);
    const chapters = sectionChapters(project, "made", shown.book.sections);
    const quote = project.chapters[0].blocks[1].text.trim().slice(0, 6);
    const moved = await reanchor(
      "made",
      shown.book,
      shown.documents,
      {
        cfi: "epubcfi(/6/2[original]!/4/2/1:0)",
        edition: "source" as const,
        fraction: 0,
        quote,
        chapterId: project.chapters[0].id,
      },
      true,
      chapters,
    );
    expect(moved.edition).toBe("made");
    expect(await at(shown, chapters, moved.cfi)).toMatchObject({
      chapterId: project.chapters[0].id,
      text: quote,
    });
  });

  it("finds a highlight made in Bookloom's book again in the published EPUB", async () => {
    const made = await novel();
    const published = await importNovel(
      "潮汐.epub",
      await generateEpub(made.project),
    );
    const { project } = published;
    expect(readerEdition(project, {})).toBe("source");
    const styled = await madeBook(project);
    const styledChapters = sectionChapters(
      project,
      "made",
      styled.book.sections,
    );
    const target = project.chapters[1];
    const quote = target.blocks[0].text.trim().slice(0, 4);
    const range = findText(
      await styled.documents(styledChapters.indexOf(target.id)),
      quote,
    )!;
    const highlight = {
      cfi: CFI.joinIndir(
        styled.sections[styledChapters.indexOf(target.id)].cfi,
        CFI.fromRange(range),
      ),
      edition: "made" as const,
      fraction: 0,
      quote,
      chapterId: target.id,
    };
    const source = await foliateBook(published.sourceBytes);
    const sourceChapters = sectionChapters(
      project,
      "source",
      source.book.sections,
    );
    expect(sourceChapters.filter(Boolean)).toEqual(
      project.chapters.map((c) => c.id),
    );
    const moved = await reanchor(
      "source",
      source.book,
      source.documents,
      highlight,
      true,
      sourceChapters,
    );
    expect(moved.edition).toBe("source");
    expect(await at(source, sourceChapters, moved.cfi)).toMatchObject({
      chapterId: target.id,
      text: quote,
    });
    // Chapter one has the same words; the saved chapter keeps the place right.
    expect(project.chapters[0].blocks[0].text).toContain(quote);
  });
});
