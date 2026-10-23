import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { novelText } from "../fixtures/novel";
import {
  bookShown,
  frameWith,
  importBook,
  readingState,
  runningHead,
  selectText,
  styledEpub,
} from "./reader-helpers";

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

test("an imported EPUB is shown as published: its stylesheet, images, cover, author and nested contents", async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await importBook(page, "海港纪事.epub", await styledEpub());
  await expect(runningHead(page)).toHaveText("第一章 灯火");
  const frame = await frameWith(page, "港口的灯一盏盏亮起来");
  // The book's own CSS applies inside the page, as in Readest.
  expect(
    await frame
      .locator("h1.title")
      .evaluate((h) => [
        getComputedStyle(h).color,
        getComputedStyle(h).textAlign,
      ]),
  ).toEqual(["rgb(160, 32, 32)", "center"]);
  expect(
    await frame.locator("p.lead").evaluate((p) => getComputedStyle(p).color),
  ).toBe("rgb(20, 80, 140)");
  await expect(page.locator(".reader-book-identity p")).toHaveText("沈青");
  await expect(page.locator(".reader-book-identity img")).toBeVisible();
  const contents = page.getByRole("navigation", { name: "阅读目录" });
  await expect(
    contents.getByRole("button", { name: "收起 第一卷 港口" }),
  ).toBeVisible();
  await contents.getByRole("button", { name: "第二章 地图" }).click();
  await expect(runningHead(page)).toHaveText("第二章 地图");
  const map = (await frameWith(page, "旧地图")).locator("img.map");
  await expect
    .poll(() =>
      map.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth),
    )
    .toBe(1);
  await page.screenshot({ path: info.outputPath("epub-published.png") });
  await map.click();
  await expect(page.getByRole("dialog", { name: "查看图片" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "查看图片" })).toHaveCount(0);
  await page.getByRole("button", { name: "返回书架" }).click();
  await expect(page.locator(".shelf-book img")).toBeVisible();
  expect(errors).toEqual([]);
});

test("a footnote reference opens the note beside the text instead of leaving the page", async ({
  page,
}) => {
  await importBook(page, "海港纪事.epub", await styledEpub());
  const frame = await frameWith(page, "港口的灯一盏盏亮起来");
  // As in Readest, the note's own text is not part of the page.
  await expect(frame.locator("aside")).toBeHidden();
  await frame.locator('a[href="#n1"]').click();
  const note = page.getByRole("dialog", { name: "注释" });
  await expect(note).toBeVisible();
  await expect
    .poll(() =>
      note
        .locator("foliate-view iframe")
        .contentFrame()
        .locator("body")
        .textContent(),
    )
    .toContain("旧港在城东");
  await expect(runningHead(page)).toHaveText("第一章 灯火");
  await note.getByRole("button", { name: "关闭注释" }).click();
  await expect(note).toBeHidden();
});

test("a TXT book reads as the EPUB Bookloom makes: pages, contents, search, bookmarks, settings and restore", async ({
  page,
}, info) => {
  await importBook(page, "潮汐来信.txt", longText);
  await expect(runningHead(page)).toHaveText("第一章 潮声");
  await expect(page.locator(".reader-position-label")).toHaveText(
    /^1 \/ \d+ 页$/,
  );
  await page.getByRole("button", { name: "下一页", exact: true }).click();
  await expect(page.locator(".reader-position-label")).toHaveText(/^2 \/ /);
  // foliate-js ignores a turn while the previous one is still settling.
  await page.waitForTimeout(400);
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".reader-position-label")).toHaveText(/^3 \/ /);
  await page.waitForTimeout(400);
  await page.keyboard.press("ArrowLeft");
  await expect(page.locator(".reader-position-label")).toHaveText(/^2 \/ /);
  await page.waitForTimeout(400);
  await page.getByRole("button", { name: "下一章", exact: true }).click();
  await expect(runningHead(page)).toHaveText("第二章 灯塔");
  await page.getByRole("button", { name: "添加书签", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "移除当前书签" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "阅读设置", exact: true }).click();
  await page.getByRole("button", { name: "增大字号", exact: true }).click();
  await page.getByRole("tab", { name: "颜色" }).click();
  await page.getByRole("button", { name: "夜间", exact: true }).click();
  await page.getByRole("button", { name: "关闭", exact: true }).click();
  await expect(page.locator(".reader-root")).toHaveClass(/reader-dark/);
  const frame = await frameWith(page, "灯塔第1级台阶");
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
    .toEqual(["rgb(224, 224, 224)", "23px"]);
  await page.screenshot({ path: info.outputPath("reader-dark.png") });
  await page.getByRole("button", { name: "搜索全书", exact: true }).click();
  await page.getByLabel("搜索正文").fill("晴日来了");
  await expect(page.locator(".reader-result-count")).toHaveText("1 处匹配");
  await page.locator(".reader-search-results button").first().click();
  await expect(runningHead(page)).toHaveText("第三章 晴日");
  await page.getByRole("button", { name: "书签", exact: true }).click();
  await page.locator(".reader-saved-item > button").first().click();
  await expect(runningHead(page)).toHaveText("第二章 灯塔");
  await expect(
    page.getByRole("button", { name: "移除当前书签" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "目录", exact: true }).click();
  await page
    .getByRole("navigation", { name: "阅读目录" })
    .getByRole("button", { name: "第三章 晴日" })
    .click();
  await expect(runningHead(page)).toHaveText("第三章 晴日");
  await expect
    .poll(async () => (await readingState(page))?.location?.quote)
    .toContain("晴日来了");
  await page.reload();
  await bookShown(page);
  await expect(runningHead(page)).toHaveText("第三章 晴日");
  await page.getByRole("button", { name: "专注阅读", exact: true }).click();
  await expect(page.locator(".reader-topbar")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(page.locator(".reader-topbar")).toBeVisible();
  await page.getByRole("button", { name: "返回书架" }).click();
  const filters = page.getByRole("navigation", { name: "书架筛选" });
  await filters.getByRole("button", { name: /^正在阅读/ }).click();
  await expect(page.locator(".shelf-book")).toHaveCount(1);
});

test("scrolled mode keeps reading across chapters and restores the place", async ({
  page,
}) => {
  await importBook(page, "潮汐来信.txt", longText);
  await page.getByRole("button", { name: "阅读设置", exact: true }).click();
  await page.getByRole("tab", { name: "布局" }).click();
  await page.getByRole("button", { name: "滚动", exact: true }).click();
  await page.getByRole("button", { name: "关闭", exact: true }).click();
  await expect(page.locator(".reader-main")).toHaveClass(/reader-mode-scroll/);
  for (let i = 0; i < 12; i++) await page.keyboard.press("PageDown");
  await expect
    .poll(async () => (await readingState(page)).progress)
    .toBeGreaterThan(0.05);
  const before = (await readingState(page)).location;
  await page.reload();
  await bookShown(page);
  await expect
    .poll(async () =>
      Math.abs((await readingState(page)).progress - before.fraction),
    )
    .toBeLessThan(0.05);
});

test("selected text becomes a highlight with a note that survives reload, edits, export and deletion", async ({
  page,
}, info) => {
  await importBook(page, "潮汐来信.txt", novelText);
  const frame = await frameWith(page, "林遥在旧码头捡到了一只铁盒");
  await selectText(frame, "林遥在旧码头捡到了一只铁盒");
  const toolbar = page.getByRole("toolbar", { name: "选中文字操作" });
  await expect(toolbar).toBeVisible();
  await toolbar.getByRole("button", { name: "绿色高亮" }).click();
  await toolbar.getByRole("button", { name: "下划线" }).click();
  await toolbar.getByRole("button", { name: "笔记", exact: true }).click();
  await page.getByLabel("笔记内容").fill("这个细节之后再读。");
  await page.getByRole("button", { name: "保存笔记", exact: true }).click();
  await expect
    .poll(async () => (await readingState(page)).annotations)
    .toEqual([
      expect.objectContaining({
        quote: "林遥在旧码头捡到了一只铁盒",
        note: "这个细节之后再读。",
        color: "green",
        style: "underline",
        label: "第一章 潮声",
      }),
    ]);
  const drawn = () =>
    page.evaluate(() => {
      const paginator = document
        .querySelector("foliate-view")!
        .shadowRoot!.querySelector("foliate-paginator")!;
      return [...paginator.shadowRoot!.querySelectorAll("svg g")].filter(
        (g) => g.getAttribute("fill") === "#4ade80",
      ).length;
    });
  await expect.poll(drawn).toBe(1);
  await page.getByRole("button", { name: "笔记", exact: true }).click();
  await expect(page.locator(".reader-note")).toContainText(
    "这个细节之后再读。",
  );
  await page.screenshot({ path: info.outputPath("reader-notes.png") });
  await page.reload();
  await bookShown(page);
  await expect.poll(drawn).toBe(1);
  await page.getByRole("button", { name: "笔记", exact: true }).click();
  await page.getByRole("button", { name: "编辑笔记", exact: true }).click();
  await page.getByLabel("笔记内容").fill("");
  await page.getByRole("button", { name: "保存笔记", exact: true }).click();
  await expect(page.getByRole("status")).toHaveText("笔记已清除");
  await page.getByRole("button", { name: "编辑笔记", exact: true }).click();
  await page.getByLabel("笔记内容").fill("更新后的阅读笔记。");
  await page.getByRole("button", { name: "保存笔记", exact: true }).click();
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "导出阅读笔记", exact: true }).click();
  const path = info.outputPath("notes.md");
  await (await downloadPromise).saveAs(path);
  expect(await readFile(path, "utf8")).toContain("更新后的阅读笔记。");
  await page
    .getByRole("button", { name: "删除高亮或笔记", exact: true })
    .click();
  await expect.poll(drawn).toBe(0);
  await expect
    .poll(async () => (await readingState(page)).annotations)
    .toEqual([]);
});

test("a highlight made on the published EPUB is found again after Bookloom styles the book", async ({
  page,
}) => {
  await importBook(page, "海港纪事.epub", await styledEpub());
  const frame = await frameWith(page, "港口的灯一盏盏亮起来");
  await selectText(frame, "港口的灯一盏盏亮起来");
  await page
    .getByRole("toolbar", { name: "选中文字操作" })
    .getByRole("button", { name: "高亮", exact: true })
    .click();
  await expect
    .poll(async () => (await readingState(page)).annotations[0]?.edition)
    .toBe("source");
  // Choosing another template makes the reader show the book Bookloom makes.
  await page.getByRole("button", { name: "创作" }).click();
  await page.getByLabel("更多操作").click();
  await page.getByRole("button", { name: "编辑", exact: true }).click();
  await page
    .getByRole("group", { name: "阅读模板" })
    .getByRole("button", { name: /清晰阅读/ })
    .click();
  await page.getByRole("button", { name: "开始阅读", exact: true }).click();
  await bookShown(page);
  await expect
    .poll(async () => (await readingState(page)).annotations[0])
    .toMatchObject({ edition: "made", quote: "港口的灯一盏盏亮起来" });
  expect((await readingState(page)).annotations[0].cfi).toMatch(/ir-c-/);
});

test("an edit immediately followed by switching books appears in the reader", async ({
  page,
}) => {
  await importBook(page, "第一本.txt", novelText);
  await page.getByRole("button", { name: "返回书架" }).click();
  await importBook(page, "第二本.txt", novelText, false);
  await page.getByRole("button", { name: "创作" }).click();
  await page.getByLabel("更多操作").click();
  await page.getByRole("button", { name: "编辑", exact: true }).click();
  await page.getByRole("button", { name: "正文编辑", exact: true }).click();
  await page
    .getByRole("textbox", { name: "第 1 段", exact: true })
    .fill("立即切换也必须保留的正文。");
  await page.getByRole("button", { name: "书架", exact: true }).click();
  await page
    .getByRole("button", { name: "阅读《第一本》", exact: true })
    .click();
  await page.getByRole("button", { name: "返回书架" }).click();
  await page
    .getByRole("button", { name: "阅读《第二本》", exact: true })
    .click();
  await frameWith(page, "立即切换也必须保留的正文。");
});

test("removing the active book does not bring it back on reload", async ({
  page,
}) => {
  await importBook(page, "海港纪事.epub", await styledEpub());
  await page.getByRole("button", { name: "返回书架" }).click();
  await expect(page.locator(".shelf-book")).toHaveCount(1);
  await page
    .getByRole("button", { name: "移除《海港纪事》", exact: true })
    .click();
  await page.getByRole("button", { name: "移除书籍", exact: true }).click();
  await expect(page.locator(".shelf-book")).toHaveCount(0);
  await page.reload();
  await expect(page.getByText("书架为空")).toBeVisible();
});

test("a narrow window reads one page at a time without horizontal overflow", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await importBook(page, "潮汐来信.txt", longText);
  await expect(runningHead(page)).toHaveText("第一章 潮声");
  await page.getByRole("button", { name: "展开阅读侧栏" }).click();
  await page
    .getByRole("navigation", { name: "阅读目录" })
    .getByRole("button", { name: "第二章 灯塔" })
    .click();
  await expect(
    page.getByRole("complementary", { name: "阅读侧栏" }),
  ).toBeHidden();
  await expect(runningHead(page)).toHaveText("第二章 灯塔");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({ path: info.outputPath("reader-mobile.png") });
});

test("paging back from a chapter reached through the contents shows the chapter before it", async ({
  page,
}) => {
  await importBook(page, "潮汐来信.txt", longText);
  await expect(runningHead(page)).toHaveText("第一章 潮声");
  await page
    .getByRole("navigation", { name: "阅读目录" })
    .getByRole("button", { name: "第三章 晴日" })
    .click();
  await expect(runningHead(page)).toHaveText("第三章 晴日");
  await page.waitForTimeout(400);
  await page.getByRole("button", { name: "向前翻页", exact: true }).click();
  await expect(runningHead(page)).toHaveText("第二章 灯塔");
  await expect(page.locator(".reader-footer-info")).toHaveText("本章最后一页");
});
