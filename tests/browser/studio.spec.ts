import { expect, test } from "@playwright/test";
import {
  button,
  chapterTitle,
  goToChapter,
  novel,
  openBook,
  projectOf,
  shows,
  studio,
  switchTo,
} from "./app";
import { publishedEpub } from "./published";
import { readFile } from "node:fs/promises";

const text = novel([9, 12, 15]);
const pick = (page: import("@playwright/test").Page, words: string) =>
  studio(page)
    .getByText(words)
    .first()
    .boundingBox()
    .then((box) => page.mouse.click(box!.x + box!.width / 2, box!.y + 8));

test("the studio opens at the chapter being read and hands back the one worked on", async ({
  page,
}) => {
  await openBook(page, "长堤.txt", text);
  await goToChapter(page, chapterTitle(3));
  await shows(page, "第3夜的第1盏灯");
  await switchTo(page, "排版");
  await expect(studio(page).getByText("第3夜的第1盏灯")).toBeVisible();
  await goToChapter(page, chapterTitle(2));
  await expect(studio(page).getByText("第2夜的第1盏灯")).toBeVisible();
  await switchTo(page, "阅读");
  await shows(page, "第2夜的第1盏灯");
});

test("a look is put on at once, in the same page, and can be undone", async ({
  page,
}) => {
  await openBook(page, "长堤.txt", text);
  await switchTo(page, "排版");
  const frame = page.getByTitle("书页");
  await frame.evaluate((element: HTMLIFrameElement) => {
    element.contentDocument!.documentElement.dataset.same = "yes";
  });
  const before = (await projectOf(page)).design;
  await page.getByRole("radio", { name: "竹青" }).click();
  await expect
    .poll(async () => (await projectOf(page)).design)
    .not.toEqual(before);
  const first = (await projectOf(page)).design;
  await page.getByRole("radio", { name: "史册" }).click();
  await expect
    .poll(async () => (await projectOf(page)).design)
    .not.toEqual(first);
  expect(
    await frame.evaluate(
      (element: HTMLIFrameElement) =>
        element.contentDocument!.documentElement.dataset.same,
    ),
  ).toBe("yes");
  await button(page, "撤销").click();
  expect((await projectOf(page)).design).toEqual(first);
  await button(page, "撤销").click();
  expect((await projectOf(page)).design).toEqual(before);
  await button(page, "重做").click();
  expect((await projectOf(page)).design).toEqual(first);
});

test("words, titles and chapters are corrected on the page", async ({
  page,
}) => {
  await openBook(page, "长堤.txt", text);
  await goToChapter(page, chapterTitle(2));
  await shows(page, "第2夜的第1盏灯");
  await switchTo(page, "排版");
  await pick(page, "第2夜的第2盏灯");
  await button(page, "改文字").click();
  await page.getByRole("textbox", { name: "正文" }).fill("第二盏灯灭了。");
  await button(page, "完成").click();
  await expect(studio(page).getByText("第二盏灯灭了。")).toBeVisible();
  await page.keyboard.press("Escape");
  await pick(page, "第2夜的第3盏灯");
  await button(page, /从这里分章/).click();
  await page.getByRole("textbox", { name: "新章节的标题" }).fill("中夜");
  await page.keyboard.press("Enter");
  await expect
    .poll(async () => (await projectOf(page)).chapters.map((c) => c.title))
    .toEqual([chapterTitle(1), chapterTitle(2), "中夜", chapterTitle(3)]);
  const { chapters } = await projectOf(page);
  expect(chapters[1].blocks.map((block) => block.text)).toHaveLength(2);
  expect(chapters[2].blocks[0].text).toContain("第2夜的第3盏灯");
  await button(page, "撤销").click();
  expect((await projectOf(page)).chapters).toHaveLength(3);
});

test("the exported EPUB holds the whole book in its look", async ({ page }) => {
  await openBook(page, "长堤.txt", text);
  await switchTo(page, "排版");
  await page.getByRole("radio", { name: "竹青" }).click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    button(page, "导出 EPUB").click(),
  ]);
  const bytes = new Uint8Array(await readFile(await download.path()));
  const copy = await page.context().newPage();
  await copy.goto("/");
  await openBook(copy, "导出.epub", bytes);
  const [made, again] = [await projectOf(page), await projectOf(copy)];
  const words = (project: typeof made) =>
    project.chapters.flatMap((chapter) =>
      chapter.blocks.map((b) => b.text.trim()),
    );
  expect(words(again)).toEqual(expect.arrayContaining(words(made)));
  expect(again.source.format).toBe("epub");
});

test("an unchanged EPUB is saved as it came", async ({ page }) => {
  const original = await publishedEpub();
  await openBook(page, "出版.epub", original);
  await page.mouse.move(640, 20);
  await button(page, "更多").click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("menuitem", { name: /导出 EPUB/ }).click(),
  ]);
  const bytes = new Uint8Array(await readFile(await download.path()));
  expect(Buffer.from(bytes).equals(Buffer.from(original))).toBe(true);
});
