import { describe, expect, it } from "vitest";
import { importNovel } from "../src/core/import";
import {
  addArtChoice,
  analysisCandidates,
  analysisInput,
  beginAnalysis,
  completeAnalysis,
  factsAt,
  finishAnalysis,
  recoverAnalysis,
  reviewFact,
} from "../src/core/analysis";
import { openWorkspace, serializeWorkspace } from "../src/core/project";
import { mergeNext, splitChapter } from "../src/core/edit";
import { validateProject } from "../src/core/model";
import { usageLabel } from "../src/platform/codex";

const load = () =>
  importNovel(
    "雨舟.txt",
    new TextEncoder().encode(
      "第一章 初见\n林舟穿着灰色旧外套。\n林舟走进旧码头。\n第二章 回溯\n十年前，林舟曾是隐秘组织的首领。",
    ),
  );
const row = (blockId: string, quote: string, value = "穿着灰色旧外套") => ({
  subject: "林舟",
  entityKind: "character",
  kind: "state",
  value,
  certainty: "explicit",
  storyTime: null,
  evidence: [{ blockId, quote }],
});
const result = {
  threadId: "thread-fixture",
  turnId: "turn-fixture",
  usage: null,
};
async function analysed() {
  const workspace = await load();
  const ch = workspace.project.chapters[0];
  const begun = await beginAnalysis(workspace.project, ch.id, "fixture-model");
  const candidates = analysisCandidates(begun.project, begun.task, {
    facts: [
      row(ch.blocks[0].id, ch.blocks[0].text),
      row(ch.blocks[1].id, ch.blocks[1].text, "来到旧码头"),
    ],
  });
  workspace.project = completeAnalysis(
    begun.project,
    begun.task.id,
    candidates,
    result,
  );
  return { workspace, candidates, task: begun.task };
}
describe("grounded analysis, stable identities and reading boundaries", () => {
  it("keeps same-subject candidates on one stable ID, unconfirmed and without invented story time", async () => {
    const { workspace, candidates } = await analysed();
    expect(candidates[0].entityId).toBe(candidates[1].entityId);
    expect(workspace.project.knowledge.entities).toHaveLength(1);
    expect(candidates[0].storyTime).toBeNull();
    expect(
      factsAt(
        workspace.project,
        workspace.project.production.tasks[0].boundary,
      ),
    ).toEqual([]);
  });
  it("rejects forged quotes, names and citations outside the actual supplied source", async () => {
    const { project } = await load();
    const ch = project.chapters[0];
    const begun = await beginAnalysis(project, ch.id, "fixture");
    expect(() =>
      analysisCandidates(project, begun.task, {
        facts: [row(ch.blocks[0].id, "原文不存在的紫色眼睛")],
      }),
    ).toThrow("原文不符");
    expect(() =>
      analysisCandidates(project, begun.task, {
        facts: [
          row(
            project.chapters[1].blocks[0].id,
            project.chapters[1].blocks[0].text,
          ),
        ],
      }),
    ).toThrow("范围外");
    expect(() =>
      analysisCandidates(project, begun.task, {
        facts: [
          { ...row(ch.blocks[0].id, ch.blocks[0].text), subject: "赵云" },
        ],
      }),
    ).toThrow("没有原文依据");
  });
  it("never supplies a future identity even when it happened earlier in story time", async () => {
    const { workspace } = await analysed();
    let project = workspace.project;
    project = reviewFact(project, project.knowledge.facts[0].id, "confirmed");
    const late = project.chapters[1];
    const begun = await beginAnalysis(project, late.id, "fixture");
    const candidates = analysisCandidates(project, begun.task, {
      facts: [
        {
          ...row(late.blocks[0].id, late.blocks[0].text, "隐秘组织的首领"),
          kind: "identity",
          storyTime: "十年前",
        },
      ],
    });
    project = completeAnalysis(
      begun.project,
      begun.task.id,
      candidates,
      result,
    );
    project = reviewFact(project, candidates[0].id, "confirmed");
    expect(candidates[0].entityId).toBe(project.knowledge.facts[0].entityId);
    const early = await analysisInput(
      project,
      project.chapters[0].id,
      project.chapters[0].blocks[0].id,
    );
    expect(early.prompt).not.toContain("首领");
    expect(early.prompt).not.toContain("十年前");
    expect(
      factsAt(project, {
        chapterId: project.chapters[0].id,
        blockId: project.chapters[0].blocks[0].id,
        edge: "before",
      }),
    ).toHaveLength(0);
    expect(factsAt(project, early.boundary)).toHaveLength(1);
  });
  it("invalidates only changed evidence and refuses a response after source was edited in flight", async () => {
    const { workspace, candidates, task } = await analysed();
    let project = reviewFact(workspace.project, candidates[0].id, "confirmed");
    project.chapters[0].blocks[0].text = "林舟穿着白色衬衣。";
    expect(factsAt(project, task.boundary)).toHaveLength(0);
    expect(() => reviewFact(project, candidates[0].id, "confirmed")).toThrow(
      "原文已修改",
    );
    expect(() =>
      analysisCandidates(project, task, {
        facts: [row(task.blockIds[0], "林舟")],
      }),
    ).toThrow("正文已改变");
    expect(factsAt(project, task.boundary, false, true)).toHaveLength(2);
  });
  it("keeps evidence linked across chapter split and merge and preserves reviewed versions", async () => {
    const { workspace, candidates, task } = await analysed();
    let project = reviewFact(
      workspace.project,
      candidates[0].id,
      "confirmed",
      "外套为灰色",
      "初见时",
    );
    const id = project.chapters[0].id;
    project = splitChapter(
      project,
      id,
      project.chapters[0].blocks[1].id,
      "入港",
    );
    project = mergeNext(project, id);
    expect(factsAt(project, task.boundary)).toHaveLength(1);
    expect(project.knowledge.facts[0].history[0].value).toBe("穿着灰色旧外套");
    expect(project.knowledge.facts[0].version).toBe(2);
    expect(project.knowledge.facts[0].storyTime).toBe("初见时");
  });
});
describe("bounded subscription attempts and portable production records", () => {
  it("preserves interrupted requests as unknown and requires explicit retry rather than resubmission", async () => {
    const { project } = await load();
    const begun = await beginAnalysis(
      project,
      project.chapters[0].id,
      "fixture",
    );
    const restored = recoverAnalysis(begun.project);
    expect(restored.production.tasks[0].status).toBe("unknown");
    await expect(
      beginAnalysis(restored, project.chapters[0].id, "fixture"),
    ).rejects.toThrow("上次请求中断");
    const retried = await beginAnalysis(
      restored,
      project.chapters[0].id,
      "fixture",
      undefined,
      true,
    );
    expect(retried.project.production.tasks).toHaveLength(2);
    expect(retried.task.requestId).not.toBe(begun.task.requestId);
  });
  it("limits total attempts, in-flight concurrency and retries, including failed or cancelled requests", async () => {
    const { project } = await load();
    let current = project;
    const ch = project.chapters[0].id;
    for (let i = 0; i < 3; i++) {
      const begun = await beginAnalysis(
        current,
        ch,
        "fixture",
        undefined,
        true,
      );
      await expect(beginAnalysis(begun.project, ch, "fixture")).rejects.toThrow(
        "正在运行",
      );
      current = finishAnalysis(
        begun.project,
        begun.task.id,
        i === 0 ? "cancelled" : "failed",
        "fixture",
      );
    }
    await expect(
      beginAnalysis(current, ch, "fixture", undefined, true),
    ).rejects.toThrow("3 次");
    current.production.requestLimit = 3;
    await expect(
      beginAnalysis(current, project.chapters[1].id, "fixture"),
    ).rejects.toThrow("本书请求上限");
  });
  it("round-trips evidence, model attempts and art choices without credentials, and migrates v2", async () => {
    const { workspace, task } = await analysed();
    workspace.project = addArtChoice(
      workspace.project,
      "发色",
      "深棕色",
      task.boundary,
    );
    const restored = await openWorkspace(await serializeWorkspace(workspace));
    expect(restored.project).toEqual(workspace.project);
    expect(restored.project.knowledge.artChoices[0].confirmed).toBe(true);
    expect(
      restored.project.knowledge.facts.every((f) => f.review === "candidate"),
    ).toBe(true);
    expect(
      validateProject({
        ...workspace.project,
        schemaVersion: 2,
        knowledge: undefined,
        production: undefined,
      }).knowledge.facts,
    ).toEqual([]);
    expect(
      validateProject({ ...workspace.project, authToken: "private-token" }),
    ).not.toHaveProperty("authToken");
  });
  it("keeps unknown quota unknown and never converts subscription limits into money", () => {
    expect(usageLabel()).toBe("订阅额度未知");
    expect(
      usageLabel({
        executable: "fixture",
        accountType: "chatgpt",
        models: [],
        advertisedImageGeneration: true,
        rateLimits: [
          {
            name: null,
            primary: {
              usedPercent: null,
              windowDurationMins: 300,
              resetsAt: null,
            },
            secondary: null,
          },
        ],
      }),
    ).toBe("5 小时额度未知");
  });
});

it("confirming current-range candidates reuses the same analysis fingerprint", async () => {
  const { workspace, candidates, task } = await analysed();
  workspace.project = reviewFact(
    workspace.project,
    candidates[0].id,
    "confirmed",
  );
  const input = await analysisInput(
    workspace.project,
    workspace.project.chapters[0].id,
  );
  expect(input.inputHash).toBe(task.inputHash);
  await expect(
    beginAnalysis(
      workspace.project,
      workspace.project.chapters[0].id,
      "fixture-model",
    ),
  ).rejects.toThrow("已分析过");
});

it("EPUB excerpts exclude production notes, model records and future facts", async () => {
  const { workspace, task } = await analysed();
  workspace.project = addArtChoice(
    workspace.project,
    "未来身份备忘",
    "测试用隐秘身份",
    task.boundary,
  );
  const { generateEpub } = await import("../src/core/export");
  const JSZip = (await import("jszip")).default;
  const zip = await JSZip.loadAsync(
    await generateEpub(workspace.project, {
      chapterIds: [workspace.project.chapters[0].id],
    }),
  );
  const readerText = (
    await Promise.all(
      Object.values(zip.files)
        .filter((f) => !f.dir)
        .map((f) => f.async("string")),
    )
  ).join("\n");
  expect(readerText).toContain("林舟");
  expect(readerText).not.toContain("测试用隐秘身份");
  expect(readerText).not.toContain("首领");
  expect(readerText).not.toContain("fixture-model");
  expect(readerText).not.toContain(task.requestId);
});

it("rejects in-flight results when uncited supplied context or a prior confirmed fact changes", async () => {
  const { workspace, candidates, task } = await analysed();
  const modified = structuredClone(workspace.project);
  modified.chapters[0].blocks[1].text = "林舟改变了路线。";
  expect(() =>
    analysisCandidates(modified, task, {
      facts: [row(task.blockIds[0], task.inputBlocks[0].text)],
    }),
  ).toThrow("正文已改变");
  let project = reviewFact(workspace.project, candidates[0].id, "confirmed");
  const next = await beginAnalysis(project, project.chapters[1].id, "fixture");
  expect(next.task.dependencies).toHaveLength(1);
  project = reviewFact(
    next.project,
    candidates[0].id,
    "confirmed",
    "衣着已校正",
  );
  expect(() =>
    analysisCandidates(project, next.task, {
      facts: [
        row(
          next.task.blockIds[0],
          next.task.inputBlocks[0].text,
          "隐秘组织的首领",
        ),
      ],
    }),
  ).toThrow("设定发生变化");
});

it("invalidates later analysis through its recorded facts when uncited context changes", async () => {
  const { workspace, candidates } = await analysed();
  let p = reviewFact(workspace.project, candidates[0].id, "confirmed");
  const ch = p.chapters[1];
  const begun = await beginAnalysis(p, ch.id, "fixture");
  const rows = analysisCandidates(begun.project, begun.task, {
    facts: [row(ch.blocks[0].id, ch.blocks[0].text, "组织首领")],
  });
  p = completeAnalysis(begun.project, begun.task.id, rows, result);
  p = reviewFact(p, rows[0].id, "confirmed");
  expect(factsAt(p, begun.task.boundary)).toHaveLength(2);
  p.chapters[0].blocks[1].text = "林舟脱下灰色旧外套。";
  expect(factsAt(p, begun.task.boundary)).toHaveLength(0);
  expect(() => reviewFact(p, rows[0].id, "confirmed")).toThrow("原文已修改");
});

it("checks a long prior-fact chain without recursion and notices a changed root", async () => {
  const { analysisTaskCurrent, knowledgeContext } =
    await import("../src/core/analysis");
  const { newId } = await import("../src/core/model");
  const w = await importNovel(
    "长篇.txt",
    new TextEncoder().encode(
      "第一章 长途\n" +
        Array.from({ length: 2500 }, (_, i) => `林舟走了第${i}步。`).join("\n"),
    ),
  );
  const ch = w.project.chapters[0];
  const begun = await beginAnalysis(
    w.project,
    ch.id,
    "fixture",
    ch.blocks[0].id,
  );
  const first = analysisCandidates(begun.project, begun.task, {
    facts: [row(ch.blocks[0].id, ch.blocks[0].text)],
  })[0];
  const facts = ch.blocks.map((block) => ({
    ...structuredClone(first),
    id: newId(),
    taskId: newId(),
    review: "confirmed" as const,
    revealedAt: { chapterId: ch.id, blockId: block.id, edge: "after" as const },
    evidence: [
      {
        blockId: block.id,
        start: 0,
        end: block.text.length,
        quote: block.text,
        anchorText: block.text,
      },
    ],
  }));
  w.project.knowledge.facts = facts;
  w.project.production.tasks = ch.blocks.map((block, i) => ({
    ...begun.task,
    id: facts[i].taskId,
    requestId: newId(),
    status: "completed" as const,
    blockIds: [block.id],
    inputBlocks: [{ id: block.id, text: block.text }],
    boundary: facts[i].revealedAt,
    dependencies: i ? [{ factId: facts[i - 1].id, version: 1 }] : [],
  }));
  const last = w.project.production.tasks.at(-1)!;
  expect(
    analysisTaskCurrent(w.project, last, knowledgeContext(w.project)),
  ).toBe(true);
  w.project.chapters[0].blocks[0].text = "林舟停了下来。";
  expect(
    analysisTaskCurrent(w.project, last, knowledgeContext(w.project)),
  ).toBe(false);
});

it("keeps stale facts as history and accepts fresh analysis with the same surviving quote", async () => {
  const { workspace, candidates } = await analysed();
  let p = reviewFact(workspace.project, candidates[0].id, "confirmed");
  p.chapters[0].blocks[1].text = "林舟将外套交给码头的朋友。";
  const ch = p.chapters[0];
  const begun = await beginAnalysis(p, ch.id, "fixture-model");
  const rows = analysisCandidates(begun.project, begun.task, {
    facts: [row(ch.blocks[0].id, ch.blocks[0].text)],
  });
  p = completeAnalysis(begun.project, begun.task.id, rows, result);
  expect(p.knowledge.facts.some((f) => f.id === candidates[0].id)).toBe(true);
  expect(p.knowledge.facts.some((f) => f.id === rows[0].id)).toBe(true);
  p = reviewFact(p, rows[0].id, "confirmed");
  expect(factsAt(p, begun.task.boundary).map((f) => f.id)).toEqual([
    rows[0].id,
  ]);
});

it("keeps repeated candidates linked to their own task until that task's result is reviewed", async () => {
  const { workspace } = await analysed();
  const ch = workspace.project.chapters[0];
  const begun = await beginAnalysis(
    workspace.project,
    ch.id,
    "fixture-model",
    undefined,
    true,
  );
  const rows = analysisCandidates(begun.project, begun.task, {
    facts: [row(ch.blocks[0].id, ch.blocks[0].text)],
  });
  const p = completeAnalysis(begun.project, begun.task.id, rows, result);
  expect(
    p.knowledge.facts.filter((f) => f.taskId === begun.task.id),
  ).toHaveLength(1);
  const { createPlan, addAnalysisToPlan } = await import("../src/core/plans");
  const created = createPlan(p),
    planned = await addAnalysisToPlan(
      created.project,
      created.plan.id,
      [ch.id],
      "fixture-model",
    );
  expect(planned.production.plans[0].items[0].taskId).toBe(begun.task.id);
  expect(planned.production.plans[0].items[0].status).toBe("review");
});
