import { expect, test, type Page } from "@playwright/test";
import { novelText } from "../fixtures/novel";
import { importNovel } from "../../src/core/import";
import JSZip from "jszip";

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
].join("\n");
async function start(page: Page, text = longText, name = "潮汐来信.txt") {
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "导入小说", exact: true }).first(),
  ).toBeEnabled();
  await upload(page, text, name);
}
async function upload(page: Page, text: string, name: string) {
  await page
    .getByLabel("选择小说文件", { exact: true })
    .setInputFiles({ name, mimeType: "text/plain", buffer: Buffer.from(text) });
  await expect(page.locator(".reader-document h2")).toBeVisible();
}
async function readingState(page: Page) {
  return page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) =>
      k.startsWith("bookloom-reading:"),
    );
    return key ? JSON.parse(localStorage.getItem(key)!) : undefined;
  });
}

test("shelf retains multiple books, filters, searches, and resumes a bookmarked chapter after switching books", async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await start(page);
  await expect(
    page.locator(".reader-document [data-reader-block]"),
  ).toHaveCount(55);
  await page.getByRole("button", { name: "下一章", exact: true }).click();
  await expect(page.locator(".reader-document h2")).toHaveText("第二章 灯塔");
  await page.getByRole("button", { name: "添加书签", exact: true }).click();
  await page.getByRole("button", { name: "返回书架", exact: true }).click();
  await expect(page.locator(".shelf-book")).toHaveCount(1);
  await upload(page, novelText, "海边旧事.txt");
  await page.getByRole("button", { name: "返回书架", exact: true }).click();
  await expect(page.locator(".shelf-book")).toHaveCount(2);
  await page.getByLabel("搜索书架").fill("潮汐");
  await expect(page.locator(".shelf-book")).toHaveCount(1);
  await page.getByRole("button", { name: "视图选项" }).click();
  await page.getByRole("menuitemradio", { name: "列表视图" }).click();
  await expect(page.locator(".shelf-list")).toBeVisible();
  await page.getByLabel("搜索书架").fill("");
  await page.getByRole("button", { name: "视图选项" }).click();
  await page.getByRole("menuitemradio", { name: "封面视图" }).click();
  await page.screenshot({ path: info.outputPath("bookshelf.png") });
  await page
    .getByRole("button", { name: "阅读《潮汐来信》", exact: true })
    .click();
  await expect(page.locator(".reader-document h2")).toHaveText("第二章 灯塔");
  await expect(
    page.getByRole("button", { name: "移除当前书签" }),
  ).toBeVisible();
  await page.reload();
  await expect(page.locator(".reader-document h2")).toHaveText("第二章 灯塔");
  await page.getByRole("button", { name: "创作" }).click();
  await page.getByLabel("更多操作").click();
  await page.getByRole("button", { name: "编辑", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "正文编辑", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "开始阅读", exact: true }).click();
  await expect(page.locator(".reader-document h2")).toHaveText("第二章 灯塔");
  expect(errors).toEqual([]);
});

test("pagination, reflow, search, keyboard navigation, focus, and narrow layouts preserve usable reading positions", async ({
  page,
}, info) => {
  await start(page);
  await expect
    .poll(
      async () =>
        (await page.locator(".reader-position-label").textContent()) || "",
    )
    .toMatch(/1 \/ (?:[2-9]|[1-9]\d+) 页/);
  await page.getByRole("button", { name: "下一页", exact: true }).click();
  await expect(page.locator(".reader-position-label")).toContainText("2 /");
  await expect
    .poll(async () => (await readingState(page))?.location?.offset ?? -1)
    .toBeGreaterThanOrEqual(0);
  const old = (await readingState(page)).location;
  await page.getByRole("button", { name: "阅读设置", exact: true }).click();
  await page.getByRole("button", { name: "增大字号", exact: true }).click();
  await page.getByRole("tab", { name: "颜色" }).click();
  await page.getByRole("button", { name: "夜间", exact: true }).click();
  await page.getByRole("tab", { name: "布局" }).click();
  await page.getByRole("button", { name: "单页", exact: true }).click();
  await page.getByRole("button", { name: "关闭", exact: true }).click();
  await expect(page.locator(".reader-root")).toHaveClass(/reader-dark/);
  await expect
    .poll(async () => (await readingState(page)).location.blockId)
    .not.toBe("");
  const next = (await readingState(page)).location;
  expect(next.chapterId).toBe(old.chapterId);
  await page.screenshot({ path: info.outputPath("reader-dark.png") });
  await page.getByRole("button", { name: "搜索全书", exact: true }).click();
  await page.getByLabel("搜索正文").fill("晴日来了");
  await expect(page.locator(".reader-result-count")).toHaveText("1 处匹配");
  await page.locator(".reader-search-results > button").click();
  await expect(page.locator(".reader-document h2")).toHaveText("第三章 晴日");
  await page.getByLabel("搜索正文").fill("没有的词");
  await page.getByLabel("搜索正文").press("ArrowLeft");
  await expect(page.locator(".reader-document h2")).toHaveText("第三章 晴日");
  await page.getByRole("button", { name: "阅读设置", exact: true }).click();
  await page.getByRole("tab", { name: "颜色" }).click();
  await page.getByRole("button", { name: "明亮", exact: true }).click();
  await page.getByRole("tab", { name: "布局" }).click();
  await page.getByRole("button", { name: "滚动", exact: true }).click();
  await page.getByRole("button", { name: "关闭", exact: true }).click();
  await page.getByRole("button", { name: "目录", exact: true }).click();
  await page
    .getByRole("navigation", { name: "阅读目录" })
    .getByRole("button", { name: "第一章 潮声" })
    .click();
  await page.locator(".reader-viewport").evaluate((e) => {
    e.scrollTop = 1500;
  });
  await expect
    .poll(async () => (await readingState(page)).location.fraction)
    .toBeGreaterThan(0.15);
  const beforeReload = (await readingState(page)).location;
  await page.reload();
  await expect(page.locator(".reader-document h2")).toBeVisible();
  await expect
    .poll(() => page.locator(".reader-viewport").evaluate((e) => e.scrollTop))
    .toBeGreaterThan(1300);
  await expect
    .poll(async () => (await readingState(page)).location.blockId)
    .toBe(beforeReload.blockId);
  await page.getByRole("button", { name: "专注阅读", exact: true }).click();
  await expect(page.locator(".reader-topbar")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(page.locator(".reader-topbar")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator(".reader-document")).toBeVisible();
  await page.getByRole("button", { name: "收起阅读侧栏" }).click();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({ path: info.outputPath("reader-mobile.png") });
  await page.getByRole("button", { name: "返回书架" }).click();
  const filters = page.getByRole("navigation", { name: "书架筛选" });
  await filters.getByRole("button", { name: /^正在阅读/ }).click();
  await expect(
    filters.getByRole("button", { name: /^正在阅读/ }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".shelf-book")).toHaveCount(1);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("text selection saves highlights and editable notes, exports them, and deletes them after recovery", async ({
  page,
}, info) => {
  await start(page, novelText);
  const paragraph = page
    .locator(".reader-document [data-reader-block]")
    .first();
  await paragraph.evaluate((element) => {
    const node = element.querySelector("span")!.firstChild!;
    const range = document.createRange();
    range.setStart(node, 2);
    range.setEnd(node, 15);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    element.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  });
  const toolbar = page.getByRole("toolbar", { name: "选中文字操作" });
  await expect(toolbar).toBeVisible();
  await toolbar.getByRole("button", { name: "笔记", exact: true }).click();
  await page.getByLabel("笔记内容").fill("这个细节之后再读。");
  await page.getByRole("button", { name: "保存笔记", exact: true }).click();
  await expect(page.locator(".reader-highlight")).toHaveCount(1);
  await page.getByRole("button", { name: "笔记", exact: true }).click();
  await expect(page.locator(".reader-note")).toContainText(
    "这个细节之后再读。",
  );
  await page.screenshot({ path: info.outputPath("reader-notes.png") });
  await page.reload();
  await expect(page.locator(".reader-highlight")).toHaveCount(1);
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
  const download = await downloadPromise;
  const path = info.outputPath("notes.md");
  await download.saveAs(path);
  const { readFile } = await import("node:fs/promises");
  expect(await readFile(path, "utf8")).toContain("更新后的阅读笔记。");
  await page
    .getByRole("button", { name: "删除高亮或笔记", exact: true })
    .click();
  await expect(page.locator(".reader-highlight")).toHaveCount(0);
});

test("EPUB books open in the reader and removing the active book does not resurrect it on reload", async ({
  page,
}) => {
  const workspace = await importNovel(
    "EPUB样本.txt",
    new TextEncoder().encode(novelText),
  );
  const zip = new JSZip();
  zip.file("mimetype", "application/epub+zip");
  zip.file(
    "META-INF/container.xml",
    '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
  );
  zip.file(
    "content.opf",
    '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">reader-fixture</dc:identifier><dc:title>EPUB样本</dc:title><dc:language>zh-CN</dc:language></metadata><manifest><item id="chapter" href="chapter.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="chapter"/></spine></package>',
  );
  zip.file(
    "chapter.xhtml",
    `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>第一章 潮声</title></head><body><h1>第一章 潮声</h1>${workspace.project.chapters[0].blocks.map((b) => `<p>${b.text}</p>`).join("")}</body></html>`,
  );
  const bytes = await zip.generateAsync({ type: "uint8array" });
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "导入小说", exact: true }).first(),
  ).toBeEnabled();
  await page.getByLabel("选择小说文件", { exact: true }).setInputFiles({
    name: "EPUB样本.epub",
    mimeType: "application/epub+zip",
    buffer: Buffer.from(bytes),
  });
  await expect(page.locator(".reader-document h2")).toHaveText("第一章 潮声");
  await page.getByRole("button", { name: "返回书架" }).click();
  await expect(page.locator(".shelf-book")).toHaveCount(1);
  await page
    .getByRole("button", { name: "移除《EPUB样本》", exact: true })
    .click();
  await page.getByRole("button", { name: "移除书籍", exact: true }).click();
  await expect(page.locator(".shelf-book")).toHaveCount(0);
  await page.reload();
  await expect(page.getByText("书架为空")).toBeVisible();
  await expect(page.locator(".shelf-book")).toHaveCount(0);
});

test("separate pages of one long paragraph keep separate bookmarks and restore the selected page", async ({
  page,
}) => {
  await start(
    page,
    `第一章 长段落\n${"海风越过旧码头，带来潮水和湿木头的气味。林遥把那封信折好，放回铁盒里。".repeat(160)}`,
  );
  await page.getByRole("button", { name: "添加书签", exact: true }).click();
  await page.getByRole("button", { name: "下一页", exact: true }).click();
  await expect(page.locator(".reader-position-label")).toContainText("2 /");
  await page.getByRole("button", { name: "添加书签", exact: true }).click();
  await page.getByRole("button", { name: "书签", exact: true }).click();
  await expect(page.locator(".reader-saved-item")).toHaveCount(2);
  await page.getByRole("button", { name: "下一页", exact: true }).click();
  await page.locator(".reader-saved-item > button:first-child").nth(1).click();
  await expect(page.locator(".reader-position-label")).toContainText("2 /");
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".reader-position-label")).toContainText("3 /");
});

test("an edit immediately followed by switching books remains in the shelf snapshot", async ({
  page,
}) => {
  await start(page, novelText, "第一本.txt");
  await page.getByRole("button", { name: "返回书架" }).click();
  await upload(page, novelText, "第二本.txt");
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
  await expect(page.locator(".reader-document")).toContainText(
    "立即切换也必须保留的正文。",
  );
});

test("a same-chapter jump on a narrow screen stays at the target after the sidebar closes", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await start(page);
  await page.getByRole("button", { name: "搜索全书", exact: true }).click();
  await page.getByLabel("搜索正文").fill("岸边第40盏灯");
  await page.locator(".reader-search-results > button").click();
  await expect(
    page.getByRole("complementary", { name: "阅读侧栏" }),
  ).toBeHidden();
  const target = page
    .locator(".reader-document [data-reader-block]")
    .filter({ hasText: "岸边第40盏灯" });
  await expect(target).toBeInViewport();
  await expect(page.locator(".reader-position-label")).not.toContainText(
    /^1 \//,
  );
});

test("two-page mode reaches and restores the last spread of a chapter with an odd column count", async ({
  page,
}) => {
  await start(page);
  const columns = () =>
    page.locator(".reader-viewport").evaluate((viewport) => {
      const article = viewport.querySelector<HTMLElement>(".reader-document")!;
      const width = viewport.getBoundingClientRect().width;
      const count = Number(getComputedStyle(article).columnCount) || 1;
      const column = (width - 64 * (count - 1)) / count;
      return {
        count,
        columns: Math.round((article.scrollWidth + 64) / (column + 64)),
      };
    });
  // Adjust the type size until the chapter ends on the left column of a spread.
  for (let i = 0; i < 8 && (await columns()).columns % 2 === 0; i++) {
    await page.getByRole("button", { name: "阅读设置", exact: true }).click();
    await page.getByRole("button", { name: "增大字号", exact: true }).click();
    await page.getByRole("button", { name: "关闭", exact: true }).click();
  }
  expect(await columns()).toMatchObject({ count: 2 });
  expect((await columns()).columns % 2).toBe(1);
  await page.getByRole("button", { name: "下一章", exact: true }).click();
  await expect(page.locator(".reader-document h2")).toHaveText("第二章 灯塔");
  await page.getByRole("button", { name: "向前翻页", exact: true }).click();
  await expect(page.locator(".reader-document h2")).toHaveText("第一章 潮声");
  const lastPage = /^(\d+) \/ \1 页$/;
  await expect(page.locator(".reader-position-label")).toHaveText(lastPage);
  const alignment = () =>
    page.locator(".reader-viewport").evaluate((viewport) => {
      const stride = viewport.getBoundingClientRect().width + 64;
      const page = Math.round(viewport.scrollLeft / stride);
      return Math.abs(viewport.scrollLeft - page * stride);
    });
  expect(await alignment()).toBeLessThan(1);
  const label = await page.locator(".reader-position-label").textContent();
  await page.reload();
  await expect(page.locator(".reader-document h2")).toHaveText("第一章 潮声");
  await expect(page.locator(".reader-position-label")).toHaveText(label!);
});

test("pages stay aligned when the reading area has a fractional width", async ({
  page,
}) => {
  await start(page);
  const before = await page.locator(".reader-position-label").textContent();
  await page
    .locator(".reader-canvas")
    .evaluate((canvas) => (canvas.style.maxWidth = "1000.6px"));
  await expect(page.locator(".reader-position-label")).not.toHaveText(before!);
  const metrics = () =>
    page.locator(".reader-viewport").evaluate((viewport) => {
      const stride = viewport.getBoundingClientRect().width + 64;
      const page = Math.round(viewport.scrollLeft / stride);
      return { page, drift: Math.abs(viewport.scrollLeft - page * stride) };
    });
  await expect.poll(async () => (await metrics()).page).toBe(0);
  for (let i = 1; i <= 6; i++) {
    await page.keyboard.press(i % 2 ? "Shift+ArrowRight" : "ArrowRight");
    await expect.poll(async () => (await metrics()).page).toBe(i);
    expect((await metrics()).drift).toBeLessThan(1);
  }
});
