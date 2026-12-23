import { expect, type Page } from "@playwright/test";
import { bookShown, previewFrames } from "../reader-helpers";
import { calls } from "./desktop";
import { choice, openInspector, openMenu } from "./window";

// Opens a TXT or EPUB novel from the shelf; its pages are shown.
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

// Opens a saved .bookloom project from the shelf.
export async function openProjectFile(page: Page, bytes: Uint8Array) {
  await page.goto("/");
  await page.getByLabel("选择项目文件", { exact: true }).setInputFiles({
    name: "project.bookloom",
    mimeType: "application/zip",
    buffer: Buffer.from(bytes),
  });
  await bookShown(page);
}

// Connects the ChatGPT account from the open book.
export async function connectAccount(page: Page) {
  const before = (await calls(page, "codex_connect")).length;
  await openMenu(page, "账户与模型");
  const dialog = page.getByRole("dialog", { name: "账户与模型" });
  await dialog
    .getByRole("button", { name: /^(连接 ChatGPT|刷新连接)$/ })
    .click();
  await expect
    .poll(async () => (await calls(page, "codex_connect")).length)
    .toBeGreaterThan(before);
  await expect(dialog.getByRole("status")).toBeVisible();
  await dialog.getByRole("button", { name: "关闭", exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

export async function setRequestLimit(page: Page, limit: number) {
  await openInspector(page, "create");
  await page.getByText("模型与请求上限", { exact: true }).click();
  await page.getByLabel("本书请求上限", { exact: true }).fill(String(limit));
}

// Runs one-step illustration for the current chapter and waits until the run
// has ended. The scope control stays disabled while it runs.
export async function generateIllustrations(page: Page) {
  const scope = choice(page, "插图范围", "本章");
  await openInspector(page, "create");
  await expect(scope).toBeEnabled();
  await page.getByRole("button", { name: "生成插图", exact: true }).click();
  await expect(scope).toBeEnabled({ timeout: 20_000 });
}

// The images the run kept out of the book, each with the check's findings.
export const pendingImages = (page: Page) =>
  page.locator("section").filter({ has: page.getByAltText("待处理插图") });

// Whether a figure image in the loaded pages has actually decoded.
export async function pagesShowImage(page: Page) {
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
}
