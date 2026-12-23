import { expect, type Page } from "@playwright/test";
import { previewFrames, previewPage } from "../reader-helpers";
import { openInspector } from "./window";

// The mood control stays disabled while a layout request runs.
const idle = (page: Page) =>
  expect(page.getByRole("combobox", { name: "风格", exact: true })).toBeEnabled(
    { timeout: 15_000 },
  );

// Asks the model for a layout, or for a revision of the one in use.
export async function requestLayout(page: Page, wishes: string) {
  await openInspector(page, "smart");
  await page.getByLabel("其他要求").fill(wishes);
  await page.getByRole("button", { name: /开始排版|修改排版/ }).click();
  await idle(page);
}

export async function resetLayout(page: Page) {
  await openInspector(page, "smart");
  await page.getByRole("button", { name: "恢复默认排版", exact: true }).click();
  await idle(page);
}

export const previousPage = (page: Page) =>
  page.getByRole("button", { name: "上一页", exact: true }).click();

// The parts of the heading in the loaded pages that reads as this
// title, or undefined while none does. Pages are searched on every call: the
// book adds and drops neighbouring pages as it turns.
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

// Where the pages end on the right of the window.
export const pagesRight = (page: Page) =>
  page.locator(".page-sheet").evaluate((e) => e.getBoundingClientRect().right);

// The page showing this source text, once a replaced copy of the book is gone.
// Leading spaces may be removed by the layout.
export async function shownPage(page: Page, text: string) {
  await expect(page.locator(".page-sheet foliate-view")).toHaveCount(1);
  return previewPage(page, text.trim());
}
