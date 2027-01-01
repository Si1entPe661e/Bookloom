import { expect, test } from "@playwright/test";
import {
  button,
  chapterTitle,
  contents,
  goToChapter,
  novel,
  openBook,
  projectOf,
  readerReady,
  selectWords,
  shows,
  switchTo,
  visibleText,
} from "./app";
import { publishedEpub } from "./published";

const spreads = novel([9, 12, 15, 18, 21]);

test("a novel is imported, read, kept on the shelf and opened where it was left", async ({
  page,
}) => {
  await openBook(page, "长堤.txt", spreads);
  await goToChapter(page, chapterTitle(3));
  await shows(page, "第3夜的第1盏灯");
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => visibleText(page)).not.toContain("第3夜的第1盏灯");
  await page.waitForTimeout(800);
  const place = await visibleText(page);
  await page.mouse.move(640, 20);
  await button(page, "书架").click();
  await button(page, "打开《长堤》").click();
  await expect.poll(() => visibleText(page)).toBe(place);
  await page.reload();
  const shelf = button(page, "打开《长堤》");
  await expect(shelf).toBeVisible();
  await shelf.click();
  await expect.poll(() => visibleText(page)).toBe(place);
});

test("turning back from a chapter shows the end of the one before it", async ({
  page,
}) => {
  await openBook(page, "长堤.txt", spreads);
  for (const number of [5, 3]) {
    await goToChapter(page, chapterTitle(number));
    await shows(page, `第${number}夜的第1盏灯`);
    await page.keyboard.press("ArrowLeft");
    const last = [9, 12, 15, 18, 21][number - 2];
    await shows(page, `第${number - 1}夜的第${last}盏灯`);
  }
});

test("the place stays when the window, the settings or the mode change", async ({
  page,
}) => {
  await openBook(page, "长堤.txt", spreads);
  for (const number of [2, 4]) {
    const first = `第${number}夜的第1盏灯`;
    await goToChapter(page, chapterTitle(number));
    await shows(page, first);
    for (const [width, height] of [
      [900, 700],
      [1440, 920],
    ]) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(500);
      await shows(page, first);
    }
    await page.keyboard.press("Meta+=");
    await page.waitForTimeout(500);
    await shows(page, first);
    await switchTo(page, "排版");
    await switchTo(page, "阅读");
    await shows(page, first);
  }
});

test("marks and notes stay with their words when the book is set anew", async ({
  page,
}) => {
  await openBook(page, "长堤.txt", spreads);
  await goToChapter(page, chapterTitle(2));
  await shows(page, "第2夜的第2盏灯");
  await selectWords(page, "第2夜的第2盏灯");
  await button(page, "笔记").click();
  await page.getByRole("textbox", { name: "笔记" }).fill("渡口的灯");
  await button(page, "完成").click();
  await switchTo(page, "排版");
  await page.getByRole("radio", { name: "竹青" }).click();
  await expect.poll(async () => (await projectOf(page)).design).not.toBeNull();
  await switchTo(page, "阅读");
  await page.waitForTimeout(600);
  await page.reload();
  await button(page, "打开《长堤》").click();
  await readerReady(page);
  await goToChapter(page, chapterTitle(5));
  await shows(page, "第5夜的第1盏灯");
  await page.keyboard.press("t");
  await page.getByRole("radio", { name: "笔记" }).click();
  const note = page.getByRole("button", { name: /渡口的灯/ });
  await expect(note).toContainText("第2夜的第2盏灯");
  await note.click();
  await shows(page, "第2夜的第2盏灯");
});

test("bookmarks are found again on the page they were put on", async ({
  page,
}) => {
  await openBook(page, "长堤.txt", spreads);
  await goToChapter(page, chapterTitle(3));
  await shows(page, "第3夜的第1盏灯");
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(700);
  const marked = await visibleText(page);
  await page.mouse.move(640, 20);
  await button(page, "添加书签").click();
  await page.waitForTimeout(600);
  await page.reload();
  await button(page, "打开《长堤》").click();
  await expect.poll(() => visibleText(page)).toBe(marked);
  await page.mouse.move(640, 20);
  await expect(button(page, "移除书签")).toBeVisible();
});

test("search finds words in the whole book and goes to them", async ({
  page,
}) => {
  await openBook(page, "长堤.txt", spreads);
  await page.keyboard.press("Meta+f");
  await page.getByRole("textbox", { name: "查找正文" }).fill("第5夜的第20盏");
  await page.getByRole("button", { name: /第5夜的第20盏灯/ }).click();
  await shows(page, "第5夜的第20盏灯");
});

test("a published EPUB is shown with its own style until it is changed here", async ({
  page,
}) => {
  await openBook(page, "出版.epub", await publishedEpub());
  await goToChapter(page, "第一章 渡口");
  await shows(page, "渡口的第一段");
  const colour = () =>
    page.evaluate(() => {
      const walk = (root: ParentNode): HTMLElement | null => {
        for (const element of root.querySelectorAll("*")) {
          const inside =
            element.localName === "iframe"
              ? (
                  element as HTMLIFrameElement
                ).contentDocument!.querySelector<HTMLElement>("h1")
              : element.shadowRoot && walk(element.shadowRoot);
          if (inside?.textContent?.includes("渡口")) return inside;
        }
        return null;
      };
      const title = walk(document.querySelector(".stage:not(.studio)")!);
      return title && getComputedStyle(title).color;
    });
  expect(await colour()).toBe("rgb(160, 32, 32)");
  // A footnote opens beside the words.
  await page
    .locator("foliate-view iframe")
    .first()
    .contentFrame()
    .getByRole("link", { name: "1" })
    .click();
  const note = page.locator(".footnote");
  const words = note.frameLocator("iframe").getByText("今属海州");
  await expect(words).toBeVisible();
  // Its box is as tall as the words, which keep clear of the edges.
  const [box, text] = [
    (await note.boundingBox())!,
    (await words.boundingBox())!,
  ];
  expect(text.x - box.x).toBeGreaterThanOrEqual(12);
  expect(text.y - box.y).toBeGreaterThanOrEqual(12);
  expect(box.height - text.height).toBeLessThan(60);
  await page.keyboard.press("Escape");
  await switchTo(page, "排版");
  await page.getByRole("radio", { name: "竹青" }).click();
  await expect.poll(async () => (await projectOf(page)).design).not.toBeNull();
  await switchTo(page, "阅读");
  await shows(page, "渡口的第一段");
  await expect.poll(colour).not.toBe("rgb(160, 32, 32)");
});

test("contents mark the chapter being read", async ({ page }) => {
  await openBook(page, "长堤.txt", spreads);
  await goToChapter(page, chapterTitle(4));
  await shows(page, "第4夜的第1盏灯");
  await page.keyboard.press("t");
  await expect(contents(page).locator("[aria-current]")).toHaveText(
    chapterTitle(4),
  );
});

test("keys turn pages after a control was clicked, and quick presses all count", async ({
  page,
}) => {
  await openBook(page, "长堤.txt", spreads);
  await goToChapter(page, chapterTitle(2));
  await shows(page, "第2夜的第1盏灯");
  await switchTo(page, "排版");
  await switchTo(page, "阅读");
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => visibleText(page)).not.toContain("第2夜的第1盏灯");
  // Three presses back while the page is still turning, then a jump.
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowLeft");
  await shows(page, "第1夜的第1盏灯");
  await page.keyboard.press("ArrowRight");
  await goToChapter(page, chapterTitle(5));
  await page.waitForTimeout(700);
  await shows(page, "第5夜的第1盏灯");
});
