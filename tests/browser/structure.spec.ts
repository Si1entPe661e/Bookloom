import { test, expect, type Page } from "@playwright/test";

// Stands in for the model: marks one line as a chapter heading and keeps the
// current role of every other candidate, so the review can be checked offline.
async function setup(page: Page) {
  await page.addInitScript(() => {
    const host = window as unknown as {
      isTauri: boolean;
      __TAURI_INTERNALS__: unknown;
      calls: { command: string; args: Record<string, unknown> }[];
    };
    host.isTauri = true;
    host.calls = [];
    host.__TAURI_INTERNALS__ = {
      invoke: async (command: string, args: Record<string, unknown> = {}) => {
        host.calls.push({ command, args });
        if (command === "codex_connect")
          return {
            executable: "/fixture/codex",
            accountType: "chatgpt",
            advertisedImageGeneration: false,
            rateLimits: null,
            models: [
              { id: "main", name: "Main", isDefault: true, efforts: [] },
            ],
          };
        if (command === "codex_analyse") {
          const prompt = String(args.prompt);
          const data = JSON.parse(prompt.slice(prompt.indexOf("\n") + 1));
          return {
            threadId: "fixture-thread",
            turnId: "fixture-turn",
            usage: null,
            output: {
              decisions: data.candidates.map(
                (c: { id: string; line: string; current: string }) => ({
                  id: c.id,
                  role: c.line === "港口往事" ? "chapter" : c.current,
                  reason: c.line === "港口往事" ? "后接正文，独立成章" : "",
                }),
              ),
            },
          };
        }
        throw { code: "failed" };
      },
    };
  });
}
const novel = `《雾港》
作者：周宁

第一章 开始
他走过第一座桥。
港口往事
那一年雾很大。
风里
船都停了。
第二章 归航
风停了。`;

test("possible headings are checked by the model and applied after confirmation", async ({
  page,
}) => {
  await setup(page);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await page.getByLabel("选择小说文件").setInputFiles({
    name: "雾港.txt",
    mimeType: "text/plain",
    buffer: Buffer.from(novel),
  });
  await page.getByRole("button", { name: "创作", exact: true }).click();
  await page.getByLabel("更多操作").click();
  await page.getByRole("button", { name: "编辑", exact: true }).click();
  const chapters = page.getByRole("navigation", { name: "书籍章节" });
  await expect(chapters.locator(".chapter-item")).toHaveCount(3);

  await page.getByRole("button", { name: "2 行可能是标题" }).click();
  const dialog = page.getByRole("dialog", { name: "检查章节结构" });
  await expect(dialog.getByRole("status")).toHaveText(
    "有 2 处可能的标题待检查。",
  );
  await dialog.getByRole("button", { name: "连接 ChatGPT" }).click();
  const account = page.getByRole("dialog", { name: "账户与模型" });
  await account
    .getByRole("button", { name: "连接 ChatGPT", exact: true })
    .click();
  await account.getByRole("button", { name: "关闭" }).click();
  await dialog.getByRole("button", { name: "开始检查" }).click();
  await expect(dialog.getByRole("status")).toHaveText(
    "检查完成，有 1 处建议调整。",
  );
  const suggestion = dialog.getByRole("listitem");
  await expect(suggestion).toHaveCount(1);
  await expect(suggestion).toContainText("港口往事");
  await expect(suggestion).toContainText("正文段落 → 章节标题");
  await expect(suggestion).toContainText("第一章 开始 · 后接正文，独立成章");

  const prompt = await page.evaluate(
    () =>
      (
        window as unknown as {
          calls: { command: string; args: { prompt?: string } }[];
        }
      ).calls.find((c) => c.command === "codex_analyse")!.args.prompt!,
  );
  expect(prompt).toContain("港口往事");
  expect(prompt).not.toContain("风停了。");

  await page.screenshot({ path: "output/playwright/structure-review.png" });
  await dialog.getByRole("button", { name: "应用 1 处调整" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(chapters.locator(".chapter-item")).toHaveCount(4);
  await expect(chapters.getByText("港口往事")).toBeVisible();
  // The other line was judged as prose; nothing is left to check.
  await expect(page.locator(".structure-notice")).toHaveCount(0);

  await page.keyboard.press("ControlOrMeta+z");
  await expect(chapters.locator(".chapter-item")).toHaveCount(3);
  await expect(page.locator(".structure-notice")).toHaveText(
    "1 处结构建议待确认",
  );
  expect(errors).toEqual([]);
});
