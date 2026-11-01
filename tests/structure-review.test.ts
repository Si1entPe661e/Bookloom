import { describe, expect, it, vi } from "vitest";
import { importNovel } from "../src/core/import";
import {
  validateProject,
  type Project,
  type Workspace,
} from "../src/core/model";
import { openWorkspace, serializeWorkspace } from "../src/core/project";
import {
  applyStructureChanges,
  pendingCandidates,
  structureCandidates,
  structureSuggestions,
  type StructureDecision,
} from "../src/core/structure-review";
import {
  runStructureReview,
  type StructureHooks,
} from "../src/platform/structure";
import { MAX_STRUCTURE_CANDIDATES } from "../src/core/structure-schema";
import { ModelError } from "../src/platform/codex";
import { CreationStop } from "../src/core/creation";
import { promptData } from "./support/model";
import { refused } from "./support/rules";

// A flat TXT without indentation: the file's layout cannot tell headings from
// prose, so these lines are left to the review.
const book = [
  "《雾港》",
  "作者：周宁",
  "",
  "雾起之部",
  "第一章",
  "开始",
  "他走过第一座桥。",
  "河水很急。",
  "港口往事",
  "那一年雾很大。",
  "船都停了。",
  "归航篇",
  "第二章 归航",
  "码头",
  "风停了。",
  "第三章 余波",
  "潮水退去。",
  "远处传来汽笛声。",
  "番外 余音",
  "灯塔还亮着。",
].join("\n");

async function imported(): Promise<Workspace> {
  return importNovel("雾港.txt", new TextEncoder().encode(book));
}
const line = (p: Project, text: string) =>
  structureCandidates(p).find((c) => c.text === text)!;
const decide = (
  p: Project,
  text: string,
  role: StructureDecision["role"],
): StructureDecision => {
  const c = line(p, text);
  return { target: c.target, id: c.id, text: c.text, role, reason: "测试" };
};
const outline = (p: Project) =>
  p.chapters.map((c) => [c.volume, c.title, c.blocks.map((b) => b.text)]);

type Answer = (data: any) => unknown;
// A workspace with review hooks; the model answers from the request's data.
function reviewing(w: Workspace, answer: Answer) {
  const state = { w, persisted: [] as Workspace[] };
  const analyse = vi.fn(
    async (requestId: string, _model: string, prompt: string) => {
      const record = state.w.project.creation.records.find(
        (r) => r.requestId === requestId,
      );
      // A request is only sent once its record is saved as running.
      expect(record?.status).toBe("running");
      expect(
        state.persisted.some((saved) =>
          saved.project.creation.records.some((r) => r.id === record!.id),
        ),
      ).toBe(true);
      return {
        threadId: "t",
        turnId: "u",
        usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
        output: answer(promptData(prompt)),
      };
    },
  );
  const hooks: StructureHooks = {
    get: () => state.w,
    set: (next) => {
      state.w = next;
    },
    persist: async (next) => {
      state.persisted.push(next);
    },
    registered: () => {},
    cancelled: () => false,
    analyse,
  };
  return { state, hooks, analyse };
}
const keep: Answer = (data) => ({
  decisions: data.candidates.map((c: { id: string; current: string }) => ({
    id: c.id,
    role: c.current,
    reason: "保持不变",
  })),
});
// Every line of text a structure request shows the model.
const sentLines = (data: any): string[] => [
  ...data.chapterTitles,
  ...data.volumes,
  ...data.candidates.flatMap((c: any) => [
    c.line,
    c.chapter,
    ...c.before.map((l: any) => l.line),
    ...c.after.map((l: any) => l.line),
  ]),
];

describe("structure review candidates", () => {
  it("offers short unsplit lines and unnumbered chapters, not title lines or numbered chapters", async () => {
    const { project } = await imported();
    expect(
      structureCandidates(project).map((c) => [c.text, c.current]),
    ).toEqual([
      ["雾起之部", "body"],
      ["开始", "body"],
      ["港口往事", "body"],
      ["归航篇", "body"],
      ["码头", "body"],
      ["番外 余音", "chapter"],
    ]);
    // Import reports the unsplit lines so the user knows to review them.
    expect(project.importWarnings.length).toBeGreaterThan(0);
  });
});

describe("structure review request", () => {
  it("sends only candidate lines with context, saves the bound result and reuses it", async () => {
    const { state, hooks, analyse } = reviewing(await imported(), (data) => ({
      decisions: data.candidates.map(
        (c: { id: string; line: string; current: string }) => ({
          id: c.id,
          role: c.line === "港口往事" ? "chapter" : c.current,
          reason: c.line === "港口往事" ? "独立成章的小标题" : "保持不变",
        }),
      ),
    }));
    const before = structuredClone(state.w.project.chapters);
    const candidates = structureCandidates(state.w.project);
    const record = await runStructureReview("main", hooks);
    expect(analyse).toHaveBeenCalledTimes(1);
    const prompt = analyse.mock.calls[0][2];
    const data = promptData(prompt);
    expect(data.candidates.map((c: { line: string }) => c.line)).toEqual(
      candidates.map((c) => c.text),
    );
    const harbour = data.candidates.find(
      (c: { line: string }) => c.line === "港口往事",
    );
    expect(harbour.after.map((l: { line: string }) => l.line)).toContain(
      "那一年雾很大。",
    );
    // Paragraphs that are neither candidates nor next to one stay out of it.
    const sent = new Set(sentLines(data).map((line) => line.trim()));
    const unsent = state.w.project.chapters
      .flatMap((c) => c.blocks.map((b) => b.text.trim()))
      .filter((text) => !sent.has(text));
    expect(unsent.length).toBeGreaterThan(0);
    for (const text of unsent) expect(prompt).not.toContain(text);

    expect(record?.status).toBe("completed");
    const suggestions = structureSuggestions(state.w.project);
    expect(suggestions.map((s) => [s.text, s.role, s.reason])).toEqual([
      ["港口往事", "chapter", "独立成章的小标题"],
    ]);
    // The review only suggests; the chapters change when the user applies it.
    expect(state.w.project.chapters).toEqual(before);
    // Lines the model has already judged are not sent again.
    expect(pendingCandidates(state.w.project)).toEqual([]);
    expect(await runStructureReview("main", hooks)).toBeNull();
    expect(analyse).toHaveBeenCalledTimes(1);
  });

  it("sends at most the request limit of lines and leaves the rest for the next review", async () => {
    const lines = ["第一章 开始"];
    for (let i = 0; i < MAX_STRUCTURE_CANDIDATES + 20; i++)
      lines.push(`地名${i}`, `他走过第${i}座桥。`);
    const { state, hooks, analyse } = reviewing(
      await importNovel("长.txt", new TextEncoder().encode(lines.join("\n"))),
      keep,
    );
    const total = pendingCandidates(state.w.project).length;
    expect(total).toBeGreaterThan(MAX_STRUCTURE_CANDIDATES);
    await runStructureReview("main", hooks);
    expect(promptData(analyse.mock.calls[0][2]).candidates).toHaveLength(
      MAX_STRUCTURE_CANDIDATES,
    );
    expect(pendingCandidates(state.w.project)).toHaveLength(
      total - MAX_STRUCTURE_CANDIDATES,
    );
    await runStructureReview("main", hooks);
    expect(analyse).toHaveBeenCalledTimes(2);
    expect(pendingCandidates(state.w.project)).toEqual([]);
  });

  it("rejects an answer that does not match the schema and suggests nothing", async () => {
    for (const answer of [
      () => ({ decisions: [{ id: "k0", role: "prologue", reason: "x" }] }),
      () => ({ decisions: [{ id: "k0", role: "chapter" }] }),
      () => ({ decisions: [], extra: true }),
      () => "not json",
    ]) {
      const { state, hooks } = reviewing(await imported(), answer);
      const before = structuredClone(state.w.project.chapters);
      const error = await refused(runStructureReview("main", hooks));
      expect(error).toBeInstanceOf(ModelError);
      expect(state.w.project.creation.records.map((r) => r.status)).toEqual([
        "failed",
      ]);
      expect(structureSuggestions(state.w.project)).toEqual([]);
      expect(pendingCandidates(state.w.project)).toEqual(
        structureCandidates(state.w.project),
      );
      expect(state.w.project.chapters).toEqual(before);
    }
  });

  it("drops decisions for unknown or repeated ids and role changes the rule does not allow", async () => {
    const { state, hooks } = reviewing(await imported(), (data) => {
      const index = (line: string) =>
        data.candidates.find((c: { line: string }) => c.line === line).id;
      return {
        decisions: [
          { id: index("港口往事"), role: "chapter", reason: "小标题" },
          { id: index("港口往事"), role: "volume", reason: "重复" },
          { id: "k999", role: "chapter", reason: "不存在" },
          // A numbered chapter's title may become text or a section, not a part.
          { id: index("番外 余音"), role: "part", reason: "不允许" },
        ],
      };
    });
    await runStructureReview("main", hooks);
    expect(
      structureSuggestions(state.w.project).map((s) => [s.text, s.role]),
    ).toEqual([["港口往事", "chapter"]]);
  });

  it("sends nothing once cancelled, and writes nothing into another book opened meanwhile", async () => {
    const cancelled = reviewing(await imported(), keep);
    cancelled.hooks.cancelled = () => true;
    await refused(runStructureReview("main", cancelled.hooks));
    expect(cancelled.analyse).not.toHaveBeenCalled();
    expect(
      cancelled.state.w.project.creation.records.map((r) => r.status),
    ).toEqual(["cancelled"]);

    const switched = reviewing(await imported(), keep);
    const other = await imported();
    switched.hooks.registered = () => {
      switched.state.w = other;
    };
    switched.hooks.analyse = vi.fn(
      async (_id: string, _m: string, prompt: string) => ({
        threadId: "t",
        turnId: "u",
        usage: null,
        output: keep(promptData(prompt)),
      }),
    );
    const error = await refused(runStructureReview("main", switched.hooks));
    expect(error).toBeInstanceOf(CreationStop);
    expect(switched.state.w).toBe(other);
    expect(other.project.creation.records).toEqual([]);
  });
});

describe("applying structure changes", () => {
  it("splits, joins and nests parts and volumes while keeping paragraph ids and source positions", async () => {
    const { project } = await imported();
    const ids = new Map(
      project.chapters.flatMap((c) => c.blocks.map((b) => [b.text, b.id])),
    );
    const next = applyStructureChanges(project, [
      decide(project, "雾起之部", "part"),
      decide(project, "开始", "subtitle"),
      decide(project, "港口往事", "chapter"),
      decide(project, "归航篇", "volume"),
      decide(project, "码头", "section"),
      decide(project, "番外 余音", "body"),
    ]);
    expect(outline(next)).toEqual([
      ["", "正文", ["《雾港》", "作者：周宁"]],
      ["雾起之部", "第一章 开始", ["他走过第一座桥。", "河水很急。"]],
      ["雾起之部", "港口往事", ["那一年雾很大。", "船都停了。"]],
      ["雾起之部 · 归航篇", "第二章 归航", ["码头", "风停了。"]],
      [
        "雾起之部 · 归航篇",
        "第三章 余波",
        ["潮水退去。", "远处传来汽笛声。", "番外 余音", "灯塔还亮着。"],
      ],
    ]);
    expect(next.chapters[3].blocks[0].kind).toBe("heading");
    expect(next.chapters[4].blocks[2].kind).toBe("paragraph");
    expect(next.chapters[2].blocks[0].id).toBe(ids.get("那一年雾很大。"));
    for (const block of next.chapters.flatMap((c) => c.blocks))
      if (block.source.path === "source/original")
        expect(book.slice(block.source.start, block.source.end)).toBe(
          block.sourceText,
        );
    // Applying is one undoable revision.
    expect(next.revisions).toHaveLength(project.revisions.length + 1);
    // The original project is unchanged until the user applies the review.
    expect(project.chapters).toHaveLength(5);
  });

  it("ignores decisions for lines that changed after the review", async () => {
    const { project } = await imported();
    const decision = decide(project, "港口往事", "chapter");
    const edited = structuredClone(project);
    edited.chapters[1].blocks.find((b) => b.id === decision.id)!.text =
      "港口往事，从头说起。";
    const reviewed = {
      ...edited,
      creation: {
        records: [
          {
            id: crypto.randomUUID(),
            requestId: crypto.randomUUID(),
            role: "structure" as const,
            key: "a".repeat(64),
            model: "main",
            status: "completed" as const,
            label: "检查章节结构",
            createdAt: new Date().toISOString(),
            dependencies: [],
            slices: [],
            structure: [],
            boundary: null,
            result: { decisions: [decision] },
            message: "",
            threadId: null,
            turnId: null,
            usage: null,
          },
        ],
      },
    };
    expect(structureSuggestions(reviewed)).toEqual([]);
    expect(applyStructureChanges(edited, [decision]).chapters).toHaveLength(5);
  });
});

describe("project format", () => {
  it("migrates v10 projects and keeps structure review records across save and open", async () => {
    const w = await imported();
    expect(
      validateProject({ ...w.project, schemaVersion: 10 }).schemaVersion,
    ).toBe(11);
    const decision = decide(w.project, "港口往事", "chapter");
    w.project.creation.records.push({
      id: crypto.randomUUID(),
      requestId: crypto.randomUUID(),
      role: "structure",
      key: "b".repeat(64),
      model: "main",
      status: "completed",
      label: "检查章节结构",
      createdAt: new Date().toISOString(),
      dependencies: [],
      slices: [],
      structure: [],
      boundary: null,
      result: { decisions: [decision] },
      message: "",
      threadId: null,
      turnId: null,
      usage: null,
    });
    const reopened = await openWorkspace(await serializeWorkspace(w));
    expect(structureSuggestions(reopened.project).map((s) => s.text)).toEqual([
      "港口往事",
    ]);
  });
});
