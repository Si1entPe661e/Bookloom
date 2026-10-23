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
import { runStructureReview } from "../src/platform/structure";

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
    expect(project.importWarnings).toContain(
      "有 5 行可能是标题，已按正文导入，可在书籍结构中检查。",
    );
  });
});

describe("structure review request", () => {
  it("sends only candidate lines with context, saves the bound result and reuses it", async () => {
    let w = await imported();
    const persisted: Workspace[] = [];
    const analyse = vi.fn(
      async (_id: string, _model: string, prompt: string) => {
        const data = JSON.parse(prompt.slice(prompt.indexOf("\n") + 1));
        return {
          threadId: "t",
          turnId: "u",
          usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
          output: {
            decisions: data.candidates.map(
              (c: { id: string; line: string; current: string }) => ({
                id: c.id,
                role: c.line === "港口往事" ? "chapter" : c.current,
                reason: c.line === "港口往事" ? "独立成章的小标题" : "保持不变",
              }),
            ),
          },
        };
      },
    );
    const hooks = {
      get: () => w,
      set: (next: Workspace) => {
        w = next;
      },
      persist: async (next: Workspace) => {
        persisted.push(next);
      },
      registered: () => {},
      cancelled: () => false,
      analyse,
    };
    const record = await runStructureReview("main", hooks);
    expect(analyse).toHaveBeenCalledTimes(1);
    const prompt = analyse.mock.calls[0][2];
    expect(prompt).toContain("港口往事");
    expect(prompt).toContain("那一年雾很大。");
    // The request carries the candidates and their neighbours, not the whole book.
    expect(prompt).not.toContain("潮水退去。");
    expect(persisted[0].project.creation.records[0].status).toBe("running");
    expect(record?.status).toBe("completed");
    const suggestions = structureSuggestions(w.project);
    expect(suggestions.map((s) => [s.text, s.role, s.reason])).toEqual([
      ["港口往事", "chapter", "独立成章的小标题"],
    ]);
    // Lines the model has already judged are not sent again.
    expect(pendingCandidates(w.project)).toEqual([]);
    expect(await runStructureReview("main", hooks)).toBeNull();
    expect(analyse).toHaveBeenCalledTimes(1);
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
    expect(next.revisions.at(-1)!.label).toBe("调整章节结构");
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
