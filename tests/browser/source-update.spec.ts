import { projectSchema, type Project } from "../../src/core/model";
import { expect, test } from "@playwright/test";
import { connectAccount } from "./support/analysis";
import { calls, desktop } from "./support/desktop";
import { draft, savedDraft } from "./support/state";
import {
  applyUpdate,
  canApply,
  changeTaken,
  compareChapter,
  compareNewChapter,
  matchChapter,
  newChaptersAtEnd,
  offerNewSource,
  partialFile,
  planAnalysis,
  takeChange,
} from "./support/source-update";
import {
  exportSourceVersion,
  importNovel,
  paragraphShown,
  saveProject,
  typeParagraph,
  undo,
  useEditor,
} from "./support/workflow";

const raw =
  "第一章 初见\n林舟穿着灰色旧外套。\n林舟走进码头。\n第二章 后来\n林舟在雨中等船。";
const start = (page: Parameters<typeof importNovel>[0], text = raw) =>
  importNovel(page, "雨舟.txt", text);
const texts = (p: Project) =>
  p.chapters.map((c) => c.blocks.map((b) => b.text));

test.beforeEach(async ({ page }) => {
  await useEditor(page);
});

test("source comparison preserves an unblurred edit, archives each original and supports undo and recovery", async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const imported = await start(page);
  const edited = "林舟穿着手工校正的灰色外套。";
  await typeParagraph(page, 0, edited);
  const newer =
    raw.replace("灰色旧外套", "红色雨衣") + "\n第三章 渡河\n林舟登上木船。";
  const dialog = await offerNewSource(page, "雨舟新版.txt", newer);
  // The edited paragraph is compared as it stands and kept unless chosen.
  await expect(dialog).toContainText(edited);
  expect(await changeTaken(dialog, "paragraph")).toBe(false);
  await applyUpdate(dialog);
  const updated = await savedDraft(page, (p) => p.chapters.length === 3);
  expect(updated.chapters[0].blocks[0].text).toBe(edited);
  expect(updated.chapters[2].blocks.map((b) => b.text)).toEqual([
    "林舟登上木船。",
  ]);
  const saved = await saveProject(
    page,
    info.outputPath("source-history.bookloom"),
  );
  expect(saved.project.schemaVersion).toBe(
    projectSchema.shape.schemaVersion.value,
  );
  expect(saved.project.sourceHistory).toHaveLength(1);
  expect(await saved.zip.file("source/original")!.async("string")).toBe(raw);
  expect(
    await saved.zip
      .file(`source/versions/${saved.project.sourceHistory[0].source.sha256}`)!
      .async("string"),
  ).toBe(newer);
  await undo(page);
  const undone = await savedDraft(page, (p) => p.chapters.length === 2);
  expect(undone.chapters.map((c) => c.id)).toEqual(
    imported.chapters.map((c) => c.id),
  );
  expect(undone.chapters[0].blocks[0].text).toBe(edited);
  await page.reload();
  expect(await paragraphShown(page, 0)).toBe(edited);
  // The archived version stays available after recovery.
  expect(await exportSourceVersion(page, "雨舟新版.txt")).toBe(newer);
  expect(errors).toEqual([]);
});

test("a reviewed conflicting replacement changes the stable paragraph and a partial append keeps omitted chapters", async ({
  page,
}) => {
  const imported = await start(page);
  await typeParagraph(page, 0, "林舟穿着白衬衣。");
  const dialog = await offerNewSource(
    page,
    "雨舟新版.txt",
    "第一章 初见\n林舟穿着绿色雨衣。\n林舟走进码头。\n第三章 渡河\n林舟登船。",
  );
  await partialFile(dialog);
  await takeChange(dialog, "paragraph");
  await newChaptersAtEnd(dialog);
  await applyUpdate(dialog);
  const updated = await savedDraft(page, (p) => p.chapters.length === 3);
  // The omitted chapter stays in place; the new one goes to the end.
  expect(updated.chapters.slice(0, 2).map((c) => c.id)).toEqual(
    imported.chapters.map((c) => c.id),
  );
  expect(updated.chapters[1].blocks.map((b) => b.text)).toEqual(
    imported.chapters[1].blocks.map((b) => b.text),
  );
  expect(updated.chapters[2].blocks.map((b) => b.text)).toEqual(["林舟登船。"]);
  // The chosen replacement keeps the paragraph's identity.
  expect(updated.chapters[0].blocks[0]).toMatchObject({
    id: imported.chapters[0].blocks[0].id,
    text: "林舟穿着绿色雨衣。",
  });
});

test("missing chapters are retained by default and require an explicit deletion selection", async ({
  page,
}) => {
  const imported = await start(page);
  const shorter = "第一章 初见\n林舟穿着灰色旧外套。\n林舟走进码头。";
  let dialog = await offerNewSource(page, "雨舟新版.txt", shorter);
  await compareChapter(dialog, imported.chapters[1].id);
  expect(await changeTaken(dialog, "remove-chapter")).toBe(false);
  await applyUpdate(dialog);
  await savedDraft(page, (p) => p.sourceHistory.length === 1);
  expect(texts((await draft(page))!)).toEqual(texts(imported));
  await undo(page);
  dialog = await offerNewSource(page, "雨舟新版.txt", shorter);
  await compareChapter(dialog, imported.chapters[1].id);
  await takeChange(dialog, "remove-chapter");
  await applyUpdate(dialog);
  const removed = await savedDraft(page, (p) => p.chapters.length === 1);
  expect(removed.chapters[0].id).toBe(imported.chapters[0].id);
  await undo(page);
  const restored = await savedDraft(page, (p) => p.chapters.length === 2);
  expect(texts(restored)).toEqual(texts(imported));
});

test("duplicate chapter names require an explicit match and stay usable at a narrower desktop width", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  const imported = await start(
    page,
    "第一章 初见\n林舟来过这里。\n第一章 初见\n林舟再次来访。",
  );
  const dialog = await offerNewSource(
    page,
    "雨舟新版.txt",
    "第一章 初见\n林舟第一次来访。",
  );
  expect(await canApply(dialog)).toBe(false);
  await compareNewChapter(dialog, 0);
  await matchChapter(dialog, imported.chapters[0].id);
  await expect.poll(() => canApply(dialog)).toBe(true);
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  await applyUpdate(dialog);
  const updated = await savedDraft(page, (p) => p.sourceHistory.length === 1);
  expect(updated.chapters.map((c) => c.id)).toEqual(
    imported.chapters.map((c) => c.id),
  );
  expect(texts(updated)).toEqual([["林舟第一次来访。"], ["林舟再次来访。"]]);
});

test("incremental analysis is drafted for changed chapters without submitting a model request", async ({
  page,
}) => {
  await desktop(page, (call) => {
    if (call.command === "codex_analyse") throw new Error("Unexpected request");
  });
  await start(page);
  await connectAccount(page);
  const dialog = await offerNewSource(
    page,
    "雨舟新版.txt",
    "第三章 渡河\n林舟登船。",
  );
  await partialFile(dialog);
  await planAnalysis(dialog);
  await applyUpdate(dialog);
  const updated = await savedDraft(
    page,
    (p) => p.chapters.length === 3 && p.production.plans.length === 1,
  );
  const added = updated.chapters.find((c) => c.title === "第三章 渡河")!;
  const [plan] = updated.production.plans;
  expect(plan.status).toBe("draft");
  expect(plan.items.length).toBeGreaterThan(0);
  expect(
    plan.items.every(
      (item) => item.kind === "analysis" && item.chapterId === added.id,
    ),
  ).toBe(true);
  expect(await calls(page, "codex_analyse")).toEqual([]);
});

test("a new raw source version can be archived even when only line endings changed", async ({
  page,
}) => {
  const imported = await start(page);
  const crlf = raw.replaceAll("\n", "\r\n");
  const dialog = await offerNewSource(page, "雨舟新版.txt", crlf);
  expect(await canApply(dialog)).toBe(true);
  await applyUpdate(dialog);
  const updated = await savedDraft(page, (p) => p.sourceHistory.length === 1);
  expect(texts(updated)).toEqual(texts(imported));
  expect(await exportSourceVersion(page, "雨舟新版.txt")).toBe(crlf);
});
