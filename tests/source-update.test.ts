import { projectSchema } from "../src/core/model";
import { expect, it } from "vitest";
import JSZip from "jszip";
import { createHash } from "node:crypto";
import { importNovel } from "../src/core/import";
import {
  applySourceComparison,
  compareSource,
} from "../src/core/source-update";
import { openWorkspace, serializeWorkspace } from "../src/core/project";
import { mergeNext, splitChapter } from "../src/core/edit";
import {
  analysisCandidates,
  beginAnalysis,
  completeAnalysis,
  reviewFact,
  factCurrent,
} from "../src/core/analysis";
import {
  beginImage,
  completeImage,
  imageTaskCurrent,
  saveVisualState,
} from "../src/core/visuals";
import { addAnalysisToPlan, createPlan } from "../src/core/plans";
import { generateEpub } from "../src/core/export";
import { analysisTaskCurrent } from "../src/core/plans";
import { png } from "./fixtures/image";
import { refused } from "./support/rules";
import { readEpub } from "./support/epub";

const raw =
  "第一章 初见\n林舟穿着灰色旧外套。\n林舟走进码头。\n第二章 后来\n林舟在雨中等船。";
const load = (text = raw, name = "雨舟.txt") =>
  importNovel(name, new TextEncoder().encode(text));
const selections = (preview: Awaited<ReturnType<typeof compareSource>>) =>
  preview.changes.filter((c) => c.selected).map((c) => c.id);
const texts = (chapter: { blocks: { text: string }[] }) =>
  chapter.blocks.map((b) => b.text);
const sha256 = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");
const result = { threadId: "fixture", turnId: "turn", usage: null };
it("appends chapters with stable old positions, preserving local text and book design", async () => {
  const w = await load();
  const edited = "林舟穿着手工修正的旧外套。";
  w.project.chapters[0].blocks[0].text = edited;
  w.project.typography.fontSize = 22;
  w.project.author = "保留的作者";
  const next = await load(raw + "\n第三章 渡河\n林舟登上木船。");
  const preview = await compareSource(w, next);
  expect(preview.changes.map((c) => c.kind)).toEqual(["add-chapter"]);
  const applied = applySourceComparison(preview, selections(preview));
  expect(applied.workspace.project.chapters).toHaveLength(3);
  expect(applied.workspace.project.chapters[0].blocks[0].id).toBe(
    w.project.chapters[0].blocks[0].id,
  );
  expect(applied.workspace.project.chapters[0].blocks[0].text).toBe(edited);
  expect(texts(applied.workspace.project.chapters[2])).toEqual(
    texts(next.project.chapters[2]),
  );
  expect(applied.workspace.project.author).toBe("保留的作者");
  expect(applied.workspace.project.typography.fontSize).toBe(22);
  expect(applied.chapterIds).toEqual([
    applied.workspace.project.chapters[2].id,
  ]);
  expect(applied.workspace.sourceBytes).toEqual(w.sourceBytes);
});
it("shows three-way conflicts and keeps edited paragraphs unless explicitly selected", async () => {
  const w = await load();
  const original = w.project.chapters[0].blocks[0].text;
  const edited = "林舟穿着白色衬衣。";
  w.project.chapters[0].blocks[0].text = edited;
  const incoming = await load(raw.replace("灰色旧外套", "黑色雨衣"));
  const incomingText = incoming.project.chapters[0].blocks[0].text;
  const preview = await compareSource(w, incoming);
  expect(preview.changes).toHaveLength(1);
  const step = preview.changes[0];
  expect(step.conflict).toBe(true);
  expect(step.selected).toBe(false);
  expect(step.before?.text).toBe(original);
  expect(step.current?.text).toBe(edited);
  expect(step.after?.text).toBe(incomingText);
  const kept = applySourceComparison(preview, []).workspace;
  expect(kept.project.chapters[0].blocks[0].text).toBe(edited);
  expect(kept.project.chapters[0].blocks[0].sourceText).toBe(incomingText);
  const adopted = applySourceComparison(preview, [step.id]).workspace;
  expect(adopted.project.chapters[0].blocks[0].text).toBe(incomingText);
  expect(adopted.project.chapters[0].blocks[0].id).toBe(
    w.project.chapters[0].blocks[0].id,
  );
  expect(adopted.project.sourceHistory[0].before[0].blocks[0].text).toBe(
    edited,
  );
});
it("inserts and removes individual source paragraphs without replacing unaffected positions", async () => {
  const w = await load(),
    first = w.project.chapters[0].blocks[0],
    second = w.project.chapters[0].blocks[1];
  const incoming = await load(
    raw.replace("林舟走进码头。", "林舟看见红色灯火。\n林舟走进码头。"),
  );
  const preview = await compareSource(w, incoming);
  const added = applySourceComparison(preview, selections(preview)).workspace;
  expect(texts(added.project.chapters[0])).toEqual(
    texts(incoming.project.chapters[0]),
  );
  expect(added.project.chapters[0].blocks[0].id).toBe(first.id);
  expect(added.project.chapters[0].blocks[2].id).toBe(second.id);
  const removedPreview = await compareSource(added, await load(raw));
  const removed = applySourceComparison(
    removedPreview,
    selections(removedPreview),
  ).workspace;
  expect(removed.project.chapters[0].blocks.map((b) => b.id)).toEqual([
    first.id,
    second.id,
  ]);
});
it("partial updates do not remove omitted chapters and can place new chapters explicitly", async () => {
  const w = await load(),
    incoming = await load("第三章 渡河\n林舟登上木船。"),
    preview = await compareSource(w, incoming, "append");
  expect(preview.missing).toHaveLength(0);
  const result = applySourceComparison(
    preview,
    selections(preview),
    w.project.chapters[0].id,
  );
  expect(result.workspace.project.chapters.map((c) => c.title)).toEqual([
    w.project.chapters[0].title,
    incoming.project.chapters[0].title,
    w.project.chapters[1].title,
  ]);
  expect(result.workspace.project.sourceBaseline).toHaveLength(3);
});
it("full updates keep missing chapters by default, and explicit removal archives their local text", async () => {
  const w = await load(),
    second = w.project.chapters[1];
  const edited = "保留的手工修订";
  second.blocks[0].text = edited;
  const preview = await compareSource(
    w,
    await load("第一章 初见\n林舟穿着灰色旧外套。\n林舟走进码头。"),
  );
  const removal = preview.changes.find((c) => c.kind === "remove-chapter")!;
  expect(removal.selected).toBe(false);
  expect(removal.conflict).toBe(true);
  expect(
    applySourceComparison(preview, []).workspace.project.chapters,
  ).toHaveLength(2);
  const adopted = applySourceComparison(preview, [removal.id]);
  expect(adopted.workspace.project.chapters).toHaveLength(1);
  expect(adopted.workspace.project.chapters.map((c) => c.id)).toEqual([
    w.project.chapters[0].id,
  ]);
  expect(adopted.record.before.map((c) => c.id)).toEqual([second.id]);
  expect(adopted.record.before[0].blocks[0].text).toBe(edited);
});
it("retained chapters that reappear reuse their existing positions rather than duplicate them", async () => {
  const w = await load(),
    preview = await compareSource(
      w,
      await load("第一章 初见\n林舟穿着灰色旧外套。\n林舟走进码头。"),
    );
  const kept = applySourceComparison(preview, []).workspace,
    again = await compareSource(kept, await load(raw));
  expect(again.entries[1].match).toBe("existing");
  const p = applySourceComparison(again, selections(again)).workspace.project;
  expect(p.chapters.map((c) => c.id)).toEqual(
    w.project.chapters.map((c) => c.id),
  );
});
it("keeps manual chapter splits and merged titles while updating an anchored paragraph", async () => {
  const w = await load();
  w.project = splitChapter(
    w.project,
    w.project.chapters[0].id,
    w.project.chapters[0].blocks[1].id,
    "手工分章",
  );
  const incoming = await load(raw.replace("走进码头", "找到码头"));
  const preview = await compareSource(w, incoming);
  const applied = applySourceComparison(preview, selections(preview));
  expect(applied.workspace.project.chapters.map((c) => c.title)).toEqual(
    w.project.chapters.map((c) => c.title),
  );
  expect(applied.workspace.project.chapters[1].blocks[0].text).toBe(
    incoming.project.chapters[0].blocks[1].text,
  );
  const merged = await load();
  merged.project = mergeNext(merged.project, merged.project.chapters[0].id);
  const mergedTitle = (await load()).project.chapters[1].title;
  const changed = await load(raw.replace("在雨中等船", "沿江散步"));
  const other = await compareSource(merged, changed);
  const p = applySourceComparison(other, selections(other)).workspace.project;
  expect(p.chapters).toHaveLength(1);
  expect(
    p.chapters[0].blocks.some(
      (b) => b.kind === "heading" && b.text === mergedTitle,
    ),
  ).toBe(true);
  expect(p.chapters[0].blocks.at(-1)?.text).toBe(
    changed.project.chapters[1].blocks.at(-1)!.text,
  );
});
it("requires a choice for duplicate source headings and never overwrites two chapters with one match", async () => {
  const w = await load("第一章 重复\n林舟在城中。\n第一章 重复\n林舟在山中。");
  const next = await load(
    "第一章 重复\n林舟在江边。\n第一章 重复\n林舟在海边。",
  );
  const preview = await compareSource(w, next);
  expect(preview.entries.every((e) => e.ambiguous)).toBe(true);
  await refused(() => applySourceComparison(preview, []));
  const mapped = await compareSource(
    w,
    next,
    "full",
    Object.fromEntries(
      next.project.chapters.map((c, i) => [c.id, w.project.chapters[i].id]),
    ),
  );
  const mappedProject = applySourceComparison(mapped, selections(mapped))
    .workspace.project;
  expect(mappedProject.chapters.map((c) => c.id)).toEqual(
    w.project.chapters.map((c) => c.id),
  );
  expect(mappedProject.chapters.map(texts)).toEqual(
    next.project.chapters.map(texts),
  );
  await refused(
    compareSource(
      w,
      next,
      "full",
      Object.fromEntries(
        next.project.chapters.map((c) => [c.id, w.project.chapters[0].id]),
      ),
    ),
  );
});
it("preserves source versions, rejects missing or corrupt archived files, and leaves history out of EPUB", async () => {
  const w = await load(),
    preview = await compareSource(
      w,
      await load(raw + "\n第三章 渡河\n林舟登上木船。", "版本专用文件名.txt"),
    );
  const applied = applySourceComparison(preview, selections(preview)),
    next = applied.workspace;
  const incomingHash = preview.incoming.project.source.sha256;
  expect(applied.record.source).toEqual(preview.incoming.project.source);
  expect(incomingHash).toBe(sha256(preview.incoming.sourceBytes));
  expect(next.project.source).toEqual(w.project.source);
  const bytes = await serializeWorkspace(next),
    reopened = await openWorkspace(bytes);
  expect(reopened.project.schemaVersion).toBe(
    projectSchema.shape.schemaVersion.value,
  );
  expect(reopened.sourceBytes).toEqual(w.sourceBytes);
  expect(sha256(reopened.sourceBytes!)).toBe(w.project.source.sha256);
  expect(reopened.sourceFiles?.[incomingHash]).toEqual(
    preview.incoming.sourceBytes,
  );
  const zip = await JSZip.loadAsync(bytes);
  const archived = Object.keys(zip.files).filter(
    (name) => !zip.files[name].dir && name.includes(incomingHash),
  );
  expect(archived).toHaveLength(1);
  zip.remove(archived[0]);
  await refused(openWorkspace(await zip.generateAsync({ type: "uint8array" })));
  await refused(serializeWorkspace({ ...next, sourceFiles: {} }));
  const epub = await readEpub(await generateEpub(reopened.project));
  expect(epub.blockIds).toEqual(
    reopened.project.chapters.flatMap((c) =>
      c.blocks.filter((b) => b.kind !== "heading").map((b) => b.id),
    ),
  );
  const shipped = await epub.allText();
  expect(shipped).not.toContain(preview.incoming.project.source.name);
  expect(shipped).not.toContain(incomingHash);
});
it("never publishes a corrupted original into a new project archive", async () => {
  const w = await load();
  await refused(
    serializeWorkspace({
      ...w,
      sourceBytes: new TextEncoder().encode("损坏的原文"),
    }),
  );
});
it("migrates v6 edits using original source positions, preserving user deletions", async () => {
  const w = await load();
  w.project.sourceBaseline = undefined;
  w.project.chapters[0].blocks.splice(1, 1);
  const preview = await compareSource(
    w,
    await load(raw.replace("走进码头", "找到码头")),
  );
  expect(preview.changes[0].conflict).toBe(true);
  expect(preview.changes[0].selected).toBe(false);
  expect(
    applySourceComparison(preview, []).workspace.project.chapters[0].blocks,
  ).toHaveLength(1);
});
it("invalidates images when an uncited part of their fact's analysis scope changes", async () => {
  const w = await load(),
    ch = w.project.chapters[0],
    first = ch.blocks[0];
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
        evidence: [{ blockId: first.id, quote: first.text }],
      },
    ],
  });
  w.project = reviewFact(
    completeAnalysis(begun.project, begun.task.id, facts, result),
    facts[0].id,
    "confirmed",
  );
  w.project = saveVisualState(w.project, {
    entityId: facts[0].entityId!,
    label: "初见",
    storyTime: null,
    allowedFrom: { chapterId: ch.id, blockId: first.id, edge: "after" },
    allowedUntil: null,
    factIds: [facts[0].id],
    artChoiceIds: [],
  });
  const image = await beginImage(w, {
    kind: "reference",
    boundary: { chapterId: ch.id, blockId: ch.blocks[1].id, edge: "after" },
    entityId: facts[0].entityId!,
    stateId: w.project.knowledge.visualStates[0].id,
    model: "fixture",
    referenceIds: [],
    composition: "正面",
  });
  const done = await completeImage(
    { ...w, project: image.project },
    image.task.id,
    png,
    { width: 1, height: 1 },
    { threadId: "image", turnId: "image-turn", usage: null, imageCalls: 1 },
  );
  const preview = await compareSource(
    done,
    await load(raw.replace("林舟走进码头。", "林舟换上雨衣走进码头。")),
  );
  const applied = applySourceComparison(preview, selections(preview));
  expect(
    factCurrent(
      applied.workspace.project,
      applied.workspace.project.knowledge.facts[0],
    ),
  ).toBe(false);
  expect(imageTaskCurrent(applied.workspace.project, image.task)).toBe(false);
  expect(applied.impact.imageTaskIds).toEqual([image.task.id]);
  expect(applied.workspace.project.assets).toHaveLength(1);
  expect(applied.workspace.project.production.imageTasks).toHaveLength(1);
});
it("can build an incremental draft that reuses unchanged analysed chapters", async () => {
  const w = await load();
  const begun = await beginAnalysis(
    w.project,
    w.project.chapters[0].id,
    "fixture",
  );
  w.project = completeAnalysis(begun.project, begun.task.id, [], result);
  const preview = await compareSource(
    w,
    await load(raw + "\n第三章 渡河\n林舟登上木船。"),
  );
  const applied = applySourceComparison(preview, selections(preview));
  const created = createPlan(applied.workspace.project);
  const p = await addAnalysisToPlan(
    created.project,
    created.plan.id,
    pickIds(applied.workspace.project),
    "fixture",
  );
  expect(p.production.plans[0].items[0].status).toBe("completed");
  expect(p.production.tasks).toHaveLength(1);
});
const pickIds = (p: import("../src/core/model").Project) =>
  p.chapters.map((c) => c.id);

it("drafts only appended chapters and does not register any provider attempt", async () => {
  const { sourceAnalysisPlan } = await import("../src/core/source-update");
  const w = await load();
  const preview = await compareSource(
    w,
    await load("第三章 渡河\n林舟登船。"),
    "append",
  );
  const applied = applySourceComparison(preview, selections(preview));
  const next = await sourceAnalysisPlan(applied, "fixture");
  expect(next.project.production.plans[0].status).toBe("draft");
  expect(next.project.production.plans[0].items).toHaveLength(1);
  expect(next.project.production.plans[0].chapterOrder).toEqual([
    next.project.chapters[2].id,
  ]);
  expect(next.project.production.tasks).toEqual([]);
});

it("blocks source changes during a running attempt and keeps the initial workspace intact", async () => {
  const w = await load();
  const begun = await beginAnalysis(
    w.project,
    w.project.chapters[0].id,
    "fixture",
  );
  w.project = begun.project;
  const before = structuredClone(w.project);
  const preview = await compareSource(
    w,
    await load(raw + "\n第三章 渡河\n林舟登船。"),
  );
  expect(selections(preview)).not.toEqual([]);
  await refused(() => applySourceComparison(preview, selections(preview)));
  expect(w.project).toEqual(before);
  expect(preview.initial.project).toEqual(before);
});

it("rejects duplicate baseline positions and conflicting metadata for a single source hash", async () => {
  const { validateProject } = await import("../src/core/model");
  const w = await load();
  const preview = await compareSource(
    w,
    await load(raw + "\n第三章 渡河\n林舟登船。"),
  );
  const next = applySourceComparison(preview, selections(preview)).workspace;
  next.project.sourceHistory.push({
    ...next.project.sourceHistory[0],
    id: crypto.randomUUID(),
    source: { ...next.project.source, byteLength: 1 },
  });
  await refused(() => validateProject(next.project));
  const duplicate = structuredClone(w.project);
  duplicate.sourceBaseline![0].blocks.push(
    structuredClone(duplicate.sourceBaseline![0].blocks[0]),
  );
  await refused(() => validateProject(duplicate));
});

it("lets a heavily rewritten chapter be reviewed as a new source chapter instead of aborting the comparison", async () => {
  const oldText =
    "第一章 重写\n" +
    Array.from({ length: 2100 }, (_, i) => `林舟走过旧路${i}。`).join("\n");
  const newText =
    "第一章 重写\n" +
    Array.from({ length: 2100 }, (_, i) => `林舟走过新路${i}。`).join("\n");
  const w = await load(oldText),
    incoming = await load(newText);
  const comparison = await compareSource(w, incoming);
  expect(comparison.entries[0].ambiguous).toBe(true);
  await refused(() => applySourceComparison(comparison, []));
  const chosen = await compareSource(w, incoming, "full", {
    [incoming.project.chapters[0].id]: "",
  });
  const replacement = applySourceComparison(
    chosen,
    chosen.changes.map((c) => c.id),
  );
  expect(replacement.workspace.project.chapters).toHaveLength(1);
  expect(texts(replacement.workspace.project.chapters[0])).toEqual(
    texts(incoming.project.chapters[0]),
  );
  expect(replacement.record.before.map(texts)).toEqual(
    w.project.chapters.map(texts),
  );
});
it("does not remove paragraphs that a manual split moved into a chapter the new source also splits", async () => {
  const w = await load();
  const moved = w.project.chapters[0].blocks[1];
  w.project = splitChapter(
    w.project,
    w.project.chapters[0].id,
    moved.id,
    "第二节 码头",
  );
  const blockIds = (p: typeof w.project) =>
    p.chapters.map((c) => c.blocks.map((b) => b.id));
  for (const title of ["第二节 码头", "第二节 码头边"]) {
    const preview = await compareSource(
      w,
      await load(raw.replace("\n林舟走进码头。", `\n${title}\n林舟走进码头。`)),
    );
    const removal = preview.changes.find((c) => c.kind === "remove")!;
    expect(removal.before?.id).toBe(moved.id);
    expect(removal.conflict).toBe(true);
    expect(removal.selected).toBe(false);
    const p = applySourceComparison(preview, selections(preview)).workspace
      .project;
    expect(
      p.chapters
        .find((c) => c.title === "第二节 码头")
        ?.blocks.map((b) => b.id),
    ).toEqual([moved.id]);
    if (title === "第二节 码头")
      expect(blockIds(p)).toEqual(blockIds(w.project));
  }
});

it("invalidates only the analyses whose range contains changed text", async () => {
  const w = await load();
  const tasks = [];
  for (const chapter of w.project.chapters) {
    const begun = await beginAnalysis(w.project, chapter.id, "fixture");
    w.project = completeAnalysis(begun.project, begun.task.id, [], result);
    tasks.push(begun.task);
  }
  const [unchanged, changed] = tasks;
  const preview = await compareSource(
    w,
    await load(raw.replace("在雨中等船", "沿江散步")),
  );
  const applied = applySourceComparison(preview, selections(preview));
  const p = applied.workspace.project;
  expect(analysisTaskCurrent(p, unchanged)).toBe(true);
  expect(analysisTaskCurrent(p, changed)).toBe(false);
  expect(applied.impact.analysisTaskIds).toEqual([changed.id]);
  expect(applied.chapterIds).toEqual([p.chapters[1].id]);
  expect(p.production.tasks).toHaveLength(2);
});
