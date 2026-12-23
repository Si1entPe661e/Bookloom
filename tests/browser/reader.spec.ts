import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { novelText } from "../fixtures/novel";
import { readerThemes } from "../../src/core/reader";
import {
  frameWith,
  importBook,
  styledEpub,
  styledEpubColors,
} from "./reader-helpers";
import {
  appReady,
  atChapter,
  backToLibrary,
  bookmarkedHere,
  chapterShown,
  chaptersInView,
  onPage,
  changeReaderSettings,
  closeFootnote,
  contentsGroups,
  controlsShown,
  deleteHighlight,
  drawnHighlights,
  editNote,
  exportNotes,
  focusReading,
  footnote,
  highlight,
  holdFile,
  imageViewer,
  nextChapter,
  openBookmark,
  openContents,
  openFromShelf,
  readerChapter,
  readerFraction,
  readerReady,
  readerSettings,
  readingStateOf,
  removeFromShelf,
  scrollUntil,
  searchBook,
  shelfCover,
  shelfFilter,
  shelfTitles,
  sidebarAuthor,
  sidebarCover,
  sidebarShown,
  toggleBookmark,
  toggleSidebar,
  turnPage,
} from "./support/reader";
import { draft, library, savedDraft } from "./support/state";
import { fitsWindow, openSidebar, showMode } from "./support/window";
import { chooseTemplate, typeParagraph } from "./support/workflow";

const longText = [
  "第一章 潮声",
  ...Array.from(
    { length: 55 },
    (_, i) =>
      `　　岸边第${i + 1}盏灯亮起来了。${"海风越过旧码头，带来潮水和湿木头的气味。林遥把那封信折好，放回铁盒里。".repeat(3)}`,
  ),
  "第二章 灯塔",
  ...Array.from(
    { length: 25 },
    (_, i) =>
      `　　灯塔第${i + 1}级台阶上，海风仍在吹。${"她沿着堤岸慢慢往回走，远处的船灯在水面上摇晃。".repeat(3)}`,
  ),
  "第三章 晴日",
  "　　晴日来了，灯塔还在。",
  ...Array.from(
    { length: 20 },
    (_, i) =>
      `　　雨后第${i + 1}个早晨，${"海面平静，祖母在院子里晒着旧外套。".repeat(3)}`,
  ),
].join("\n");

// The project the reader opened, as saved.
const opened = (page: Page) => savedDraft(page);
const stateOf = async (page: Page) =>
  (await readingStateOf(page, (await draft(page))!.id))!;
// The reading place once scrolling has come to rest.
async function settledPlace(page: Page) {
  let last = "";
  await expect
    .poll(
      async () => {
        const place = JSON.stringify((await stateOf(page)).location);
        const settled = place === last;
        last = place;
        return settled;
      },
      { intervals: [500] },
    )
    .toBe(true);
  return JSON.parse(last) as {
    chapterId: string;
    cfi: string;
    fraction: number;
  };
}
const chapterOf = async (page: Page, id: string) =>
  (await draft(page))!.chapters.find((c) => c.id === id)?.title;
// The first clause of a paragraph, enough to find it on the page.
const clause = (text: string) => text.trim().split(/[，。]/)[0];
const rgb = (hex: string) =>
  `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;

test("an imported EPUB is shown as published: its stylesheet, images, cover, author and nested contents", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await importBook(page, "海港纪事.epub", await styledEpub());
  const book = await opened(page);
  await atChapter(page, book.chapters[0].title);
  const frame = await frameWith(page, clause(book.chapters[0].blocks[0].text));
  // The book's own CSS applies inside the page, as in Readest.
  expect(
    await frame
      .locator("h1.title")
      .evaluate((h) => [
        getComputedStyle(h).color,
        getComputedStyle(h).textAlign,
      ]),
  ).toEqual([styledEpubColors.title, "center"]);
  expect(
    await frame.locator("p.lead").evaluate((p) => getComputedStyle(p).color),
  ).toBe(styledEpubColors.lead);
  await openSidebar(page);
  await expect(sidebarAuthor(page, book.author)).toBeVisible();
  await expect(sidebarCover(page, book.title)).toBeVisible();
  // The volume holds its chapters in the contents.
  expect(await contentsGroups(page)).toEqual(["第一卷 港口"]);
  await openContents(page, book.chapters[1].title);
  await atChapter(page, book.chapters[1].title);
  const map = (
    await frameWith(page, clause(book.chapters[1].blocks[0].text))
  ).getByRole("img");
  await expect
    .poll(() =>
      map.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth),
    )
    .toBe(1);
  await map.click();
  await expect(imageViewer(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(imageViewer(page)).toHaveCount(0);
  await backToLibrary(page);
  await expect(shelfCover(page, book.title)).toBeVisible();
  expect(errors).toEqual([]);
});

test("a footnote reference opens the note beside the text instead of leaving the page", async ({
  page,
}) => {
  await importBook(page, "海港纪事.epub", await styledEpub());
  const book = await opened(page);
  const frame = await frameWith(page, clause(book.chapters[0].blocks[0].text));
  // As in Readest, the note's own text is not part of the page.
  const aside = frame.locator("aside");
  await expect(aside).toBeHidden();
  const note = (await aside.textContent())!.trim();
  await frame.locator('a[href="#n1"]').click();
  await expect(footnote(page)).toBeVisible();
  await expect
    .poll(() =>
      footnote(page)
        .locator("foliate-view iframe")
        .contentFrame()
        .locator("body")
        .textContent(),
    )
    .toContain(note);
  await atChapter(page, book.chapters[0].title);
  await closeFootnote(page);
  await expect(footnote(page)).toBeHidden();
});

test("a TXT book reads as the EPUB Bookloom makes: pages, contents, search, bookmarks, settings and restore", async ({
  page,
}) => {
  await importBook(page, "潮汐来信.txt", longText);
  const book = await opened(page);
  const [first, second, third] = book.chapters;
  await atChapter(page, first.title);
  // Turning pages by button and keyboard moves through the book.
  let at = await readerFraction(page);
  for (const [direction, how] of [
    ["forward", "button"],
    ["forward", "key"],
    ["back", "key"],
  ] as const) {
    await turnPage(page, direction, how);
    const before = at;
    await expect
      .poll(async () => (at = await readerFraction(page)))
      [direction === "forward" ? "toBeGreaterThan" : "toBeLessThan"](before);
  }
  await nextChapter(page);
  await atChapter(page, second.title);
  await toggleBookmark(page);
  await expect
    .poll(async () => (await stateOf(page)).bookmarks.map((b) => b.chapterId))
    .toEqual([second.id]);
  await changeReaderSettings(page, { larger: 1, theme: "dark" });
  const settings = await readerSettings(page);
  expect(settings).toMatchObject({ theme: "dark" });
  // The chosen size and theme reach the book page.
  const frame = await frameWith(page, clause(second.blocks[0].text));
  await expect
    .poll(() =>
      frame
        .locator("p")
        .first()
        .evaluate((p) => [
          getComputedStyle(p).color,
          getComputedStyle(p.ownerDocument.documentElement).fontSize,
        ]),
    )
    .toEqual([rgb(readerThemes.dark.ink), `${settings.fontSize}px`]);
  const results = await searchBook(page, clause(third.blocks[0].text));
  await expect(results).toHaveCount(1);
  await results.click();
  await atChapter(page, third.title);
  await openBookmark(page, second.title);
  await atChapter(page, second.title);
  await expect.poll(() => bookmarkedHere(page)).toBe(true);
  await openContents(page, third.title);
  await atChapter(page, third.title);
  await page.reload();
  await readerReady(page);
  await atChapter(page, third.title);
  expect(await readerSettings(page)).toEqual(settings);
  expect((await stateOf(page)).bookmarks.map((b) => b.chapterId)).toEqual([
    second.id,
  ]);
  await focusReading(page);
  await expect.poll(() => controlsShown(page)).toBe(false);
  await page.keyboard.press("Escape");
  await expect.poll(() => controlsShown(page)).toBe(true);
  await backToLibrary(page);
  await shelfFilter(page, "reading");
  await expect.poll(() => shelfTitles(page)).toEqual([book.title]);
});

test("scrolled mode keeps reading across chapters and restores the place", async ({
  page,
}) => {
  await importBook(page, "潮汐来信.txt", longText);
  const book = await opened(page);
  await changeReaderSettings(page, { mode: "scroll" });
  expect(await readerSettings(page)).toMatchObject({ mode: "scroll" });
  // Scrolling past the end of a chapter carries on into the next one.
  await scrollUntil(page, async () => {
    const at = await readerChapter(page);
    return book.chapters.slice(1).some((c) => c.title === at);
  });
  const before = await settledPlace(page);
  expect(before.chapterId).not.toBe(book.chapters[0].id);
  await page.reload();
  await readerReady(page);
  await atChapter(page, (await chapterOf(page, before.chapterId))!);
  await expect
    .poll(async () => Math.abs((await readerFraction(page)) - before.fraction))
    .toBeLessThan(0.05);
});

test("selected text becomes a highlight with a note that survives reload, edits, export and deletion", async ({
  page,
}) => {
  await importBook(page, "潮汐来信.txt", novelText);
  const book = await opened(page);
  const chapter = book.chapters[0];
  const quote = clause(chapter.blocks[0].text);
  await highlight(page, await frameWith(page, quote), quote, {
    color: "green",
    style: "underline",
    note: "这个细节之后再读。",
  });
  await expect
    .poll(async () => (await stateOf(page)).annotations)
    .toEqual([
      expect.objectContaining({
        quote,
        note: "这个细节之后再读。",
        color: "green",
        style: "underline",
        label: chapter.title,
      }),
    ]);
  await expect.poll(() => drawnHighlights(page, "green")).toBe(1);
  await page.reload();
  await readerReady(page);
  await expect.poll(() => drawnHighlights(page, "green")).toBe(1);
  // Clearing the note keeps the highlight.
  await editNote(page, "");
  await expect
    .poll(async () => (await stateOf(page)).annotations)
    .toEqual([expect.objectContaining({ quote, note: "" })]);
  await editNote(page, "更新后的阅读笔记。");
  const notes = await readFile(
    (await (await exportNotes(page)).path())!,
    "utf8",
  );
  expect(notes).toContain("更新后的阅读笔记。");
  expect(notes).toContain(quote);
  await deleteHighlight(page);
  await expect.poll(() => drawnHighlights(page, "green")).toBe(0);
  await expect.poll(async () => (await stateOf(page)).annotations).toEqual([]);
});

test("a highlight made on the published EPUB is found again after Bookloom styles the book", async ({
  page,
}) => {
  await importBook(page, "海港纪事.epub", await styledEpub());
  const book = await opened(page);
  const quote = clause(book.chapters[0].blocks[1].text);
  await highlight(page, await frameWith(page, quote), quote, {
    color: "blue",
  });
  await expect
    .poll(async () => (await stateOf(page)).annotations[0]?.edition)
    .toBe("source");
  // Another template makes the pages those of the book Bookloom makes.
  await chooseTemplate(page, "modern");
  await savedDraft(page, (p) => p.templateId === "modern");
  await showMode(page, "read");
  await readerReady(page);
  await expect
    .poll(async () => (await stateOf(page)).annotations)
    .toEqual([expect.objectContaining({ edition: "made", quote })]);
  await expect.poll(() => drawnHighlights(page, "blue")).toBe(1);
});

test("an edit immediately followed by switching books appears in the reader", async ({
  page,
}) => {
  await importBook(page, "第一本.txt", novelText);
  await backToLibrary(page);
  await importBook(page, "第二本.txt", novelText, false);
  // The edit is still in its field when the shelf opens.
  await typeParagraph(page, 0, "立即切换也必须保留的正文。");
  await backToLibrary(page);
  await openFromShelf(page, "第一本");
  await readerReady(page);
  await backToLibrary(page);
  await openFromShelf(page, "第二本");
  await frameWith(page, "立即切换也必须保留的正文。");
  await savedDraft(
    page,
    (p) =>
      p.title === "第二本" &&
      p.chapters[0].blocks[0].text === "立即切换也必须保留的正文。",
  );
  await page.reload();
  await readerReady(page);
  await frameWith(page, "立即切换也必须保留的正文。");
});

test("removing the active book does not bring it back on reload", async ({
  page,
}) => {
  await importBook(page, "海港纪事.epub", await styledEpub());
  const book = await opened(page);
  await backToLibrary(page);
  await expect.poll(() => shelfTitles(page)).toEqual([book.title]);
  await removeFromShelf(page, book.title);
  await page.reload();
  await appReady(page);
  expect(await library(page)).toEqual([]);
  expect(await shelfTitles(page)).toEqual([]);
});

test("a narrow window hands the page back after a chapter is chosen and does not overflow", async ({
  page,
}) => {
  await page.setViewportSize({ width: 720, height: 600 });
  await importBook(page, "潮汐来信.txt", longText);
  const book = await opened(page);
  await openContents(page, book.chapters[1].title);
  // Choosing a chapter hands the narrow window back to the text.
  expect(await sidebarShown(page)).toBe(false);
  await atChapter(page, book.chapters[1].title);
  expect(await fitsWindow(page)).toBe(true);
});

test("paging back from a chapter reached through the contents shows the chapter before it", async ({
  page,
}) => {
  await importBook(page, "潮汐来信.txt", longText);
  const book = await opened(page);
  await openContents(page, book.chapters[1].title);
  await atChapter(page, book.chapters[1].title);
  const secondStart = await readerFraction(page);
  await openContents(page, book.chapters[2].title);
  await atChapter(page, book.chapters[2].title);
  await turnPage(page, "back");
  await atChapter(page, book.chapters[1].title);
  // It lands on that chapter's last page, not its first.
  expect(await readerFraction(page)).toBeGreaterThan(secondStart);
});

// A book of twelve chapters, each a few pages long.
const twelveChapters = Array.from({ length: 12 }, (_, chapter) => [
  `第${"一二三四五六七八九十"[chapter] ?? `十${"一二"[chapter - 10]}`}章 长堤`,
  ...Array.from(
    { length: 24 },
    (_, i) =>
      `　　第${chapter + 1}段堤岸的第${i + 1}盏灯亮了。${"海风越过旧码头，带来潮水和湿木头的气味。".repeat(5)}`,
  ),
])
  .flat()
  .join("\n");

test("paging back never skips a chapter when pages for the place before arrive late", async ({
  page,
}) => {
  await importBook(page, "长堤.txt", twelveChapters);
  const { chapters } = await opened(page);
  await atChapter(page, chapters[0].title);
  const late = await holdFile(page, 6);
  await openContents(page, chapters[5].title);
  await atChapter(page, chapters[5].title);
  // The chapter after this one is still being read when the reader moves on.
  await expect.poll(late.asked).toBe(true);
  await openContents(page, chapters[8].title);
  await atChapter(page, chapters[8].title);
  await late.release();
  await turnPage(page, "back");
  await atChapter(page, chapters[7].title);
});

test("bookmarks stay on their page each time the book is opened again", async ({
  page,
}) => {
  await importBook(page, "海岸.txt", longText);
  const book = await opened(page);
  await openContents(page, book.chapters[1].title);
  await atChapter(page, book.chapters[1].title);
  const start = await readerFraction(page);
  for (let i = 0; i < 2; i++) await turnPage(page, "forward");
  await expect.poll(() => readerFraction(page)).toBeGreaterThan(start);
  await settledPlace(page);
  await toggleBookmark(page);
  await expect.poll(async () => (await stateOf(page)).bookmarks.length).toBe(1);
  const { bookmarks } = await stateOf(page);
  for (let i = 0; i < 2; i++) {
    await page.reload();
    await readerReady(page);
    await expect.poll(() => bookmarkedHere(page)).toBe(true);
    expect((await stateOf(page)).bookmarks).toEqual(bookmarks);
  }
});

// Chapters of growing length, so that some start in the right-hand column of a
// spread that still shows the end of the chapter before.
const acrossSpreads = [9, 12, 15, 18, 21]
  .flatMap((length, i) => [
    `第${"一二三四五"[i]}章 灯火`,
    ...Array.from(
      { length },
      (_, k) =>
        `　　第${i + 1}夜的第${k + 1}盏灯亮了。${"海风越过旧码头，带来潮水的气味。".repeat(4)}`,
    ),
  ])
  .join("\n");
// The pages settle a moment after they are laid out again.
const reflowed = (page: Page) => page.waitForTimeout(700);

test("resizing the pages keeps the place where one chapter ends and the next begins on the same spread", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await importBook(page, "跨页.txt", acrossSpreads);
  const book = await opened(page);
  let shared = 0;
  for (const chapter of book.chapters.slice(1)) {
    await openContents(page, chapter.title);
    await atChapter(page, chapter.title);
    const place = await settledPlace(page);
    expect(place.chapterId).toBe(chapter.id);
    for (const reflow of [
      () => toggleSidebar(page),
      () => page.setViewportSize({ width: 1240, height: 920 }),
      () => page.setViewportSize({ width: 1440, height: 920 }),
      () => toggleSidebar(page),
    ]) {
      await reflow();
      await reflowed(page);
      if ((await chaptersInView(page)) > 1) shared++;
      expect((await stateOf(page)).location).toMatchObject({
        chapterId: chapter.id,
        cfi: place.cfi,
      });
      expect(await onPage(page, chapter.title)).toBe(true);
    }
  }
  expect(shared).toBeGreaterThan(0);
});

test("switching from reading to layout or pictures keeps the chapter and line on a spread shared by two chapters", async ({
  page,
}) => {
  test.setTimeout(60_000);
  // Reading shows two columns here, and the pages beside an inspector one.
  await page.setViewportSize({ width: 920, height: 640 });
  await importBook(page, "跨页.txt", acrossSpreads);
  const book = await opened(page);
  let shared = 0;
  for (const [i, chapter] of book.chapters.entries()) {
    // The first chapter is where the book opens, beside its contents page.
    if (i) await openContents(page, chapter.title);
    if (await sidebarShown(page)) await toggleSidebar(page);
    await reflowed(page);
    await atChapter(page, chapter.title);
    const place = await settledPlace(page);
    if ((await chaptersInView(page)) > 1) shared++;
    for (const mode of ["pictures", "design"] as const) {
      await showMode(page, mode);
      await reflowed(page);
      expect(await onPage(page, chapter.title), `${mode} ${i + 1}`).toBe(true);
      await expect(chapterShown(page)).toHaveText(chapter.title);
      await showMode(page, "read");
      await reflowed(page);
      expect(await onPage(page, chapter.title), `read ${i + 1}`).toBe(true);
      expect((await stateOf(page)).location).toMatchObject({
        chapterId: chapter.id,
        cfi: place.cfi,
      });
    }
  }
  expect(shared).toBeGreaterThan(0);
});

test("a book that opens beside its contents page keeps its first line when switching to layout or pictures", async ({
  page,
}) => {
  await page.setViewportSize({ width: 920, height: 640 });
  for (const [i, mode] of (["pictures", "design"] as const).entries()) {
    if (i) await backToLibrary(page);
    await importBook(
      page,
      `开卷${i + 1}.txt`,
      [1, 2, 3, 4, 5]
        .map(
          (n) =>
            `第${n}章 灯火\n　　第${n}夜的灯亮了。${"海风越过旧码头。".repeat(6)}`,
        )
        .join("\n"),
    );
    await reflowed(page);
    expect(await chaptersInView(page)).toBe(2);
    await showMode(page, mode);
    await reflowed(page);
    expect(await onPage(page, "第1夜的灯亮了"), mode).toBe(true);
  }
});
