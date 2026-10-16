import { projectSchema } from "../../src/core/model";
import { expect, test, type Page } from "@playwright/test";
import { diagramFixture } from "../fixtures/diagrams";
import { serializeWorkspace } from "../../src/core/project";
import JSZip from "jszip";
import { readFile } from "node:fs/promises";

async function start(page: Page) {
  const { w } = await diagramFixture();
  await page.goto("/");
  await page.getByLabel("选择项目文件").setInputFiles({
    name: "同行.bookloom",
    mimeType: "application/zip",
    buffer: Buffer.from(await serializeWorkspace(w)),
  });
  await page.getByRole("button", { name: "小说设定", exact: true }).click();
  await page.getByRole("tab", { name: "地图与关系图" }).click();
  return w;
}
async function node(page: Page, subject: string, index = 0) {
  await page.getByLabel("节点原文设定").selectOption({ index: index + 1 });
  await page.getByLabel("节点名称").fill(subject);
  await page.getByRole("button", { name: "添加节点", exact: true }).click();
  await expect(
    page.locator(".react-flow__node").getByText(subject, { exact: true }),
  ).toBeVisible();
}
async function saved(page: Page, path: string) {
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "保存项目", exact: true }).click();
  await (await download).saveAs(path);
  const zip = await JSZip.loadAsync(await readFile(path));
  return {
    p: JSON.parse(await zip.file("project.json")!.async("string")),
    zip,
  };
}
test("relationship canvas draws grounded labels, persists dragged positions and exports real PNG and SVG", async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await start(page);
  await page.getByRole("button", { name: "新建图", exact: true }).click();
  await node(page, "林舟");
  await node(page, "阿澜", 1);
  await page.locator("summary").filter({ hasText: "添加连线" }).click();
  await page.getByLabel("连线起点").selectOption({ index: 1 });
  await page.getByLabel("连线终点").selectOption({ index: 1 });
  await page.getByLabel("连线依据").selectOption({ index: 1 });
  await page.getByLabel("连线方向").selectOption("both");
  await page.getByRole("button", { name: "添加连线", exact: true }).click();
  await page.getByRole("button", { name: "自动布局", exact: true }).click();
  await page.locator(".react-flow__controls-fitview").click();
  await expect(page.locator(".diagram-edge-label")).toHaveText("同行的伙伴");
  await expect(page.locator(".diagram-panel")).not.toContainText("兄妹");
  await page.getByLabel("连线起点").selectOption({ index: 2 });
  await page.getByLabel("连线终点").selectOption({ index: 1 });
  await page.getByLabel("连线依据").selectOption("");
  await page.getByLabel("连线文字").fill("构图中的归途路线与位置安排");
  await page.getByRole("button", { name: "添加连线", exact: true }).click();
  await page.getByRole("button", { name: "自动布局", exact: true }).click();
  await page.locator(".react-flow__controls-fitview").click();
  const labels = page.locator(".diagram-edge-label");
  const firstLabel = (await labels.nth(0).boundingBox())!,
    secondLabel = (await labels.nth(1).boundingBox())!;
  expect(firstLabel.y + firstLabel.height).toBeLessThan(secondLabel.y);

  const before = await saved(page, info.outputPath("before.bookloom"));
  const graphNode = page
    .locator(".react-flow__node")
    .filter({ hasText: "林舟" });
  const box = (await graphNode.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    box.x + box.width / 2 + 60,
    box.y + box.height / 2 + 35,
    { steps: 5 },
  );
  await page.mouse.up();
  const after = await saved(page, info.outputPath("dragged.bookloom"));
  expect(after.p.diagrams[0].nodes[0].x).toBeGreaterThan(
    before.p.diagrams[0].nodes[0].x,
  );
  expect(after.p.diagrams[0].nodes[0].y).toBeGreaterThan(
    before.p.diagrams[0].nodes[0].y,
  );
  await page.screenshot({ path: info.outputPath("relationship-editor.png") });
  await page.getByLabel("已核对图的名称连线标签和范围").check();
  const svgDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "导出 SVG", exact: true }).click();
  await (await svgDownload).saveAs(info.outputPath("relationship.svg"));
  const svg = await readFile(info.outputPath("relationship.svg"), "utf8");
  expect(svg).toContain("同行的伙伴");
  expect(svg).not.toContain("兄妹");
  await page
    .getByRole("button", { name: "保存并插入正文", exact: true })
    .click();
  await expect(
    page.getByText("图已插入正文，可在插图面板调整位置。", { exact: true }),
  ).toBeVisible();
  const result = await saved(page, info.outputPath("diagram.bookloom"));
  expect(result.p.schemaVersion).toBe(projectSchema.shape.schemaVersion.value);
  expect(result.p.assets[0].role).toBe("relationship");
  const a = result.p.assets[0];
  expect(a.width).toBeGreaterThan(600);
  expect(a.height).toBeGreaterThan(400);
  const file = result.zip.file(`assets/${a.id}`)!;
  expect(file).toBeTruthy();
  await import("node:fs/promises").then(async (fs) =>
    fs.writeFile(
      info.outputPath("relationship.png"),
      await file.async("nodebuffer"),
    ),
  );
  await expect(page.getByText("草稿已保存", { exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "小说设定", exact: true }).click();
  await page.getByRole("tab", { name: "地图与关系图" }).click();
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
  await page.getByRole("button", { name: "阅读预览", exact: true }).click();
  await expect(page.locator(".book-illustration img")).toBeVisible();
  await page
    .getByRole("main")
    .getByRole("button", { name: "制作样章", exact: true })
    .click();
  await expect(
    page.frameLocator(".epub-viewer iframe").getByAltText("人物关系图"),
  ).toHaveCount(1);
  await page.getByRole("button", { name: "下一页", exact: true }).click();
  await expect(
    page.frameLocator(".epub-viewer iframe").getByAltText("人物关系图"),
  ).toBeVisible();
  await page.screenshot({ path: info.outputPath("relationship-epub.png") });
  await page.getByRole("button", { name: "导出 EPUB", exact: true }).click();
  const exportDialog = page.getByRole("dialog", {
    name: "导出 EPUB",
    exact: true,
  });
  await exportDialog.getByRole("radio", { name: "指定章节" }).check();
  await exportDialog
    .getByRole("combobox", { name: "结束章节" })
    .selectOption("0");
  await exportDialog
    .getByRole("checkbox", { name: "已检查以上提示，继续导出" })
    .check();
  const epubDownload = page.waitForEvent("download");
  await exportDialog
    .getByRole("button", { name: "导出 EPUB", exact: true })
    .click();
  await (await epubDownload).saveAs(info.outputPath("relationship.epub"));
  const epub = await JSZip.loadAsync(
    await readFile(info.outputPath("relationship.epub")),
  );
  const readerText = (
    await Promise.all(
      Object.values(epub.files)
        .filter((f) => /\.(xhtml|opf|ncx)$/.test(f.name))
        .map((f) => f.async("string")),
    )
  ).join("\n");
  expect(readerText).not.toContain("兄妹");
  const embedded = Object.values(epub.files).find((f) =>
    /\.png$/.test(f.name),
  )!;
  expect(await embedded.async("nodebuffer")).toEqual(
    await file.async("nodebuffer"),
  );

  await page.getByRole("button", { name: "小说设定", exact: true }).click();
  await page.getByRole("tab", { name: "地图与关系图" }).click();
  await page.getByLabel("分析截止位置").selectOption({ index: 0 });
  await expect(page.locator(".react-flow__node")).toHaveCount(0);
  await expect(page.getByLabel("已保存的图").locator("option")).toHaveCount(1);
  expect(errors).toEqual([]);
});
test("map shows unknown positions and a stale diagram conceals labels until rebuilt", async ({
  page,
}, info) => {
  await start(page);
  await page.getByLabel("新图类型").selectOption("map");
  await page.getByRole("button", { name: "新建图", exact: true }).click();
  await node(page, "旧码头");
  await node(page, "石城", 1);
  await expect(
    page.getByText("示意布局 · 地理坐标未知", { exact: true }),
  ).toBeVisible();
  await page.setViewportSize({ width: 950, height: 850 });
  await page.screenshot({ path: info.outputPath("map-narrow.png") });
  expect(
    await page
      .locator(".workspace-scroll")
      .evaluate((n) => n.scrollWidth <= n.clientWidth),
  ).toBe(true);
  await page.getByRole("button", { name: "正文编辑", exact: true }).click();
  await page
    .getByRole("textbox", { name: "第 2 段", exact: true })
    .fill("旧码头已经拆除。");
  await page.getByRole("button", { name: "小说设定", exact: true }).click();
  await page.getByRole("tab", { name: "地图与关系图" }).click();
  await expect(
    page.getByText("图的原文依据已变化。", { exact: true }),
  ).toBeVisible();
  await expect(page.locator(".react-flow__node")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "保存并插入正文", exact: true }),
  ).toBeDisabled();
});

test("keyboard node adjustments survive project save and reopen", async ({
  page,
}, info) => {
  await start(page);
  await page.getByRole("button", { name: "新建图", exact: true }).click();
  await node(page, "林舟");
  const before = await saved(page, info.outputPath("keyboard-before.bookloom"));
  const n = page.locator(".react-flow__node").filter({ hasText: "林舟" });
  await n.focus();
  await n.press("Enter");
  await n.press("ArrowRight");
  await n.press("ArrowRight");
  const after = await saved(page, info.outputPath("keyboard-after.bookloom"));
  expect(after.p.diagrams[0].nodes[0].x).toBe(
    before.p.diagrams[0].nodes[0].x + 10,
  );
  await expect(page.getByText("草稿已保存", { exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "小说设定", exact: true }).click();
  await page.getByRole("tab", { name: "地图与关系图" }).click();
  const reopened = await saved(
    page,
    info.outputPath("keyboard-reopened.bookloom"),
  );
  expect(reopened.p.diagrams[0].nodes[0].x).toBe(
    after.p.diagrams[0].nodes[0].x,
  );
});

// Existing workflow checks explicitly exercise the production workspace.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("bookloom-surface", "studio");
    localStorage.setItem("bookloom-creation-editor", "true");
  });
});
