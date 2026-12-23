import { expect, type Page } from "@playwright/test";
import { calls } from "./desktop";
import { showMode } from "./window";

const dialog = (page: Page) =>
  page.getByRole("dialog", { name: "检查章节结构" });

export async function openStructureCheck(page: Page) {
  await showMode(page, "text");
  await page.getByRole("button", { name: "检查章节结构", exact: true }).click();
  await expect(dialog(page)).toBeVisible();
}

// Sends the possible headings to the model and waits for its decisions.
export async function checkStructure(page: Page) {
  const sent = async () =>
    (await calls(page, "codex_analyse")).filter((c) => c.kind === "structure")
      .length;
  const before = await sent();
  await dialog(page)
    .getByRole("button", { name: /开始检查|继续检查/ })
    .click();
  await expect.poll(sent).toBeGreaterThan(before);
  await expect(
    dialog(page).getByRole("button", { name: "取消检查", exact: true }),
  ).toHaveCount(0);
}

// Applies every suggestion the dialog offers.
export async function applyStructure(page: Page) {
  await dialog(page)
    .getByRole("button", { name: /^应用 \d+ 处调整$/ })
    .click();
  await expect(dialog(page)).toHaveCount(0);
}

export const undoByKeyboard = (page: Page) =>
  page.keyboard.press("ControlOrMeta+z");
