import { test, expect, type Page } from "@playwright/test";
import {
  frameWith,
  importBook,
  previewCount,
  previewFrames,
  previewTexts,
  styledEpub,
} from "./reader-helpers";

// Stands in for the model: answers layout requests with a plan built from the
// request data, as a model would, so the panel and EPUB can be checked offline.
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
          const revised = !!data.previous;
          return {
            threadId: "fixture-thread",
            turnId: "fixture-turn",
            usage: null,
            output: {
              summary: revised
                ? "古典雅致：卷首页改为深色底。"
                : "古典雅致：宋体正文，楷体章名，深红强调色。",
              author: "周澜",
              stylesheet: `p { text-indent: 2em; text-align: justify; line-height: 1.8; }
.bl-title-page { margin-top: 30%; text-align: center; }
.bl-book-title { font-size: 2em; color: #7a1f1f; }
.bl-volume-page { margin-top: 30%; text-align: center; ${revised ? "background: #1f1d1b; color: #e8dcc8;" : ""} }
.bl-chapter-title { text-align: center; margin: 2em 0 1.5em; }
.bl-chapter-label { font-size: .75em; color: #888; }
.bl-chapter-name { font-size: 1.4em; color: #7a1f1f; }`,
              leadingSpaces: "remove",
              titlePage: {
                include: data.choices.titlePage,
                authorLine: "周澜 著",
              },
              intro: {
                chapterId: data.choices.intro ? data.front.chapterId : null,
                heading: "内容简介",
                omitBlockIds: data.front.blocks
                  .slice(0, 2)
                  .map((b: { id: string }) => b.id),
              },
              headings: {
                twoLine: data.choices.twoLineHeadings,
                pattern:
                  "^(?<label>第[一二三四五六七八九十]+章)\\s*(?<name>.*)$",
              },
              volumes: {
                pages: data.choices.volumePages,
                pattern:
                  "^(?<label>第[一二三四五六七八九十]+卷)\\s*(?<name>.*)$",
              },
              ornament: "❦",
              ending: {
                include: data.choices.endMark,
                chapterId: data.ending.chapters.at(-1).id,
                text: "完",
              },
            },
          };
        }
        throw { code: "failed" };
      },
    };
  });
}
const novel = `《雨舟》
作者：周澜
　　一条江，一只旧船，和一封迟到的信。
第一卷 江南
第一章 初见
　　林舟穿着灰色旧外套，沿着码头向前走。
　　雨落在江面上，船灯一盏盏亮起来。
第二章 归来（大结局）
　　多年后，林舟又回到这座码头。
　　江水仍旧向东流。`;
// The preview's page that shows this text, once a replaced view is gone.
async function previewWith(page: Page, text: string) {
  await expect(page.locator(".book-preview foliate-view")).toHaveCount(1);
  return frameWith(page, text, previewFrames(page));
}

test("the model's layout plan shapes the EPUB preview, can be revised, and can be turned off", async ({
  page,
}) => {
  await setup(page);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await page.getByLabel("选择小说文件").setInputFiles({
    name: "雨舟.txt",
    mimeType: "text/plain",
    buffer: Buffer.from(novel),
  });
  await page.getByRole("button", { name: "创作", exact: true }).click();
  await expect(page.getByRole("tab", { name: "排版" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.getByRole("button", { name: "连接 ChatGPT", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "连接 ChatGPT", exact: true })
    .click();
  await page.getByRole("dialog").getByRole("button", { name: "关闭" }).click();
  await page.getByLabel("其他要求").fill("章名用深红色");
  await page.getByRole("button", { name: "开始排版", exact: true }).click();
  await expect(
    page
      .locator(".layout-current")
      .getByText("古典雅致：宋体正文，楷体章名，深红强调色。"),
  ).toBeVisible();
  const calls = () =>
    page.evaluate(() =>
      (
        window as unknown as {
          calls: { command: string; args: { prompt?: string } }[];
        }
      ).calls.filter((c) => c.command === "codex_analyse"),
    );
  await expect(page.locator(".creation-book p")).toHaveText("周澜");
  const first = (await calls())[0].args.prompt!;
  expect(first).toContain("章名用深红色");
  expect(first).toContain('"previous":null');
  expect(first).not.toContain("江水仍旧向东流。多年后");

  await page
    .getByRole("navigation", { name: "创作章节" })
    .getByRole("button", { name: "第一章 初见" })
    .click();
  // The preview opens the chosen chapter of the made book, as the reader does.
  await expect
    .poll(() => previewCount(page, ".bl-chapter-name"))
    .toBeGreaterThan(0);
  const chapterPage = await previewWith(page, "林舟穿着");
  await expect(chapterPage.locator(".bl-chapter-label")).toHaveText("第一章");
  await expect(chapterPage.locator(".bl-chapter-name")).toHaveText("初见");
  await expect(chapterPage.locator("p", { hasText: "林舟穿着" })).toHaveText(
    "林舟穿着灰色旧外套，沿着码头向前走。",
  );
  await page.getByRole("button", { name: "上一页" }).click();
  await expect
    .poll(() => previewTexts(page, ".bl-volume-name"))
    .toEqual(["江南"]);
  await page.screenshot({ path: "output/playwright/layout.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("tab", { name: "排版" })).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.locator(".book-preview").scrollIntoViewIfNeeded();
  await expect(page.locator(".book-preview")).toBeInViewport();
  await expect(
    (await previewWith(page, "林舟穿着")).locator(".bl-chapter-name"),
  ).toHaveText("初见");
  // The preview follows the narrower screen instead of keeping its first width.
  await expect
    .poll(() =>
      page
        .locator(".book-preview foliate-view")
        .evaluate((e) => e.getBoundingClientRect().right),
    )
    .toBeLessThanOrEqual(390);
  await page.screenshot({ path: "output/playwright/layout-mobile.png" });
  await page.setViewportSize({ width: 1440, height: 920 });

  await page.getByLabel("其他要求").fill("卷首页用深色底");
  await page.getByRole("button", { name: "修改排版", exact: true }).click();
  await expect(
    page.locator(".layout-current").getByText("古典雅致：卷首页改为深色底。"),
  ).toBeVisible();
  const second = (await calls())[1].args.prompt!;
  expect(second).toContain("卷首页用深色底");
  expect(second).toContain('"previous":{"summary":"古典雅致：宋体正文');
  await expect(page.getByText("历史版本 · 2")).toBeVisible();

  await page.getByRole("button", { name: "恢复默认排版", exact: true }).click();
  await expect(
    page.locator(".layout-current").getByText("古典雅致：卷首页改为深色底。"),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "开始排版", exact: true }),
  ).toBeVisible();
  await expect.poll(() => previewCount(page, ".bl-chapter-title")).toBe(0);
  await previewWith(page, "林舟穿着");
  // Replacing the preview while it is still opening must not break the page.
  expect(errors).toEqual([]);
});

test("创作 previews the book as the reader shows it, with the book's own styles and the reading settings", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await importBook(page, "海港纪事.epub", await styledEpub());
  const reading = await frameWith(page, "港口的灯一盏盏亮起来");
  const fontSize = await reading
    .locator("html")
    .evaluate((h) => getComputedStyle(h).fontSize);
  await page.getByRole("button", { name: "创作", exact: true }).click();
  const preview = await previewWith(page, "港口的灯一盏盏亮起来");
  expect(
    await preview
      .locator("h1.title")
      .evaluate((h) => [
        getComputedStyle(h).color,
        getComputedStyle(h).textAlign,
      ]),
  ).toEqual(["rgb(160, 32, 32)", "center"]);
  expect(
    await preview.locator("html").evaluate((h) => getComputedStyle(h).fontSize),
  ).toBe(fontSize);
  // Both tabs show the same book.
  await page.getByRole("tab", { name: "插图" }).click();
  await expect(preview.locator("h1.title")).toHaveText("第一章 灯火");
  await page
    .getByRole("navigation", { name: "创作章节" })
    .getByRole("button", { name: "第二章 地图" })
    .click();
  await expect(
    (await previewWith(page, "她在桌上摊开那张旧地图")).locator("img.map"),
  ).toBeAttached();
  expect(errors).toEqual([]);
});
