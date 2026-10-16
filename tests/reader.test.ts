import { afterEach, describe, expect, it } from "vitest";
import { importNovel } from "../src/core/import";
import {
  annotationSegments,
  readReadingState,
  readSettings,
  resolveLocation,
  searchBook,
  type ReaderAnnotation,
} from "../src/core/reader";
import {
  pageMetrics,
  selectionRanges,
} from "../src/components/reader/reader-dom";

const novel = () =>
  importNovel(
    "潮汐.txt",
    new TextEncoder().encode(
      "第一章 潮声\n海风吹过旧码头。海风带来了信。[a+b]。\n第二章 灯塔\n海风吹过灯塔。",
    ),
  );
afterEach(() => localStorage.clear());
describe("reader search and persistent positions", () => {
  it("finds every occurrence across chapters and treats regex punctuation literally", async () => {
    const { project } = await novel();
    const results = searchBook(project, "海风");
    expect(results).toHaveLength(3);
    expect(results.map((r) => r.offset)).toEqual([0, 8, 0]);
    expect(results[2].chapterId).toBe(project.chapters[1].id);
    expect(searchBook(project, "[a+b]")[0].match).toBe("[a+b]");
    expect(searchBook(project, " ")).toEqual([]);
    expect(searchBook(project, "海风", 2)).toHaveLength(2);
  });
  it("recovers deleted chapters and paragraphs and clamps an offset after shortening text", async () => {
    const { project } = await novel();
    expect(
      resolveLocation(project, {
        chapterId: "removed",
        blockId: "removed",
        offset: 200,
        fraction: 0.8,
      }),
    ).toEqual({
      chapterId: project.chapters[0].id,
      blockId: "",
      offset: 0,
      fraction: 0,
    });
    const chapter = project.chapters[0],
      block = chapter.blocks[0];
    expect(
      resolveLocation(project, {
        chapterId: chapter.id,
        blockId: block.id,
        offset: 200,
        fraction: 0.8,
      }).offset,
    ).toBe(block.text.length);
  });
  it("uses defaults for corrupt storage and rejects invalid persisted settings", () => {
    localStorage.setItem("bookloom-reader-settings", '{"fontSize":10000}');
    expect(readSettings().fontSize).toBe(22);
    localStorage.setItem("bookloom-reading:book", "{invalid");
    expect(readReadingState("book").annotations).toEqual([]);
  });
  it("keeps search offsets in the original text when Unicode case folding changes length", async () => {
    const { project } = await importNovel(
      "unicode.txt",
      new TextEncoder().encode("第一章 海风\nİ 海风 SEA sea"),
    );
    expect(searchBook(project, "海风")[0].offset).toBe(2);
    expect(searchBook(project, "sea").map((result) => result.match)).toEqual([
      "SEA",
      "sea",
    ]);
  });
});
it("keeps valid bookmarks and notes when one stored annotation is invalid", () => {
  const annotation = {
    id: "a1",
    chapterId: "c1",
    ranges: [{ blockId: "b1", start: 0, end: 2, quote: "海风" }],
    quote: "海风",
    note: "保留",
    color: "yellow",
    createdAt: "2026-10-01T00:00:00.000Z",
  };
  localStorage.setItem(
    "bookloom-reading:book",
    JSON.stringify({
      progress: 0.4,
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
      annotations: [annotation, { ...annotation, id: "a2", color: "orange" }],
    }),
  );
  const state = readReadingState("book");
  expect(state.progress).toBe(0.4);
  expect(state.bookmarks.map((b) => b.id)).toEqual(["m1"]);
  expect(state.annotations.map((a) => a.id)).toEqual(["a1"]);
});
describe("annotation rendering checks", () => {
  const annotation: ReaderAnnotation = {
    id: "note",
    chapterId: "chapter",
    quote: "海风",
    note: "记住",
    color: "yellow",
    createdAt: "2026-10-15",
    ranges: [{ blockId: "block", start: 0, end: 2, quote: "海风" }],
  };
  it("keeps the original text exactly once with overlapping highlights", () => {
    const overlap = {
      ...annotation,
      id: "overlap",
      ranges: [{ blockId: "block", start: 1, end: 4, quote: "风吹过" }],
    };
    const segments = annotationSegments("海风吹过码头", "block", [
      annotation,
      overlap,
    ]);
    expect(segments.map((s) => s.text).join("")).toBe("海风吹过码头");
    expect(segments.find((s) => s.start === 1)?.annotation?.id).toBe("overlap");
  });
  it("does not attach a saved highlight to different text after a source edit", () => {
    expect(
      annotationSegments("雨夜吹过码头", "block", [annotation]).every(
        (s) => !s.annotation,
      ),
    ).toBe(true);
  });
  it("records offsets for a selection spanning paragraphs and nested highlights", () => {
    const root = document.createElement("article");
    root.innerHTML =
      '<p data-reader-block="a">海<mark>风吹</mark>过</p><p data-reader-block="b">灯塔依旧</p>';
    const range = document.createRange();
    range.setStart(root.querySelector("mark")!.firstChild!, 1);
    range.setEnd(root.querySelectorAll("p")[1].firstChild!, 2);
    expect(selectionRanges(root, range)).toEqual([
      { blockId: "a", start: 2, end: 4, quote: "吹过" },
      { blockId: "b", start: 0, end: 2, quote: "灯塔" },
    ]);
  });
});
it("counts CSS column spreads including the inter-page gap and subpixel rounding", () => {
  expect(pageMetrics(1000, 3128, 1064)).toEqual({
    total: 3,
    page: 1,
    stride: 1064,
  });
  expect(pageMetrics(1000, 1001, 0).total).toBe(1);
  expect(pageMetrics(1000, 1000, 999).page).toBe(0);
});
