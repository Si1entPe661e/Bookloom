import { test, expect, type Page } from "@playwright/test";
import type { Project } from "../../src/core/model";
import { illustrationReady } from "../../src/core/media";
import { after, laterClauses, leaks } from "../support/book";
import { bookShown, previewCount, previewPage } from "./reader-helpers";
import { calls, desktop, type ModelCall } from "./support/desktop";
import { draft, savedDraft } from "./support/state";
import {
  connectAccount,
  creationTab,
  generateIllustrations,
  importNovel,
  leaveEditor,
  openCreation,
  openEditor,
  openReader,
  pendingImages,
  previewShowsImage,
  readerShowsImage,
  setAuthor,
  undo,
} from "./support/creation";

const novel =
  "第一章 初见\n林舟有一双黑色眼睛。\n林舟穿着灰色旧外套，沿着码头向前走。\n第二章 归来\n多年后，林舟脸上有一道伤疤，换上红色制服。";
const issue = "衣着与原文不符";

// Reads, summarises, designs and checks the way the model would, from the
// request data; with `reject` the check fails.
function model(call: ModelCall, arg: { reject: boolean; issue: string }) {
  const d = call.data;
  type Row = { id?: string; subject: string; category: string; detail: string };
  if (call.kind === "observations")
    return {
      observations: d.slices.map(
        (s: { blockId: string; start: number; text: string }) => ({
          subject: "林舟",
          category: s.text.includes("眼睛") ? "appearance" : "state",
          key: "appearance",
          detail: s.text,
          storyTime: null,
          evidence: [{ blockId: s.blockId, start: s.start, quote: s.text }],
        }),
      ),
    };
  if (call.kind === "notes")
    return {
      notes: (d.observations || d.notes).map(
        (o: Row & { sourceIds?: string[] }) => ({
          subject: o.subject,
          category: o.category,
          detail: o.detail,
          sourceIds: o.sourceIds || [o.id],
        }),
      ),
    };
  if (call.kind === "scene") {
    const passage = d.passage.map((b: { text: string }) => b.text).join("");
    const notes = d.notes as (Row & { sourceIds: string[] })[];
    return {
      composition: passage,
      style: "水彩",
      sourceIds: notes.flatMap((n) => n.sourceIds),
      characters: [
        {
          subject: "林舟",
          depiction: "黑色眼睛，灰色旧外套",
          appearanceSourceIds: d.appearance.map((o: { id: string }) => o.id),
          stateSourceIds: notes
            .filter((n) => n.category === "state" && passage.includes(n.detail))
            .flatMap((n) => n.sourceIds),
        },
      ],
    };
  }
  if (call.kind === "critic")
    return {
      plot: true,
      identity: true,
      state: !arg.reject,
      spoilers: !arg.reject,
      style: true,
      quality: true,
      issues: arg.reject ? [arg.issue] : [],
    };
}

async function start(page: Page, reject = false) {
  await desktop(page, model, { reject, issue });
  await importNovel(page, "雨舟.txt", novel);
  await openCreation(page);
  await creationTab(page, "illustrations");
  await connectAccount(page);
  return (await savedDraft(page))!;
}
const ready = (p: Project) =>
  p.illustrations.filter((i) => illustrationReady(p, i));

test("一次操作完成阅读、设计、实际图片检查和插入，再次制作复用记录", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const p = await start(page);
  // The default position is the end of the open chapter.
  const boundary = after(p, 0);
  await generateIllustrations(page);
  const made = await savedDraft(page, (d) => ready(d).length === 1);
  expect(ready(made)[0].position).toEqual(boundary);
  await expect.poll(() => previewShowsImage(page)).toBe(true);

  const sent = await calls(page);
  const reads = sent.filter((c) => c.kind === "observations");
  const chapter = new Set(p.chapters[0].blocks.map((b) => b.id));
  // Only the illustrated chapter is read; it is the first, so nothing earlier.
  expect(reads.length).toBeGreaterThan(0);
  for (const r of reads)
    for (const s of r.data.slices) expect(chapter.has(s.blockId)).toBe(true);
  const later = laterClauses(p, boundary);
  const scene = sent.find((c) => c.kind === "scene")!;
  expect(JSON.stringify(scene.data)).toContain(p.chapters[0].blocks[1].text);
  for (const c of sent.filter(
    (c) =>
      ["scene", "critic"].includes(c.kind) || c.command === "codex_generate",
  ))
    expect(leaks(String(c.args.prompt), later)).toEqual([]);
  // The check looked at the generated picture itself.
  const critic = sent.find((c) => c.kind === "critic")!;
  expect((critic.args.references as string[])[0]).toMatch(
    /^data:image\/png;base64,/,
  );

  await generateIllustrations(page);
  expect(await calls(page)).toHaveLength(sent.length);
  expect(ready((await draft(page))!)).toHaveLength(1);

  await page.reload();
  await expect.poll(() => previewShowsImage(page)).toBe(true);
  // A narrow window keeps the page within its width.
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await openReader(page);
  await bookShown(page);
  await expect.poll(() => readerShowsImage(page)).toBe(true);
  expect(errors).toEqual([]);
});

test("本书请求用完时停下，提高上限后继续生成，不重发已完成的请求", async ({
  page,
}) => {
  await start(page);
  const requests = async () =>
    (await calls(page)).filter((c) =>
      ["codex_analyse", "codex_generate"].includes(c.command),
    );
  await page.getByText("设置", { exact: true }).click();
  await page.getByLabel("本书请求上限", { exact: true }).fill("2");
  await generateIllustrations(page);
  const stopped = await savedDraft(page, (d) => d.creation.records.length > 0);
  // The book limit, not a separate per-run limit, stopped the run.
  expect(stopped.production.requestLimit).toBe(2);
  expect(stopped.creation.records).toHaveLength(2);
  expect(await requests()).toHaveLength(2);
  expect(ready(stopped)).toEqual([]);
  await page.screenshot({ path: "output/playwright/creation-limit.png" });

  await page.getByRole("button", { name: "提高上限并继续" }).click();
  const made = await savedDraft(page, (d) => ready(d).length === 1);
  expect(made.production.requestLimit).toBeGreaterThan(2);
  // Each saved request was sent once; the continued run reused the first two.
  expect(await requests()).toHaveLength(made.creation.records.length);
  await expect.poll(() => previewShowsImage(page)).toBe(true);
  await page.screenshot({
    path: "output/playwright/creation-limit-raised.png",
  });
});

test("检查不通过时保留图片，不插入正文", async ({ page }) => {
  const p = await start(page, true);
  await generateIllustrations(page);
  const d = await savedDraft(page, (d) =>
    d.assets.some((a) => a.creation?.criticId),
  );
  const image = d.assets.find((a) => a.creation)!;
  expect(image.review).not.toBe("confirmed");
  expect(d.illustrations.filter((i) => i.assetId === image.id)).toEqual([]);
  expect(ready(d)).toEqual([]);
  // The chapter page has no figure, and the image waits with the check's
  // findings.
  await previewPage(page, p.chapters[0].blocks[0].text);
  expect(await previewCount(page, "figure")).toBe(0);
  await expect(await pendingImages(page)).toContainText(issue);
});

test("撤销创作之前的书籍编辑保留自动插图和已返回记录", async ({ page }) => {
  const p = await start(page);
  await openEditor(page);
  await setAuthor(page, "测试作者");
  await leaveEditor(page);
  await generateIllustrations(page);
  await savedDraft(page, (d) => ready(d).length === 1);
  await openEditor(page);
  await undo(page);
  const undone = await savedDraft(page, (d) => d.author === p.author);
  expect(ready(undone)).toHaveLength(1);
  await leaveEditor(page);
  await expect.poll(() => previewShowsImage(page)).toBe(true);
  // The kept records answer a second run; no image is requested again.
  await generateIllustrations(page);
  expect(await calls(page, "codex_generate")).toHaveLength(1);
  expect(ready((await draft(page))!)).toHaveLength(1);
});
