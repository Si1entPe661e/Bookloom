import { test, expect, type Page } from "@playwright/test";
import {
  bookShown,
  frameWith,
  previewCount,
  previewFrames,
} from "./reader-helpers";

// The made book in the 创作 preview shows a loaded illustration.
const previewImage = (page: Page) =>
  expect
    .poll(async () => {
      for (const frame of await previewFrames(page).all())
        if (
          await frame
            .contentFrame()
            .locator("figure img")
            .evaluateAll((images: HTMLImageElement[]) =>
              images.some((img) => img.complete && img.naturalWidth > 0),
            )
            .catch(() => false)
        )
          return true;
      return false;
    })
    .toBe(true);

async function setup(page: Page, reject = false) {
  await page.addInitScript(
    ({ reject }) => {
      const host = window as unknown as {
        isTauri: boolean;
        __TAURI_INTERNALS__: unknown;
        calls: { command: string; args: Record<string, unknown> }[];
      };
      host.isTauri = true;
      host.calls = [];
      // These checks cover illustrations; layout has its own spec.
      localStorage.setItem("bookloom-creation-tab", "illustrations");
      host.__TAURI_INTERNALS__ = {
        invoke: async (command: string, args: Record<string, unknown> = {}) => {
          host.calls.push({ command, args });
          if (command === "codex_connect")
            return {
              executable: "/fixture/codex",
              accountType: "chatgpt",
              advertisedImageGeneration: true,
              rateLimits: null,
              models: [
                {
                  id: "fast-mini",
                  name: "Fast",
                  isDefault: false,
                  efforts: [],
                },
                { id: "main", name: "Main", isDefault: true, efforts: [] },
              ],
            };
          const meta = {
            threadId: "fixture-thread",
            turnId: "fixture-turn",
            usage: null,
          };
          if (command === "codex_analyse") {
            const prompt = String(args.prompt),
              data = JSON.parse(prompt.slice(prompt.indexOf("\n") + 1));
            if (data.slices)
              return {
                ...meta,
                output: {
                  observations: data.slices.map(
                    (s: { blockId: string; start: number; text: string }) => ({
                      subject: "林舟",
                      category: s.text.includes("眼睛")
                        ? "appearance"
                        : "state",
                      key: "appearance",
                      detail: s.text,
                      storyTime: null,
                      evidence: [
                        { blockId: s.blockId, start: s.start, quote: s.text },
                      ],
                    }),
                  ),
                },
              };
            if (prompt.startsWith("Design"))
              return {
                ...meta,
                output: {
                  composition: data.passage
                    .map((b: { text: string }) => b.text)
                    .join(""),
                  style: "水彩",
                  sourceIds: data.notes.flatMap(
                    (n: { sourceIds: string[] }) => n.sourceIds,
                  ),
                  characters: [
                    {
                      subject: "林舟",
                      depiction: "黑色眼睛，灰色旧外套",
                      appearanceSourceIds: data.appearance.map(
                        (o: { id: string }) => o.id,
                      ),
                      stateSourceIds: data.notes
                        .filter(
                          (n: { category: string; detail: string }) =>
                            n.category === "state" &&
                            data.passage.some((b: { text: string }) =>
                              b.text.includes(n.detail),
                            ),
                        )
                        .flatMap((n: { sourceIds: string[] }) => n.sourceIds),
                    },
                  ],
                },
              };
            if (prompt.startsWith("Inspect"))
              return {
                ...meta,
                output: {
                  plot: true,
                  identity: true,
                  state: !reject,
                  spoilers: !reject,
                  style: true,
                  quality: true,
                  issues: reject ? ["衣着与原文不符"] : [],
                },
              };
            return {
              ...meta,
              output: {
                notes: (data.observations || data.notes).map(
                  (o: {
                    subject: string;
                    category: string;
                    detail: string;
                    id?: string;
                    sourceIds?: string[];
                  }) => ({
                    subject: o.subject,
                    category: o.category,
                    detail: o.detail,
                    sourceIds: o.sourceIds || [o.id],
                  }),
                ),
              },
            };
          }
          if (command === "codex_generate")
            return {
              ...meta,
              imageBase64:
                "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=",
              imageCalls: 1,
            };
          throw { code: "failed" };
        },
      };
    },
    { reject },
  );
  await page.goto("/");
  await page.getByLabel("选择小说文件").setInputFiles({
    name: "雨舟.txt",
    mimeType: "text/plain",
    buffer: Buffer.from(
      "第一章 初见\n林舟有一双黑色眼睛。\n林舟穿着灰色旧外套，沿着码头向前走。\n第二章 归来\n多年后，林舟脸上有一道伤疤，换上红色制服。",
    ),
  });
  await page.getByRole("button", { name: "创作", exact: true }).click();
  await page.getByRole("button", { name: "连接 ChatGPT", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "连接 ChatGPT", exact: true })
    .click();
  await expect(
    page.getByText("已连接 ChatGPT 订阅账户。", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "完成", exact: true }).click();
}

test("一次操作完成阅读、设计、实际图片检查和插入，再次制作复用记录", async ({
  page,
}) => {
  await setup(page);
  await page.getByRole("button", { name: "生成插图", exact: true }).click();
  await previewImage(page);
  await expect(page.locator(".creation-progress")).toHaveText(
    "已插入 1 张插图",
  );
  const calls = await page.evaluate(
    () =>
      (
        window as unknown as {
          calls: {
            command: string;
            args: { prompt?: string; model?: string; references?: string[] };
          }[];
        }
      ).calls,
  );
  const reads = calls.filter(
    (c) =>
      c.command === "codex_analyse" && c.args.prompt?.startsWith("Extract"),
  );
  // Only the illustrated chapter is read; it is the first, so nothing earlier
  // is searched.
  expect(reads).toHaveLength(1);
  expect(reads.every((c) => c.args.model === "fast-mini")).toBe(true);
  for (const c of calls.filter(
    (c) =>
      c.command === "codex_generate" ||
      c.args.prompt?.startsWith("Inspect") ||
      c.args.prompt?.startsWith("Design"),
  ))
    expect(c.args.prompt).not.toMatch(/伤疤|红色制服/);
  expect(
    calls.find((c) => c.args.prompt?.startsWith("Inspect"))!.args
      .references![0],
  ).toMatch(/^data:image\/png;base64,/);
  await page.getByRole("button", { name: "生成插图", exact: true }).click();
  await expect(page.locator(".creation-progress")).toHaveText(
    "所选位置已有插图",
  );
  expect(
    await page.evaluate(
      () => (window as unknown as { calls: unknown[] }).calls.length,
    ),
  ).toBe(calls.length);
  await page.screenshot({ path: "output/playwright/creation.png" });
  await page.reload();
  await previewImage(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByLabel("选择创作章节")).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: "output/playwright/creation-mobile.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "阅读", exact: true }).click();
  await bookShown(page);
  // The reader shows the made book, with the reviewed illustration in its page.
  await expect
    .poll(async () => {
      for (const frame of await page.locator("foliate-view iframe").all())
        if (
          await frame
            .contentFrame()
            .locator("figure img")
            .evaluate(
              (img: HTMLImageElement) => img.complete && img.naturalWidth > 0,
            )
            .catch(() => false)
        )
          return true;
      return false;
    })
    .toBe(true);
});
test("检查不通过时保留图片，不要求勾选六项，也不插入正文", async ({ page }) => {
  await setup(page, true);
  await page.getByRole("button", { name: "生成插图", exact: true }).click();
  await expect(page.locator(".creation-progress")).toContainText("检查未通过");
  await frameWith(page, "林舟", previewFrames(page));
  expect(await previewCount(page, "figure")).toBe(0);
  await page.getByText("待处理图片 · 1", { exact: true }).click();
  await expect(page.getByText("衣着与原文不符", { exact: true })).toBeVisible();
  await expect(page.getByRole("checkbox")).toHaveCount(0);
});
test("撤销创作之前的书籍编辑保留自动插图和已返回记录", async ({ page }) => {
  await setup(page);
  await page.getByLabel("更多操作").click();
  await page.getByRole("button", { name: "编辑", exact: true }).click();
  await page.getByRole("button", { name: "书籍", exact: true }).click();
  await page.getByLabel("作者", { exact: true }).fill("测试作者");
  await page.getByRole("button", { name: "创作", exact: true }).click();
  await page.getByRole("button", { name: "生成插图", exact: true }).click();
  await previewImage(page);
  await page.getByLabel("更多操作").click();
  await page.getByRole("button", { name: "编辑", exact: true }).click();
  await page.getByRole("button", { name: "撤销上一步", exact: true }).click();
  await page.getByRole("button", { name: "创作", exact: true }).click();
  await previewImage(page);
  await page.getByRole("button", { name: "生成插图", exact: true }).click();
  await expect(page.locator(".creation-progress")).toHaveText(
    "所选位置已有插图",
  );
  expect(
    await page.evaluate(
      () =>
        (window as unknown as { calls: { command: string }[] }).calls.filter(
          (c) => c.command === "codex_generate",
        ).length,
    ),
  ).toBe(1);
});
