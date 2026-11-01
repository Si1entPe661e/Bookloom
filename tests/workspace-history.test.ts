import { describe, expect, it } from "vitest";
import { importNovel } from "../src/core/import";
import {
  analysisCandidates,
  beginAnalysis,
  completeAnalysis,
  reviewFact,
} from "../src/core/analysis";
import { revise } from "../src/core/edit";
import { exportSnapshot, recordExport } from "../src/core/export";
import { addImageAsset } from "../src/core/media";
import { newId, validateProject, type Project } from "../src/core/model";
import { undoProject } from "../src/core/plans";
import {
  imageReviewChecks,
  importCharacterReference,
  reviewImportedReference,
  saveVisualState,
} from "../src/core/visuals";
import { refreshConnection } from "../src/platform/codex";
import { png } from "./fixtures/image";

const load = () =>
  importNovel(
    "雨舟.txt",
    new TextEncoder().encode(
      "第一章 初见\n林舟穿着灰色旧外套。\n林舟走进码头。\n第二章 后来\n林舟在雨中等船。",
    ),
  );
async function analysed(project: Project) {
  const chapter = project.chapters[0];
  const block = chapter.blocks[0];
  const begun = await beginAnalysis(project, chapter.id, "fixture", block.id);
  const facts = analysisCandidates(begun.project, begun.task, {
    facts: [
      {
        subject: "林舟",
        entityKind: "character",
        kind: "state",
        value: "灰色旧外套",
        certainty: "explicit",
        storyTime: null,
        evidence: [{ blockId: block.id, quote: block.text }],
      },
    ],
  });
  return completeAnalysis(begun.project, begun.task.id, facts, {
    threadId: "fixture-thread",
    turnId: "fixture-turn",
    usage: null,
  });
}

describe("undo keeps results that have no undo step of their own", () => {
  it("keeps analysis candidates returned after the undone edit", async () => {
    const { project: snapshot } = await load();
    const edited = revise(snapshot, "修改正文", (d) => {
      d.chapters[1].blocks[0].text = "林舟在雨里等船。";
    });
    const current = await analysed(edited);
    const undone = undoProject(snapshot, current);
    expect(undone.chapters[1].blocks[0].text).toBe(
      snapshot.chapters[1].blocks[0].text,
    );
    expect(undone.production.tasks.map((t) => t.status)).toEqual(["completed"]);
    expect(undone.knowledge.facts).toEqual(current.knowledge.facts);
    expect(undone.knowledge.entities).toEqual(current.knowledge.entities);
    expect(() => validateProject(undone)).not.toThrow();
    // Reviewing a candidate has its own undo step and is reverted.
    const reviewed = reviewFact(
      current,
      current.knowledge.facts[0].id,
      "rejected",
    );
    expect(
      undoProject(current, reviewed).knowledge.facts.map((f) => f.review),
    ).toEqual(["candidate"]);
  });

  it("keeps a character reference imported after the undone edit", async () => {
    const w = await load();
    const chapter = w.project.chapters[0];
    const early = {
      chapterId: chapter.id,
      blockId: chapter.blocks[0].id,
      edge: "after" as const,
    };
    let project = await analysed(w.project);
    const fact = project.knowledge.facts[0];
    project = reviewFact(project, fact.id, "confirmed");
    project = saveVisualState(project, {
      entityId: fact.entityId!,
      label: "初见",
      storyTime: null,
      allowedFrom: early,
      allowedUntil: null,
      factIds: [fact.id],
      artChoiceIds: [],
    });
    const snapshot = project;
    const imported = await importCharacterReference(
      {
        ...w,
        project: revise(snapshot, "修改书名", (d) => {
          d.title = "雨舟（修订）";
        }),
      },
      "参考.png",
      png,
      { width: 1, height: 1 },
      fact.entityId!,
      snapshot.knowledge.visualStates[0].id,
      early,
    );
    const reference = imported.project.assets.at(-1)!;
    const undone = undoProject(snapshot, imported.project);
    expect(undone.title).toBe(snapshot.title);
    expect(undone.assets).toEqual([reference]);
    expect(() => validateProject(undone)).not.toThrow();
    // Confirming the reference is its own undo step and is reverted.
    const reviewed = reviewImportedReference(
      imported.project,
      reference.id,
      imageReviewChecks,
    );
    expect(undoProject(imported.project, reviewed).assets).toEqual([reference]);
  });
});

describe("finished exports", () => {
  it("are recorded on the latest workspace without dropping results that arrived meanwhile", async () => {
    const exported = await load();
    const snapshot = await exportSnapshot(exported.project, "雨舟.epub");
    const latest = await addImageAsset(
      exported,
      "海岸.png",
      png,
      { width: 1, height: 1 },
      "illustration",
    );
    const recorded = recordExport(latest, exported, snapshot)!;
    expect(recorded.project.assets).toEqual(latest.project.assets);
    expect(recorded.assetBytes).toEqual(latest.assetBytes);
    expect(recorded.project.exports).toEqual([snapshot]);
    expect(recorded.project.updatedAt).toBe(snapshot.at);
    expect(
      recordExport(
        { ...latest, project: { ...latest.project, id: newId() } },
        exported,
        snapshot,
      ),
    ).toBeUndefined();
    expect(recordExport(undefined, exported, snapshot)).toBeUndefined();
  });
});

describe("refreshing the Codex connection", () => {
  const base = {
    executable: "/opt/homebrew/bin/codex",
    accountType: "chatgpt",
    email: "reader@example.com",
    plan: "free",
    models: [],
    advertisedImageGeneration: true,
    rateLimits: null,
  };
  const verified = {
    ...base,
    verifiedTextModels: ["text-model"],
    verifiedImageModels: ["image-model"],
  };
  it("keeps verified models for the same CLI and account type", () => {
    expect(refreshConnection(verified, base)).toEqual(verified);
    expect(
      refreshConnection(verified, {
        ...base,
        rateLimits: [{ name: null, primary: null, secondary: null }],
      }).verifiedImageModels,
    ).toEqual(["image-model"]);
  });
  it("starts over when another account signs in", () => {
    // A model verified on one account may be unavailable on another plan.
    for (const change of [
      { email: "other@example.com" },
      { plan: "plus" },
      { accountType: null, email: null, plan: null },
    ])
      expect(refreshConnection(verified, { ...base, ...change })).toEqual({
        ...base,
        ...change,
      });
  });
  it("starts over when the CLI or account type changes", () => {
    expect(
      refreshConnection(verified, {
        ...base,
        executable: "/usr/local/bin/codex",
      }),
    ).toEqual({ ...base, executable: "/usr/local/bin/codex" });
    expect(refreshConnection(verified, { ...base, accountType: null })).toEqual(
      { ...base, accountType: null },
    );
    expect(refreshConnection(undefined, base)).toEqual(base);
  });
});
