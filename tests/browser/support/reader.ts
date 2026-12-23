import {
  expect,
  type FrameLocator,
  type Locator,
  type Page,
} from "@playwright/test";
import {
  highlightColors,
  readerThemes,
  type HighlightColor,
  type HighlightStyle,
  type ReaderSettings,
} from "../../../src/core/reader";
import { draft, library } from "./state";
import { choose, openMenu, openSidebar } from "./window";

// The reader, the shelf and their controls. Every name the reader tests rely
// on is looked up here once.

const reader = (page: Page) => page.getByRole("main", { name: "书籍正文" });
const sidebar = (page: Page) =>
  page.getByRole("complementary", { name: "阅读侧栏" });
const contents = (page: Page) =>
  page.getByRole("navigation", { name: "阅读目录" });
const shelf = (page: Page) => page.getByRole("main", { name: "书架" });
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

// The app has started on the shelf and can take a novel.
export const appReady = (page: Page) =>
  expect(button(page, "添加书籍")).toBeEnabled();

type NovelFile = { name: string; mimeType: string; buffer: Buffer } | string;
export async function chooseNovel(page: Page, file: NovelFile, first = true) {
  if (first) {
    await page.goto("/");
    await appReady(page);
  }
  await page.getByLabel("选择小说文件", { exact: true }).setInputFiles(file);
}

// The pages are shown and foliate-js has drawn the first one; page turns are
// enabled once the book is ready.
export async function readerReady(page: Page, timeout = 30_000) {
  await expect(reader(page)).toBeVisible({ timeout });
  await expect(
    reader(page).locator("foliate-view iframe").first(),
  ).toBeAttached({ timeout });
  await expect(
    reader(page)
      .getByRole("button", { name: /^(向后翻页|下一页)$/ })
      .first(),
  ).toBeEnabled({ timeout });
}

// The book page that currently contains the given text.
let frameMarks = 0;
// The frame is bound to the iframe element that held the text, so pages
// foliate-js adds or drops around it don't change which page it is.
export async function frameWith(
  page: Page,
  text: string,
  frames = page.locator("foliate-view iframe"),
) {
  const mark = `frame-${++frameMarks}`;
  const marked = page.locator(`iframe[data-e2e-frame="${mark}"]`);
  // A page removed while it is checked would otherwise be waited for until the
  // test times out, so each check gives up quickly and the poll tries again.
  const brief = { timeout: 1_000 };
  const holds = (frame: Locator) =>
    frame
      .contentFrame()
      .locator("body")
      .textContent(brief)
      .then((body) => !!body?.includes(text))
      .catch(() => false);
  await expect
    .poll(
      async () => {
        const count = await frames.count();
        for (let i = 0; i < count; i++) {
          const frame = frames.nth(i);
          if (!(await holds(frame))) continue;
          await frame
            .evaluate(
              (el, mark) => el.setAttribute("data-e2e-frame", mark),
              mark,
              brief,
            )
            .catch(() => {});
          // The pages may have shifted between the check and the mark.
          if ((await marked.count()) === 1 && (await holds(marked)))
            return true;
          await marked
            .evaluate(
              (el) => el.removeAttribute("data-e2e-frame"),
              undefined,
              brief,
            )
            .catch(() => {});
        }
        return false;
      },
      { timeout: 15_000 },
    )
    .toBe(true);
  return marked.contentFrame();
}

// Keeps the file this many files after the current one from being read until it
// is released, as on a slow computer. Releasing it waits until its pages are in
// place or have been given up.
export async function holdFile(page: Page, ahead: number) {
  type Pages = HTMLElement & {
    lastLocation: { section: { current: number } };
    renderer: EventTarget & { sections: { load: () => unknown }[] };
  };
  const view = page.locator(".page-sheet foliate-view");
  await view.evaluate((el, ahead) => {
    const { renderer, lastLocation } = el as Pages;
    const file = renderer.sections[lastLocation.section.current + ahead];
    const load = file.load.bind(file);
    let open = () => {};
    const gate = new Promise<void>((resolve) => (open = resolve));
    let asked = false;
    file.load = async () => {
      asked = true;
      await gate;
      return load();
    };
    Object.assign(el, { held: { asked: () => asked, open } });
  }, ahead);
  type Held = { held: { asked: () => boolean; open: () => void } };
  return {
    asked: () => view.evaluate((el) => (el as unknown as Held).held.asked()),
    release: () =>
      view.evaluate(
        (el) =>
          new Promise<void>((resolve) => {
            (el as Pages).renderer.addEventListener(
              "stabilized",
              () => resolve(),
              { once: true },
            );
            (el as unknown as Held).held.open();
          }),
      ),
  };
}

// Keeps the next copy of the book from showing its place until it is released,
// as on a slow computer. The copy on screen can be used in the meantime.
export async function holdNextCopy(page: Page) {
  await page.evaluate(() => {
    type Move = (this: Element, target: never) => Promise<unknown>;
    type Moves = Record<"init" | "goTo", Move>;
    const copies = customElements.get("foliate-view")!
      .prototype as unknown as Moves;
    const shown = document.querySelector("foliate-view");
    let open = () => {};
    let opening = false;
    const gate = new Promise<void>((resolve) => (open = resolve));
    for (const name of ["init", "goTo"] as const) {
      const move = copies[name];
      copies[name] = async function (target) {
        if (this !== shown) {
          opening = true;
          await gate;
        }
        return move.call(this, target);
      };
    }
    Object.assign(window, { nextCopy: { opening: () => opening, open } });
  });
  type Held = { nextCopy: { opening: () => boolean; open: () => void } };
  return {
    opening: () =>
      page.evaluate(() => (window as unknown as Held).nextCopy.opening()),
    release: () =>
      page.evaluate(() => (window as unknown as Held).nextCopy.open()),
  };
}

// Selects text inside a book page the way a pointer drag ends.
export async function selectText(frame: FrameLocator, text: string) {
  await frame.locator("body").evaluate((body, text) => {
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const index = node.nodeValue!.indexOf(text);
      if (index < 0) continue;
      const range = document.createRange();
      range.setStart(node, index);
      range.setEnd(node, index + text.length);
      const selection = getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      return;
    }
    throw new Error(`Text not found: ${text}`);
  }, text);
}

// The chapter heading the reader shows for the current page.
export const runningHead = (page: Page) =>
  reader(page).locator(".running-head > span");

// The chapter named under the pages while working on layout or pictures.
export const chapterShown = (page: Page) =>
  reader(page).locator('[aria-live="polite"] > b');

export type SavedReading = {
  location?: {
    cfi: string;
    fraction: number;
    quote: string;
    chapterId: string;
  };
  progress: number;
  bookmarks: { cfi: string; label: string; chapterId: string }[];
  annotations: {
    cfi: string;
    quote: string;
    note: string;
    color: HighlightColor;
    style: HighlightStyle;
    label: string;
    edition: "source" | "made";
  }[];
};
// The reading place, bookmarks and notes saved for a book (the first one
// stored when no id is given).
export const readingStateOf = (page: Page, id?: string) =>
  page.evaluate((id) => {
    const key = id
      ? `bookloom-reading:${id}`
      : Object.keys(localStorage).find((k) =>
          k.startsWith("bookloom-reading:"),
        );
    const value = key && localStorage.getItem(key);
    return value ? JSON.parse(value) : undefined;
  }, id) as Promise<SavedReading | undefined>;
export const readerSettings = (page: Page) =>
  page.evaluate(() =>
    JSON.parse(localStorage.getItem("bookloom-reader-settings") || "{}"),
  ) as Promise<Partial<ReaderSettings>>;

// The title of the open book's chapter that holds the saved reading place.
export async function readerChapter(page: Page) {
  const project = await draft(page);
  const state = project && (await readingStateOf(page, project.id));
  return project?.chapters.find((c) => c.id === state?.location?.chapterId)
    ?.title;
}
export const atChapter = (page: Page, title: string) =>
  expect.poll(() => readerChapter(page), { timeout: 15_000 }).toBe(title);
// The saved place's fraction of the whole book.
export const readerFraction = async (page: Page) =>
  (await readingStateOf(page, (await draft(page))?.id))?.location?.fraction ??
  0;

// foliate-js ignores a turn while the previous one is still settling.
const settle = (page: Page) => page.waitForTimeout(400);
export async function turnPage(
  page: Page,
  direction: "forward" | "back",
  how: "button" | "key" = "button",
) {
  await settle(page);
  if (how === "key")
    await page.keyboard.press(
      direction === "forward" ? "ArrowRight" : "ArrowLeft",
    );
  else
    await reader(page)
      .getByRole("button", {
        name: direction === "forward" ? "向后翻页" : "向前翻页",
        exact: true,
      })
      .click();
}
export async function nextChapter(page: Page) {
  await settle(page);
  await reader(page)
    .getByRole("button", { name: "下一章", exact: true })
    .click();
}

const showContents = (page: Page) => openSidebar(page, "目录");
// A contents entry, with the volumes above it unfolded.
async function contentsEntry(page: Page, label: string) {
  const entry = contents(page)
    .getByRole("button", { name: label, exact: true })
    .first();
  const folded = contents(page).getByRole("button", { name: /^展开 / });
  await expect(contents(page).getByRole("button").first()).toBeVisible();
  while (!(await entry.isVisible()) && (await folded.count()))
    await folded.first().click();
  return entry;
}
// Opens a contents entry; `find` looks it up through the contents filter, as in
// a long book.
export async function openContents(page: Page, label: string, find = false) {
  await showContents(page);
  if (find) await page.getByLabel("筛选目录").fill(label);
  await (await contentsEntry(page, label)).click();
  if (find) await page.getByLabel("筛选目录").fill("");
}
// Chooses a contents entry in the instant the next copy of the book replaces the
// one on screen, while the entries listed are still those of the old copy.
export async function openContentsAtNextCopy(page: Page, label: string) {
  await showContents(page);
  const entry = await contentsEntry(page, label);
  await entry.evaluate((entry: HTMLElement) => {
    const shown = document.querySelector("foliate-view")!;
    new MutationObserver((_, observer) => {
      if (shown.isConnected) return;
      observer.disconnect();
      entry.click();
    }).observe(shown.parentElement!, { childList: true });
  });
}
// The labels of the contents entries shown, in order.
export async function contentsLabels(page: Page) {
  await showContents(page);
  const labels = await contents(page)
    .getByRole("button")
    .evaluateAll((buttons) =>
      buttons.map((b) => b.getAttribute("aria-label") ?? b.textContent ?? ""),
    );
  return labels
    .filter((label) => !/^(收起|展开) /.test(label))
    .map((label) => label.trim());
}
// Shows or hides the sidebar beside the pages, which reflows them.
export const toggleSidebar = (page: Page) =>
  page.getByRole("button", { name: /^(展开|收起)侧栏$/ }).click();
// How many chapters have text on the spread in view.
export const chaptersInView = (page: Page) =>
  page.locator(".page-sheet").evaluate((sheet) => {
    const root = sheet
      .querySelector("foliate-view")!
      .shadowRoot!.querySelector("foliate-paginator")!.shadowRoot!;
    const area = sheet.getBoundingClientRect();
    return [...root.querySelectorAll("iframe")].filter((frame) => {
      const box = frame.getBoundingClientRect();
      return box.left < area.right - 20 && box.right > area.left + 20;
    }).length;
  });
// Whether the start of the first element with this text is on the page in view.
export const onPage = (page: Page, text: string) =>
  page.locator(".page-sheet").evaluate((sheet, text) => {
    const root = sheet
      .querySelector("foliate-view")!
      .shadowRoot!.querySelector("foliate-paginator")!.shadowRoot!;
    const area = sheet.getBoundingClientRect();
    return [...root.querySelectorAll("iframe")].some((frame) => {
      const line = [
        ...(frame.contentDocument?.querySelectorAll("p, h1, h2") || []),
      ].find((el) => el.textContent!.includes(text));
      const rect = line?.getClientRects()[0];
      if (!rect) return false;
      const left = frame.getBoundingClientRect().left + rect.left;
      return left >= area.left && left < area.right;
    });
  }, text);
export const sidebarShown = (page: Page) => sidebar(page).isVisible();
// Contents entries that hold other entries, by label.
export async function contentsGroups(page: Page) {
  await showContents(page);
  const names = await contents(page)
    .getByRole("button", { name: /^(收起|展开) / })
    .evaluateAll((buttons) =>
      buttons.map((b) => b.getAttribute("aria-label") || ""),
    );
  return names.map((name) => name.replace(/^(收起|展开) /, ""));
}

export async function toggleBookmark(page: Page) {
  await settle(page);
  await page.getByRole("button", { name: /^(添加书签|移除当前书签)$/ }).click();
}
export const bookmarkedHere = (page: Page) =>
  button(page, "移除当前书签").isVisible();
export async function openBookmark(page: Page, label: string) {
  const list = await openSidebar(page, "书签");
  await list
    .getByRole("button", { name: new RegExp(`^${label}`) })
    .first()
    .click();
}

// Searches the whole book; returns the result entries once searching ends.
export async function searchBook(page: Page, text: string) {
  const list = await openSidebar(page, "搜索");
  await page.getByLabel("搜索正文").fill(text);
  return list.getByRole("button").filter({ has: page.locator("mark") });
}

export async function changeReaderSettings(
  page: Page,
  change: {
    larger?: number;
    theme?: keyof typeof readerThemes;
    mode?: "paged" | "scroll";
    weight?: number;
    // The reader's own font, or the book's.
    font?: ReaderSettings["font"] | "book";
  },
) {
  await button(page, "阅读设置").click();
  const panel = page.getByRole("dialog", { name: "阅读设置" });
  for (let i = 0; i < (change.larger || 0); i++)
    await panel.getByRole("button", { name: "增大字号", exact: true }).click();
  if (change.weight) {
    await panel.getByText("更多", { exact: true }).click();
    await panel
      .getByRole("slider", { name: "阅读字重", exact: true })
      .fill(String(change.weight));
  }
  if (change.font) await panel.getByLabel("阅读字体").selectOption(change.font);
  if (change.mode)
    await choose(page, "阅读方式", change.mode === "scroll" ? "滚动" : "翻页");
  if (change.theme)
    await choose(page, "阅读主题", readerThemes[change.theme].name);
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
}

// Scrolls on in scrolled mode until the check holds.
export async function scrollUntil(page: Page, check: () => Promise<boolean>) {
  const box = (await reader(page).locator("foliate-view").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect
    .poll(
      async () => {
        if (await check()) return true;
        await page.mouse.wheel(0, 2000);
        return false;
      },
      { timeout: 30_000, intervals: [250] },
    )
    .toBe(true);
}

export const focusReading = (page: Page) => openMenu(page, "专注阅读");
// Whether the reader's own controls are showing.
export const controlsShown = (page: Page) =>
  button(page, "返回书架").isVisible();

const colorNames: Record<HighlightColor, string> = {
  yellow: "黄色",
  red: "红色",
  green: "绿色",
  blue: "蓝色",
  violet: "紫色",
};
const styleNames: Record<HighlightStyle, string> = {
  highlight: "底色",
  underline: "下划线",
  squiggly: "波浪线",
};
// Highlights text on the page, optionally with a colour, style and note.
export async function highlight(
  page: Page,
  frame: FrameLocator,
  text: string,
  options: {
    color?: HighlightColor;
    style?: HighlightStyle;
    note?: string;
  } = {},
) {
  await selectText(frame, text);
  const toolbar = page.getByRole("toolbar", { name: "选中文字操作" });
  if (options.color)
    await toolbar
      .getByRole("button", { name: `${colorNames[options.color]}高亮` })
      .click();
  if (options.style)
    await toolbar
      .getByRole("button", { name: styleNames[options.style] })
      .click();
  if (options.note === undefined)
    await toolbar.getByRole("button", { name: "高亮", exact: true }).click();
  else {
    await toolbar.getByRole("button", { name: "笔记", exact: true }).click();
    await saveNote(page, options.note);
  }
}
async function saveNote(page: Page, note: string) {
  await page.getByLabel("笔记内容").fill(note);
  await button(page, "保存笔记").click();
}
const notes = (page: Page) => openSidebar(page, "笔记");
// Changes the note of the only highlight.
export async function editNote(page: Page, note: string) {
  await (await notes(page)).getByRole("button", { name: "编辑笔记" }).click();
  await saveNote(page, note);
}
export async function deleteHighlight(page: Page) {
  await (
    await notes(page)
  )
    .getByRole("button", { name: "删除高亮或笔记" })
    .click();
}
export async function exportNotes(page: Page) {
  const download = page.waitForEvent("download");
  await (
    await notes(page)
  )
    .getByRole("button", { name: "导出阅读笔记" })
    .click();
  return download;
}
// Highlights of this colour drawn over the book page.
export const drawnHighlights = (page: Page, color: HighlightColor) =>
  page.evaluate((fill) => {
    const paginator = document
      .querySelector("foliate-view")
      ?.shadowRoot?.querySelector("foliate-paginator");
    return [...(paginator?.shadowRoot?.querySelectorAll("svg g") || [])].filter(
      (g) => g.getAttribute("fill") === fill,
    ).length;
  }, highlightColors[color]);

export const imageViewer = (page: Page) =>
  page.getByRole("dialog", { name: "查看图片" });
export const footnote = (page: Page) =>
  page.getByRole("dialog", { name: "注释" });
export const closeFootnote = (page: Page) =>
  footnote(page).getByRole("button", { name: "关闭注释" }).first().click();

// The book's details beside the contents.
export const sidebarCover = (page: Page, title: string) =>
  sidebar(page).getByRole("img", { name: new RegExp(title) });
export const sidebarAuthor = (page: Page, author: string) =>
  sidebar(page).getByText(author, { exact: true });

export const backToLibrary = (page: Page) => button(page, "返回书架").click();
export const openFromShelf = (page: Page, title: string) =>
  button(page, `阅读《${title}》`).click();
// Titles the shelf lists under the current filter.
export const shelfTitles = (page: Page) =>
  shelf(page)
    .getByRole("button", { name: /^阅读《.*》$/ })
    .evaluateAll((buttons) =>
      buttons.map((b) =>
        (b.getAttribute("aria-label") || "").replace(/^阅读《(.*)》$/, "$1"),
      ),
    );
export const shelfCover = (page: Page, title: string) =>
  shelf(page).getByRole("img", { name: new RegExp(title) });
export const shelfFilter = (page: Page, filter: "reading") =>
  page
    .getByRole("navigation", { name: "书架筛选" })
    .getByRole("button", { name: { reading: /^正在阅读/ }[filter] })
    .click();
// Asks to take a book off the shelf; returns the dialog the answer is given in.
export async function askToRemove(page: Page, title: string) {
  await button(page, `《${title}》的操作`).click();
  await page.getByRole("menuitem", { name: "从书架移除…" }).click();
  const dialog = page.getByRole("dialog", { name: "从书架移除" });
  await dialog.getByRole("button", { name: "移除", exact: true }).click();
  return dialog;
}
export async function removeFromShelf(page: Page, title: string) {
  await expect(await askToRemove(page, title)).toHaveCount(0);
  await expect
    .poll(async () => (await library(page)).map((b) => b.title))
    .not.toContain(title);
}
