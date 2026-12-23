import { expect, test, type Page } from "@playwright/test";
import { currentPreset, stylePresets } from "../../src/core/presets";
import { frameWith, importBook } from "./reader-helpers";
import {
  atChapter,
  chapterShown,
  holdNextCopy,
  openContents,
  readerFraction,
  readerReady,
  readingStateOf,
  turnPage,
} from "./support/reader";
import { draft, savedDraft } from "./support/state";
import { openInspector, showMode, type Mode } from "./support/window";
import { undo } from "./support/workflow";

// A book is read as soon as it is opened, and its layout is worked on over the
// same open pages.

const novel = ["第一章 潮声", "第二章 灯塔", "第三章 晴日"]
  .flatMap((title, chapter) => [
    title,
    ...Array.from(
      { length: 24 },
      (_, i) =>
        `　　第${chapter + 1}夜的第${i + 1}盏灯亮了。${"海风越过旧码头，带来潮水和湿木头的气味。".repeat(5)}`,
    ),
  ])
  .join("\n");
const opening = (chapter: number) => `第${chapter + 1}夜的第1盏灯亮了`;
const rgb = (hex: string) =>
  `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;

// How the paragraph with this text and its chapter's heading look on the page.
async function look(page: Page, text: string) {
  const frame = await frameWith(page, text);
  return frame.locator("body").evaluate((body, text) => {
    const p = [...body.querySelectorAll("p")].find((p) =>
      p.textContent!.includes(text),
    )!;
    const css = getComputedStyle(p);
    return {
      ink: css.color,
      leading: parseFloat(css.lineHeight) / parseFloat(css.fontSize),
      heading: getComputedStyle(body.querySelector("h1, h2")!).color,
    };
  }, text);
}

// Marks the open book on screen; the mark is gone once it is opened anew.
const view = (page: Page) => page.locator(".page-sheet foliate-view");
const markView = (page: Page) =>
  view(page).evaluate((el) => el.setAttribute("data-e2e-open", ""));
const sameView = async (page: Page) =>
  (await view(page).count()) === 1 &&
  (await view(page).getAttribute("data-e2e-open")) !== null;

test("a book opens on its pages for reading and returns to the saved place after a reload", async ({
  page,
}) => {
  await importBook(page, "海岸.txt", novel);
  const book = await savedDraft(page);
  // The first chapter's text is on screen without choosing anything.
  await frameWith(page, opening(0));
  await atChapter(page, book.chapters[0].title);
  await openContents(page, book.chapters[1].title);
  await atChapter(page, book.chapters[1].title);
  const start = await readerFraction(page);
  await turnPage(page, "forward");
  await expect.poll(() => readerFraction(page)).toBeGreaterThan(start);
  const before = (await readingStateOf(page, book.id))!.location!;

  await page.reload();
  await readerReady(page);
  await frameWith(page, before.quote.slice(0, 12));
  await expect
    .poll(async () => (await readingStateOf(page, book.id))!.location)
    .toMatchObject({ chapterId: before.chapterId, cfi: before.cfi });
});

test("style changes show on the open pages, can be undone, and stay for reading at the same place", async ({
  page,
}) => {
  await importBook(page, "海岸.txt", novel);
  const book = await savedDraft(page);
  await openContents(page, book.chapters[1].title);
  await atChapter(page, book.chapters[1].title);
  const place = (await readingStateOf(page, book.id))!.location!;
  const text = opening(1);

  await openInspector(page, "style");
  const plain = await look(page, text);
  await markView(page);

  await page.getByRole("slider", { name: "正文行距", exact: true }).fill("2.4");
  await expect
    .poll(async () => (await look(page, text)).leading)
    .toBeCloseTo(2.4, 1);

  const preset = stylePresets.find((p) => p.name === "夜色书页")!;
  await page.getByRole("button", { name: preset.name, exact: true }).click();
  await expect
    .poll(() => look(page, text))
    .toMatchObject({
      ink: rgb(preset.design.ink),
      heading: rgb(preset.design.accent),
    });
  // Choosing a preset keeps the spacing chosen for this book.
  expect((await look(page, text)).leading).toBeCloseTo(2.4, 1);

  await page.getByLabel("正文颜色").fill("#224466");
  await expect
    .poll(async () => (await look(page, text)).ink)
    .toBe(rgb("#224466"));

  // Each undo takes back one change, on the same pages.
  await undo(page);
  await expect
    .poll(async () => (await look(page, text)).ink)
    .toBe(rgb(preset.design.ink));
  await undo(page);
  await expect.poll(async () => (await look(page, text)).ink).toBe(plain.ink);
  expect((await look(page, text)).leading).toBeCloseTo(2.4, 1);
  await undo(page);
  await expect.poll(() => look(page, text)).toEqual(plain);

  await page.getByRole("button", { name: preset.name, exact: true }).click();
  await savedDraft(page, (p) => currentPreset(p) === preset);
  // Looking further on while working on the layout.
  await openContents(page, book.chapters[2].title);
  await frameWith(page, opening(2));
  expect(await sameView(page)).toBe(true);

  await showMode(page, "read");
  await expect
    .poll(() => look(page, text))
    .toMatchObject({
      ink: rgb(preset.design.ink),
      heading: rgb(preset.design.accent),
    });
  await atChapter(page, book.chapters[1].title);
  expect((await readingStateOf(page, book.id))!.location).toMatchObject({
    chapterId: place.chapterId,
    cfi: place.cfi,
  });
  expect(await sameView(page)).toBe(true);
  expect((await draft(page))!.chapters).toEqual(book.chapters);

  // A preset with another ornament puts new text into the book, so its pages
  // are made again; the place stays.
  const ornate = stylePresets.find((p) => p.name === "朱红")!;
  await showMode(page, "design");
  await page.getByRole("button", { name: ornate.name, exact: true }).click();
  await expect.poll(() => sameView(page)).toBe(false);
  await expect
    .poll(() => look(page, text))
    .toMatchObject({ heading: rgb(ornate.design.accent) });
  await showMode(page, "read");
  await atChapter(page, book.chapters[1].title);
  expect((await readingStateOf(page, book.id))!.location).toMatchObject({
    chapterId: place.chapterId,
    quote: place.quote,
  });
});

test("a chapter chosen while the pages are being made again is where they open", async ({
  page,
}) => {
  await importBook(page, "海岸.txt", novel);
  const { chapters } = await savedDraft(page);
  await openInspector(page, "style");
  await expect(chapterShown(page)).toHaveText(chapters[0].title);
  await markView(page);
  const next = await holdNextCopy(page);
  const ornate = stylePresets.find((p) => p.name === "朱红")!;
  await page.getByRole("button", { name: ornate.name, exact: true }).click();
  await expect.poll(next.opening).toBe(true);
  await openContents(page, chapters[2].title);
  await expect(chapterShown(page)).toHaveText(chapters[2].title);
  await next.release();
  // The new copy has taken the place of the marked one.
  await expect(view(page)).toHaveCount(1);
  await expect(view(page)).not.toHaveAttribute("data-e2e-open");
  await expect(chapterShown(page)).toHaveText(chapters[2].title);
  expect((await look(page, opening(2))).heading).toBe(
    rgb(ornate.design.accent),
  );
});

test("pages made again out of sight leave an open menu and the field being typed in alone", async ({
  page,
}) => {
  await importBook(page, "海岸.txt", novel);
  const { chapters } = await savedDraft(page);
  await openContents(page, chapters[1].title);
  await atChapter(page, chapters[1].title);
  await turnPage(page, "forward");
  await openInspector(page, "style");
  const presets = ["朱红", "旧书"];
  const uses = [
    () => page.getByRole("button", { name: "更多操作", exact: true }).click(),
    () => page.getByLabel("正文颜色").focus(),
  ];
  for (const [i, use] of uses.entries()) {
    await markView(page);
    const next = await holdNextCopy(page);
    await page.getByRole("button", { name: presets[i], exact: true }).click();
    await expect.poll(next.opening).toBe(true);
    await use();
    const focused = await page.evaluateHandle(() => document.activeElement);
    await next.release();
    await expect(view(page)).toHaveCount(1);
    await expect(view(page)).not.toHaveAttribute("data-e2e-open");
    expect(
      await focused.evaluate(
        (el) => el!.isConnected && el === document.activeElement,
      ),
    ).toBe(true);
    await page.keyboard.press("Escape");
  }
});

// Pairs of header controls that cover each other or leave the window.
const crowded = (page: Page) =>
  page.evaluate(() => {
    const found: string[] = [];
    for (const header of document.querySelectorAll(".header-bar")) {
      const controls = [
        ...header.querySelectorAll<HTMLElement>("button, input"),
      ].filter((el) => el.offsetParent);
      const boxes = controls.map((el) => ({
        name: el.getAttribute("aria-label") || el.textContent!.trim(),
        box: el.getBoundingClientRect(),
      }));
      boxes.forEach((a, i) => {
        if (a.box.left < 0 || a.box.right > innerWidth + 0.5)
          found.push(`${a.name} leaves the window`);
        for (const b of boxes.slice(i + 1))
          if (
            a.box.left < b.box.right - 0.5 &&
            b.box.left < a.box.right - 0.5 &&
            a.box.top < b.box.bottom - 0.5 &&
            b.box.top < a.box.bottom - 0.5
          )
            found.push(`${a.name} covers ${b.name}`);
      });
    }
    return found;
  });
test("header controls keep apart in the smallest window", async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 600 });
  await importBook(page, "海岸.txt", novel);
  for (const mode of ["read", "design", "pictures", "text"] as Mode[]) {
    await showMode(page, mode);
    expect(await crowded(page), mode).toEqual([]);
  }
  await page.getByRole("button", { name: "返回书架", exact: true }).click();
  await expect(page.getByRole("main", { name: "书架" })).toBeVisible();
  expect(await crowded(page), "shelf").toEqual([]);
});
