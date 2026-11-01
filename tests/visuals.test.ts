import { projectSchema } from "../src/core/model";
import { expect, it } from "vitest";
import { importNovel } from "../src/core/import";
import {
  addArtChoice,
  analysisCandidates,
  beginAnalysis,
  completeAnalysis,
  reviewFact,
} from "../src/core/analysis";
import {
  addAlias,
  beginImage,
  completeImage,
  finishImage,
  imageInput,
  imageReviewChecks,
  imageTaskCurrent,
  recoverImages,
  reviewGeneratedImage,
  rebindCharacterReference,
  reviewImportedReference,
  generatedAssetCurrent,
  saveVisualState,
} from "../src/core/visuals";
import { assetAllowedAt, illustrationReady } from "../src/core/media";
import { validateProject } from "../src/core/model";
import { serializeWorkspace, openWorkspace } from "../src/core/project";
import { png } from "./fixtures/image";
import { createStylePack, applyStylePack } from "../src/core/styles";
import { BudgetError, RepeatAttemptError } from "../src/core/budget";
import { laterKnowledge, leaks } from "./support/book";
import { readEpub } from "./support/epub";
import { promptData } from "./support/model";
import { refused } from "./support/rules";

// Source text, fact values, story times, aliases and art choices that only
// become known after the boundary.
const sentValues = (prompt: string) => {
  const data = promptData(prompt);
  return {
    facts: data.facts.map((f: { value: string }) => f.value),
    choices: data.artChoices.map((c: { value: string }) => c.value),
  };
};

async function fixture() {
  const w = await importNovel(
    "雨舟.txt",
    new TextEncoder().encode(
      "第一章 初见\n林舟穿着灰色旧外套。\n林舟在码头看雨。\n第二章 后来\n十年前，林舟是首领，右脸有新疤。",
    ),
  );
  for (const ch of w.project.chapters) {
    const b = ch.blocks[0];
    const begun = await beginAnalysis(w.project, ch.id, "fixture", b.id);
    const facts = analysisCandidates(begun.project, begun.task, {
      facts: [
        {
          subject: "林舟",
          entityKind: "character",
          kind: "state",
          value: ch === w.project.chapters[0] ? "灰色旧外套" : "右脸新疤",
          certainty: "explicit",
          storyTime: ch === w.project.chapters[0] ? null : "十年前",
          evidence: [{ blockId: b.id, quote: b.text }],
        },
      ],
    });
    w.project = reviewFact(
      completeAnalysis(begun.project, begun.task.id, facts, {
        threadId: "thread",
        turnId: "turn",
        usage: null,
      }),
      facts[0].id,
      "confirmed",
    );
  }
  const entityId = w.project.knowledge.entities[0].id;
  const early = {
    chapterId: w.project.chapters[0].id,
    blockId: w.project.chapters[0].blocks[0].id,
    edge: "after" as const,
  };
  const late = {
    chapterId: w.project.chapters[1].id,
    blockId: w.project.chapters[1].blocks[0].id,
    edge: "after" as const,
  };
  w.project = addArtChoice(w.project, "脸型", "椭圆脸", early, entityId);
  w.project = addArtChoice(w.project, "后期标志", "金色面具", late, entityId);
  w.project = addAlias(w.project, entityId, "隐藏首领", late);
  w.project = saveVisualState(w.project, {
    entityId,
    label: "初见",
    storyTime: null,
    allowedFrom: early,
    allowedUntil: null,
    factIds: [w.project.knowledge.facts[0].id],
    artChoiceIds: [w.project.knowledge.artChoices[0].id],
  });
  const stateId = w.project.knowledge.visualStates[0].id;
  const request = {
    kind: "reference" as const,
    boundary: early,
    entityId,
    stateId,
    model: "fixture",
    referenceIds: [],
    composition: "半身正面",
  };
  return { w, early, late, entityId, stateId, request };
}
const result = {
  threadId: "fixture-thread",
  turnId: "fixture-turn",
  usage: null,
  imageCalls: 1,
};
it("filters future facts, aliases, artistic choices and story-time flashback information out of reference input", async () => {
  const { w, request } = await fixture();
  const input = await imageInput(w, request);
  const state = w.project.knowledge.visualStates[0];
  expect(sentValues(input.prompt)).toEqual({
    facts: state.factIds.map(
      (id) => w.project.knowledge.facts.find((f) => f.id === id)!.value,
    ),
    choices: state.artChoiceIds.map(
      (id) => w.project.knowledge.artChoices.find((c) => c.id === id)!.value,
    ),
  });
  expect(
    leaks(input.prompt, laterKnowledge(w.project, request.boundary)),
  ).toEqual([]);
  const before = {
    ...request,
    boundary: { ...request.boundary, edge: "before" as const },
  };
  await refused(imageInput(w, before));
});
it("requires current, confirmed evidence at a state's first allowed reading position", async () => {
  const { w, early, entityId } = await fixture();
  const states = structuredClone(w.project.knowledge.visualStates);
  await refused(() =>
    saveVisualState(w.project, {
      entityId,
      label: "泄漏",
      storyTime: "十年前",
      allowedFrom: early,
      allowedUntil: null,
      factIds: [w.project.knowledge.facts[1].id],
      artChoiceIds: [],
    }),
  );
  await refused(() =>
    saveVisualState(w.project, {
      entityId,
      label: "艺术泄漏",
      storyTime: null,
      allowedFrom: early,
      allowedUntil: null,
      factIds: [],
      artChoiceIds: [w.project.knowledge.artChoices[1].id],
    }),
  );
  expect(w.project.knowledge.visualStates).toEqual(states);
});
it("keeps generated images candidates until all semantic checks and the reading position are confirmed", async () => {
  const { w, request } = await fixture();
  const begun = await beginImage(w, request);
  w.project = begun.project;
  const completed = await completeImage(
    w,
    begun.task.id,
    png,
    { width: 1, height: 1 },
    result,
  );
  const asset = completed.project.assets.at(-1)!;
  expect(asset.review).toBe("candidate");
  expect(asset.knowledge).toBe("unreviewed");
  expect(assetAllowedAt(completed.project, asset, request.boundary)).toBe(
    false,
  );
  await refused(() =>
    reviewGeneratedImage(
      completed.project,
      begun.task.id,
      imageReviewChecks.slice(0, 5),
      request.boundary,
    ),
  );
  await refused(() =>
    reviewGeneratedImage(completed.project, begun.task.id, imageReviewChecks, {
      ...request.boundary,
      edge: "before",
    }),
  );
  expect(completed.project.assets.at(-1)!.review).toBe("candidate");
  completed.project = reviewGeneratedImage(
    completed.project,
    begun.task.id,
    imageReviewChecks,
    request.boundary,
  );
  expect(
    assetAllowedAt(
      completed.project,
      completed.project.assets.at(-1)!,
      request.boundary,
    ),
  ).toBe(true);
  const input = await imageInput(completed, {
    ...request,
    kind: "illustration",
    referenceIds: [asset.id],
  });
  expect(input.references).toHaveLength(1);
  expect(
    new Uint8Array(Buffer.from(input.references[0].split(",")[1], "base64")),
  ).toEqual(png);
  const restored = await openWorkspace(await serializeWorkspace(completed));
  expect(restored.project).toEqual(completed.project);
});
it("invalidates only dependent visual states and facts, preserves old results, and separates layout changes", async () => {
  const { w, request } = await fixture();
  const begun = await beginImage(w, request);
  w.project = begun.project;
  let completed = await completeImage(
    w,
    begun.task.id,
    png,
    { width: 1, height: 1 },
    result,
  );
  completed.project = reviewGeneratedImage(
    completed.project,
    begun.task.id,
    imageReviewChecks,
    request.boundary,
  );
  const t = completed.project.production.imageTasks[0];
  const unrelated = reviewFact(
    completed.project,
    completed.project.knowledge.facts[1].id,
    "confirmed",
    "后期疤痕已校正",
  );
  expect(imageTaskCurrent(unrelated, t)).toBe(true);
  const pack = createStylePack(completed.project, "测试风格");
  pack.typography.lineHeight = 2;
  pack.prompts.scene = "夜雨留白";
  const restyled = applyStylePack(completed.project, pack);
  expect(imageTaskCurrent(restyled, t)).toBe(true);
  expect(restyled.assets[0].review).toBe("confirmed");
  expect(assetAllowedAt(restyled, restyled.assets[0], request.boundary)).toBe(
    true,
  );
  const changed = reviewFact(
    completed.project,
    completed.project.knowledge.facts[0].id,
    "confirmed",
    "换为蓝色外套",
  );
  expect(imageTaskCurrent(changed, t)).toBe(false);
  expect(changed.assets).toHaveLength(1);
  expect(assetAllowedAt(changed, changed.assets[0], request.boundary)).toBe(
    false,
  );
});
it("counts analysis, reference, failed and unknown attempts together and never repeats after recovery", async () => {
  const { w, request } = await fixture();
  w.project.production.requestLimit = 3;
  const started = await beginImage(w, request);
  expect(started.project.production.imageTasks).toHaveLength(1);
  const recovered = recoverImages(started.project);
  expect(recovered.production.imageTasks[0].status).toBe("unknown");
  expect(
    await refused(beginImage({ ...w, project: recovered }, request)),
  ).toBeInstanceOf(BudgetError);
  recovered.production.requestLimit = 10;
  expect(
    await refused(beginImage({ ...w, project: recovered }, request)),
  ).toBeInstanceOf(RepeatAttemptError);
  const second = await beginImage(
    { ...w, project: recovered },
    { ...request, repeatApproved: true },
  );
  const failed = finishImage(
    second.project,
    second.task.id,
    "failed",
    "fixture",
  );
  const third = await beginImage(
    { ...w, project: failed },
    { ...request, repeatApproved: true },
  );
  const cancelled = finishImage(
    third.project,
    third.task.id,
    "cancelled",
    "fixture",
  );
  expect(
    await refused(
      beginImage(
        { ...w, project: cancelled },
        { ...request, repeatApproved: true },
      ),
    ),
  ).toBeInstanceOf(RepeatAttemptError);
  expect(cancelled.production.imageTasks).toHaveLength(3);
});
it("requires scene images to be reviewed and marks changed source or moved early placement unavailable", async () => {
  const { w, request } = await fixture();
  const scene = { ...request, kind: "illustration" as const };
  const started = await beginImage(w, scene);
  w.project = started.project;
  const completed = await completeImage(
    w,
    started.task.id,
    png,
    { width: 1, height: 1 },
    result,
  );
  completed.project = reviewGeneratedImage(
    completed.project,
    started.task.id,
    imageReviewChecks,
    request.boundary,
    "",
    "码头的雨",
  );
  expect(
    illustrationReady(completed.project, completed.project.illustrations[0]),
  ).toBe(true);
  completed.project.chapters[0].blocks[0].text = "林舟穿着白衣。";
  expect(
    illustrationReady(completed.project, completed.project.illustrations[0]),
  ).toBe(false);
});
it("migrates v3 projects with empty image plans and rejects unknown schema versions", async () => {
  const { w } = await fixture();
  const v3 = {
    ...w.project,
    schemaVersion: 3,
    production: { requestLimit: 10, tasks: w.project.production.tasks },
  };
  expect(validateProject(v3).production.imageTasks).toEqual([]);
  expect(validateProject(v3).schemaVersion).toBe(
    projectSchema.shape.schemaVersion.value,
  );
  await refused(() =>
    validateProject({
      ...w.project,
      schemaVersion: projectSchema.shape.schemaVersion.value + 1,
    }),
  );
});

it("supports imported character references without spending a model attempt and invalidates their precise dependencies", async () => {
  const { importCharacterReference, reviewImportedReference } =
    await import("../src/core/visuals");
  const { w, request } = await fixture();
  const imported = await importCharacterReference(
    w,
    "主参考.png",
    png,
    { width: 1, height: 1 },
    request.entityId,
    request.stateId,
    request.boundary,
  );
  const a = imported.project.assets.at(-1)!;
  expect(imported.project.production.imageTasks).toHaveLength(0);
  expect(assetAllowedAt(imported.project, a, request.boundary)).toBe(false);
  imported.project = reviewImportedReference(
    imported.project,
    a.id,
    imageReviewChecks,
  );
  const scene = {
    ...request,
    kind: "illustration" as const,
    referenceIds: [a.id],
  };
  expect((await imageInput(imported, scene)).references).toHaveLength(1);
  const started = await beginImage(imported, scene);
  const changed = reviewFact(
    started.project,
    started.project.knowledge.facts[0].id,
    "confirmed",
    "外套为蓝色",
  );
  expect(imageTaskCurrent(changed, started.task)).toBe(false);
  await refused(imageInput({ ...imported, project: changed }, scene));
  await refused(beginImage({ ...imported, project: changed }, scene));
  expect(changed.production.imageTasks).toHaveLength(1);
});

it("accepts a non-spoiler cover only from the beginning of reading and makes the reviewed image available to front matter", async () => {
  const { w, request } = await fixture();
  await refused(imageInput(w, { ...request, kind: "cover" }));
  const cover = {
    ...request,
    kind: "cover" as const,
    entityId: undefined,
    stateId: undefined,
    boundary: { ...request.boundary, edge: "before" as const },
  };
  const started = await beginImage(w, cover);
  w.project = started.project;
  expect(started.input.blocks).toHaveLength(0);
  expect(started.input.dependencies.facts).toHaveLength(0);
  const completed = await completeImage(
    w,
    started.task.id,
    png,
    { width: 1, height: 1 },
    result,
  );
  completed.project = reviewGeneratedImage(
    completed.project,
    started.task.id,
    imageReviewChecks,
    cover.boundary,
  );
  const asset = completed.project.assets.at(-1)!;
  expect(asset.knowledge).toBe("no-spoilers");
  expect(assetAllowedAt(completed.project, asset, null)).toBe(true);
  const { generateEpub } = await import("../src/core/export");
  const epub = await readEpub(
    await generateEpub(completed.project, { assetBytes: completed.assetBytes }),
  );
  expect(epub.cover).toBeDefined();
  expect(await epub.bytes(epub.cover!.path)).toEqual(png);
});

it("does not send an illustration revision without a reviewed original image", async () => {
  const { w, request } = await fixture();
  const revision = { ...request, kind: "revision" as const };
  await refused(imageInput(w, revision));
  await refused(beginImage(w, revision));
  expect(w.project.production.imageTasks).toEqual([]);
});

it("rebinds an old image as a new reference candidate without rewriting paid provenance or spending another request", async () => {
  const { w, request } = await fixture();
  const begun = await beginImage(w, request);
  w.project = begun.project;
  const completed = await completeImage(
    w,
    begun.task.id,
    png,
    { width: 1, height: 1 },
    result,
  );
  completed.project = reviewGeneratedImage(
    completed.project,
    begun.task.id,
    imageReviewChecks,
    request.boundary,
  );
  const oldAsset = completed.project.assets[0];
  const provenance = structuredClone(
    completed.project.production.imageTasks[0],
  );
  const { updateArtChoice } = await import("../src/core/identities");
  completed.project = updateArtChoice(
    completed.project,
    completed.project.knowledge.artChoices[0].id,
    "脸型",
    "圆脸",
    request.boundary,
  );
  expect(generatedAssetCurrent(completed.project, oldAsset)).toBe(false);
  const rebound = await rebindCharacterReference(
    completed,
    oldAsset.id,
    request.entityId,
    request.stateId,
    request.boundary,
  );
  const candidate = rebound.project.assets.at(-1)!;
  expect(candidate.id).not.toBe(oldAsset.id);
  expect(candidate.reference?.reboundFrom).toBe(oldAsset.id);
  expect(candidate.reference?.choices[0].version).toBe(2);
  expect(candidate.review).toBe("candidate");
  expect(assetAllowedAt(rebound.project, candidate, request.boundary)).toBe(
    false,
  );
  expect(rebound.project.production.imageTasks).toEqual([provenance]);
  expect(rebound.assetBytes?.[oldAsset.id]).toEqual(png);
  expect(rebound.assetBytes?.[candidate.id]).toEqual(png);
  rebound.project = reviewImportedReference(
    rebound.project,
    candidate.id,
    imageReviewChecks,
  );
  const input = await imageInput(rebound, {
    ...request,
    kind: "illustration",
    referenceIds: [candidate.id],
  });
  expect(input.references).toHaveLength(1);
  expect(sentValues(input.prompt).choices).toContain(
    rebound.project.knowledge.artChoices[0].value,
  );
  const restored = await openWorkspace(await serializeWorkspace(rebound));
  expect(restored.project.assets.at(-1)?.reference?.reboundFrom).toBe(
    oldAsset.id,
  );
  expect(restored.project.production.imageTasks).toEqual([provenance]);
});

it("rejects moving late reference knowledge earlier, unbounded imports and missing original bytes during rebind", async () => {
  const { w, request, late } = await fixture();
  const begun = await beginImage(w, { ...request, boundary: late });
  w.project = begun.project;
  const completed = await completeImage(
    w,
    begun.task.id,
    png,
    { width: 1, height: 1 },
    result,
  );
  const a = completed.project.assets[0];
  const assets = completed.project.assets.length;
  await refused(
    rebindCharacterReference(
      completed,
      a.id,
      request.entityId,
      request.stateId,
      request.boundary,
    ),
  );
  await refused(
    rebindCharacterReference(
      { ...completed, assetBytes: {} },
      a.id,
      request.entityId,
      request.stateId,
      late,
    ),
  );
  completed.project.production.imageTasks = [];
  await refused(
    rebindCharacterReference(
      completed,
      a.id,
      request.entityId,
      request.stateId,
      late,
    ),
  );
  expect(completed.project.assets).toHaveLength(assets);
});

it("rejects a cyclic generated reference dependency without overflowing during source validity checks", async () => {
  const { w, request } = await fixture();
  const begun = await beginImage(w, request);
  w.project = begun.project;
  const done = await completeImage(
    w,
    begun.task.id,
    png,
    { width: 1, height: 1 },
    result,
  );
  done.project = reviewGeneratedImage(
    done.project,
    begun.task.id,
    imageReviewChecks,
    request.boundary,
  );
  const asset = done.project.assets[0],
    task = done.project.production.imageTasks[0];
  task.dependencies.references.push({ id: asset.id, sha256: asset.sha256 });
  expect(imageTaskCurrent(done.project, task)).toBe(false);
  expect(generatedAssetCurrent(done.project, asset)).toBe(false);
});
