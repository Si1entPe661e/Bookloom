import { test, expect, type Page } from "@playwright/test";
import JSZip from "jszip";
import { novelText } from "../fixtures/novel";
import { png } from "../fixtures/image";
import { previewCount, previewPage, previewTexts } from "./reader-helpers";

async function importDemo(page: Page) {
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "导入小说", exact: true }),
  ).toBeEnabled();
  await page.getByLabel("选择小说文件").setInputFiles({
    name: "示例小说.txt",
    mimeType: "text/plain",
    buffer: Buffer.from(novelText),
  });
  await previewPage(page, "第一章 潮声");
  await expect(page.getByText("草稿已保存", { exact: true })).toBeVisible();
}

// A computed style of the first matching element in each preview page.
async function previewStyle(
  page: Page,
  selector: string,
  property: "textAlign",
) {
  const values: string[] = [];
  for (const frame of await page
    .locator(".book-preview foliate-view iframe")
    .all())
    values.push(
      ...(await frame
        .contentFrame()
        .locator(selector)
        .evaluateAll(
          (nodes, name) =>
            nodes
              .slice(0, 1)
              .map((node) => getComputedStyle(node)[name as typeof property]),
          property,
        )
        .catch(() => [])),
    );
  return values;
}

// The loaded width of an illustration in the preview, 0 until it loads.
async function previewImageWidth(page: Page, alt: string) {
  for (const frame of await page
    .locator(".book-preview foliate-view iframe")
    .all()) {
    const widths = await frame
      .contentFrame()
      .getByAltText(alt)
      .evaluateAll((images) =>
        images.map((image) => (image as HTMLImageElement).naturalWidth),
      )
      .catch(() => []);
    if (widths.length) return widths[0];
  }
  return 0;
}

test("an unblurred paragraph edit survives immediate chapter reordering and draft recovery", async ({
  page,
}) => {
  await importDemo(page);
  await page.getByRole("button", { name: "正文编辑", exact: true }).click();
  await page
    .getByRole("textbox", { name: "第 1 段", exact: true })
    .fill("编辑后保留的正文。");
  await page.getByRole("button", { name: "下移", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "第 1 段", exact: true }),
  ).toHaveValue("编辑后保留的正文。");
  await expect(page.locator(".chapter-item").nth(1)).toContainText(
    "第一章 潮声",
  );
  await expect(page.getByText("草稿已保存", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.locator(".chapter-item").nth(1)).toContainText(
    "第一章 潮声",
  );
  await page.getByRole("button", { name: /2 第一章 潮声/ }).click();
  await page.getByRole("button", { name: "正文编辑", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "第 1 段", exact: true }),
  ).toHaveValue("编辑后保留的正文。");
});

test("the reading preview opens the chapter in the reader's EPUB renderer", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await importDemo(page);
  await expect(
    (await previewPage(page, "第一章 潮声")).getByRole("heading", {
      name: "第一章 潮声",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "下一页", exact: true }),
  ).toBeEnabled();
  expect(errors).toEqual([]);
});

test("partial EPUB export excludes later fiction and project snapshots survive undo and reopening", async ({
  page,
}, testInfo) => {
  await importDemo(page);
  await page.getByRole("button", { name: /清晰阅读/ }).click();
  await page.getByRole("button", { name: "导出 EPUB", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("radio", { name: "指定章节" }).check();
  await dialog.getByRole("combobox", { name: "结束章节" }).selectOption("0");
  await dialog.getByRole("checkbox", { name: "已了解以上提示" }).check();
  const exportPromise = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "导出 EPUB", exact: true }).click();
  const epubDownload = await exportPromise;
  const epubPath = testInfo.outputPath("sample.epub");
  await epubDownload.saveAs(epubPath);
  const { readFile } = await import("node:fs/promises");
  const zip = await JSZip.loadAsync(await readFile(epubPath));
  const allText = (
    await Promise.all(
      Object.values(zip.files)
        .filter((file) => !file.dir)
        .map((file) => file.async("string")),
    )
  ).join("");
  expect(allText).toContain("旧码头");
  expect(allText).not.toContain("守塔人周叔");
  await page.getByRole("button", { name: "撤销上一步", exact: true }).click();
  const savePromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "保存项目", exact: true }).click();
  const projectDownload = await savePromise;
  const projectPath = testInfo.outputPath("project.bookloom");
  await projectDownload.saveAs(projectPath);
  const projectZip = await JSZip.loadAsync(await readFile(projectPath));
  const manifest = JSON.parse(
    await projectZip.file("project.json")!.async("string"),
  );
  expect(manifest.exports).toHaveLength(1);
  expect(manifest.exports[0].contentSnapshot).toHaveLength(1);
  expect(manifest.templateId).toBe("press");
  await page.getByRole("button", { name: "打开项目", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "不保存，直接打开" })
    .click();
  await page.getByLabel("选择项目文件").setInputFiles(projectPath);
  await page.getByRole("button", { name: "记录", exact: true }).click();
  await expect(page.locator(".activity-list").first()).toContainText("节选");
});

test("the book thumbnail stays readable and the narrow workspace does not overflow", async ({
  page,
}) => {
  await importDemo(page);
  // A paragraph that keeps its own leading spaces is not indented again.
  expect(
    await (
      await previewPage(page, "第一章 潮声")
    )
      .locator("p.source-indent")
      .first()
      .evaluate((element) => getComputedStyle(element).textIndent),
  ).toBe("0px");
  const colors = await page.locator(".mini-book").evaluate((element) => ({
    foreground: getComputedStyle(element.querySelector("span")!).color,
    background: getComputedStyle(element).backgroundColor,
  }));
  function luminance(color: string) {
    const rgb = color
      .match(/\d+/g)!
      .slice(0, 3)
      .map((value) => Number(value) / 255)
      .map((value) =>
        value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
      );
    return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
  }
  const light = Math.max(
    luminance(colors.foreground),
    luminance(colors.background),
  );
  const dark = Math.min(
    luminance(colors.foreground),
    luminance(colors.background),
  );
  expect((light + 0.05) / (dark + 0.05)).toBeGreaterThanOrEqual(4.5);
  await page.setViewportSize({ width: 1200, height: 920 });
  const tabLabelLines = await page
    .locator(".inspector-tabs button")
    .evaluateAll((buttons) =>
      buttons.flatMap((button) =>
        Array.from(button.childNodes)
          .filter(
            (node) =>
              node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
          )
          .map((node) => {
            const range = document.createRange();
            range.selectNodeContents(node);
            return range.getClientRects().length;
          }),
      ),
    );
  expect(tabLabelLines).toEqual([1, 1, 1, 1]);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await expect(
    page.getByRole("button", { name: "导出 EPUB", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "关闭设置", exact: true }).click();
  await previewPage(page, "第一章 潮声");
});

test("a shared style previews, applies, survives recovery and returns to a built-in template", async ({
  page,
}, testInfo) => {
  await importDemo(page);
  await page.getByRole("button", { name: "书籍", exact: true }).click();
  await page
    .getByRole("textbox", { name: "书名", exact: true })
    .fill("海岸与灯塔".repeat(30));
  await page.getByRole("button", { name: "排版", exact: true }).click();
  await page.getByRole("button", { name: "调整书页", exact: true }).click();
  let dialog = page.getByRole("dialog");
  expect(
    (await dialog.getByLabel("风格包名称").inputValue()).length,
  ).toBeLessThanOrEqual(100);
  await dialog.getByLabel("风格包名称").fill("海岸书页");
  await dialog.getByLabel("风格包纸色颜色").fill("#eaf2f6");
  await dialog.getByLabel("风格包章名对齐").selectOption("start");
  await dialog.getByLabel("风格包章首装饰").fill("·");
  await dialog.getByRole("button", { name: "套用风格", exact: true }).click();
  await expect(page.locator(".current-style")).toContainText("海岸书页");
  // The reader keeps its own page colour, so the heading shows the style.
  await expect
    .poll(() => previewStyle(page, "h1", "textAlign"))
    .toContain("start");
  await page.getByRole("button", { name: "保存风格包", exact: true }).click();
  dialog = page.getByRole("dialog");
  const downloadPromise = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "保存风格包", exact: true }).click();
  const path = testInfo.outputPath("coast.bookloom-style");
  await (await downloadPromise).saveAs(path);
  const { readFile } = await import("node:fs/promises");
  const zip = await JSZip.loadAsync(await readFile(path));
  expect(Object.keys(zip.files)).toEqual(["style.json"]);
  expect(await zip.file("style.json")!.async("string")).not.toContain(
    "林舟沿着旧码头",
  );
  await page.getByRole("button", { name: /经典书页/ }).click();
  await expect(page.locator(".current-style")).toHaveCount(0);
  await page.getByLabel("选择风格包文件").setInputFiles(path);
  await expect(
    page.getByRole("dialog").getByRole("heading", { name: "预览风格包" }),
  ).toBeVisible();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "套用风格" })
    .click();
  await expect(page.getByText("草稿已保存", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.locator(".current-style")).toContainText("海岸书页");
  await page.getByRole("button", { name: /清晰阅读/ }).click();
  await expect
    .poll(() => previewStyle(page, "h1", "textAlign"))
    .not.toContain("start");
});

test("reviewed illustrations render in EPUB, persist with projects and require review after a source edit", async ({
  page,
}, testInfo) => {
  await importDemo(page);
  await page.getByRole("button", { name: "插图", exact: true }).click();
  await page.getByRole("button", { name: "导入插图", exact: true }).click();
  await page.getByLabel("选择图片文件").setInputFiles({
    name: "海岸.png",
    mimeType: "image/png",
    buffer: Buffer.from(png),
  });
  const entry = page.locator(".media-entry").first();
  await expect(entry.locator("img")).toBeVisible();
  await entry.getByLabel(/^图片剧情范围/).selectOption("no-spoilers");
  await entry.getByLabel(/^插图图注/).fill("灯塔与海岸");
  await entry.getByLabel(/^插图描述/).fill("海岸插图");
  await entry.getByRole("button", { name: "确认使用图片" }).click();
  // The reviewed illustration appears in the EPUB page with its caption.
  await expect
    .poll(() => previewTexts(page, "figure figcaption"))
    .toEqual(["灯塔与海岸"]);
  await expect.poll(() => previewImageWidth(page, "海岸插图")).toBe(1);
  await page.getByRole("button", { name: "正文编辑", exact: true }).click();
  await page
    .getByRole("textbox", { name: "第 1 段", exact: true })
    .fill("改写后的海岸段落。");
  await page.getByRole("button", { name: "阅读预览", exact: true }).click();
  await expect(entry.locator(".media-entry-heading")).toContainText("待审阅");
  await expect.poll(() => previewCount(page, "figure")).toBe(0);
  await entry.getByRole("button", { name: "确认使用图片" }).click();
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "保存项目", exact: true }).click();
  const path = testInfo.outputPath("images.bookloom");
  await (await downloadPromise).saveAs(path);
  const { readFile } = await import("node:fs/promises");
  const zip = await JSZip.loadAsync(await readFile(path));
  const manifest = JSON.parse(await zip.file("project.json")!.async("string"));
  expect(manifest.assets).toHaveLength(1);
  expect(
    await zip.file(`assets/${manifest.assets[0].id}`)!.async("uint8array"),
  ).toEqual(png);
  await expect(page.getByText("草稿已保存", { exact: true })).toBeVisible();
  await page.reload();
  await expect
    .poll(() => previewTexts(page, "figure figcaption"))
    .toEqual(["灯塔与海岸"]);
  await expect.poll(() => previewImageWidth(page, "海岸插图")).toBe(1);
});

// Existing workflow checks explicitly exercise the production workspace.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("bookloom-surface", "studio");
    localStorage.setItem("bookloom-creation-editor", "true");
  });
});
