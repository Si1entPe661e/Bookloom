import { test, expect, type Page } from "@playwright/test";
import JSZip from "jszip";
import { demoText } from "../../src/demo";

async function importDemo(page: Page) {
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "导入小说", exact: true }),
  ).toBeEnabled();
  await page.getByLabel("选择小说文件").setInputFiles({
    name: "示例小说.txt",
    mimeType: "text/plain",
    buffer: Buffer.from(demoText),
  });
  await expect(
    page.getByRole("heading", { name: "第一章 潮声", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("草稿已保存", { exact: true })).toBeVisible();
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

test("a generated sample opens the chapter in the actual EPUB renderer", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await importDemo(page);
  await page
    .getByRole("main")
    .getByRole("button", { name: "制作样章", exact: true })
    .click();
  await expect(page.locator(".epub-viewer iframe")).toBeVisible();
  await expect(
    page
      .frameLocator(".epub-viewer iframe")
      .getByRole("heading", { name: "第一章 潮声", exact: true }),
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
  await dialog
    .getByRole("checkbox", { name: "已检查以上提示，继续导出" })
    .check();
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
    .getByRole("button", { name: "继续打开" })
    .click();
  await page.getByLabel("选择项目文件").setInputFiles(projectPath);
  await page.getByRole("button", { name: "记录", exact: true }).click();
  await expect(page.locator(".activity-list").first()).toContainText("节选");
});

test("the book thumbnail stays readable and the narrow workspace does not overflow", async ({
  page,
}) => {
  await importDemo(page);
  expect(
    await page
      .locator(".book-page p.paragraph")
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
  await expect(
    page.getByRole("heading", { name: "第一章 潮声", exact: true }),
  ).toBeVisible();
});
