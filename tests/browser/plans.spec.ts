import { expect, test, type Page } from "@playwright/test";
import type { Project } from "../../src/core/model";
import { requestCount, reservedRequests } from "../../src/core/budget";
import { after, laterClauses, leaks } from "../support/book";
import { calls, desktop, type ModelCall } from "./support/desktop";
import { draft, library, savedDraft } from "./support/state";
import {
  connectAccount,
  importNovel,
  openCreation,
  openEditor,
} from "./support/creation";
import {
  approvePlan,
  cancelDialog,
  confirmFact,
  confirmImage,
  generateImage,
  openFromShelf,
  openSettings,
  pausePlan,
  planAnalysis,
  planImage,
  refused,
  removeFromShelf,
  retryPlanItem,
  reviewPlanItem,
  runPlan,
  setTimeLimit,
  stopPlan,
} from "./support/plans";

type Mode = "answer" | "deferred" | "unknown";
// Reports the first paragraph of each analysed range as a fact. Deferred
// answers wait until the test finishes them; unknown outcomes are rejected.
function model(call: ModelCall, mode: Mode) {
  if (call.kind !== "facts") return;
  if (mode === "unknown") throw { code: "unknown" };
  const [block] = call.data.blocks as { blockId: string; text: string }[];
  const output = {
    facts: [
      {
        subject: "林舟",
        entityKind: "character",
        kind: "state",
        value: block.text,
        certainty: "explicit",
        storyTime: null,
        evidence: [{ blockId: block.blockId, quote: block.text }],
      },
    ],
  };
  if (mode === "answer") return output;
  const w = window as unknown as { __finish?: (() => void)[] };
  return new Promise((resolve) =>
    (w.__finish ||= []).push(() => resolve(output)),
  );
}
// Lets the oldest deferred request return.
const finish = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { __finish: (() => void)[] }).__finish.shift()!(),
  );
const analyses = async (page: Page) =>
  (await calls(page, "codex_analyse")).filter((c) => c.kind === "facts");
const plan = (p: Project) => p.production.plans.at(-1)!;
const planIs = (page: Page, status: string) =>
  savedDraft(page, (p) => plan(p)?.status === status);

async function start(page: Page, mode: Mode = "answer") {
  await desktop(page, model, mode);
  await importNovel(
    page,
    "雨舟.txt",
    "第一章 初见\n林舟穿着灰色旧外套。\n林舟走进码头。\n第二章 后来\n林舟是组织首领。",
  );
  await openCreation(page);
  await openEditor(page);
  await connectAccount(page);
  return (await draft(page))!;
}

test("serial analysis reserves requests, reviews every range and completes only after review", async ({
  page,
}) => {
  const p = await start(page);
  await planAnalysis(page, 2);
  const approved = await planIs(page, "ready");
  expect(plan(approved).items.map((i) => i.status)).toEqual([
    "queued",
    "queued",
  ]);
  expect(requestCount(approved)).toBe(0);
  expect(reservedRequests(approved)).toBe(2);

  await runPlan(page);
  const ran = await planIs(page, "review");
  const sent = await analyses(page);
  expect(sent).toHaveLength(2);
  // Each request covers its own chapter and nothing after it.
  sent.forEach((call, i) => {
    const chapter = new Set(p.chapters[i].blocks.map((b) => b.id));
    for (const b of call.data.blocks) expect(chapter.has(b.blockId)).toBe(true);
    expect(
      leaks(JSON.stringify(call.data), laterClauses(p, after(p, i))),
    ).toEqual([]);
  });
  expect(reservedRequests(ran)).toBe(0);

  const [first, second] = plan(ran).items;
  await reviewPlanItem(page, first.label);
  await confirmFact(page, p.chapters[0].blocks[0].text);
  // One range is still unreviewed.
  await savedDraft(page, (d) =>
    d.knowledge.facts.some((f) => f.review === "confirmed"),
  );
  expect(plan((await draft(page))!).status).toBe("review");
  await reviewPlanItem(page, second.label);
  await confirmFact(page, p.chapters[1].blocks[0].text);
  const done = await planIs(page, "completed");
  expect(done.knowledge.facts.every((f) => f.review === "confirmed")).toBe(
    true,
  );
  expect(await analyses(page)).toHaveLength(2);
});

test("pause lets the current request finish and holds the next request until continued", async ({
  page,
}) => {
  await start(page, "deferred");
  await planAnalysis(page, 2);
  await runPlan(page);
  await expect.poll(async () => (await analyses(page)).length).toBe(1);
  await pausePlan(page);
  await finish(page);
  const paused = await savedDraft(
    page,
    (p) => plan(p).status === "paused" && plan(p).items[0].status === "review",
  );
  expect(plan(paused).items[1].status).toBe("queued");
  expect(await analyses(page)).toHaveLength(1);

  await runPlan(page);
  await expect.poll(async () => (await analyses(page)).length).toBe(2);
  await finish(page);
  await planIs(page, "review");
});

test("unknown outcomes stop the plan, survive reload, and require an explicit new attempt", async ({
  page,
}) => {
  await start(page, "unknown");
  await planAnalysis(page, 2);
  await runPlan(page);
  const stopped = await savedDraft(
    page,
    (p) =>
      plan(p).items[0].status === "unknown" && plan(p).status !== "running",
  );
  expect(plan(stopped).items[1].status).toBe("queued");
  expect(await analyses(page)).toHaveLength(1);

  await page.reload();
  await openEditor(page);
  const reopened = (await draft(page))!;
  expect(plan(reopened).items.map((i) => i.status)).toEqual([
    "unknown",
    "queued",
  ]);
  await connectAccount(page);
  await openSettings(page, "plans");
  // Continuing does not repeat the interrupted request on its own.
  await refused(page, () => runPlan(page));
  expect(await analyses(page)).toHaveLength(0);
  expect(plan((await draft(page))!).items[0].status).toBe("unknown");

  // A repeat is a new attempt; it needs room under the plan's request limit.
  await retryPlanItem(page, plan(reopened).items[0].label);
  await savedDraft(page, (p) => plan(p).items[0].status === "queued");
  await refused(page, () => approvePlan(page));
  expect(plan((await draft(page))!).status).not.toBe("ready");
  expect(await analyses(page)).toHaveLength(0);
});

test("execution time limit pauses after the current request without submitting the next range", async ({
  page,
}) => {
  await start(page, "deferred");
  await planAnalysis(page, 2);
  await setTimeLimit(page, 1);
  await savedDraft(page, (p) => plan(p).durationMinutes === 1);
  await runPlan(page);
  await expect.poll(async () => (await analyses(page)).length).toBe(1);
  await page.clock.setFixedTime(new Date(Date.now() + 65_000));
  await finish(page);
  const paused = await savedDraft(
    page,
    (p) => plan(p).status === "paused" && plan(p).items[0].status === "review",
  );
  expect(plan(paused).items[1].status).toBe("queued");
  expect(await analyses(page)).toHaveLength(1);
});

test("image plans wait for a verified sample and retain candidates for review", async ({
  page,
}) => {
  await start(page);
  const images = async () => (await calls(page, "codex_generate")).length;
  // No image has been made with this account yet.
  await planImage(page, "cover", "雨中的船");
  await approvePlan(page);
  await runPlan(page);
  await planIs(page, "paused");
  expect(await images()).toBe(0);
  await stopPlan(page);
  await planIs(page, "cancelled");

  await generateImage(page, "cover", "雨中的船");
  const sampled = await savedDraft(page, (p) =>
    p.production.imageTasks.some((t) => t.status === "completed"),
  );
  expect(await images()).toBe(1);
  // A made but unreviewed sample is not enough.
  await planImage(page, "cover", "渡口旁的孤舟");
  await approvePlan(page);
  await runPlan(page);
  await planIs(page, "paused");
  expect(await images()).toBe(1);

  await confirmImage(page);
  await savedDraft(page, (p) =>
    p.assets.some(
      (a) =>
        a.id === sampled.production.imageTasks[0].resultAssetId &&
        a.review === "confirmed",
    ),
  );
  await openSettings(page, "plans");
  await runPlan(page);
  const done = await planIs(page, "review");
  expect(await images()).toBe(2);
  // The plan's image waits for review instead of being confirmed.
  const made = done.production.imageTasks.find(
    (t) => t.id !== sampled.production.imageTasks[0].id,
  )!;
  expect(done.assets.find((a) => a.id === made.resultAssetId)!.review).not.toBe(
    "confirmed",
  );
});

test("the shelf retains a book with an in-flight production request until that request finishes", async ({
  page,
}) => {
  const p = await start(page, "deferred");
  await planAnalysis(page, 2);
  await runPlan(page);
  await expect.poll(async () => (await analyses(page)).length).toBe(1);
  const dialog = await removeFromShelf(page, p.title);
  await expect(dialog.getByRole("alert")).toBeVisible();
  expect((await library(page)).map((b) => b.id)).toContain(p.id);
  await cancelDialog(page);

  await openFromShelf(page, p.title);
  await openCreation(page);
  await openEditor(page);
  await openSettings(page, "plans");
  await pausePlan(page);
  await finish(page);
  await savedDraft(
    page,
    (d) => plan(d).status === "paused" && plan(d).items[0].status === "review",
  );
  expect(await analyses(page)).toHaveLength(1);
  expect((await library(page)).map((b) => b.id)).toContain(p.id);
});
