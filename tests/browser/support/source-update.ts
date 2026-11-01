import { expect, type Locator, type Page } from "@playwright/test";
import { chooseNovelFile } from "./workflow";

// The dialog that compares a newer version of the novel with the book.

export type SourceDialog = Locator;
export type ChangeKind = "paragraph" | "remove-chapter";
const changeNames: Record<ChangeKind, RegExp> = {
  paragraph: /^修改段落/,
  "remove-chapter": /^删除章节/,
};

// Offers a newer version of the novel; returns the comparison dialog.
export async function offerNewSource(page: Page, name: string, text: string) {
  await chooseNovelFile(page, name, text, "newer");
  const dialog = page.getByRole("dialog", { name: "更新小说原文" });
  await expect(dialog).toBeVisible();
  return dialog;
}

// Treats the new file as additional or partial chapters.
export const partialFile = (dialog: SourceDialog) =>
  dialog.getByLabel("新版文件内容", { exact: true }).selectOption("append");
export const newChaptersAtEnd = (dialog: SourceDialog) =>
  dialog.getByLabel("新章节位置", { exact: true }).selectOption("end");

// Shows the comparison for one book chapter, by id.
export const compareChapter = (dialog: SourceDialog, chapterId: string) =>
  dialog.getByLabel("比较章节", { exact: true }).selectOption(chapterId);
// Shows the comparison for a chapter of the new file, by its order there
// (new-file chapters are listed first).
export const compareNewChapter = (dialog: SourceDialog, index: number) =>
  dialog.getByLabel("比较章节", { exact: true }).selectOption({ index });
// Matches the compared new chapter to this book chapter, by id.
export const matchChapter = (dialog: SourceDialog, chapterId: string) =>
  dialog.getByLabel("对应的原章节", { exact: true }).selectOption(chapterId);

const change = (dialog: SourceDialog, kind: ChangeKind) =>
  dialog.getByRole("checkbox", { name: changeNames[kind] });
export const takeChange = (dialog: SourceDialog, kind: ChangeKind) =>
  change(dialog, kind).check();
export const changeTaken = (dialog: SourceDialog, kind: ChangeKind) =>
  change(dialog, kind).isChecked();

export const planAnalysis = (dialog: SourceDialog) =>
  dialog
    .getByRole("checkbox", { name: "为改动的章节新建分析计划", exact: true })
    .check();

const applyButton = (dialog: SourceDialog) =>
  dialog.getByRole("button", { name: "应用原文更新", exact: true });
export const canApply = (dialog: SourceDialog) =>
  applyButton(dialog).isEnabled();
export async function applyUpdate(dialog: SourceDialog) {
  await applyButton(dialog).click();
  await expect(dialog).toBeHidden();
}
