import { expect, test, type Page } from "@playwright/test";
import type { MapSpec } from "../../src/pictures/map/spec";
import {
  button,
  chapterTitle,
  designTaskOf,
  fakeCodex,
  goOn,
  goToChapter,
  novel,
  openBook,
  played,
  projectOf,
  shows,
  studio,
  switchTo,
  type Step,
} from "./app";

const text = novel([9, 12, 15]);
const css = (colour: string): Step => ({
  tool: "write_files",
  arguments: {
    files: [
      { path: "style.css", content: `.chapter-name { color: ${colour}; }` },
    ],
  },
});
const ask = async (page: Page, words: string) => {
  await page.getByRole("textbox", { name: "想怎么排" }).fill(words);
  await page.keyboard.press("Enter");
};
const titleColour = (page: Page) =>
  studio(page)
    .locator(".chapter-name")
    .first()
    .evaluate((element) => getComputedStyle(element).color);

test("a wish becomes files, pages and an entry one can go back to", async ({
  page,
}) => {
  await fakeCodex(page, [
    [
      css("#a01818"),
      { tool: "preview", arguments: { pages: [{ page: "chapter" }] } },
      { text: "章名改成了红色。" },
    ],
    [css("#1840a0"), { text: "章名改成了蓝色。" }],
  ]);
  await openBook(page, "长堤.txt", text);
  await goToChapter(page, chapterTitle(2));
  await shows(page, "第2夜的第1盏灯");
  await switchTo(page, "排版");
  await ask(page, "章名用红色");
  await expect
    .poll(async () => (await projectOf(page)).designLog.length)
    .toBe(1);
  await expect.poll(() => titleColour(page)).toBe("rgb(160, 24, 24)");
  const [first] = await played(page);
  // Codex saw the page it made.
  expect(first.answers[1].content.some((item) => item.type === "image")).toBe(
    true,
  );
  await ask(page, "还是蓝色吧");
  await expect.poll(() => titleColour(page)).toBe("rgb(24, 64, 160)");
  const { designLog } = await projectOf(page);
  expect(designLog.map((entry) => entry.request)).toEqual([
    "章名用红色",
    "还是蓝色吧",
  ]);
  await button(page, "用这一版").click();
  await expect.poll(() => titleColour(page)).toBe("rgb(160, 24, 24)");
  expect((await projectOf(page)).design).toEqual(designLog[0].files);
});

test("a draft is shown while Codex works and dropped when it is stopped or fails", async ({
  page,
}) => {
  await fakeCodex(page, [
    [css("#a01818"), { wait: true }, { text: "好了。" }],
    [
      css("#a01818"),
      { error: { code: "quota", message: "本周的用量用完了。" } },
    ],
  ]);
  await openBook(page, "长堤.txt", text);
  await goToChapter(page, chapterTitle(2));
  await shows(page, "第2夜的第1盏灯");
  await switchTo(page, "排版");
  const before = await titleColour(page);
  const { design } = await projectOf(page);
  await ask(page, "章名用红色");
  await expect.poll(() => titleColour(page)).toBe("rgb(160, 24, 24)");
  expect((await projectOf(page)).design).toEqual(design);
  await button(page, "停止").click();
  await expect.poll(() => titleColour(page)).toBe(before);
  expect((await played(page))[0].cancelled).toBe(true);
  await ask(page, "章名用红色");
  await expect
    .poll(async () => (await designTaskOf(page))?.status)
    .toBe("failed");
  await expect.poll(() => titleColour(page)).toBe(before);
  expect(await projectOf(page)).toMatchObject({ design, designLog: [] });
});

test("files that break the rules never reach the book", async ({ page }) => {
  await fakeCodex(page, [
    [
      {
        tool: "write_files",
        arguments: {
          files: [
            {
              path: "style.css",
              content: "p { background: url(https://example.invalid/a.png) }",
            },
          ],
        },
      },
      { text: "没有改动。" },
    ],
  ]);
  await openBook(page, "长堤.txt", text);
  await switchTo(page, "排版");
  await ask(page, "加一张背景图");
  await expect.poll(async () => (await designTaskOf(page)) === null).toBe(true);
  const [{ answers }] = await played(page);
  expect(answers[0].ok).toBe(false);
  expect(JSON.stringify((await projectOf(page)).design ?? "")).not.toContain(
    "example.invalid",
  );
});

const map: MapSpec = {
  title: "登州形势",
  subtitle: "第二章",
  world: "earth",
  view: null,
  factions: [{ id: "a", name: "文登营", role: "self" }],
  territories: [
    {
      faction: "a",
      certainty: "held",
      label: "文登",
      outline: [
        [121.8, 37.4],
        [122.5, 37.3],
        [122.3, 36.9],
        [121.8, 36.9],
      ],
    },
  ],
  places: [],
  routes: [],

  terrain: [],
  hideModernRivers: true,
  here: [122, 37.2],
};

test("a map drawn while reading knows nothing of later chapters and can be put to use", async ({
  page,
}) => {
  await fakeCodex(page, [
    [
      { tool: "search_book", arguments: { words: ["第3夜", "第2夜"] } },
      { tool: "show_map", arguments: map },
      { text: "登州形势\n文登营守着半岛东端。" },
    ],
  ]);
  await openBook(page, "长堤.txt", text);
  await goToChapter(page, chapterTitle(2));
  await shows(page, "第2夜的第1盏灯");
  await page.keyboard.press("m");
  await button(page, "形势地图").click();
  const picture = button(page, "登州形势");
  await expect(picture).toBeVisible({ timeout: 15_000 });
  const [{ turn, answers }] = await played(page);
  const seen = JSON.stringify(turn) + JSON.stringify(answers[0]);
  expect(answers[0].ok).toBe(true);
  expect(seen).toContain("第2夜");
  expect(seen).not.toContain("第3夜的");
  expect(seen).not.toContain(chapterTitle(3));
  await picture.click();
  await button(page, "设为封面").click();
  await button(page, "插入书中").click();
  const project = await projectOf(page);
  const [asset] = project.assets;
  expect(asset).toMatchObject({ kind: "map", origin: "drawn" });
  expect(project.coverId).toBe(asset.id);
  expect(project.figures).toMatchObject([
    { assetId: asset.id, chapterId: project.chapters[1].id },
  ]);
  await shows(page, "第2夜");
});

test("drawing goes on beside the reading, and a deleted picture comes back with undo", async ({
  page,
}) => {
  await fakeCodex(page, [
    [
      { wait: true },
      { tool: "show_map", arguments: map },
      { text: "登州形势" },
    ],
  ]);
  await openBook(page, "长堤.txt", text);
  await page.keyboard.press("m");
  await page.getByRole("textbox", { name: "想看什么" }).fill("画登州的形势");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await goToChapter(page, chapterTitle(3));
  await shows(page, "第3夜的第1盏灯");
  await goOn(page);
  await expect
    .poll(async () => (await projectOf(page)).assets.length, {
      timeout: 15_000,
    })
    .toBe(1);
  await shows(page, "第3夜的第1盏灯");
  await switchTo(page, "排版");
  await page.getByRole("radio", { name: "插图" }).click();
  await button(page, "登州形势").click();
  await button(page, "删除").click();
  await page.getByRole("dialog").getByRole("button", { name: "删除" }).click();
  await expect.poll(async () => (await projectOf(page)).assets.length).toBe(0);
  await button(page, "撤销").click();
  await expect.poll(async () => (await projectOf(page)).assets.length).toBe(1);
});

test("signing in happens where the wish is written", async ({ page }) => {
  await fakeCodex(page, [[css("#a01818"), { text: "好了。" }]], false);
  await openBook(page, "长堤.txt", text);
  await switchTo(page, "排版");
  await button(page, "登录").click();
  await ask(page, "章名用红色");
  await expect
    .poll(async () => (await projectOf(page)).designLog.length)
    .toBe(1);
});
