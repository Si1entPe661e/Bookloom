import { projectSchema } from "../../src/core/model";
import { expect, test, type Page } from "@playwright/test";
import JSZip from "jszip";

const raw =
  "第一章 初见\n林舟穿着灰色旧外套。\n林舟走进码头。\n第二章 后来\n林舟在雨中等船。";
async function upload(
  page: Page,
  text: string,
  newer = false,
  name = newer ? "雨舟新版.txt" : "雨舟.txt",
) {
  await page
    .getByLabel(newer ? "选择新版小说" : "选择小说文件", { exact: true })
    .setInputFiles({
      name,
      mimeType: "text/plain",
      buffer: Buffer.from(text),
    });
}
async function start(page: Page) {
  await page.goto("/");
  await upload(page, raw);
  await expect(
    page.getByRole("heading", { name: "第一章 初见", exact: true }),
  ).toBeVisible();
}

test("source comparison preserves an unblurred edit, archives each original and supports undo and recovery", async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await start(page);
  await page.getByRole("button", { name: "正文编辑", exact: true }).click();
  await page
    .getByRole("textbox", { name: "第 1 段", exact: true })
    .fill("林舟穿着手工校正的灰色外套。");
  const newer =
    raw.replace("灰色旧外套", "红色雨衣") + "\n第三章 渡河\n林舟登上木船。";
  await upload(page, newer, true);
  const dialog = page.getByRole("dialog", { name: "更新小说原文" });
  await expect(dialog.getByText("当前正文已调整，默认保留")).toBeVisible();
  await expect(
    dialog.getByRole("checkbox", { name: /^修改段落/ }),
  ).not.toBeChecked();
  await expect(dialog.locator(".source-update-texts")).toContainText(
    "手工校正",
  );
  await page.screenshot({ path: info.outputPath("source-comparison.png") });
  await dialog
    .getByRole("button", { name: "应用原文更新", exact: true })
    .click();
  await expect(page.locator(".chapter-item")).toHaveCount(3);
  await expect(
    page.getByRole("textbox", { name: "第 1 段", exact: true }),
  ).toHaveValue("林舟穿着手工校正的灰色外套。");
  await page.getByRole("button", { name: "书籍", exact: true }).click();
  await expect(page.getByText("当前对照来源", { exact: false })).toBeVisible();
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "保存项目", exact: true }).click();
  const download = await downloadPromise,
    path = info.outputPath("source-history.bookloom");
  await download.saveAs(path);
  const zip = await JSZip.loadAsync(
    await import("node:fs/promises").then((fs) => fs.readFile(path)),
  );
  const project = JSON.parse(await zip.file("project.json")!.async("string"));
  expect(project.schemaVersion).toBe(projectSchema.shape.schemaVersion.value);
  expect(project.sourceHistory).toHaveLength(1);
  expect(await zip.file("source/original")!.async("string")).toBe(raw);
  expect(
    await zip
      .file(`source/versions/${project.sourceHistory[0].source.sha256}`)!
      .async("string"),
  ).toBe(newer);
  await page.getByRole("button", { name: "撤销上一步", exact: true }).click();
  await expect(page.locator(".chapter-item")).toHaveCount(2);
  await expect(
    page.getByRole("textbox", { name: "第 1 段", exact: true }),
  ).toHaveValue("林舟穿着手工校正的灰色外套。");
  await expect(page.getByText("草稿已保存", { exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "书籍", exact: true }).click();
  await expect(
    page.getByRole("button", {
      name: "导出来源版本 雨舟新版.txt",
      exact: true,
    }),
  ).toBeVisible();
  expect(errors).toEqual([]);
});

test("a reviewed conflicting replacement changes the stable paragraph and a partial append keeps omitted chapters", async ({
  page,
}) => {
  await start(page);
  await page.getByRole("button", { name: "正文编辑", exact: true }).click();
  await page
    .getByRole("textbox", { name: "第 1 段", exact: true })
    .fill("林舟穿着白衬衣。");
  await upload(
    page,
    "第一章 初见\n林舟穿着绿色雨衣。\n林舟走进码头。\n第三章 渡河\n林舟登船。",
    true,
  );
  const dialog = page.getByRole("dialog", { name: "更新小说原文" });
  await dialog
    .getByLabel("新版文件内容", { exact: true })
    .selectOption("append");
  await dialog.getByRole("checkbox", { name: /^修改段落/ }).check();
  await dialog.getByLabel("新章节位置", { exact: true }).selectOption("end");
  await dialog
    .getByRole("button", { name: "应用原文更新", exact: true })
    .click();
  await expect(page.locator(".chapter-item")).toHaveCount(3);
  await expect(page.locator(".chapter-item").nth(1)).toContainText(
    "第二章 后来",
  );
  await expect(
    page.getByRole("textbox", { name: "第 1 段", exact: true }),
  ).toHaveValue("林舟穿着绿色雨衣。");
});

test("missing chapters are retained by default and require an explicit deletion selection", async ({
  page,
}) => {
  await start(page);
  await upload(page, "第一章 初见\n林舟穿着灰色旧外套。\n林舟走进码头。", true);
  const dialog = page.getByRole("dialog", { name: "更新小说原文" });
  const select = dialog.getByLabel("比较章节", { exact: true });
  await select.selectOption({ label: "第二章 后来 · 新版缺少" });
  await expect(
    dialog.getByRole("checkbox", { name: /^删除章节/ }),
  ).not.toBeChecked();
  await dialog.getByRole("checkbox", { name: /^删除章节/ }).check();
  await dialog
    .getByRole("button", { name: "应用原文更新", exact: true })
    .click();
  await expect(page.locator(".chapter-item")).toHaveCount(1);
  await page.getByRole("button", { name: "撤销上一步", exact: true }).click();
  await expect(page.locator(".chapter-item")).toHaveCount(2);
});

test("duplicate chapter names require an explicit match and stay usable at a narrower desktop width", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.goto("/");
  await upload(
    page,
    "第一章 初见\n林舟来过这里。\n第一章 初见\n林舟再次来访。",
  );
  await upload(page, "第一章 初见\n林舟第一次来访。", true);
  const dialog = page.getByRole("dialog", { name: "更新小说原文" });
  await expect(
    dialog.getByRole("button", { name: "应用原文更新", exact: true }),
  ).toBeDisabled();
  await dialog
    .getByLabel("比较章节", { exact: true })
    .selectOption({ index: 0 });
  await dialog
    .getByLabel("匹配来源章节", { exact: true })
    .selectOption({ label: "1. 第一章 初见" });
  await expect(
    dialog.getByRole("button", { name: "应用原文更新", exact: true }),
  ).toBeEnabled();
  await page.screenshot({ path: info.outputPath("source-match-narrow.png") });
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  await dialog
    .getByRole("button", { name: "应用原文更新", exact: true })
    .click();
  await expect(page.locator(".chapter-item")).toHaveCount(2);
});

test("incremental analysis is drafted for changed chapters without submitting a model request", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const host = window as unknown as {
      isTauri: boolean;
      __TAURI_INTERNALS__: unknown;
      calls: string[];
    };
    host.isTauri = true;
    host.calls = [];
    host.__TAURI_INTERNALS__ = {
      invoke: async (command: string) => {
        host.calls.push(command);
        if (command === "codex_connect")
          return {
            executable: "/fixture/codex",
            accountType: "chatgpt",
            models: [
              {
                id: "fixture",
                name: "Fixture model",
                isDefault: true,
                efforts: [],
              },
            ],
            advertisedImageGeneration: false,
            rateLimits: null,
          };
        throw new Error("Unexpected provider request");
      },
    };
  });
  await start(page);
  await page.getByRole("button", { name: "账户与模型", exact: true }).click();
  await page.getByRole("button", { name: "连接 ChatGPT", exact: true }).click();
  await expect(
    page.getByText("已连接 ChatGPT 订阅账户。", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "完成", exact: true }).click();
  await upload(page, "第三章 渡河\n林舟登船。", true);
  const dialog = page.getByRole("dialog", { name: "更新小说原文" });
  await dialog
    .getByLabel("新版文件内容", { exact: true })
    .selectOption("append");
  await dialog
    .getByRole("checkbox", { name: "创建增量分析计划", exact: true })
    .check();
  await dialog
    .getByRole("button", { name: "应用原文更新", exact: true })
    .click();
  await page.getByRole("button", { name: "小说设定", exact: true }).click();
  await page.getByRole("tab", { name: "制作计划", exact: true }).click();
  await expect(page.locator(".plan-items > li")).toHaveCount(1);
  await expect(page.locator(".plan-items > li")).toContainText("第三章 渡河");
  await expect(
    page.getByRole("button", { name: "确认计划与预留", exact: true }),
  ).toBeEnabled();
  expect(
    await page.evaluate(() => (window as unknown as { calls: string[] }).calls),
  ).toEqual(["codex_connect"]);
});

test("a new raw source version can be archived even when only line endings changed", async ({
  page,
}) => {
  await start(page);
  await upload(page, raw.replaceAll("\n", "\r\n"), true);
  const dialog = page.getByRole("dialog", { name: "更新小说原文" });
  await expect(
    dialog.getByText("此章没有原文变更。", { exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "应用原文更新", exact: true }),
  ).toBeEnabled();
  await dialog
    .getByRole("button", { name: "应用原文更新", exact: true })
    .click();
  await expect(page.locator(".chapter-item")).toHaveCount(2);
  await page.getByRole("button", { name: "书籍", exact: true }).click();
  await expect(
    page.getByRole("button", {
      name: "导出来源版本 雨舟新版.txt",
      exact: true,
    }),
  ).toBeVisible();
});

// Existing workflow checks explicitly exercise the production workspace.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("bookloom-surface", "studio");
    localStorage.setItem("bookloom-creation-editor", "true");
  });
});
