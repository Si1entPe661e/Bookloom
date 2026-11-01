import { expect, type Page } from "@playwright/test";
import { bookShown, previewFrames } from "../reader-helpers";
import { calls } from "./desktop";

// Opens a TXT or EPUB novel from the start screen; the reader shows it.
export async function importNovel(
  page: Page,
  name: string,
  data: string | Uint8Array,
) {
  await page.goto("/");
  await page.getByLabel("选择小说文件", { exact: true }).setInputFiles({
    name,
    mimeType: name.endsWith(".epub") ? "application/epub+zip" : "text/plain",
    buffer: Buffer.from(data),
  });
  await bookShown(page);
}

// Opens a saved .bookloom project from the start screen.
export async function openProjectFile(page: Page, bytes: Uint8Array) {
  await page.goto("/");
  await page.getByLabel("选择项目文件", { exact: true }).setInputFiles({
    name: "project.bookloom",
    mimeType: "application/zip",
    buffer: Buffer.from(bytes),
  });
  await bookShown(page);
}

export const openCreation = (page: Page) =>
  page.getByRole("button", { name: "创作", exact: true }).click();

const menu = (page: Page) => page.getByLabel("更多操作", { exact: true });
async function creationMenu(page: Page, item: string) {
  await menu(page).click();
  await page.getByRole("button", { name: item, exact: true }).click();
}

// The full editor behind 创作, for book details, undo and novel settings.
export async function openEditor(page: Page) {
  await creationMenu(page, "编辑");
  await expect(editorUndo(page)).toBeAttached();
}
// Back from the editor to the 创作 view.
export const leaveEditor = (page: Page) => openCreation(page);

const editorUndo = (page: Page) =>
  page.getByRole("button", { name: "撤销上一步", exact: true });
export const undo = (page: Page) => editorUndo(page).click();

export async function setAuthor(page: Page, author: string) {
  await page.getByRole("button", { name: "书籍", exact: true }).click();
  await page.getByLabel("作者", { exact: true }).fill(author);
}

// Connects the ChatGPT account from whichever view is open.
export async function connectAccount(page: Page) {
  const before = (await calls(page, "codex_connect")).length;
  const inCreation = await menu(page).isVisible();
  if (inCreation) await menu(page).click();
  await page.getByRole("button", { name: "账户与模型", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "账户与模型" });
  await dialog
    .getByRole("button", { name: /连接 ChatGPT|刷新连接/ })
    .first()
    .click();
  await expect
    .poll(async () => (await calls(page, "codex_connect")).length)
    .toBeGreaterThan(before);
  await expect(dialog.getByRole("status")).toBeVisible();
  await dialog.getByRole("button", { name: "关闭", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  if (inCreation) await menu(page).click();
}

export const creationTab = (page: Page, tab: "layout" | "illustrations") =>
  page
    .getByRole("tab", { name: tab === "layout" ? "排版" : "插图", exact: true })
    .click();

export const chooseChapter = (page: Page, title: string) =>
  page
    .getByRole("navigation", { name: "创作章节" })
    .getByRole("button", { name: title, exact: true })
    .click();

// Runs one-step illustration for the current chapter and waits until the run
// has ended. The scope control stays disabled while it runs.
export async function generateIllustrations(page: Page) {
  const scope = page.getByLabel("插图范围");
  await creationTab(page, "illustrations");
  await expect(scope).toBeEnabled();
  await page.getByRole("button", { name: "生成插图", exact: true }).click();
  await expect(scope).toBeEnabled({ timeout: 20_000 });
}

// The images the run kept out of the book, each with the check's findings.
export async function pendingImages(page: Page) {
  const section = page.locator("details").filter({
    has: page.getByAltText("待处理插图"),
  });
  await section.locator("summary").click();
  return section;
}

// A figure image in the 创作 preview's loaded pages that has actually decoded.
export const previewShowsImage = (page: Page) =>
  framesShowImage(page, previewFrames(page));
export const readerShowsImage = (page: Page) =>
  framesShowImage(page, page.locator("foliate-view iframe"));
async function framesShowImage(
  page: Page,
  frames: ReturnType<Page["locator"]>,
) {
  for (const frame of await frames.all())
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
}

export const openReader = (page: Page) =>
  page.getByRole("button", { name: "阅读", exact: true }).click();
