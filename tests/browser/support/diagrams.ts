import { expect, type Page } from "@playwright/test";
import JSZip from "jszip";
import { readFile } from "node:fs/promises";
import type { Project } from "../../../src/core/model";
import { downloadedEpub } from "./state";
import { openSettings } from "./plans";

export const openDiagrams = (page: Page) => openSettings(page, "diagrams");

export async function newDiagram(page: Page, kind: "relationship" | "map") {
  await page.getByLabel("新图类型").selectOption(kind);
  await page.getByRole("button", { name: "新建图", exact: true }).click();
}

export const canvas = (page: Page) => page.getByLabel("图编辑画布");
// A node on the canvas, found by its name.
export const node = (page: Page, name: string) =>
  canvas(page).getByRole("group").filter({ hasText: name });
// A name or label drawn anywhere on the canvas.
export const drawn = (page: Page, text: string) =>
  canvas(page).getByText(text, { exact: true });

// Adds a node grounded in a confirmed fact.
export async function addNode(page: Page, factId: string, name: string) {
  await page.getByLabel("节点原文设定").selectOption(factId);
  await page.getByLabel("节点名称").fill(name);
  await page.getByRole("button", { name: "添加节点", exact: true }).click();
  await expect(drawn(page, name)).toBeVisible();
}

// Adds an edge between two nodes; without a fact it has no basis in the text.
export async function addEdge(
  page: Page,
  edge: {
    source: string;
    target: string;
    factId?: string;
    label?: string;
    direction?: "none" | "forward" | "both";
  },
) {
  const from = page.getByLabel("连线起点");
  if (!(await from.isVisible()))
    await page.locator("summary").filter({ hasText: "添加连线" }).click();
  await from.selectOption(edge.source);
  await page.getByLabel("连线终点").selectOption(edge.target);
  await page.getByLabel("连线依据").selectOption(edge.factId || "");
  if (edge.label) await page.getByLabel("连线文字").fill(edge.label);
  await page.getByLabel("连线方向").selectOption(edge.direction || "none");
  await page.getByRole("button", { name: "添加连线", exact: true }).click();
}

export const autoLayout = (page: Page) =>
  page.getByRole("button", { name: "自动布局", exact: true }).click();

export async function dragNode(
  page: Page,
  name: string,
  dx: number,
  dy: number,
) {
  const box = (await node(page, name).boundingBox())!;
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 5 });
  await page.mouse.up();
}

// Selects a node with the keyboard and moves it right by arrow presses.
export async function nudgeNode(page: Page, name: string, presses: number) {
  const n = node(page, name);
  await n.focus();
  await n.press("Enter");
  for (let i = 0; i < presses; i++) await n.press("ArrowRight");
}

const reviewed = (page: Page) =>
  page.getByLabel("已核对图的名称连线标签和范围");
export const insertButton = (page: Page) =>
  page.getByRole("button", { name: "保存并插入正文", exact: true });

// Confirms the diagram was checked and saves it into the text as an image.
export async function insertDiagram(page: Page) {
  await reviewed(page).check();
  await insertButton(page).click();
}

export async function exportSvg(page: Page) {
  await reviewed(page).check();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "导出 SVG", exact: true }).click();
  return readFile((await (await download).path())!, "utf8");
}

// The diagrams offered for the current reading position.
export const listedDiagrams = (page: Page) =>
  page
    .getByLabel("已保存的图")
    .locator("option")
    .evaluateAll((options: HTMLOptionElement[]) =>
      options.map((o) => o.value).filter(Boolean),
    );

// Moves the reading position to a paragraph of the open chapter.
export const readTo = (page: Page, blockId: string) =>
  page.getByLabel("分析到").selectOption(blockId);

// The note that a map's layout is not real geography.
export const mapNotice = (page: Page) =>
  page.getByText("示意图，不代表实际方位", { exact: true });

export const clearStaleBasis = (page: Page) =>
  page.getByRole("button", { name: "清空图中旧依据", exact: true }).click();

// Replaces the text of a paragraph in the editor's text view.
export async function editParagraph(page: Page, index: number, text: string) {
  await page.getByRole("button", { name: "正文编辑", exact: true }).click();
  const box = page.getByRole("textbox", {
    name: `第 ${index + 1} 段`,
    exact: true,
  });
  await box.fill(text);
  // The edit is kept when the paragraph loses focus.
  await box.blur();
}

export const openPreview = (page: Page) =>
  page.getByRole("button", { name: "阅读预览", exact: true }).click();

// Saves the project file and reads it back.
export async function saveProjectFile(page: Page) {
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "保存项目", exact: true }).click();
  const zip = await JSZip.loadAsync(
    await readFile((await (await download).path())!),
  );
  const project = JSON.parse(
    await zip.file("project.json")!.async("string"),
  ) as Project;
  return { project, zip };
}

// Exports chapters from the first through `last` and reads the EPUB.
export async function exportEpub(page: Page, last: number) {
  await page.getByRole("button", { name: "导出 EPUB", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "导出 EPUB", exact: true });
  await dialog.getByRole("radio", { name: "指定章节" }).check();
  await dialog
    .getByRole("combobox", { name: "结束章节" })
    .selectOption(String(last));
  const accept = dialog.getByRole("checkbox");
  if (await accept.isVisible()) await accept.check();
  const download = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "导出 EPUB", exact: true }).click();
  return downloadedEpub(await download);
}

// Everything the editor's main area shows.
export const workspaceText = async (page: Page) =>
  (await page.getByRole("main").textContent()) || "";
