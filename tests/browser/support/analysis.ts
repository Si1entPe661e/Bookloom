import { expect, type Page } from "@playwright/test";
import type { ImageTask } from "../../../src/core/visual-schema";
import { bookShown } from "../reader-helpers";
import { savedDraft } from "./state";
import { openMenu } from "./window";

// Every lookup of the account, novel-settings and character screens lives here,
// so a copy or layout change touches one line.

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=",
  "base64",
);
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const dialog = (page: Page) => page.getByRole("dialog");

async function expand(page: Page, summary: string) {
  const details = page.locator("details", {
    has: page.getByText(summary, { exact: true }),
  });
  if (!(await details.evaluate((d) => (d as HTMLDetailsElement).open)))
    await page.getByText(summary, { exact: true }).click();
}

// Imports a TXT novel and waits for its pages and its draft.
export async function openNovel(page: Page, name: string, text: string) {
  await page.goto("/");
  await page.getByLabel("选择小说文件", { exact: true }).setInputFiles({
    name,
    mimeType: "text/plain",
    buffer: Buffer.from(text),
  });
  await bookShown(page);
  return savedDraft(page);
}

// Account dialog

// From the open book's menu, or the shelf's.
async function openAccount(page: Page) {
  const shelf = button(page, "主菜单");
  await expect(shelf.or(button(page, "更多操作"))).toBeVisible();
  if (await shelf.isVisible()) {
    await shelf.click();
    await page
      .getByRole("menuitem", { name: "账户与模型", exact: true })
      .click();
  } else await openMenu(page, "账户与模型");
}
const connectButton = (page: Page) =>
  dialog(page).getByRole("button", { name: /^(连接 ChatGPT|刷新连接)$/ });
const refreshButton = (page: Page) =>
  dialog(page).getByRole("button", { name: "刷新连接", exact: true });
const closeAccount = (page: Page) =>
  dialog(page).getByRole("button", { name: "完成", exact: true }).click();

// Connects the account; it stays open when there is no subscription login yet.
export async function connectAccount(page: Page, { close = true } = {}) {
  await openAccount(page);
  await connectButton(page).click();
  await expect(refreshButton(page)).toBeVisible();
  if (close) await closeAccount(page);
}
export const startLogin = (page: Page) =>
  dialog(page)
    .getByRole("button", { name: "登录 ChatGPT", exact: true })
    .click();
export const cancelLogin = (page: Page) =>
  dialog(page).getByRole("button", { name: "取消登录", exact: true }).click();

// Which account actions the open dialog offers right now.
export async function accountActions(page: Page) {
  const connect = connectButton(page);
  const login = dialog(page).getByRole("button", { name: "登录 ChatGPT" });
  return {
    connect: (await connect.count()) > 0 && (await connect.isEnabled()),
    login: (await login.count()) > 0 && (await login.isEnabled()),
  };
}
export async function showAccount(page: Page) {
  await openAccount(page);
  await expect(dialog(page)).toBeVisible();
}

// What the account dialog reports for text analysis and image generation.
export async function accountCapabilities(page: Page) {
  await openAccount(page);
  const value = (term: string) =>
    dialog(page)
      .locator("dl > div", { has: page.getByText(term, { exact: true }) })
      .getByRole("definition")
      .innerText();
  const result = {
    text: await value("文本分析"),
    image: await value("图片生成"),
  };
  await closeAccount(page);
  return result;
}

export const pageText = (page: Page) => page.locator("body").innerText();

// Novel settings: facts and art choices

export async function openSettings(page: Page) {
  await openMenu(page, "小说设定");
  await page.getByRole("tab", { name: "原文设定", exact: true }).click();
}
// Sets the reading boundary of analysis and images to after this paragraph.
export const readTo = (page: Page, blockId: string) =>
  page.getByLabel("分析到").selectOption(blockId);
export async function analyse(page: Page, blockId: string) {
  await readTo(page, blockId);
  await button(page, "分析当前范围").click();
}
export const cancelProduction = (page: Page) =>
  button(page, "取消制作").click();

// Picks another novel while a request runs, and waits until the app has said
// that the open book stays.
export async function trySwitchBook(page: Page) {
  await page.getByLabel("选择小说文件", { exact: true }).setInputFiles({
    name: "另一本.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("第一章 开始\n另一本书。"),
  });
  await expect(page.getByRole("alert")).toBeVisible();
}
export const canUndo = (page: Page) => button(page, "撤销上一步").isEnabled();
export const undo = (page: Page) => button(page, "撤销上一步").click();

const fact = (page: Page, value: string) =>
  page.getByRole("article").filter({ hasText: value });
export const factShown = (page: Page, value: string) =>
  fact(page, value).isVisible();
export const confirmFact = (page: Page, value: string) =>
  fact(page, value).getByRole("button", { name: "确认", exact: true }).click();
export async function correctFact(
  page: Page,
  value: string,
  correction: { value: string; storyTime: string },
) {
  await fact(page, value).getByRole("button", { name: "修正" }).click();
  await page.getByLabel("设定内容").fill(correction.value);
  await page.getByLabel("故事时间", { exact: true }).fill(correction.storyTime);
  await button(page, "保存并确认").click();
}
export async function addArtChoice(page: Page, label: string, value: string) {
  await button(page, "添加美术设定").click();
  await page.getByLabel("美术设定名称").fill(label);
  await page.getByLabel("美术设定内容").fill(value);
  await dialog(page).getByRole("button", { name: "添加", exact: true }).click();
}

// Characters and images

export const openCharacters = (page: Page) =>
  page.getByRole("tab", { name: "人物与插图", exact: true }).click();
export const selectedCharacter = (page: Page) =>
  page.getByLabel("制作人物").inputValue();
export const chooseCharacter = (page: Page, entityId: string) =>
  page.getByLabel("制作人物").selectOption(entityId);
export const selectedState = (page: Page) =>
  page.getByLabel("人物剧情状态").inputValue();
export const canAddState = (page: Page) =>
  button(page, "添加人物状态").isEnabled();

export async function addCharacterArt(
  page: Page,
  label: string,
  value: string,
) {
  await expand(page, "美术设定与别名");
  await page.getByLabel("人物美术设定名称").fill(label);
  await page.getByLabel("人物美术设定内容").fill(value);
  await button(page, "添加美术设定").click();
}
export async function editCharacterArt(
  page: Page,
  label: string,
  value: string,
) {
  await expand(page, "美术设定与别名");
  await page.getByLabel(`修改美术设定 ${label}`).click();
  await page.getByLabel("修改美术设定内容").fill(value);
  await button(page, "保存修改").click();
}

type StateForm = {
  label?: string;
  storyTime?: string;
  // The last paragraph the state may be drawn at.
  until?: string;
  // Fact values to leave out of the state.
  without?: string[];
};
async function fillState(page: Page, form: StateForm) {
  const d = dialog(page);
  if (form.label !== undefined)
    await d.getByLabel("人物状态名称").fill(form.label);
  if (form.storyTime !== undefined)
    await d.getByLabel("人物状态故事时间").fill(form.storyTime);
  if (form.until) {
    await d.getByLabel("限制状态最晚位置").check();
    await d.getByLabel("最晚使用位置段落").selectOption(form.until);
  }
  // A fact the state may no longer use disappears from the list once cleared.
  for (const value of form.without || [])
    await d.getByRole("checkbox", { name: value, checked: true }).click();
  await d.getByRole("button", { name: "保存人物状态", exact: true }).click();
}
export async function addState(page: Page, form: StateForm) {
  await button(page, "添加人物状态").click();
  await fillState(page, form);
}
// Edits the selected state, or the named one from the version list.
export async function editState(page: Page, form: StateForm, label?: string) {
  if (label) {
    await expand(page, "人物状态与版本");
    await page.getByLabel(`编辑状态 ${label}`).click();
  } else await page.getByLabel("修改人物状态").click();
  await fillState(page, form);
}

export async function splitIdentity(
  page: Page,
  name: string,
  // Fact values to move, or every fact and art choice.
  move: string[] | "all",
) {
  await button(page, "合并或拆分人物").click();
  const d = dialog(page);
  await d.getByLabel("人物校正方式").selectOption("split");
  await d.getByLabel("拆分后人物名称").fill(name);
  if (move === "all")
    for (const check of await d.getByRole("checkbox").all())
      await check.check();
  else
    for (const value of move)
      await d.getByRole("checkbox", { name: value, exact: true }).check();
  await d.getByRole("button", { name: "确认人物校正", exact: true }).click();
}
// Merges the selected character into another one.
export async function mergeIdentity(page: Page, intoEntityId: string) {
  await button(page, "合并或拆分人物").click();
  const d = dialog(page);
  await d.getByLabel("人物校正方式").selectOption("merge");
  await d.getByLabel("合并到人物").selectOption(intoEntityId);
  await d.getByRole("button", { name: "确认人物校正", exact: true }).click();
}

export const chooseImageKind = (page: Page, kind: ImageTask["kind"]) =>
  page.getByLabel("图片类型").selectOption(kind);
export async function generateImage(
  page: Page,
  { composition = "", references = [] as string[] } = {},
) {
  const group = page.getByRole("group", { name: /已确认的本状态参考/ });
  for (const name of references)
    await group.getByRole("checkbox", { name }).check();
  await page.getByLabel("图片构图").fill(composition);
  await button(page, "生成一张候选").click();
}
// Names of the reviewed references the next request may use.
export async function offeredReferences(page: Page) {
  const group = page.getByRole("group", { name: /已确认的本状态参考/ });
  if (!(await group.count())) return [];
  return (await group.locator("label").allInnerTexts()).map((t) => t.trim());
}
export async function importReference(page: Page, name: string) {
  await page
    .getByLabel("选择人物参考图片")
    .setInputFiles({ name, mimeType: "image/png", buffer: png });
}
// Images in the result list that actually render.
export const resultImages = (page: Page) =>
  page.getByRole("article").getByRole("img").count();

const importedResult = (page: Page, assetName: string) =>
  page
    .getByRole("article")
    .filter({ has: page.getByText(assetName, { exact: true }) });

async function confirmChecks(page: Page) {
  for (const check of await dialog(page).getByRole("checkbox").all())
    await check.check();
  await dialog(page)
    .getByRole("button", { name: "确认图片", exact: true })
    .click();
}
// Reviews the newest generated image, passing every check.
export async function reviewImage(page: Page) {
  await button(page, "审阅图片").first().click();
  await confirmChecks(page);
}
// Opens the review of an imported or re-reviewed reference.
export async function openReferenceReview(page: Page, assetName: string) {
  await importedResult(page, assetName)
    .getByRole("button", { name: "审阅参考图", exact: true })
    .click();
  const confirm = dialog(page).getByRole("button", {
    name: "确认图片",
    exact: true,
  });
  return {
    canConfirm: () => confirm.isEnabled(),
    confirm: () => confirmChecks(page),
  };
}
export async function reviewReference(page: Page, assetName: string) {
  await (await openReferenceReview(page, assetName)).confirm();
}
// Offers an existing image for review as a reference of the selected state.
export async function reuseForCurrentState(
  page: Page,
  asset: { name: string; imported: boolean },
) {
  if (asset.imported)
    await importedResult(page, asset.name)
      .getByRole("button", { name: "改用于当前状态", exact: true })
      .click();
  else await button(page, `用作当前状态的参考图 ${asset.name}`).click();
}

// Ids of the assets whose bytes are kept in the saved draft.
export const savedAssetBytes = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<string[]>((resolve, reject) => {
        const open = indexedDB.open("keyval-store");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const request = open.result
            .transaction("keyval")
            .objectStore("keyval")
            .get("bookloom-workspace-v1");
          request.onerror = () => reject(request.error);
          request.onsuccess = () => {
            const bytes = (request.result?.assetBytes || {}) as Record<
              string,
              Uint8Array
            >;
            resolve(Object.keys(bytes).filter((id) => bytes[id]?.length));
          };
        };
      }),
  );
