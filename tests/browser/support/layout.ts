import { expect, type Page } from "@playwright/test";
import { previewFrames, previewPage } from "../reader-helpers";
import { creationTab } from "./creation";

// The mood control stays disabled while a layout request runs.
const idle = (page: Page) =>
  expect(page.getByLabel("风格")).toBeEnabled({ timeout: 15_000 });

// Asks the model for a layout, or for a revision of the one in use.
export async function requestLayout(page: Page, wishes: string) {
  await creationTab(page, "layout");
  await page.getByLabel("其他要求").fill(wishes);
  await page.getByRole("button", { name: /开始排版|修改排版/ }).click();
  await idle(page);
}

export async function resetLayout(page: Page) {
  await page.getByRole("button", { name: "恢复默认排版", exact: true }).click();
  await idle(page);
}

export const previousPage = (page: Page) =>
  page.getByRole("button", { name: "上一页", exact: true }).click();

// The parts of the heading in the preview's loaded pages that reads as this
// title, or undefined while none does. Pages are searched on every call: the
// preview adds and drops neighbouring pages as it turns.
export async function headingParts(page: Page, title: string) {
  const plain = (text: string) => text.replace(/\s+/g, "");
  for (const frame of await previewFrames(page).all()) {
    const parts = await frame
      .contentFrame()
      .locator("h1, h2")
      .evaluateAll(
        (headings, title) =>
          headings
            .filter((h) => h.textContent!.replace(/\s+/g, "") === title)
            .map((h) => [...h.children].map((c) => c.textContent || ""))[0],
        plain(title),
      )
      .catch(() => undefined);
    if (parts) return parts;
  }
}

const preview = (page: Page) => page.getByLabel("书籍预览");
// Where the preview ends on the right of the window.
export const previewRight = (page: Page) =>
  preview(page).evaluate((e) => e.getBoundingClientRect().right);

// The preview page showing this source text, once a replaced view is gone.
// Leading spaces may be removed by the layout.
export async function shownPage(page: Page, text: string) {
  await expect(preview(page)).toHaveCount(1);
  return previewPage(page, text.trim());
}
