import { test, expect } from "@playwright/test";
import { novelText } from "../fixtures/novel";
import { png } from "../fixtures/image";
import { after, laterClauses, leaks } from "../support/book";
import { illustrationReady } from "../../src/core/media";
import { previewCount, previewPage } from "./reader-helpers";
import { draft, library, savedDraft } from "./support/state";
import {
  adjustStyle,
  applyStyleFile,
  chooseTemplate,
  confirmIllustration,
  describeIllustration,
  editParagraph,
  exportEpub,
  importIllustration,
  importNovel,
  listedChapters,
  moveChapter,
  openProject,
  paragraphShown,
  previewCaptions,
  previewHeadingAlign,
  previewImageWidth,
  saveProject,
  saveStyle,
  selectChapter,
  setBookTitle,
  typeParagraph,
  undo,
} from "./support/workflow";
import { fitsWindow, showMode } from "./support/window";

const importDemo = (page: Parameters<typeof importNovel>[0]) =>
  importNovel(page, "示例小说.txt", novelText);

test("an unblurred paragraph edit survives immediate chapter reordering and draft recovery", async ({
  page,
}) => {
  const imported = await importDemo(page);
  const [first, second] = imported.chapters;
  await typeParagraph(page, 0, "编辑后保留的正文。");
  await moveChapter(page, "down");
  const moved = await savedDraft(
    page,
    (p) =>
      p.chapters[1].id === first.id &&
      p.chapters[1].blocks[0].text === "编辑后保留的正文。",
  );
  expect(moved.chapters.map((c) => c.id).slice(0, 2)).toEqual([
    second.id,
    first.id,
  ]);
  await page.reload();
  await expect.poll(() => listedChapters(page)).toContain(first.title);
  expect((await listedChapters(page)).slice(0, 2)).toEqual([
    second.title,
    first.title,
  ]);
  await selectChapter(page, first.title);
  expect(await paragraphShown(page, 0)).toBe("编辑后保留的正文。");
});

test("an imported TXT opens on its first chapter without a second indent", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const project = await importDemo(page);
  const chapter = project.chapters[0];
  const frame = await previewPage(page, chapter.title);
  await expect(
    frame.getByRole("heading", { name: chapter.title, exact: true }),
  ).toBeVisible();
  // A paragraph that keeps its own leading spaces is not indented again.
  const indented = chapter.blocks.find((b) => /^[\s\u3000]/.test(b.text))!;
  expect(
    await frame
      .locator("p")
      .filter({ hasText: indented.text.trim().slice(0, 20) })
      .evaluate((p) => getComputedStyle(p).textIndent),
  ).toBe("0px");
  expect(errors).toEqual([]);
});

test("partial EPUB export excludes later fiction and project snapshots survive undo and reopening", async ({
  page,
}, testInfo) => {
  const imported = await importDemo(page);
  await chooseTemplate(page, "modern");
  const project = await savedDraft(page, (p) => p.templateId === "modern");
  const epub = await exportEpub(page, { to: 0 });
  const first = project.chapters[0];
  expect(new Set(epub.blockIds)).toEqual(
    new Set(first.blocks.filter((b) => b.text).map((b) => b.id)),
  );
  expect(epub.text).toContain(first.blocks[0].text.trim());
  expect(
    leaks(await epub.allText(), laterClauses(project, after(project, 0))),
  ).toEqual([]);
  // Undo reverts the template choice; the export record stays.
  await undo(page);
  const saved = await saveProject(
    page,
    testInfo.outputPath("project.bookloom"),
  );
  expect(saved.project.templateId).toBe(imported.templateId);
  expect(saved.project.exports).toHaveLength(1);
  expect(saved.project.exports[0]).toMatchObject({
    chapterIds: [first.id],
    templateId: "modern",
  });
  expect(saved.project.exports[0].contentSnapshot.map((c) => c.id)).toEqual([
    first.id,
  ]);
  // Work done after saving stays on the shelf when the older file is opened.
  await chooseTemplate(page, "night");
  const later = await savedDraft(page, (p) => p.templateId === "night");
  await openProject(page, saved.path);
  const reopened = await savedDraft(page, (p) => p.id !== later.id);
  expect(reopened).toMatchObject({
    title: saved.project.title,
    templateId: imported.templateId,
    chapters: saved.project.chapters,
    exports: [{ chapterIds: [first.id], templateId: "modern" }],
  });
  expect((await library(page)).map((b) => b.id).sort()).toEqual(
    [later.id, reopened.id].sort(),
  );
});

test("the narrow workspace does not overflow and keeps the pages reachable", async ({
  page,
}) => {
  const project = await importDemo(page);
  await page.setViewportSize({ width: 720, height: 600 });
  for (const mode of ["text", "pictures", "design"] as const) {
    await showMode(page, mode);
    expect(await fitsWindow(page)).toBe(true);
  }
  await previewPage(page, project.chapters[0].title);
});

test("a shared style previews, applies, survives recovery and returns to a built-in template", async ({
  page,
}, testInfo) => {
  const imported = await importDemo(page);
  await setBookTitle(page, "海岸与灯塔".repeat(30));
  // A style named after a long title keeps a usable name.
  await saveStyle(page, testInfo.outputPath("long.bookloom-style"));
  const named = await savedDraft(page, (p) => !!p.stylePack);
  expect(named.stylePack!.name.length).toBeLessThanOrEqual(100);
  const choice = {
    paper: "#eaf2f6",
    headingAlign: "start",
    ornament: "❖",
  } as const;
  await adjustStyle(page, choice);
  const styled = await savedDraft(
    page,
    (p) => p.stylePack?.design.ornament === choice.ornament,
  );
  expect(styled.stylePack!.design).toMatchObject(choice);
  await expect.poll(() => previewHeadingAlign(page)).toContain("start");
  const style = await saveStyle(
    page,
    testInfo.outputPath("coast.bookloom-style"),
    "海岸书页",
  );
  expect(Object.keys(style.files)).toEqual(["style.json"]);
  const shared = await style.file("style.json")!.async("string");
  expect(
    imported.chapters
      .flatMap((c) => c.blocks)
      .filter((b) => b.text && shared.includes(b.text.trim().slice(0, 12))),
  ).toEqual([]);
  await chooseTemplate(page, "press");
  await savedDraft(page, (p) => !p.stylePack && p.templateId === "press");
  await applyStyleFile(page, testInfo.outputPath("coast.bookloom-style"));
  const applied = await savedDraft(
    page,
    (p) => p.stylePack?.name === "海岸书页",
  );
  expect(applied.stylePack!.design).toMatchObject(choice);
  await page.reload();
  await expect
    .poll(async () => (await draft(page))?.stylePack?.name)
    .toBe("海岸书页");
  await expect.poll(() => previewHeadingAlign(page)).toContain("start");
  await chooseTemplate(page, "modern");
  await savedDraft(page, (p) => !p.stylePack && p.templateId === "modern");
  await expect.poll(() => previewHeadingAlign(page)).not.toContain("start");
});

test("reviewed illustrations render in EPUB, persist with projects and require review after a source edit", async ({
  page,
}, testInfo) => {
  await importDemo(page);
  await importIllustration(page, "海岸.png", png);
  const added = await savedDraft(page, (p) => p.illustrations.length === 1);
  const illustration = added.illustrations[0];
  const ids = { asset: illustration.assetId, illustration: illustration.id };
  // Not shown before review.
  expect(await previewCount(page, "figure")).toBe(0);
  await describeIllustration(page, ids, {
    knowledge: "no-spoilers",
    caption: "灯塔与海岸",
    alt: "海岸插图",
  });
  await confirmIllustration(page);
  const reviewed = await savedDraft(page, (p) =>
    illustrationReady(p, p.illustrations[0]),
  );
  expect(reviewed.illustrations[0]).toMatchObject({
    caption: "灯塔与海岸",
    alt: "海岸插图",
  });
  // The reviewed illustration appears in the book page with its caption.
  await expect.poll(() => previewCaptions(page)).toEqual(["灯塔与海岸"]);
  await expect.poll(() => previewImageWidth(page, "海岸插图")).toBe(1);
  // Editing the paragraph it stands by takes it out until it is reviewed again.
  const at = reviewed.chapters[0].blocks.findIndex(
    (b) => b.id === reviewed.illustrations[0].position.blockId,
  );
  await editParagraph(page, at, "改写后的海岸段落。");
  await savedDraft(
    page,
    (p) =>
      p.chapters[0].blocks[at].text === "改写后的海岸段落。" &&
      !illustrationReady(p, p.illustrations[0]),
  );
  await showMode(page, "pictures");
  await expect.poll(() => previewCount(page, "figure")).toBe(0);
  await confirmIllustration(page);
  await savedDraft(page, (p) => illustrationReady(p, p.illustrations[0]));
  const saved = await saveProject(page, testInfo.outputPath("images.bookloom"));
  expect(saved.project.assets.map((a) => a.id)).toEqual([ids.asset]);
  expect(
    await saved.zip.file(`assets/${ids.asset}`)!.async("uint8array"),
  ).toEqual(png);
  await page.reload();
  await expect.poll(() => previewCaptions(page)).toEqual(["灯塔与海岸"]);
  await expect.poll(() => previewImageWidth(page, "海岸插图")).toBe(1);
});
