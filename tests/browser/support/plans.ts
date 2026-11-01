import { expect, type Page } from "@playwright/test";
import type { Project } from "../../../src/core/model";
import { savedDraft } from "./state";

type Tab = "facts" | "visuals" | "diagrams" | "plans";
const tabs: Record<Tab, string> = {
  facts: "原文设定",
  visuals: "人物与插图",
  diagrams: "地图与关系图",
  plans: "制作计划",
};

// Opens a part of the editor's novel settings.
export async function openSettings(page: Page, tab: Tab) {
  await page.getByRole("button", { name: "小说设定", exact: true }).click();
  await page.getByRole("tab", { name: tabs[tab], exact: true }).click();
}

const button = (page: Page, name: string | RegExp) =>
  page.getByRole("button", { name, exact: typeof name === "string" });
const draftPlan = (p: Project) => p.production.plans.at(-1);

// A new plan that analyses every chapter, approved with this request limit.
export async function planAnalysis(page: Page, limit: number) {
  await openSettings(page, "plans");
  await button(page, "新建计划").click();
  await button(page, "加入章节分析").click();
  await savedDraft(page, (p) => !!draftPlan(p)?.items.length);
  await approvePlan(page, limit);
}

export async function approvePlan(page: Page, limit?: number) {
  if (limit) await page.getByLabel("本计划请求上限").fill(String(limit));
  await button(page, "确认计划").click();
}

export const setTimeLimit = (page: Page, minutes: number) =>
  page.getByLabel("计划执行时间上限").fill(String(minutes));

// Starts or continues the open plan.
export const runPlan = (page: Page) =>
  button(page, /^(执行计划|继续计划)$/).click();
export const pausePlan = (page: Page) => button(page, "暂停后续任务").click();
export const stopPlan = (page: Page) => button(page, "停止计划").click();

const planItem = (page: Page, label: string) =>
  page.getByRole("listitem").filter({ hasText: label });

// Opens what a finished plan item made, from the plan.
export async function reviewPlanItem(page: Page, label: string) {
  await openSettings(page, "plans");
  await planItem(page, label).getByRole("button", { name: /^查看/ }).click();
}

export const confirmFact = (page: Page, value: string) =>
  page
    .getByRole("article")
    .filter({ hasText: value })
    .getByRole("button", { name: "确认", exact: true })
    .click();

// Asks for another attempt at an interrupted item and accepts the repeat.
export async function retryPlanItem(page: Page, label: string) {
  await planItem(page, label).getByRole("button", { name: "重试" }).click();
  await page
    .getByRole("dialog", { name: "重试" })
    .getByRole("button", { name: "重试", exact: true })
    .click();
}

// Performs an action the app should refuse, and waits for the refusal to be
// shown: an alert that was not there before.
export async function refused(page: Page, action: () => Promise<unknown>) {
  const alerts = () => page.getByRole("alert").allTextContents();
  const before = await alerts();
  await action();
  await expect
    .poll(async () => (await alerts()).filter((t) => !before.includes(t)))
    .not.toEqual([]);
}

async function describeImage(page: Page, kind: "cover", composition: string) {
  await openSettings(page, "visuals");
  await page.getByLabel("图片类型").selectOption(kind);
  await page.getByLabel("图片构图").fill(composition);
}
export async function planImage(
  page: Page,
  kind: "cover",
  composition: string,
) {
  await describeImage(page, kind, composition);
  await button(page, "加入制作计划").click();
  await savedDraft(page, (p) =>
    p.production.plans.some((plan) =>
      plan.items.some(
        (i) => i.kind !== "analysis" && i.composition === composition,
      ),
    ),
  );
  await openSettings(page, "plans");
}
export async function generateImage(
  page: Page,
  kind: "cover",
  composition: string,
) {
  await describeImage(page, kind, composition);
  await button(page, "生成一张候选").click();
}

// Reviews the newest generated image, confirming every check.
export async function confirmImage(page: Page) {
  await openSettings(page, "visuals");
  await button(page, "审阅图片").last().click();
  const dialog = page.getByRole("dialog", { name: "审阅图片" });
  for (const box of await dialog.getByRole("checkbox").all()) await box.check();
  await dialog.getByRole("button", { name: "确认图片", exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

// Tries to remove the book from the shelf; returns the dialog left open when
// the removal is refused.
export async function removeFromShelf(page: Page, title: string) {
  await button(page, "书架").click();
  await button(page, `移除《${title}》`).click();
  const dialog = page.getByRole("dialog", { name: "从书架移除" });
  await dialog.getByRole("button", { name: "移除书籍", exact: true }).click();
  return dialog;
}
export const cancelDialog = (page: Page) =>
  page
    .getByRole("dialog")
    .getByRole("button", { name: "取消", exact: true })
    .click();
export const openFromShelf = (page: Page, title: string) =>
  button(page, `阅读《${title}》`).click();
