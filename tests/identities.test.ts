import { projectSchema } from "../src/core/model";
import { expect, it } from "vitest";
import { importNovel } from "../src/core/import";
import {
  analysisCandidates,
  beginAnalysis,
  completeAnalysis,
  reviewFact,
  addArtChoice,
  factsAt,
} from "../src/core/analysis";
import { newId, validateProject, type Project } from "../src/core/model";
import {
  entityNameAt,
  mergeCharacters,
  splitCharacter,
  updateArtChoice,
  affectedImages,
} from "../src/core/identities";
import {
  statesAt,
  saveVisualState,
  imageInput,
  importCharacterReference,
  reviewImportedReference,
  imageReviewChecks,
  generatedAssetCurrent,
  beginImage,
} from "../src/core/visuals";
import { openWorkspace, serializeWorkspace } from "../src/core/project";
import { undoProject } from "../src/core/plans";
import { png } from "./fixtures/image";
import { laterKnowledge, leaks } from "./support/book";
import { promptData } from "./support/model";
import { refused } from "./support/rules";

// Names, aliases, fact values and art choices that only become known after the
// boundary, plus the source text after it.
async function fixture() {
  const w = await importNovel(
    "舟影.txt",
    new TextEncoder().encode(
      "第一章 相逢\n林舟穿着灰衣。\n无名客戴着面具。\n第二章 揭晓\n无名客正是林舟。\n林舟右脸有新疤。",
    ),
  );
  const [early, late] = w.project.chapters;
  for (const ch of w.project.chapters) {
    const started = await beginAnalysis(w.project, ch.id, "fixture");
    const facts = analysisCandidates(started.project, started.task, {
      facts: ch.blocks.map((b, i) => ({
        subject:
          ch === early
            ? i === 0
              ? "林舟"
              : "无名客"
            : i === 0
              ? "无名客"
              : "林舟",
        entityKind: "character",
        kind: "state",
        value: b.text,
        certainty: "explicit",
        storyTime: null,
        evidence: [{ blockId: b.id, quote: b.text }],
      })),
    });
    w.project = completeAnalysis(started.project, started.task.id, facts, {
      threadId: "fixture",
      turnId: "fixture",
      usage: null,
    });
    for (const f of facts) w.project = reviewFact(w.project, f.id, "confirmed");
  }
  const [a, b] = w.project.knowledge.entities;
  const first = {
    chapterId: early.id,
    blockId: early.blocks[0].id,
    edge: "after" as const,
  };
  const meeting = {
    chapterId: early.id,
    blockId: early.blocks[1].id,
    edge: "after" as const,
  };
  const revealed = {
    chapterId: late.id,
    blockId: late.blocks[0].id,
    edge: "after" as const,
  };
  const end = {
    chapterId: late.id,
    blockId: late.blocks[1].id,
    edge: "after" as const,
  };
  w.project = addArtChoice(w.project, "脸型", "椭圆脸", first, a.id);
  w.project = saveVisualState(w.project, {
    entityId: a.id,
    label: "灰衣",
    storyTime: null,
    allowedFrom: first,
    allowedUntil: null,
    factIds: [w.project.knowledge.facts[0].id],
    artChoiceIds: [w.project.knowledge.artChoices[0].id],
  });
  const state = w.project.knowledge.visualStates[0];
  const imported = await importCharacterReference(
    w,
    "林舟.png",
    png,
    { width: 1, height: 1 },
    a.id,
    state.id,
    first,
  );
  imported.project = reviewImportedReference(
    imported.project,
    imported.project.assets[0].id,
    imageReviewChecks,
  );
  return { w: imported, a, b, first, meeting, revealed, end, state };
}
it("merges confirmed identities without revealing the later alias or facts to an earlier reference", async () => {
  const { w, a, b, first, revealed, state } = await fixture();
  const old = structuredClone(w.project);
  w.project = mergeCharacters(w.project, b.id, a.id, revealed);
  expect(w.project.knowledge.entities.map((e) => e.id)).toEqual([a.id]);
  expect(w.project.knowledge.identityChanges[0].entitiesBefore).toHaveLength(2);
  expect(w.project.knowledge.facts[1].entityId).toBe(a.id);
  expect(w.project.knowledge.facts[1].evidence).toEqual(
    old.knowledge.facts[1].evidence,
  );
  expect(affectedImages(old, w.project).map((a) => a.id)).toEqual([
    w.project.assets[0].id,
  ]);
  expect(w.project.assets[0].review).toBe("needs-review");
  const early = await imageInput(w, {
    kind: "reference",
    boundary: first,
    model: "fixture",
    entityId: a.id,
    stateId: state.id,
    referenceIds: [],
    composition: "",
  });
  expect(leaks(early.prompt, laterKnowledge(w.project, first))).toEqual([]);
  expect(leaks(early.prompt, [b.name])).toEqual([]);
  const sent = promptData(early.prompt);
  expect(sent.facts.map((f: { value: string }) => f.value)).toEqual(
    state.factIds.map(
      (id) => w.project.knowledge.facts.find((f) => f.id === id)!.value,
    ),
  );
  expect(sent.artChoices.map((c: { value: string }) => c.value)).toEqual(
    state.artChoiceIds.map(
      (id) => w.project.knowledge.artChoices.find((c) => c.id === id)!.value,
    ),
  );
  const late = await imageInput(w, {
    kind: "reference",
    boundary: revealed,
    model: "fixture",
    entityId: a.id,
    stateId: state.id,
    referenceIds: [],
    composition: "",
  });
  expect(promptData(late.prompt).person.aliases).toContain(b.name);
  const started = await beginAnalysis(
    w.project,
    w.project.chapters[1].id,
    "fixture",
    w.project.chapters[1].blocks[0].id,
    true,
  );
  const candidate = analysisCandidates(started.project, started.task, {
    facts: [
      {
        subject: "无名客",
        entityKind: "character",
        kind: "identity",
        value: "正是林舟",
        certainty: "explicit",
        storyTime: null,
        evidence: [
          {
            blockId: w.project.chapters[1].blocks[0].id,
            quote: "无名客正是林舟。",
          },
        ],
      },
    ],
  });
  expect(candidate[0].entityId).toBe(a.id);
  expect((await openWorkspace(await serializeWorkspace(w))).project).toEqual(
    w.project,
  );
});
it("splits selected facts and choices into a stable identity, transfers complete states and leaves mixed states awaiting correction", async () => {
  const { w, a, b, first, revealed, end, state } = await fixture();
  w.project = mergeCharacters(w.project, b.id, a.id, revealed);
  const facts = w.project.knowledge.facts;
  // The merged combination is first available where the identity is revealed.
  w.project = saveVisualState(w.project, {
    entityId: a.id,
    label: "混合",
    storyTime: null,
    allowedFrom: revealed,
    allowedUntil: null,
    factIds: [facts[0].id, facts[1].id],
    artChoiceIds: [],
  });
  w.project = splitCharacter(
    w.project,
    a.id,
    "林舟（码头）",
    [facts[0].id],
    [w.project.knowledge.artChoices[0].id],
    end,
  );
  const change = w.project.knowledge.identityChanges.at(-1)!;
  expect(change.targetId).not.toBe(a.id);
  const moved = w.project.knowledge.visualStates.find(
    (s) => s.id === state.id,
  )!;
  expect(moved.entityId).toBe(change.targetId);
  expect(moved.history[0].entityId).toBe(a.id);
  const mixed = w.project.knowledge.visualStates.find(
    (s) => s.label === "混合",
  )!;
  expect(mixed.confirmed).toBe(false);
  expect(statesAt(w.project, end, a.id)).not.toContainEqual(mixed);
  expect(entityNameAt(w.project, change.targetId, first)).toBe("林舟");
  expect(entityNameAt(w.project, change.targetId, end)).toBe("林舟（码头）");
  expect(w.project.knowledge.artChoices[0].history.at(-1)?.entityId).toBe(a.id);
  expect(w.assetBytes?.[w.project.assets[0].id]).toEqual(png);
  expect(generatedAssetCurrent(w.project, w.project.assets[0])).toBe(false);
  expect(validateProject(w.project)).toEqual(w.project);
});
it("rejects splitting unknown, future, duplicate or unrelated facts", async () => {
  const { w, a, first } = await fixture();
  const future = w.project.knowledge.facts.at(-1)!.id;
  const early = w.project.knowledge.facts[0].id;
  const before = structuredClone(w.project);
  expect(
    splitCharacter(w.project, a.id, "人物", [early], [], first).knowledge
      .entities,
  ).toHaveLength(before.knowledge.entities.length + 1);
  for (const ids of [
    [],
    [future],
    [newId()],
    [early, early],
    [w.project.knowledge.facts[1].id],
  ])
    await refused(() =>
      splitCharacter(w.project, a.id, "人物", ids, [], first),
    );
  expect(w.project).toEqual(before);
});
it("edits artistic choices with immutable previous versions and marks only their dependent images", async () => {
  const { w, a, first } = await fixture();
  w.project = addArtChoice(w.project, "发型", "短发", first, a.id);
  const unrelated = updateArtChoice(
    w.project,
    w.project.knowledge.artChoices[1].id,
    "发型",
    "长发",
    first,
  );
  expect(unrelated.assets[0].review).toBe("confirmed");
  const changed = updateArtChoice(
    w.project,
    w.project.knowledge.artChoices[0].id,
    "脸型",
    "圆脸",
    first,
  );
  expect(changed.assets[0].review).toBe("needs-review");
  expect(changed.knowledge.artChoices[0].history[0].value).toBe("椭圆脸");
  expect(changed.knowledge.artChoices[0].version).toBe(2);
});
it("retains visual state versions and honors earliest and latest reading boundaries independently of story time", async () => {
  const { w, first, meeting, end, state } = await fixture();
  w.project = saveVisualState(
    w.project,
    { ...state, storyTime: "十年前", allowedUntil: meeting },
    state.id,
  );
  expect(
    w.project.knowledge.visualStates[0].history[0].allowedUntil,
  ).toBeNull();
  expect(statesAt(w.project, first)).toHaveLength(1);
  expect(statesAt(w.project, meeting)).toHaveLength(1);
  expect(statesAt(w.project, end)).toHaveLength(0);
  const saved = structuredClone(w.project.knowledge.visualStates);
  await refused(() =>
    saveVisualState(
      w.project,
      { ...state, allowedFrom: meeting, allowedUntil: first },
      state.id,
    ),
  );
  expect(w.project.knowledge.visualStates).toEqual(saved);
});
it("does not use a state's latest boundary after its anchor was deleted", async () => {
  const { w, end, state } = await fixture();
  w.project = saveVisualState(
    w.project,
    { ...state, allowedUntil: end },
    state.id,
  );
  w.project.chapters[1].blocks.pop();
  expect(statesAt(w.project, { ...end, blockId: undefined })).toHaveLength(0);
});
it("migrates v4 identities and state histories without changing IDs or reading anchors", async () => {
  const { w, state } = await fixture();
  const legacy = structuredClone(w.project) as unknown as Record<
    string,
    unknown
  >;
  legacy.schemaVersion = 4;
  const knowledge = legacy.knowledge as Record<string, unknown>;
  delete knowledge.identityChanges;
  delete (knowledge.visualStates as Record<string, unknown>[])[0].history;
  delete (knowledge.artChoices as Record<string, unknown>[])[0].history;
  const migrated = validateProject(legacy);
  expect(migrated.schemaVersion).toBe(projectSchema.shape.schemaVersion.value);
  expect(migrated.knowledge.visualStates[0].id).toBe(state.id);
  expect(migrated.knowledge.visualStates[0].allowedFrom).toEqual(
    state.allowedFrom,
  );
  expect(migrated.knowledge.visualStates[0].history).toEqual([]);
  expect(migrated.knowledge.identityChanges).toEqual([]);
});

it("keeps accepted images current when a visual state or artistic choice is saved without a change", async () => {
  const { w, state } = await fixture();
  const choice = w.project.knowledge.artChoices[0];
  expect(
    updateArtChoice(
      w.project,
      choice.id,
      choice.label,
      choice.value,
      choice.allowedFrom,
    ),
  ).toBe(w.project);
  expect(saveVisualState(w.project, state, state.id)).toBe(w.project);
  await refused(() =>
    saveVisualState(w.project, { ...state, label: "   " }, state.id),
  );
});

it("keeps later unrelated analysis current when an identity correction only moves facts", async () => {
  const w = await importNovel(
    "码头.txt",
    new TextEncoder().encode(
      "第一章 相逢\n林舟穿着灰衣。\n无名客戴着面具。\n第二章 码头\n王五在码头卖鱼。",
    ),
  );
  const subjects = [["林舟", "无名客"], ["王五"]];
  for (const [n, ch] of w.project.chapters.entries()) {
    const started = await beginAnalysis(w.project, ch.id, "fixture");
    const facts = analysisCandidates(started.project, started.task, {
      facts: ch.blocks.map((b, i) => ({
        subject: subjects[n][i],
        entityKind: "character",
        kind: "state",
        value: b.text,
        certainty: "explicit",
        storyTime: null,
        evidence: [{ blockId: b.id, quote: b.text }],
      })),
    });
    w.project = completeAnalysis(started.project, started.task.id, facts, {
      threadId: "fixture",
      turnId: "fixture",
      usage: null,
    });
    for (const f of facts) w.project = reviewFact(w.project, f.id, "confirmed");
  }
  const [lin, stranger] = w.project.knowledge.entities;
  const late = w.project.chapters[1];
  const end = {
    chapterId: late.id,
    blockId: late.blocks[0].id,
    edge: "after" as const,
  };
  const known = (p: Project) => factsAt(p, end).map((f) => f.subject);
  expect(known(w.project)).toEqual(["林舟", "无名客", "王五"]);
  expect(known(mergeCharacters(w.project, stranger.id, lin.id, end))).toEqual([
    "林舟",
    "无名客",
    "王五",
  ]);
  expect(
    known(
      splitCharacter(
        w.project,
        lin.id,
        "林舟（码头）",
        [w.project.knowledge.facts[0].id],
        [],
        end,
      ),
    ),
  ).toEqual(["林舟", "无名客", "王五"]);
});

it("keeps a merged character's facts out of the target's states and images before the merge is revealed", async () => {
  const { w, a, b, meeting, revealed, state } = await fixture();
  w.project = mergeCharacters(w.project, b.id, a.id, revealed);
  const [own, merged] = w.project.knowledge.facts;
  const mixed = {
    entityId: a.id,
    label: "面具",
    storyTime: null,
    allowedFrom: meeting,
    allowedUntil: null,
    factIds: [own.id, merged.id],
    artChoiceIds: [],
  };
  await refused(() => saveVisualState(w.project, mixed));
  expect(
    saveVisualState(w.project, { ...mixed, allowedFrom: revealed }).knowledge
      .visualStates,
  ).toHaveLength(w.project.knowledge.visualStates.length + 1);
  // A state combined before the correction is reviewed must not carry the merged facts into earlier inputs.
  w.project.knowledge.visualStates[0].factIds.push(merged.id);
  const request = {
    kind: "reference" as const,
    boundary: meeting,
    model: "fixture",
    entityId: a.id,
    stateId: state.id,
    referenceIds: [],
    composition: "",
  };
  await refused(imageInput(w, request));
  await refused(beginImage(w, request));
  expect(w.project.production.imageTasks).toEqual([]);
});

it("undoes a merge or split and restores identities, facts, states and image review", async () => {
  const { w, a, b, revealed, end } = await fixture();
  const before = w.project;
  const merged = mergeCharacters(before, b.id, a.id, revealed);
  const split = splitCharacter(
    before,
    a.id,
    "林舟（码头）",
    [before.knowledge.facts[0].id],
    [before.knowledge.artChoices[0].id],
    end,
  );
  for (const changed of [merged, split]) {
    expect(changed.knowledge).not.toEqual(before.knowledge);
    const undone = undoProject(before, changed);
    expect(undone.knowledge).toEqual(before.knowledge);
    expect(undone.assets).toEqual(before.assets);
    expect(generatedAssetCurrent(undone, undone.assets[0])).toBe(true);
  }
});
