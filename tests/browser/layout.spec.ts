import { test, expect, type Page } from "@playwright/test";
import { frameWith, styledEpub } from "./reader-helpers";
import { calls, desktop, type ModelCall } from "./support/desktop";
import { savedDraft } from "./support/state";
import { connectAccount, importNovel } from "./support/creation";
import {
  chapterShown,
  openContents,
  openContentsAtNextCopy,
} from "./support/reader";
import { fitsWindow, openInspector, showMode } from "./support/window";
import {
  headingParts,
  pagesRight,
  previousPage,
  requestLayout,
  resetLayout,
  shownPage,
} from "./support/layout";

// Answers layout requests with a plan built from the request data, as a model
// would; a revision darkens the volume pages.
function model(call: ModelCall) {
  if (call.kind !== "layout") return;
  const d = call.data;
  const revised = !!d.previous;
  return {
    summary: revised ? "卷首页改为深色底" : "宋体正文，楷体章名",
    author: "周澜",
    stylesheet: `p { text-indent: 2em; line-height: 1.8; }
.bl-volume-page { margin-top: 30%; text-align: center; ${revised ? "background: #1f1d1b; color: #e8dcc8;" : ""} }
.bl-chapter-title { text-align: center; }
.bl-chapter-name { font-size: 1.4em; color: #7a1f1f; }`,
    leadingSpaces: "remove",
    titlePage: { include: d.choices.titlePage, authorLine: "周澜 著" },
    intro: {
      chapterId: d.choices.intro ? d.front.chapterId : null,
      heading: "内容简介",
      omitBlockIds: d.front.blocks.slice(0, 2).map((b: { id: string }) => b.id),
    },
    headings: {
      twoLine: d.choices.twoLineHeadings,
      pattern: "^(?<label>第[一二三四五六七八九十]+章)\\s*(?<name>.*)$",
    },
    volumes: {
      pages: d.choices.volumePages,
      pattern: "^(?<label>第[一二三四五六七八九十]+卷)\\s*(?<name>.*)$",
    },
    ornament: "❦",
    ending: {
      include: d.choices.endMark,
      chapterId: d.ending.chapters.at(-1).id,
      text: "完",
    },
  };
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
const layouts = async (page: Page) =>
  (await calls(page, "codex_analyse")).filter((c) => c.kind === "layout");
const words = (text: string) => text.split(/\s+/).filter(Boolean);

test("the model's layout plan shapes the EPUB preview, can be revised, and can be turned off", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await desktop(page, model);
  await importNovel(page, "雨舟.txt", novel);
  await connectAccount(page);
  await requestLayout(page, "章名用深红色");
  const first = await savedDraft(page, (p) => !!p.layout.active);
  const [request] = await layouts(page);
  expect(request.data.choices.description).toBe("章名用深红色");
  expect(request.data.previous).toBeNull();
  // The book's author is the one named in its opening lines.
  expect(first.author).toBe("周澜");

  // The chosen chapter opens in the made book with the plan's two-line heading.
  const chapter = first.chapters.find((c) => c.title.startsWith("第一章"))!;
  await openContents(page, chapter.title);
  const text = chapter.blocks[0].text.trim();
  await expect
    .poll(() => headingParts(page, chapter.title))
    .toEqual(words(chapter.title));
  await expect(chapterShown(page)).toHaveText(chapter.title);
  // The volume page comes before it.
  await previousPage(page);
  await expect
    .poll(() => headingParts(page, chapter.volume))
    .toEqual(words(chapter.volume));

  // A narrow window keeps the pages within its width.
  await page.setViewportSize({ width: 720, height: 600 });
  expect(await fitsWindow(page)).toBe(true);
  await expect.poll(() => pagesRight(page)).toBeLessThanOrEqual(720);
  await page.setViewportSize({ width: 1440, height: 920 });

  await requestLayout(page, "卷首页用深色底");
  const revised = await savedDraft(
    page,
    (p) => p.layout.active?.recordId !== first.layout.active!.recordId,
  );
  const second = (await layouts(page))[1];
  expect(second.data.choices.description).toBe("卷首页用深色底");
  // The revision starts from the plan in use.
  const { summary, stylesheet } = model(request)!;
  expect(second.data.previous).toMatchObject({ summary, stylesheet });
  // Both versions stay available.
  expect(
    revised.creation.records.filter(
      (r) => r.role === "layout" && r.status === "completed",
    ),
  ).toHaveLength(2);

  await resetLayout(page);
  const plain = await savedDraft(page, (p) => p.layout.active === null);
  expect(plain.creation.records).toEqual(revised.creation.records);
  await openContents(page, chapter.title);
  // The default layout keeps the chapter title on one line.
  await shownPage(page, text);
  await expect.poll(() => headingParts(page, chapter.title)).toEqual([]);
  expect(await layouts(page)).toHaveLength(2);
  // Replacing the preview while it is still opening must not break the page.
  expect(errors).toEqual([]);
});

test("a chapter chosen just as a new layout appears opens that chapter, whatever its file is called now", async ({
  page,
}) => {
  await desktop(page, model);
  await importNovel(page, "雨舟.txt", novel);
  await connectAccount(page);
  const { chapters } = await savedDraft(page);
  const last = chapters.at(-1)!;
  await openInspector(page, "smart");
  // The layout adds pages, which gives the chapters' files other names.
  await openContentsAtNextCopy(page, last.title);
  await requestLayout(page, "章名用深红色");
  await savedDraft(page, (p) => !!p.layout.active);
  await expect(chapterShown(page)).toHaveText(last.title);
  await expect.poll(() => headingParts(page, last.title)).toHaveLength(2);
});

test("排版 and 插图 show the same pages as reading, with the book's own styles and the reading size", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await importNovel(page, "海港纪事.epub", await styledEpub());
  const p = await savedDraft(page);
  const [one, two] = p.chapters;
  const look = (frame: Awaited<ReturnType<typeof frameWith>>) =>
    Promise.all([
      frame.locator("html").evaluate((h) => getComputedStyle(h).fontSize),
      frame
        .locator("h1")
        .first()
        .evaluate((h) => [
          getComputedStyle(h).color,
          getComputedStyle(h).textAlign,
        ]),
    ]);
  const reading = await look(await frameWith(page, one.blocks[1].text));
  await showMode(page, "design");
  // The pages keep the book's stylesheet and the reader's size.
  const preview = await shownPage(page, one.blocks[1].text);
  expect(await look(preview)).toEqual(reading);
  // Both modes show the same book, including its own images.
  await showMode(page, "pictures");
  await expect(preview.locator("h1").first()).toHaveText(one.title);
  await openContents(page, two.title);
  const second = await shownPage(page, two.blocks[0].text);
  await expect(second.getByRole("img")).not.toHaveCount(0);
  expect(errors).toEqual([]);
});
