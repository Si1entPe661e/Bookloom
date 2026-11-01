import { projectSchema } from "../src/core/model";
import { expect, it } from "vitest";
import { importNovel } from "../src/core/import";
import {
  analysisCandidates,
  beginAnalysis,
  completeAnalysis,
  finishAnalysis,
  recoverAnalysis,
  reviewFact,
} from "../src/core/analysis";
import { moveChapter } from "../src/core/edit";
import {
  createPlan,
  addAnalysisToPlan,
  addImageToPlan,
  approvePlan,
  startPlan,
  beginPlanItem,
  pausePlan,
  refreshPlans,
  recoverPlans,
  changePlanItem,
  cancelPlan,
  planUsage,
  analysisTaskCurrent,
  updateAnalysisPlanItem,
  retainPlansOnUndo,
} from "../src/core/plans";
import { BudgetError, reservedRequests } from "../src/core/budget";
import { refused } from "./support/rules";
import { beginImage, completeImage, finishImage } from "../src/core/visuals";
import { validateProject, newId } from "../src/core/model";
import { png } from "./fixtures/image";
import { serializeWorkspace, openWorkspace } from "../src/core/project";

const load = () =>
  importNovel(
    "雨舟.txt",
    new TextEncoder().encode(
      "第一章 初见\n林舟穿着灰色旧外套。\n林舟走进码头。\n第二章 后来\n林舟在雨中等船。",
    ),
  );
const result = {
  threadId: "fixture-thread",
  turnId: "fixture-turn",
  usage: null,
};
async function planned() {
  const w = await load();
  const { project, plan } = createPlan(w.project);
  w.project = await addAnalysisToPlan(
    project,
    plan.id,
    project.chapters.map((c) => c.id),
    "fixture",
  );
  w.project = approvePlan(w.project, plan.id, 2);
  return { w, id: plan.id };
}
it("splits a long chapter into bounded, non-overlapping blocks and keeps source order", async () => {
  const w = await importNovel(
    "长章.txt",
    new TextEncoder().encode(
      "第一章 初见\n" +
        Array.from({ length: 8 }, (_, i) => `${i}${"雨".repeat(4000)}`).join(
          "\n",
        ),
    ),
  );
  const { project, plan } = createPlan(w.project);
  const p = await addAnalysisToPlan(
    project,
    plan.id,
    [project.chapters[0].id],
    "fixture",
  );
  const count = p.production.plans[0].items.length;
  expect(count).toBeGreaterThan(1);
  const ids: string[] = [];
  let current = startPlan(approvePlan(p, plan.id, count), plan.id);
  for (let i = 0; i < count; i++) {
    const next = await beginPlanItem({ ...w, project: current }, plan.id);
    expect(next.kind).toBe("analysis");
    if (next.kind !== "analysis") throw new Error("not started");
    ids.push(...next.task.blockIds);
    expect(
      next.input.blocks.reduce((n, b) => n + b.text.length, 0),
    ).toBeLessThanOrEqual(14000);
    current = refreshPlans(
      completeAnalysis(next.project, next.task.id, [], result),
    );
  }
  expect(ids).toEqual(w.project.chapters[0].blocks.map((b) => b.id));
  expect(new Set(ids).size).toBe(ids.length);
  expect(current.production.plans[0].status).toBe("completed");
});
it("reserves shared requests and converts one reservation to one durable attempt", async () => {
  const { w, id } = await planned();
  w.project.production.requestLimit = 2;
  expect(reservedRequests(w.project)).toBe(2);
  expect(
    await refused(beginAnalysis(w.project, w.project.chapters[0].id, "other")),
  ).toBeInstanceOf(BudgetError);
  expect(w.project.production.tasks).toHaveLength(0);
  const next = await beginPlanItem(
    { ...w, project: startPlan(w.project, id) },
    id,
  );
  expect(next.kind).toBe("analysis");
  if (next.kind !== "analysis") throw new Error("not started");
  expect(reservedRequests(next.project)).toBe(1);
  expect(next.project.production.tasks).toHaveLength(1);
  expect(next.project.production.plans[0].items[0].attemptIds).toEqual([
    next.task.id,
  ]);
});
it("pauses on budget changes without declaring the source stale", async () => {
  const { w, id } = await planned();
  w.project = startPlan(w.project, id);
  w.project.production.requestLimit = 1;
  const next = await beginPlanItem(w, id);
  expect(next.kind).toBe("stopped");
  expect(next.project.production.plans[0].status).toBe("paused");
  expect(next.project.production.plans[0].items[0].status).toBe("queued");
  expect(next.project.production.tasks).toHaveLength(0);
});
it("stops after the current response, preserves unknown attempts, and never runs on recovery", async () => {
  const { w, id } = await planned();
  const next = await beginPlanItem(
    { ...w, project: startPlan(w.project, id) },
    id,
  );
  if (next.kind !== "analysis") throw new Error("not started");
  let p = pausePlan(next.project, id);
  p = refreshPlans(completeAnalysis(p, next.task.id, [], result));
  expect(p.production.plans[0].status).toBe("paused");
  expect((await beginPlanItem({ ...w, project: p }, id)).kind).toBe("stopped");
  const unknown = recoverPlans(recoverAnalysis(next.project));
  expect(unknown.production.plans[0].status).toBe("paused");
  expect(unknown.production.plans[0].items[0].status).toBe("unknown");
  expect(unknown.production.tasks).toHaveLength(1);
  const stopped = await beginPlanItem({ ...w, project: unknown }, id);
  expect(stopped.kind).toBe("stopped");
  expect(stopped.project.production.tasks).toHaveLength(1);
  await refused(() => startPlan(unknown, id));
  p = changePlanItem(
    unknown,
    id,
    unknown.production.plans[0].items[0].id,
    "skip",
  );
  // Once the unknown attempt is handled, the rest of the plan may continue.
  expect(startPlan(p, id).production.plans[0].status).toBe("running");
  expect(reservedRequests(cancelPlan(p, id))).toBe(0);
});
it("reuses exact completed analysis without charging another request and preserves pending review", async () => {
  const w = await load(),
    ch = w.project.chapters[0];
  const begun = await beginAnalysis(w.project, ch.id, "fixture");
  const facts = analysisCandidates(begun.project, begun.task, {
    facts: [
      {
        subject: "林舟",
        entityKind: "character",
        kind: "state",
        value: "灰色旧外套",
        certainty: "explicit",
        storyTime: null,
        evidence: [{ blockId: ch.blocks[0].id, quote: ch.blocks[0].text }],
      },
    ],
  });
  const p = completeAnalysis(begun.project, begun.task.id, facts, result);
  const created = createPlan(p);
  const planned = await addAnalysisToPlan(
    created.project,
    created.plan.id,
    [ch.id],
    "fixture",
  );
  expect(planned.production.plans[0].items[0].status).toBe("review");
  expect(planned.production.plans[0].items[0].attemptIds).toEqual([]);
  expect(planUsage(planned, planned.production.plans[0]).requests).toBe(0);
});
it("reuses an image completed after planning, without another provider attempt", async () => {
  const { w } = await planned();
  w.project.production.plans = [];
  const request = {
    kind: "cover" as const,
    boundary: {
      chapterId: w.project.chapters[0].id,
      blockId: w.project.chapters[0].blocks[0].id,
      edge: "before" as const,
    },
    model: "fixture",
    referenceIds: [],
    composition: "雨夜的船",
  };
  const created = createPlan(w.project);
  w.project = await addImageToPlan(
    { ...w, project: created.project },
    created.plan.id,
    request,
  );
  const image = await beginImage(w, request);
  const done = await completeImage(
    { ...w, project: image.project },
    image.task.id,
    png,
    { width: 1, height: 1 },
    { ...result, imageCalls: 1 },
  );
  const next = await beginPlanItem(
    {
      ...done,
      project: startPlan(
        approvePlan(done.project, created.plan.id, 1),
        created.plan.id,
      ),
    },
    created.plan.id,
  );
  expect(next.kind).toBe("cached");
  expect(next.project.production.imageTasks).toHaveLength(1);
  expect(next.project.production.plans[0].items[0].status).toBe("review");
});
it("rejects changed source order and a future citation moved in flight", async () => {
  const w = await load(),
    ch = w.project.chapters[0];
  const next = await beginAnalysis(w.project, ch.id, "fixture");
  const changed = structuredClone(next.project);
  changed.chapters[1].blocks.push(changed.chapters[0].blocks.shift()!);
  expect(analysisTaskCurrent(changed, next.task)).toBe(false);
  await refused(() => analysisCandidates(changed, next.task, { facts: [] }));
});
it("rejects a new paragraph inserted within an in-flight analysis range", async () => {
  const w = await load(),
    ch = w.project.chapters[0];
  const next = await beginAnalysis(w.project, ch.id, "fixture");
  const changed = structuredClone(next.project);
  changed.chapters[0].blocks.splice(1, 0, {
    ...ch.blocks[0],
    id: newId(),
    text: "林舟发现墙上的暗号。",
  });
  expect(analysisTaskCurrent(changed, next.task)).toBe(false);
  await refused(() => analysisCandidates(changed, next.task, { facts: [] }));
});
it("rejects fractional project versions rather than migrating unknown formats", async () => {
  const w = await load();
  await refused(() => validateProject({ ...w.project, schemaVersion: 1.5 }));
});
it("keeps analysis items in reading order when chapters are added in separate actions", async () => {
  const w = await load(),
    created = createPlan(w.project);
  let p = await addAnalysisToPlan(
    created.project,
    created.plan.id,
    [w.project.chapters[1].id],
    "fixture",
  );
  p = await addAnalysisToPlan(
    p,
    created.plan.id,
    [w.project.chapters[0].id],
    "fixture",
  );
  expect(
    p.production.plans[0].items.map((i) =>
      i.kind === "analysis" ? i.chapterId : null,
    ),
  ).toEqual(w.project.chapters.map((c) => c.id));
});
it("updates changed source explicitly, preserves previous attempts through undo and project recovery", async () => {
  const { w, id } = await planned();
  const previous = w.project;
  const next = await beginPlanItem(
    { ...w, project: startPlan(w.project, id) },
    id,
  );
  if (next.kind !== "analysis") throw new Error("not started");
  let p = refreshPlans(
    completeAnalysis(next.project, next.task.id, [], result),
  );
  p.chapters[0].blocks[0].text = "林舟改穿白色衬衣。";
  p = refreshPlans(p);
  expect(p.production.plans[0].items[0].status).toBe("stale");
  p = await updateAnalysisPlanItem(p, id, p.production.plans[0].items[0].id);
  expect(p.production.plans[0].items[0].status).toBe("queued");
  expect(p.production.plans[0].items[0].attemptIds).toEqual([next.task.id]);
  expect(retainPlansOnUndo(previous, p)[0].items[0].attemptIds).toEqual([
    next.task.id,
  ]);
  const reopened = await openWorkspace(
    await serializeWorkspace({ ...w, project: p }),
  );
  expect(reopened.project.schemaVersion).toBe(
    projectSchema.shape.schemaVersion.value,
  );
  expect(reopened.project.production.plans).toEqual(p.production.plans);
  expect(reopened.project.production.tasks).toHaveLength(1);
});
it("starts a new planned attempt when an older result with the same input is no longer current", async () => {
  const w = await load(),
    [first, second] = w.project.chapters;
  let begun = await beginAnalysis(w.project, first.id, "fixture");
  const facts = analysisCandidates(begun.project, begun.task, {
    facts: [
      {
        subject: "林舟",
        entityKind: "character",
        kind: "state",
        value: "灰色旧外套",
        certainty: "explicit",
        storyTime: null,
        evidence: [
          { blockId: first.blocks[0].id, quote: first.blocks[0].text },
        ],
      },
    ],
  });
  let p = reviewFact(
    completeAnalysis(begun.project, begun.task.id, facts, result),
    facts[0].id,
    "confirmed",
  );
  begun = await beginAnalysis(p, second.id, "fixture");
  const old = begun.task;
  p = completeAnalysis(begun.project, old.id, [], result);
  // Re-confirming the same fact keeps the analysis input but retires the older result.
  p = reviewFact(
    reviewFact(p, facts[0].id, "candidate"),
    facts[0].id,
    "confirmed",
  );
  expect(analysisTaskCurrent(p, old)).toBe(false);
  const created = createPlan(p);
  p = await addAnalysisToPlan(
    created.project,
    created.plan.id,
    [second.id],
    "fixture",
  );
  expect(p.production.plans[0].items[0].inputHash).toBe(old.inputHash);
  p = startPlan(approvePlan(p, created.plan.id, 1), created.plan.id);
  const next = await beginPlanItem({ ...w, project: p }, created.plan.id);
  expect(next.kind).toBe("analysis");
  expect(next.project.production.plans[0].items[0].status).toBe("running");
});
it("marks a planned input that reached its attempt limit as failed, not as changed source", async () => {
  const { w, id } = await planned();
  let p = w.project;
  for (let i = 0; i < 3; i++) {
    const s = await beginAnalysis(p, p.chapters[0].id, "fixture");
    p = finishAnalysis(s.project, s.task.id, "failed", "fixture");
  }
  const next = await beginPlanItem({ ...w, project: startPlan(p, id) }, id);
  const item = next.project.production.plans[0].items[0];
  expect(next.kind).toBe("stopped");
  expect(item.status).toBe("failed");
  expect(next.project.production.tasks).toHaveLength(3);
  expect(() =>
    changePlanItem(next.project, id, item.id, "retry"),
  ).not.toThrow();
  const image = await load();
  const cover = {
    kind: "cover" as const,
    boundary: {
      chapterId: image.project.chapters[0].id,
      blockId: image.project.chapters[0].blocks[0].id,
      edge: "before" as const,
    },
    model: "fixture",
    referenceIds: [],
    composition: "雨夜的船",
  };
  for (let i = 0; i < 3; i++) {
    const s = await beginImage(image, cover);
    image.project = finishImage(s.project, s.task.id, "failed", "fixture");
  }
  const created = createPlan(image.project);
  const planned2 = await addImageToPlan(
    { ...image, project: created.project },
    created.plan.id,
    cover,
  );
  const stopped = await beginPlanItem(
    {
      ...image,
      project: startPlan(
        approvePlan(planned2, created.plan.id, 1),
        created.plan.id,
      ),
    },
    created.plan.id,
  );
  expect(stopped.project.production.plans[0].items[0].status).toBe("failed");
  expect(stopped.project.production.imageTasks).toHaveLength(3);
});
it("pauses a plan whose chapters were reordered and resumes it in the new reading order", async () => {
  const { w, id } = await planned();
  const moved = moveChapter(
    startPlan(w.project, id),
    w.project.chapters[1].id,
    -1,
  );
  const stopped = await beginPlanItem({ ...w, project: moved }, id);
  expect(stopped.kind).toBe("stopped");
  expect(stopped.project.production.plans[0].status).toBe("paused");
  expect(
    stopped.project.production.plans[0].items.map((i) => i.status),
  ).toEqual(["queued", "queued"]);
  const resumed = startPlan(stopped.project, id);
  expect(resumed.production.plans[0].chapterOrder).toEqual(
    resumed.chapters.map((c) => c.id),
  );
  const next = await beginPlanItem({ ...w, project: resumed }, id);
  expect(next.kind).toBe("analysis");
  if (next.kind !== "analysis") throw new Error("not started");
  expect(next.task.chapterId).toBe(resumed.chapters[0].id);
});
it("lets an image-only plan continue after its chapters are reordered", async () => {
  const w = await load(),
    created = createPlan(w.project);
  let p = created.project;
  for (const ch of w.project.chapters)
    p = await addImageToPlan({ ...w, project: p }, created.plan.id, {
      kind: "illustration",
      boundary: { chapterId: ch.id, blockId: ch.blocks[0].id, edge: "after" },
      model: "fixture",
      referenceIds: [],
      composition: "雨中的码头",
    });
  p = moveChapter(
    startPlan(approvePlan(p, created.plan.id, 2), created.plan.id),
    w.project.chapters[1].id,
    -1,
  );
  const stopped = await beginPlanItem({ ...w, project: p }, created.plan.id);
  expect(
    stopped.project.production.plans[0].items.map((i) => i.status),
  ).toEqual(["queued", "queued"]);
  const next = await beginPlanItem(
    { ...w, project: startPlan(stopped.project, created.plan.id) },
    created.plan.id,
  );
  expect(next.kind).toBe("image");
});

it("refuses to approve a plan whose remaining requests exceed the book's limit", async () => {
  const w = await load();
  const { project, plan } = createPlan(w.project);
  let p = await addAnalysisToPlan(
    project,
    plan.id,
    project.chapters.map((c) => c.id),
    "fixture",
  );
  p.production.requestLimit = p.production.plans[0].items.length - 1;
  await refused(() => approvePlan(p, plan.id, 10));
  expect(p.production.plans[0].status).toBe("draft");
  expect(p.production.plans[0].approvedAt).toBeFalsy();
  expect(reservedRequests(p)).toBe(0);
  await refused(() => approvePlan(p, plan.id, 1));
  p.production.requestLimit = 10;
  p = approvePlan(p, plan.id, p.production.plans[0].items.length);
  expect(reservedRequests(p)).toBe(p.production.plans[0].items.length);
});
it("keeps a returned range waiting for review until every candidate is confirmed or rejected", async () => {
  const { w, id } = await planned();
  let p = startPlan(w.project, id);
  for (const chapter of p.chapters) {
    const next = await beginPlanItem({ ...w, project: p }, id);
    if (next.kind !== "analysis") throw new Error("not started");
    const block = chapter.blocks[0];
    const facts = analysisCandidates(next.project, next.task, {
      facts: [
        {
          subject: "林舟",
          entityKind: "character",
          kind: "state",
          value: block.text,
          certainty: "explicit",
          storyTime: null,
          evidence: [{ blockId: block.id, quote: block.text }],
        },
      ],
    });
    p = refreshPlans(
      completeAnalysis(next.project, next.task.id, facts, result),
    );
  }
  const plan = () => p.production.plans[0];
  expect(plan().items.map((i) => i.status)).toEqual(["review", "review"]);
  expect(plan().status).toBe("review");
  const [first, second] = p.knowledge.facts;
  p = refreshPlans(reviewFact(p, first.id, "confirmed"));
  expect(plan().status).not.toBe("completed");
  p = refreshPlans(reviewFact(p, second.id, "rejected"));
  expect(plan().items.map((i) => i.status)).toEqual(["completed", "completed"]);
  expect(plan().status).toBe("completed");
});
