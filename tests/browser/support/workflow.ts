import { expect, type Download, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import JSZip from "jszip";
import type { Project, TemplateId } from "../../../src/core/model";
import { templates } from "../../../src/core/templates";
import { previewFrames, previewPage } from "../reader-helpers";
import { downloadedEpub, savedDraft } from "./state";

// The editor (制作) workspace: chapters, paragraphs, settings panel, export
// and project files. Every name the workflow tests rely on is looked up here.

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

// Makes the editor open instead of the reader.
export const useEditor = (page: Page) =>
  page.addInitScript(() => {
    localStorage.setItem("bookloom-surface", "studio");
    localStorage.setItem("bookloom-creation-editor", "true");
  });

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

// Imports a TXT novel into the editor and waits until its draft is saved and
// the preview shows the first chapter. Returns the saved project.
export async function importNovel(page: Page, name: string, text: string) {
  await page.goto("/");
  await expect(button(page, "导入小说")).toBeEnabled();
  await chooseNovelFile(page, name, text);
  const project = await savedDraft(page, (p) => p.source.name === name);
  await previewPage(page, project.chapters[0].title);
  return project;
}

type View = "reading" | "editing" | "original" | "analysis";
const viewNames: Record<View, string> = {
  reading: "阅读预览",
  editing: "正文编辑",
  original: "原文对照",
  analysis: "小说设定",
};
export async function showView(page: Page, view: View) {
  const tab = button(page, viewNames[view]);
  if ((await tab.getAttribute("aria-pressed")) !== "true") await tab.click();
}

const paragraph = (page: Page, index: number) =>
  page.getByRole("textbox", { name: `第 ${index + 1} 段`, exact: true });
// Types into a paragraph of the open chapter without leaving the field.
export async function typeParagraph(page: Page, index: number, text: string) {
  await showView(page, "editing");
  await paragraph(page, index).fill(text);
}
// Edits a paragraph and leaves the field, which records the edit.
export async function editParagraph(page: Page, index: number, text: string) {
  await typeParagraph(page, index, text);
  await paragraph(page, index).blur();
}
export async function paragraphShown(page: Page, index: number) {
  await showView(page, "editing");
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
    .locator("strong")
    .allTextContents();

export const undo = (page: Page) => button(page, "撤销上一步").click();

type Panel = "design" | "media" | "book" | "history";
const panelNames: Record<Panel, string> = {
  design: "排版",
  media: "插图",
  book: "书籍",
  history: "记录",
};
export async function openPanel(page: Page, panel: Panel) {
  const show = button(page, "显示设置");
  if (await show.isVisible()) await show.click();
  await button(page, panelNames[panel]).click();
}

export async function chooseTemplate(page: Page, id: TemplateId) {
  await openPanel(page, "design");
  await page
    .getByRole("group", { name: "阅读模板" })
    .getByRole("button", { name: templates.find((t) => t.id === id)!.name })
    .click();
}

export async function setBookTitle(page: Page, title: string) {
  await openPanel(page, "book");
  const field = page.getByRole("textbox", { name: "书名", exact: true });
  await field.fill(title);
  await field.blur();
}

// Exports through the export dialog, the whole book or chapters
// `from`..`to` (indexes), accepting any export notices. Returns the EPUB.
export async function exportEpub(
  page: Page,
  range?: { from?: number; to: number },
) {
  await button(page, "导出 EPUB").click();
  const dialog = page.getByRole("dialog", { name: "导出 EPUB" });
  if (range) {
    await dialog.getByRole("radio", { name: "指定章节" }).check();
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
  await button(page, "保存项目").click();
  const zip = await zipOf(await download, path);
  const project = JSON.parse(
    await zip.file("project.json")!.async("string"),
  ) as Project;
  return { path, zip, project };
}
// Opens a project file in place of the current draft without saving it.
export async function openProject(page: Page, path: string) {
  await button(page, "打开项目").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "不保存，直接打开" })
    .click();
  await page.getByLabel("选择项目文件").setInputFiles(path);
}

// Exports one archived source version from the book panel.
export async function exportSourceVersion(page: Page, name: string) {
  await openPanel(page, "book");
  const download = page.waitForEvent("download");
  await button(page, `导出来源版本 ${name}`).click();
  return readFile((await (await download).path())!, "utf8");
}

export type StyleChoice = {
  name?: string;
  paper?: string;
  headingAlign?: "center" | "start";
  ornament?: string;
};
async function fillStyle(page: Page, choice: StyleChoice) {
  const dialog = page.getByRole("dialog");
  if (choice.name !== undefined)
    await dialog.getByLabel("风格包名称").fill(choice.name);
  if (choice.paper)
    await dialog.getByLabel("风格包纸色颜色").fill(choice.paper);
  if (choice.headingAlign)
    await dialog.getByLabel("风格包章名对齐").selectOption(choice.headingAlign);
  if (choice.ornament !== undefined)
    await dialog.getByLabel("风格包章首装饰").fill(choice.ornament);
  return dialog;
}
// Adjusts the book pages as a style and applies it.
export async function adjustStyle(page: Page, choice: StyleChoice = {}) {
  await openPanel(page, "design");
  await button(page, "调整书页").click();
  const dialog = await fillStyle(page, choice);
  await dialog.getByRole("button", { name: "套用风格", exact: true }).click();
}
// Saves the current style as a style file; returns its archive.
export async function saveStyle(page: Page, path: string) {
  await openPanel(page, "design");
  await button(page, "保存风格包").click();
  const download = page.waitForEvent("download");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "保存风格包", exact: true })
    .click();
  return zipOf(await download, path);
}
// Opens a style file, previews it and applies it.
export async function applyStyleFile(page: Page, path: string) {
  await openPanel(page, "design");
  await page.getByLabel("选择风格包文件").setInputFiles(path);
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "套用风格", exact: true })
    .click();
}
// The computed alignment of chapter headings in the loaded preview pages.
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
  await openPanel(page, "media");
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
  await openPanel(page, "media");
  await page
    .getByLabel(`图片剧情范围 ${ids.asset}`)
    .selectOption(review.knowledge);
  await page.getByLabel(`插图图注 ${ids.illustration}`).fill(review.caption);
  await page.getByLabel(`插图描述 ${ids.illustration}`).fill(review.alt);
}
// Confirms the chapter's only illustration for use.
export async function confirmIllustration(page: Page) {
  await openPanel(page, "media");
  await button(page, "确认使用图片").click();
}

// The loaded width of the preview image with this description, 0 until it loads.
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
// Figure captions on the loaded preview pages.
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
