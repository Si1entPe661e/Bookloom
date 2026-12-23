import { expect, type Download, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import JSZip from "jszip";
import type { Project, TemplateId } from "../../../src/core/model";
import { templates } from "../../../src/core/templates";
import { previewFrames, previewPage } from "../reader-helpers";
import { appReady } from "./reader";
import { downloadedEpub, savedDraft } from "./state";
import { choose, openInspector, openMenu, showMode } from "./window";

// Working on a book: its text, style, pictures, details, export and project
// files. Every name the workflow tests rely on is looked up here.

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

export async function chooseNovelFile(
  page: Page,
  name: string,
  text: string,
  input: "novel" | "newer" = "novel",
) {
  await page
    .getByLabel(input === "newer" ? "选择新版小说" : "选择小说文件", {
      exact: true,
    })
    .setInputFiles({
      name,
      mimeType: "text/plain",
      buffer: Buffer.from(text),
    });
}

// Imports a TXT novel and waits until its draft is saved and its pages show the
// first chapter. Returns the saved project.
export async function importNovel(page: Page, name: string, text: string) {
  await page.goto("/");
  await appReady(page);
  await chooseNovelFile(page, name, text);
  const project = await savedDraft(page, (p) => p.source.name === name);
  await previewPage(page, project.chapters[0].title);
  return project;
}

const paragraph = (page: Page, index: number) =>
  page.getByRole("textbox", { name: `第 ${index + 1} 段`, exact: true });
// Types into a paragraph of the open chapter without leaving the field.
export async function typeParagraph(page: Page, index: number, text: string) {
  await showMode(page, "text");
  await paragraph(page, index).fill(text);
}
// Edits a paragraph and leaves the field, which records the edit.
export async function editParagraph(page: Page, index: number, text: string) {
  await typeParagraph(page, index, text);
  await paragraph(page, index).blur();
}
export async function paragraphShown(page: Page, index: number) {
  await showMode(page, "text");
  return paragraph(page, index).inputValue();
}

export const moveChapter = (page: Page, direction: "up" | "down") =>
  button(page, direction === "up" ? "上移" : "下移").click();
export const selectChapter = (page: Page, title: string) =>
  page
    .getByRole("navigation", { name: "书籍章节" })
    .getByRole("button")
    .filter({ hasText: title })
    .click();
// Chapter titles in the chapter list, in order.
export const listedChapters = (page: Page) =>
  page
    .getByRole("navigation", { name: "书籍章节" })
    .getByRole("button")
    .locator("span:first-child")
    .allTextContents();

// Reading has no undo; the other modes do.
export async function undo(page: Page) {
  if (!(await button(page, "撤销上一步").isVisible()))
    await showMode(page, "text");
  await button(page, "撤销上一步").click();
}

export async function chooseTemplate(page: Page, id: TemplateId) {
  await openInspector(page, "style");
  await page
    .getByRole("group", { name: "阅读模板" })
    .getByRole("button", {
      name: templates.find((t) => t.id === id)!.name,
      exact: true,
    })
    .click();
}

// Opens the book's details, does something there and closes them again.
async function inBookInfo<T>(page: Page, action: () => Promise<T>) {
  await openMenu(page, "书籍信息");
  const result = await action();
  const dialog = page.getByRole("dialog", { name: "书籍信息" });
  await dialog.getByRole("button", { name: "关闭", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  return result;
}
async function fillDetail(page: Page, label: string, value: string) {
  await inBookInfo(page, async () => {
    const field = page.getByRole("textbox", { name: label, exact: true });
    await field.fill(value);
    await field.blur();
  });
}
export const setBookTitle = (page: Page, title: string) =>
  fillDetail(page, "书名", title);
export const setAuthor = (page: Page, author: string) =>
  fillDetail(page, "作者", author);

// Exports through the export dialog, the whole book or chapters
// `from`..`to` (indexes), accepting any export notices. Returns the EPUB.
export async function exportEpub(
  page: Page,
  range?: { from?: number; to: number },
) {
  await openMenu(page, "导出 EPUB…");
  const dialog = page.getByRole("dialog", { name: "导出 EPUB" });
  if (range) {
    await choose(page, "导出范围", "指定章节");
    await dialog
      .getByRole("combobox", { name: "起始章节" })
      .selectOption(String(range.from ?? 0));
    await dialog
      .getByRole("combobox", { name: "结束章节" })
      .selectOption(String(range.to));
  }
  const notices = dialog.getByRole("checkbox");
  if (await notices.count()) await notices.check();
  const download = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "导出 EPUB", exact: true }).click();
  return downloadedEpub(await download);
}

async function zipOf(download: Download, path: string) {
  await download.saveAs(path);
  return JSZip.loadAsync(await readFile(path));
}
// Saves the project file; returns its path, archive and manifest.
export async function saveProject(page: Page, path: string) {
  const download = page.waitForEvent("download");
  await openMenu(page, "保存项目…");
  const zip = await zipOf(await download, path);
  const project = JSON.parse(
    await zip.file("project.json")!.async("string"),
  ) as Project;
  return { path, zip, project };
}
export async function openProject(page: Page, path: string) {
  await page.getByLabel("选择项目文件", { exact: true }).setInputFiles(path);
}

// Exports one archived source version from the book's details.
export async function exportSourceVersion(page: Page, name: string) {
  const download = page.waitForEvent("download");
  await inBookInfo(page, () => button(page, `导出来源版本 ${name}`).click());
  return readFile((await (await download).path())!, "utf8");
}

export type StyleChoice = {
  paper?: string;
  headingAlign?: "center" | "start";
  ornament?: string;
};
// Changes parts of the book's style beside its pages.
export async function adjustStyle(page: Page, change: StyleChoice) {
  await openInspector(page, "style");
  if (change.paper) await page.getByLabel("纸张颜色").fill(change.paper);
  if (change.headingAlign)
    await choose(
      page,
      "章名对齐",
      change.headingAlign === "center" ? "居中" : "靠左",
    );
  if (change.ornament)
    await page
      .getByRole("group", { name: "章首装饰" })
      .getByRole("button", { name: change.ornament, exact: true })
      .click();
}
// Saves the current style as a style file, under the suggested name when none
// is given; returns its archive.
export async function saveStyle(page: Page, path: string, name?: string) {
  await openInspector(page, "style");
  await button(page, "保存…").click();
  const dialog = page.getByRole("dialog", { name: "保存风格包" });
  if (name) await dialog.getByLabel("风格包名称").fill(name);
  const download = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  return zipOf(await download, path);
}
// Opens a style file and uses it.
export async function applyStyleFile(page: Page, path: string) {
  await openInspector(page, "style");
  await page.getByLabel("选择风格包文件").setInputFiles(path);
  await page
    .getByRole("dialog", { name: "导入风格包" })
    .getByRole("button", { name: "使用这个风格", exact: true })
    .click();
}
// The computed alignment of chapter headings in the loaded pages.
export async function previewHeadingAlign(page: Page) {
  const values: string[] = [];
  for (const frame of await previewFrames(page).all())
    values.push(
      ...(await frame
        .contentFrame()
        .getByRole("heading")
        .evaluateAll((nodes) =>
          nodes.slice(0, 1).map((node) => getComputedStyle(node).textAlign),
        )
        .catch(() => [])),
    );
  return values;
}

// Imports an image as an illustration after the chosen paragraph.
export async function importIllustration(
  page: Page,
  name: string,
  bytes: Uint8Array,
) {
  await openInspector(page, "files");
  await button(page, "导入插图").click();
  await page.getByLabel("选择图片文件").setInputFiles({
    name,
    mimeType: "image/png",
    buffer: Buffer.from(bytes),
  });
}
// Reviews an illustration: what story it may show, caption and description.
export async function describeIllustration(
  page: Page,
  ids: { asset: string; illustration: string },
  review: {
    knowledge: "no-spoilers" | "position";
    caption: string;
    alt: string;
  },
) {
  await openInspector(page, "files");
  await page
    .getByLabel(`图片剧情范围 ${ids.asset}`)
    .selectOption(review.knowledge);
  await page.getByLabel(`插图图注 ${ids.illustration}`).fill(review.caption);
  await page.getByLabel(`插图描述 ${ids.illustration}`).fill(review.alt);
}
// Confirms the chapter's only illustration for use.
export async function confirmIllustration(page: Page) {
  await openInspector(page, "files");
  await button(page, "确认使用图片").click();
}

// The loaded width of the page image with this description, 0 until it loads.
export async function previewImageWidth(page: Page, alt: string) {
  for (const frame of await previewFrames(page).all()) {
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
// Figure captions on the loaded pages.
export const previewCaptions = async (page: Page) => {
  const texts: string[] = [];
  for (const frame of await previewFrames(page).all())
    texts.push(
      ...(await frame
        .contentFrame()
        .locator("figure figcaption")
        .allTextContents()
        .catch(() => [])),
    );
  return texts;
};
