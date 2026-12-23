import { expect, type Page } from "@playwright/test";

// The book window and its parts: the four modes, the menu, the sidebar and the
// inspector. Every name shared by the tests is looked up here once.

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
// One choice of a group that always shows all of them.
export const choice = (page: Page, group: string, name: string | RegExp) =>
  page
    .getByRole("radiogroup", { name: group, exact: true })
    .getByRole("radio", { name, exact: typeof name === "string" });
export async function choose(page: Page, group: string, name: string | RegExp) {
  const option = choice(page, group, name);
  if ((await option.getAttribute("aria-checked")) !== "true")
    await option.click();
  await expect(option).toHaveAttribute("aria-checked", "true");
}

export type Mode = "read" | "design" | "pictures" | "text";
const modeNames: Record<Mode, string> = {
  read: "阅读",
  design: "排版",
  pictures: "插图",
  text: "正文",
};
export async function showMode(page: Page, mode: Mode) {
  await expect(button(page, "更多操作")).toBeVisible();
  // The novel's settings are entered from the menu and left for the pictures.
  const leave = button(page, "插图");
  if (await leave.isVisible()) await leave.click();
  await choose(page, "视图", modeNames[mode]);
}

export async function openMenu(page: Page, item: string) {
  await button(page, "更多操作").click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
}

const sidebar = (page: Page) =>
  page.getByRole("complementary", { name: "阅读侧栏" });
// Opens the sidebar beside the pages on one of its lists.
export async function openSidebar(
  page: Page,
  panel: "目录" | "搜索" | "书签" | "笔记" = "目录",
) {
  if (!(await sidebar(page).isVisible()))
    await button(page, "展开侧栏").click();
  await choose(page, "阅读工具", panel);
  return sidebar(page);
}

// The settings beside the pages: the book's style, the model's layout, making
// pictures, or pictures from files.
const inspectors = {
  style: ["design", "排版方式", "样式"],
  smart: ["design", "排版方式", "智能排版"],
  create: ["pictures", "插图来源", "生成"],
  files: ["pictures", "插图来源", "图片"],
} as const;
export async function openInspector(page: Page, tab: keyof typeof inspectors) {
  const [mode, group, name] = inspectors[tab];
  await showMode(page, mode);
  const show = button(page, "展开设置");
  if (await show.isVisible()) await show.click();
  await choose(page, group, name);
}

// Nothing on the page is wider than the window.
export const fitsWindow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
