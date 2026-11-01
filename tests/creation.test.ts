import { describe, expect, it, vi } from "vitest";
import { importNovel } from "../src/core/import";
import {
  validateProject,
  type Project,
  type Workspace,
} from "../src/core/model";
import {
  allObservations,
  bookBefore,
  bookSlices,
  observationsAt,
  readingEffort,
  recoverCreation,
  retainCreationOnUndo,
  safeNotes,
  safeNotesAt,
  scopeStructure,
  validateCreationOutput,
} from "../src/core/creation";
import { assertCanRequest } from "../src/core/budget";
import { creationAssetCurrent } from "../src/core/creation-validity";
import { illustrationReady, resolvePosition } from "../src/core/media";
import type { ContentPosition } from "../src/core/media-schema";
import type { CreationRecord } from "../src/core/creation-schema";
import { serializeWorkspace, openWorkspace } from "../src/core/project";
import { runCreation, type CreationOptions } from "../src/platform/creation";
import { ModelError } from "../src/platform/codex";
import { generateEpub } from "../src/core/export";
import JSZip from "jszip";

const source =
  "第一章 初见\n林舟有一双黑色眼睛。\n林舟穿着灰色旧外套，走进码头。\n第二章 夜雨\n东岸与码头之间隔着一条河。\n第三章 归来\n多年后，林舟的脸上多了一道伤疤，换上红色制服。";
const meta = { threadId: "thread", turnId: "turn", usage: null };
const png = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=",
  ),
  (c) => c.charCodeAt(0),
);
async function fixture(criticPass = true, text = source) {
  let workspace = await importNovel("雨舟.txt", new TextEncoder().encode(text));
  workspace.project.production.requestLimit = 200;
  const analyse = vi.fn(
    async (
      _request: string,
      _model: string,
      prompt: string,
      _schema: unknown,
      _images?: string[],
      _effort?: string,
      book?: { blockId: string; chapter: string; text: string }[],
    ) => {
      const data = JSON.parse(prompt.slice(prompt.indexOf("\n") + 1));
      const observation = (s: {
        blockId: string;
        start: number;
        text: string;
      }) => ({
        subject: s.text.includes("林舟") ? "林舟" : "地理",
        category: s.text.includes("眼睛")
          ? "appearance"
          : s.text.includes("隔着")
            ? "geography"
            : "state",
        key: s.text.includes("眼睛") ? "eyes" : "clothing",
        detail: s.text,
        storyTime: s.text.includes("多年后") ? "多年后" : null,
        evidence: [{ blockId: s.blockId, start: s.start, quote: s.text }],
      });
      if (data.slices) {
        const slices: { blockId: string; start: number; text: string }[] =
          data.slices;
        // With the book tools the agent finds earlier paragraphs about the
        // dock, counting the offset wrong as models often do.
        const searched = slices.some((s) => s.text.includes("码头"))
          ? (book || [])
              .filter(
                (b) =>
                  b.text.includes("码头") &&
                  !slices.some((s) => s.blockId === b.blockId),
              )
              .map((b) => observation({ ...b, start: 99 }))
          : [];
        return {
          ...meta,
          output: {
            observations: [...searched, ...slices.map(observation)],
          },
        };
      }
      if (prompt.startsWith("Inspect"))
        return {
          ...meta,
          output: {
            plot: true,
            identity: true,
            state: criticPass,
            spoilers: criticPass,
            style: true,
            quality: true,
            issues: criticPass ? [] : ["衣着与原文不符"],
          },
        };
      if (prompt.startsWith("Design")) {
        const notes = data.notes as { sourceIds: string[] }[];
        const sourceIds = [...new Set(notes.flatMap((n) => n.sourceIds))];
        return {
          ...meta,
          output: {
            composition: data.passage
              .map((b: { text: string }) => b.text)
              .join(" "),
            style: "水彩",
            sourceIds,
            characters: [
              {
                subject: "林舟",
                depiction: "黑色眼睛，灰色旧外套",
                appearanceSourceIds: data.appearance.map(
                  (o: { id: string }) => o.id,
                ),
                stateSourceIds: data.notes
                  .filter(
                    (n: { category: string; detail: string }) =>
                      n.category === "state" &&
                      data.passage.some((b: { text: string }) =>
                        b.text.includes(n.detail),
                      ),
                  )
                  .flatMap((n: { sourceIds: string[] }) => n.sourceIds),
              },
            ],
          },
        };
      }
      const list = data.observations || data.notes;
      return {
        ...meta,
        output: {
          notes: list.map(
            (o: {
              subject: string;
              category: string;
              detail: string;
              id?: string;
              sourceIds?: string[];
            }) => ({
              subject: o.subject,
              category: o.category,
              detail: o.detail,
              sourceIds: o.sourceIds || [o.id],
            }),
          ),
        },
      };
    },
  );
  const image = vi.fn(async () => ({ ...meta, bytes: png, imageCalls: 1 }));
  const persist = vi.fn(async () => {});
  const hooks = {
    get: () => workspace,
    set: (w: Workspace) => {
      workspace = w;
    },
    persist,
    registered: vi.fn(),
    cancelled: () => false,
    progress: vi.fn(),
    analyse,
    image,
    dimensions: async () => ({ width: 1, height: 1 }),
  };
  const chapter = workspace.project.chapters[0];
  const options: CreationOptions = {
    readingModel: "fast",
    imageModel: "image",
    reviewModel: "review",
    boundaries: [
      {
        chapterId: chapter.id,
        blockId: chapter.blocks.at(-1)!.id,
        edge: "after",
      },
    ],
    kind: "scene",
    requestLimit: 100,
  };
  return { hooks, options, analyse, image, persist, get: () => workspace };
}

describe("创作的原文边界和缓存", () => {
  it("只阅读插图所在章节，画面和图片检查都不包含后文，重做复用结果", async () => {
    const f = await fixture();
    await runCreation(f.options, f.hooks);
    const w = f.get();
    // One agent read covers the illustration; nothing summarizes the book.
    expect(
      w.project.creation.records.filter((r) => r.role === "read"),
    ).toHaveLength(1);
    expect(
      w.project.creation.records.some((r) =>
        ["section", "book"].includes(r.role),
      ),
    ).toBe(false);
    for (const call of f.analyse.mock.calls)
      expect(
        [call[2], ...(call[6] || []).map((b) => b.text)].join("\n"),
      ).not.toMatch(/伤疤|红色制服|东岸/);
    expect(w.project.illustrations).toHaveLength(1);
    expect(illustrationReady(w.project, w.project.illustrations[0])).toBe(true);
    const imagePrompt = (
      f.image.mock.calls as unknown as [string, string, string, string[]][]
    )[0][2];
    expect(imagePrompt).not.toMatch(/伤疤|红色制服|东岸/);
    const critic = f.analyse.mock.calls.find((c) =>
      c[2].startsWith("Inspect"),
    )!;
    expect(critic[4]).toHaveLength(1);
    expect(critic[4]![0]).toMatch(/^data:image\/png;base64,/);
    expect(critic[2]).not.toMatch(/伤疤|红色制服|东岸/);
    expect(f.persist).toHaveBeenCalled();
    const calls = f.analyse.mock.calls.length;
    await runCreation(f.options, f.hooks);
    expect(f.analyse).toHaveBeenCalledTimes(calls);
    expect(f.image).toHaveBeenCalledTimes(1);
    expect(f.get().project.illustrations).toHaveLength(1);
    const restored = await openWorkspace(await serializeWorkspace(f.get()));
    expect(restored.project.creation.records).toEqual(
      f.get().project.creation.records,
    );
    expect(
      illustrationReady(restored.project, restored.project.illustrations[0]),
    ).toBe(true);
    const epub = await JSZip.loadAsync(
      await generateEpub(w.project, {
        chapterIds: [w.project.chapters[0].id],
        assetBytes: w.assetBytes,
      }),
    );
    const content = (
      await Promise.all(
        Object.values(epub.files)
          .filter((file) => /\.xhtml$/.test(file.name))
          .map((file) => file.async("string")),
      )
    ).join("\n");
    expect(content).toContain(w.project.assets[0].id);
    expect(content).not.toMatch(
      /sourceIds|composition|Extract source|creation\.records|红色制服/,
    );
  });
  it("没有通过检查的图片保留为候选，不插入、不无限重试", async () => {
    const f = await fixture(false);
    await expect(runCreation(f.options, f.hooks)).rejects.toThrow("检查未通过");
    expect(f.get().project.assets[0].review).toBe("needs-review");
    expect(f.get().project.illustrations).toHaveLength(0);
    await expect(runCreation(f.options, f.hooks)).rejects.toThrow("检查未通过");
    expect(f.image).toHaveBeenCalledTimes(1);
    const original = f.analyse.getMockImplementation()!;
    f.analyse.mockImplementation(async (...args) =>
      args[2].startsWith("Inspect")
        ? {
            ...meta,
            output: {
              plot: true,
              identity: true,
              state: true,
              spoilers: true,
              style: true,
              quality: true,
              issues: [],
            },
          }
        : original(...args),
    );
    await runCreation(
      { ...f.options, redoAssetId: f.get().project.assets[0].id },
      f.hooks,
    );
    expect(f.image).toHaveBeenCalledTimes(2);
    expect(f.get().project.illustrations).toHaveLength(1);
    await runCreation(f.options, f.hooks);
    expect(f.image).toHaveBeenCalledTimes(2);
  });
  it("修改原文后重新制作只替换当前位置的旧插图，保留历史图片", async () => {
    const f = await fixture();
    await runCreation(f.options, f.hooks);
    const changed = structuredClone(f.get());
    changed.project.chapters[0].blocks[0].text = "林舟有一双蓝色眼睛。";
    f.hooks.set(changed);
    await runCreation(f.options, f.hooks);
    expect(f.get().project.illustrations).toHaveLength(1);
    expect(f.get().project.assets).toHaveLength(2);
    expect(
      illustrationReady(f.get().project, f.get().project.illustrations[0]),
    ).toBe(true);
  });
  it("阅读代理按需搜索前文，只能看到插入位置之前的正文", async () => {
    const f = await fixture();
    const [first, second] = f.get().project.chapters;
    f.options.boundaries = [
      {
        chapterId: second.id,
        blockId: second.blocks.at(-1)!.id,
        edge: "after",
      },
    ];
    f.options.kind = "map";
    await runCreation(f.options, f.hooks);
    // The agent can search exactly the text before the map.
    const reads = f.analyse.mock.calls.filter((c) => c[6]);
    expect(reads).toHaveLength(1);
    expect(reads[0][6]!.map((b) => b.text)).toEqual(
      [...first.blocks, ...second.blocks].map((b) => b.text),
    );
    // The earlier paragraph the agent found reaches the scene design.
    const dock = first.blocks[1];
    const scene = f.analyse.mock.calls.find((c) =>
      c[2].startsWith("Design"),
    )![2];
    expect(scene).toContain("东岸与码头之间隔着一条河");
    expect(scene).toContain(dock.text);
    expect(scene).not.toMatch(/伤疤|红色制服/);
    // Its quote is located in the text and kept with the reading, so editing
    // that paragraph later makes the map out of date.
    const p = f.get().project;
    const read = p.creation.records.find((r) => r.role === "read")!;
    expect(read.slices).toContainEqual(
      expect.objectContaining({ blockId: dock.id, start: 0, text: dock.text }),
    );
    const asset = p.assets[0];
    expect(asset.role).toBe("map");
    expect(creationAssetCurrent(p, asset.id)).toBe(true);
    const edited = structuredClone(p);
    edited.chapters[0].blocks[1].text += "码头已经废弃。";
    expect(creationAssetCurrent(edited, asset.id)).toBe(false);
  });
  it("段落中途的图片重新核对截断范围，依赖后文的摘要不进入场景", async () => {
    const f = await fixture();
    const whole = f.options.boundaries[0],
      middle = {
        ...whole,
        blockId: f.get().project.chapters[0].blocks[0].id,
      };
    await runCreation({ ...f.options, boundaries: [middle] }, f.hooks);
    const scenePrompt = f.analyse.mock.calls.find((c) =>
      c[2].startsWith("Design"),
    )![2];
    expect(scenePrompt).not.toMatch(/灰色旧外套|伤疤|红色制服|东岸/);
    // Reading the whole chapter later gives a record past the middle boundary.
    await runCreation(f.options, f.hooks);
    const p = structuredClone(f.get().project);
    const read = p.creation.records.find(
      (r) =>
        r.role === "read" &&
        r.slices.some((s) => s.blockId === p.chapters[0].blocks[1].id),
    )!;
    const book = {
      ...read,
      id: crypto.randomUUID(),
      role: "book" as const,
      slices: [],
      dependencies: [read.id],
      result: {
        notes: [
          {
            subject: "风格",
            category: "style" as const,
            detail: "整理全章得到的风格",
            sourceIds: [observationsAt(p, middle)[0].id],
          },
        ],
      },
    };
    p.creation.records.push(book);
    // A summary built from text past the boundary is unsafe even when it cites
    // an allowed observation.
    expect(safeNotesAt(p, [book], middle, observationsAt(p, middle))).toEqual(
      [],
    );
    expect(
      safeNotesAt(p, [book], whole, observationsAt(p, whole)),
    ).toHaveLength(1);
  });
  it("修改原文或新增早期段落会使已检查图片失效，导出不能复用旧确认", async () => {
    const f = await fixture();
    await runCreation(f.options, f.hooks);
    const p = structuredClone(f.get().project),
      asset = p.assets[0];
    p.chapters[0].blocks[0].text = "林舟有一双蓝色眼睛。";
    expect(creationAssetCurrent(p, asset.id)).toBe(false);
    expect(illustrationReady(p, p.illustrations[0])).toBe(false);
    const inserted = structuredClone(f.get().project);
    inserted.chapters[0].blocks.unshift({
      ...inserted.chapters[0].blocks[0],
      id: crypto.randomUUID(),
      text: "新增剧情",
    });
    expect(creationAssetCurrent(inserted, asset.id)).toBe(false);
    const appended = structuredClone(f.get().project);
    appended.chapters[0].blocks.at(-1)!.text += "他换上白色外套。";
    expect(creationAssetCurrent(appended, asset.id)).toBe(false);
    const newChapter = structuredClone(f.get().project);
    newChapter.chapters.unshift({
      ...newChapter.chapters[0],
      id: crypto.randomUUID(),
      blocks: [],
    });
    expect(creationAssetCurrent(newChapter, asset.id)).toBe(false);
    const replacedImage = structuredClone(f.get().project);
    replacedImage.assets[0].sha256 = "a".repeat(64);
    expect(creationAssetCurrent(replacedImage, asset.id)).toBe(false);
    const withReference = structuredClone(f.get().project);
    const reference = {
      ...withReference.assets[0],
      id: crypto.randomUUID(),
      creation: undefined,
    };
    withReference.assets.push(reference);
    withReference.creation.records.find(
      (r) => r.role === "paint",
    )!.referenceHashes = [{ id: reference.id, sha256: reference.sha256 }];
    expect(creationAssetCurrent(withReference, asset.id)).toBe(true);
    const changedReference = structuredClone(withReference);
    changedReference.assets[1].sha256 = "b".repeat(64);
    expect(creationAssetCurrent(changedReference, asset.id)).toBe(false);
  });
  it("结果未知和崩溃恢复不自动重新发请求，落盘失败不调用模型", async () => {
    const f = await fixture();
    f.analyse.mockRejectedValueOnce(new ModelError("unknown", "结果未知"));
    await expect(runCreation(f.options, f.hooks)).rejects.toThrow("结果未知");
    expect(f.get().project.creation.records[0].status).toBe("unknown");
    await expect(runCreation(f.options, f.hooks)).rejects.toThrow(
      "上次请求中断",
    );
    expect(f.analyse).toHaveBeenCalledTimes(1);
    const running = structuredClone(f.get().project);
    running.creation.records[0].status = "running";
    expect(recoverCreation(running).creation.records[0].status).toBe("unknown");
    const disk = await fixture();
    disk.persist.mockRejectedValueOnce(new Error("disk full"));
    await expect(runCreation(disk.options, disk.hooks)).rejects.toThrow(
      "请求尚未发出",
    );
    expect(disk.analyse).not.toHaveBeenCalled();
    expect(disk.get().project.creation.records[0].status).toBe("failed");
  });
  it("每个模型调用先持久化，所有辅助角色共用请求上限", async () => {
    const f = await fixture();
    f.options.requestLimit = 1;
    await expect(runCreation(f.options, f.hooks)).rejects.toThrow(
      "本次请求上限",
    );
    expect(f.analyse).toHaveBeenCalledTimes(1);
    expect(f.get().project.creation.records).toHaveLength(1);
    expect(f.persist.mock.invocationCallOrder[0]).toBeLessThan(
      f.analyse.mock.invocationCallOrder[0],
    );
    f.get().project.production.requestLimit = 1;
    expect(() => assertCanRequest(f.get().project)).toThrow("本书请求上限");
  });
  it("图片返回后保存失败仍保留结果与用量，恢复时不重复生图", async () => {
    const f = await fixture();
    let fail = true;
    f.persist.mockImplementation(async () => {
      if (fail && f.get().project.assets.length) {
        fail = false;
        throw new Error("disk full");
      }
    });
    await expect(runCreation(f.options, f.hooks)).rejects.toThrow();
    const paint = f
      .get()
      .project.creation.records.find((r) => r.role === "paint")!;
    expect(paint.status).toBe("completed");
    expect(paint.result).toHaveProperty("assetId");
    await runCreation(f.options, f.hooks);
    expect(f.image).toHaveBeenCalledTimes(1);
    expect(f.get().project.illustrations).toHaveLength(1);
  });
  it("原文依据按引文逐字定位，偏移量错误时纠正，编造的引文只丢弃该条", async () => {
    const f = await fixture(),
      p = f.get().project,
      slices = bookSlices(p)[0];
    const [first, second] = p.chapters[0].blocks;
    const eyes = slices.find((s) => s.blockId === first.id)!,
      coat = slices.find((s) => s.blockId === second.id)!;
    const eyesQuote = first.text.slice(3, 7),
      coatQuote = second.text.slice(4, 9);
    const observation = (
      detail: string,
      evidence: { blockId: string; start: number; quote: string }[],
    ) => ({
      subject: "林舟",
      category: "appearance" as const,
      key: "eyes",
      detail,
      storyTime: null,
      evidence,
    });
    const output = validateCreationOutput(
      "read",
      {
        observations: [
          // The model counted the offset wrong; the quote is in the text.
          observation("a", [
            { blockId: first.id, start: 40, quote: eyesQuote },
          ]),
          // The quote is real but sits in another paragraph.
          observation("b", [{ blockId: first.id, start: 0, quote: coatQuote }]),
          observation("c", [
            { blockId: first.id, start: 0, quote: "林舟有一双蓝色眼睛。" },
          ]),
        ],
      },
      slices,
      [],
    ) as { observations: { detail: string; evidence: unknown[] }[] };
    expect(output.observations.map((o) => o.detail)).toEqual(["a", "b"]);
    expect(output.observations[0].evidence).toEqual([
      {
        blockId: first.id,
        start: eyes.start + eyes.text.indexOf(eyesQuote),
        quote: eyesQuote,
      },
    ]);
    expect(output.observations[1].evidence).toEqual([
      {
        blockId: second.id,
        start: coat.start + coat.text.indexOf(coatQuote),
        quote: coatQuote,
      },
    ]);
    await runCreation(f.options, f.hooks);
    const allowed = observationsAt(f.get().project, f.options.boundaries[0]);
    const state = allowed.find((o) => o.category === "state")!,
      looks = allowed.find((o) => o.category === "appearance")!;
    // Models cite paragraph IDs or the wrong kind of observation; those
    // citations are dropped and the passage's own states are added, rather
    // than stopping the whole run.
    const design = validateCreationOutput(
      "scene",
      {
        composition: "码头",
        style: "水彩",
        sourceIds: [state.id, state.evidence[0].blockId, "future-secret"],
        characters: [
          {
            subject: "林舟",
            depiction: "外套",
            appearanceSourceIds: [
              state.id,
              looks.id,
              looks.evidence[0].blockId,
            ],
            stateSourceIds: [],
          },
        ],
      },
      bookSlices(f.get().project)[0],
      allowed,
    ) as {
      sourceIds: string[];
      characters: { appearanceSourceIds: string[]; stateSourceIds: string[] }[];
    };
    expect(design.sourceIds).toEqual([state.id]);
    expect(design.characters[0].appearanceSourceIds).toEqual([looks.id]);
    expect(design.characters[0].stateSourceIds).toEqual([state.id]);
    // A note keeps only its permitted sources; one with none is dropped.
    const notes = validateCreationOutput(
      "context",
      {
        notes: [
          {
            subject: state.subject,
            category: state.category,
            detail: state.detail,
            sourceIds: [state.id, "x"],
          },
          {
            subject: state.subject,
            category: state.category,
            detail: "无依据",
            sourceIds: ["x"],
          },
        ],
      },
      [],
      allowed,
    ) as { notes: { detail: string; sourceIds: string[] }[] };
    expect(notes.notes.map((n) => [n.detail, n.sourceIds])).toEqual([
      [state.detail, [state.id]],
    ]);
    const unsafe = {
      ...f.get().project.creation.records.find((r) => r.role === "read")!,
      role: "book" as const,
    };
    unsafe.result = {
      notes: [
        {
          subject: "林舟",
          category: "state",
          detail: "红色制服",
          sourceIds: ["future-secret"],
        },
      ],
    };
    expect(safeNotes([unsafe], allowed)).toEqual([]);
  });
  it("长段落分片不截断代理对，旧项目缺少创作记录仍能打开", async () => {
    const f = await fixture(),
      p = structuredClone(f.get().project);
    p.chapters[0].blocks[0].text =
      "雨".repeat(13999) + "🌧" + "夜".repeat(16000);
    const slices = bookSlices(p)
      .flat()
      .filter((s) => s.blockId === p.chapters[0].blocks[0].id);
    expect(slices.map((s) => s.text).join("")).toBe(
      p.chapters[0].blocks[0].text,
    );
    expect(
      slices.every(
        (s) => s.text.length <= 14000 && !/[\uD800-\uDBFF]$/.test(s.text),
      ),
    ).toBe(true);
    const { creation: _creation, ...legacy } = p;
    expect(validateProject(legacy).creation.records).toEqual([]);
  });
});

const ends = (p: Project): ContentPosition[] =>
  p.chapters.map((c) => ({
    chapterId: c.id,
    blockId: c.blocks.at(-1)!.id,
    edge: "after",
  }));
const promptData = (prompt: string) =>
  JSON.parse(prompt.slice(prompt.indexOf("\n") + 1));
const failedReview = {
  ...meta,
  output: {
    plot: true,
    identity: true,
    state: false,
    spoilers: true,
    style: true,
    quality: true,
    issues: ["衣着与原文不符"],
  },
};
function syntheticBook(
  base: Project,
  chapterCount: number,
  blockCount: number,
  perChapter: number,
): Project {
  const p = structuredClone(base),
    template = p.chapters[0].blocks[0];
  p.chapters = Array.from({ length: chapterCount }, (_, c) => ({
    ...p.chapters[0],
    id: crypto.randomUUID(),
    title: `第${c + 1}章`,
    blocks: Array.from({ length: blockCount }, (_, b) => ({
      ...template,
      id: crypto.randomUUID(),
      text: `林舟走过第${c}-${b}段。`,
      sourceText: `林舟走过第${c}-${b}段。`,
    })),
  }));
  p.creation = {
    records: p.chapters.map((chapter, c): CreationRecord => ({
      id: crypto.randomUUID(),
      requestId: crypto.randomUUID(),
      role: "read",
      key: "0".repeat(64),
      model: "fast",
      status: "completed",
      label: "",
      createdAt: new Date().toISOString(),
      dependencies: [],
      slices: chapter.blocks.map((b) => ({
        chapterId: chapter.id,
        blockId: b.id,
        start: 0,
        text: b.text,
        blockLength: b.text.length,
      })),
      structure: [],
      boundary: null,
      result: {
        observations: chapter.blocks.slice(0, perChapter).map((b, i) => ({
          subject: "林舟",
          category: "state" as const,
          key: `k${i}`,
          detail: b.text,
          storyTime: null,
          evidence: [
            // Every third chapter also cites a later block or a wrong quote.
            { blockId: b.id, start: 0, quote: b.text },
            ...(c % 3 === 1 && i === 0
              ? [{ blockId: b.id, start: 0, quote: "不存在" }]
              : c % 3 === 2 && i === 0
                ? [
                    {
                      blockId: chapter.blocks.at(-1)!.id,
                      start: 0,
                      quote: chapter.blocks.at(-1)!.text,
                    },
                  ]
                : []),
          ],
        })),
      },
      message: "",
      threadId: null,
      turnId: null,
      usage: null,
    })),
  };
  return p;
}
function naiveObservationsAt(p: Project, boundary: ContentPosition) {
  const destination = resolvePosition(p, boundary);
  if (!destination) return [];
  return allObservations(p).filter((o) =>
    o.evidence.every((e) => {
      const at = resolvePosition(p, {
        chapterId: boundary.chapterId,
        blockId: e.blockId,
        edge: "after",
      });
      return (
        !!at &&
        at.ordinal <= destination.ordinal &&
        at.block!.text.slice(e.start, e.start + e.quote.length) === e.quote
      );
    }),
  );
}
function naiveScope(p: Project, boundary: ContentPosition) {
  const location = resolvePosition(p, boundary)!;
  const index = p.chapters.findIndex((c) => c.id === location.chapterId);
  return p.chapters.slice(0, index + 1).map((c) => ({
    chapterId: c.id,
    blockIds: c.blocks
      .filter(
        (b) =>
          resolvePosition(p, { chapterId: c.id, blockId: b.id, edge: "after" })!
            .ordinal <= location.ordinal,
      )
      .map((b) => b.id),
  }));
}

describe("阅读代理可见的正文", () => {
  it("只包含插入位置之前的段落，段落中途的位置不含后续段落", async () => {
    const f = await fixture(),
      p = f.get().project;
    const [first, second] = p.chapters;
    const visible = (chapter: typeof first, block: number) =>
      bookBefore(p, {
        chapterId: chapter.id,
        blockId: chapter.blocks[block].id,
        edge: "after",
      }).map((b) => [b.chapter, b.text]);
    expect(visible(second, 0)).toEqual([
      ...first.blocks.map((b) => [first.title, b.text]),
      [second.title, second.blocks[0].text],
    ]);
    expect(visible(first, 0)).toEqual([[first.title, first.blocks[0].text]]);
  });
});

describe("创作流程的中断、性能与范围", () => {
  it("阅读与整理使用低思考强度，构图与检查沿用模型默认", async () => {
    const f = await fixture();
    await runCreation({ ...f.options, readingEffort: "low" }, f.hooks);
    const designing = (prompt: string) =>
      prompt.startsWith("Design") || prompt.startsWith("Inspect");
    const reading = f.analyse.mock.calls.filter((c) => !designing(c[2])),
      design = f.analyse.mock.calls.filter((c) => designing(c[2]));
    expect(reading.length).toBeGreaterThan(0);
    expect(design).toHaveLength(2);
    expect(reading.every((c) => c[5] === "low")).toBe(true);
    expect(design.every((c) => c[5] === undefined)).toBe(true);
    const models = [
      { id: "light", isDefault: false, efforts: ["low", "medium", "xhigh"] },
      { id: "plain", isDefault: true, efforts: [] },
    ];
    expect(readingEffort(models, "light")).toBe("low");
    expect(readingEffort(models, "plain")).toBeUndefined();
    expect(readingEffort(models, "missing")).toBeUndefined();
  });
  it("请求保存后暂停，记录标为已取消，不阻塞后续请求", async () => {
    const f = await fixture();
    let paused = false;
    const saved: Workspace[] = [];
    const hooks = {
      ...f.hooks,
      persist: async (w: Workspace) => {
        saved.push(w);
        paused = true;
      },
      cancelled: () => paused,
    };
    await expect(runCreation(f.options, hooks)).rejects.toThrow("已暂停");
    expect(f.analyse).not.toHaveBeenCalled();
    const records = f.get().project.creation.records;
    expect(records).toHaveLength(1);
    expect(records[0].status).toBe("cancelled");
    expect(saved.at(-1)!.project.creation.records[0].status).toBe("cancelled");
    expect(() => assertCanRequest(f.get().project)).not.toThrow();
    expect(recoverCreation(f.get().project).creation.records[0].status).toBe(
      "cancelled",
    );
  });
  it("位置索引与逐段查找结果一致，大型书籍快速完成", async () => {
    const f = await fixture();
    const small = syntheticBook(f.get().project, 9, 7, 5);
    const positions: ContentPosition[] = [
      ...small.chapters.flatMap((c) => [
        { chapterId: c.id, edge: "before" as const },
        { chapterId: c.id, edge: "after" as const },
        { chapterId: c.id, blockId: c.blocks[0].id, edge: "before" as const },
        { chapterId: c.id, blockId: c.blocks[3].id, edge: "after" as const },
      ]),
      // A historical chapter ID with a surviving block still resolves.
      {
        chapterId: crypto.randomUUID(),
        blockId: small.chapters[4].blocks[2].id,
        edge: "after",
      },
    ];
    for (const position of positions) {
      expect(observationsAt(small, position)).toEqual(
        naiveObservationsAt(small, position),
      );
      expect(scopeStructure(small, position)).toEqual(
        naiveScope(small, position),
      );
    }
    const large = syntheticBook(f.get().project, 400, 100, 50);
    const last = large.chapters.at(-1)!,
      boundary = {
        chapterId: last.id,
        blockId: last.blocks.at(-1)!.id,
        edge: "after" as const,
      };
    const started = performance.now();
    const allowed = observationsAt(large, boundary);
    const structure = scopeStructure(large, boundary);
    const elapsed = performance.now() - started;
    expect(allowed.length).toBeGreaterThan(19000);
    expect(structure).toHaveLength(400);
    expect(elapsed).toBeLessThan(1500);
  }, 60000);
  it("全书范围中某章失败时继续处理其余章节，结果未知时立即停止", async () => {
    const f = await fixture();
    f.options.boundaries = ends(f.get().project);
    const original = f.analyse.getMockImplementation()!;
    f.analyse.mockImplementation(async (...args) =>
      args[2].startsWith("Inspect") &&
      promptData(args[2]).passage.some((b: { text: string }) =>
        b.text.includes("灰色旧外套"),
      )
        ? failedReview
        : original(...args),
    );
    await expect(runCreation(f.options, f.hooks)).rejects.toThrow("检查未通过");
    expect(f.image).toHaveBeenCalledTimes(3);
    expect(f.get().project.illustrations).toHaveLength(2);
    await expect(runCreation(f.options, f.hooks)).rejects.toThrow("检查未通过");
    expect(f.image).toHaveBeenCalledTimes(3);
    const g = await fixture();
    g.options.boundaries = ends(g.get().project);
    const next = g.analyse.getMockImplementation()!;
    g.analyse.mockImplementation(async (...args) => {
      if (args[2].startsWith("Inspect"))
        throw new ModelError("unknown", "结果未知");
      return next(...args);
    });
    await expect(runCreation(g.options, g.hooks)).rejects.toThrow("结果未知");
    expect(g.image).toHaveBeenCalledTimes(1);
  });
  it("插入位置附近的空段落不写入原文切片，项目仍可保存和打开", async () => {
    const f = await fixture();
    const w = structuredClone(f.get()),
      chapter = w.project.chapters[0];
    chapter.blocks.splice(1, 0, {
      ...chapter.blocks[1],
      id: crypto.randomUUID(),
      kind: "scene-break",
      text: "",
      sourceText: "",
    });
    f.hooks.set(w);
    await runCreation(f.options, f.hooks);
    const p = f.get().project;
    expect(p.illustrations).toHaveLength(1);
    expect(
      p.creation.records.every((r) => r.slices.every((s) => s.text.length)),
    ).toBe(true);
    expect(() => validateProject(structuredClone(p))).not.toThrow();
    const restored = await openWorkspace(await serializeWorkspace(f.get()));
    expect(
      illustrationReady(restored.project, restored.project.illustrations[0]),
    ).toBe(true);
    // Records saved before this fix may contain empty paragraphs; they open and
    // still become stale when that paragraph gains text.
    const legacy = structuredClone(p),
      empty = legacy.chapters[0].blocks[1];
    legacy.creation.records
      .find((r) => r.role === "scene")!
      .slices.splice(1, 0, {
        chapterId: legacy.chapters[0].id,
        blockId: empty.id,
        start: 0,
        text: "",
        blockLength: 0,
      });
    expect(() => validateProject(structuredClone(legacy))).not.toThrow();
    expect(creationAssetCurrent(legacy, legacy.assets[0].id)).toBe(true);
    const filled = structuredClone(legacy);
    filled.chapters[0].blocks[1].text = "雨停了。";
    expect(creationAssetCurrent(filled, filled.assets[0].id)).toBe(false);
    const invalid = structuredClone(legacy);
    invalid.creation.records.find(
      (r) => r.role === "scene",
    )!.slices[1].blockLength = 4;
    expect(() => validateProject(invalid)).toThrow();
  });
  it("单个分组的汇总结果超过分组大小时继续制作", async () => {
    const f = await fixture();
    const original = f.analyse.getMockImplementation()!;
    f.analyse.mockImplementation(async (...args) =>
      args[2].startsWith("Summarize")
        ? {
            ...meta,
            output: {
              notes: Array.from({ length: 60 }, (_, i) => ({
                subject: "风格",
                category: "style",
                detail: `${i}${"雨".repeat(590)}`,
                sourceIds: [promptData(args[2]).observations[0].id],
              })),
            },
          }
        : original(...args),
    );
    await runCreation(f.options, f.hooks);
    expect(f.get().project.illustrations).toHaveLength(1);
  });
  it("画面依据逐级缩短时继续汇总，不因分组数量不变而停止", async () => {
    const f = await fixture();
    f.options.boundaries = [ends(f.get().project)[2]];
    const original = f.analyse.getMockImplementation()!;
    f.analyse.mockImplementation(async (...args) => {
      const prompt = args[2],
        data = promptData(prompt);
      if (prompt.startsWith("Extract"))
        return {
          ...meta,
          output: {
            observations: Array.from({ length: 30 }, (_, i) => ({
              subject: "地理",
              category: "setting",
              key: `place${i}`,
              detail: "mist ".repeat(118),
              storyTime: null,
              evidence: [
                {
                  blockId: data.slices[0].blockId,
                  start: data.slices[0].start,
                  quote: data.slices[0].text,
                },
              ],
            })),
          },
        };
      const list: { id?: string; sourceIds?: string[]; detail: string }[] =
        data.observations || data.notes;
      if (prompt.startsWith("Summarize") || prompt.startsWith("Synthesize"))
        return {
          ...meta,
          output: {
            notes: [
              {
                subject: "地理",
                category: "setting",
                detail: "雾",
                sourceIds: list[0].sourceIds || [list[0].id],
              },
            ],
          },
        };
      if (prompt.startsWith("Compress"))
        return {
          ...meta,
          output: {
            notes: list.map((o) => ({
              subject: "地理",
              category: "setting",
              detail: o.detail.slice(0, Math.ceil(o.detail.length * 0.8)),
              sourceIds: o.sourceIds || [o.id],
            })),
          },
        };
      return original(...args);
    });
    await runCreation(f.options, f.hooks);
    expect(f.get().project.illustrations).toHaveLength(1);
  });
  it("同一位置的地图和剧情插图互不替换，撤销后仍保留", async () => {
    const f = await fixture();
    await runCreation(f.options, f.hooks);
    const before = f.get().project;
    await runCreation({ ...f.options, kind: "map" }, f.hooks);
    const p = f.get().project;
    expect(
      p.illustrations
        .map((i) => p.assets.find((a) => a.id === i.assetId)!.role)
        .sort(),
    ).toEqual(["illustration", "map"]);
    expect(p.illustrations.every((i) => illustrationReady(p, i))).toBe(true);
    const restored = retainCreationOnUndo(before, p);
    expect(restored.illustrations).toHaveLength(2);
  });
  it("完整设定模式下，后文图片不作为前文插图的参考", async () => {
    const f = await fixture(
      true,
      "第一章 初见\n林舟有一双黑色眼睛。\n第二章 夜雨\n东岸与码头之间隔着一条河。\n第三章 再见\n林舟有一双黑色眼睛，望向远方。",
    );
    const w = structuredClone(f.get());
    w.project.spoilerMode = "full";
    f.hooks.set(w);
    await runCreation(
      { ...f.options, boundaries: [ends(f.get().project)[2]] },
      f.hooks,
    );
    expect(f.get().project.illustrations).toHaveLength(1);
    await runCreation(
      { ...f.options, boundaries: [ends(f.get().project)[0]] },
      f.hooks,
    );
    const calls = f.image.mock.calls as unknown as [
      string,
      string,
      string,
      string[],
    ][];
    expect(calls).toHaveLength(2);
    expect(calls[1][3]).toEqual([]);
  });
  it("检查未完成的图片继续检查，不再次生图", async () => {
    const f = await fixture(false);
    await expect(runCreation(f.options, f.hooks)).rejects.toThrow("检查未通过");
    const original = f.analyse.getMockImplementation()!;
    f.analyse.mockImplementation(async (...args) => {
      if (args[2].startsWith("Inspect"))
        throw new ModelError("invalidOutput", "检查结果格式无效");
      return original(...args);
    });
    await expect(
      runCreation(
        { ...f.options, redoAssetId: f.get().project.assets[0].id },
        f.hooks,
      ),
    ).rejects.toThrow("格式无效");
    const unchecked = f.get().project.assets[1];
    expect(unchecked.creation!.criticId).toBeNull();
    f.analyse.mockImplementation(async (...args) =>
      args[2].startsWith("Inspect")
        ? {
            ...meta,
            output: { ...failedReview.output, state: true, issues: [] },
          }
        : original(...args),
    );
    await runCreation(f.options, f.hooks);
    expect(f.image).toHaveBeenCalledTimes(2);
    expect(f.get().project.illustrations.map((i) => i.assetId)).toEqual([
      unchecked.id,
    ]);
  });
  it("图片检查的原文依据超过请求大小时按字节截取", async () => {
    const f = await fixture();
    f.options.boundaries = [ends(f.get().project)[2]];
    const original = f.analyse.getMockImplementation()!;
    f.analyse.mockImplementation(async (...args) => {
      const prompt = args[2],
        data = promptData(prompt);
      if (prompt.startsWith("Extract"))
        return {
          ...meta,
          output: {
            observations: Array.from({ length: 60 }, (_, i) => ({
              subject: "地理",
              category: "setting",
              key: `place${i}`,
              detail: "雾".repeat(600),
              storyTime: null,
              evidence: [
                {
                  blockId: data.slices[0].blockId,
                  start: data.slices[0].start,
                  quote: data.slices[0].text,
                },
              ],
            })),
          },
        };
      if (prompt.startsWith("Compress"))
        return {
          ...meta,
          output: {
            notes: [
              {
                subject: "地理",
                category: "setting",
                detail: "雾",
                sourceIds: (data.observations || data.notes).flatMap(
                  (o: { id?: string; sourceIds?: string[] }) =>
                    o.sourceIds || [o.id],
                ),
              },
            ],
          },
        };
      return original(...args);
    });
    await runCreation(f.options, f.hooks);
    expect(f.get().project.illustrations).toHaveLength(1);
    const critic = f.analyse.mock.calls.find((c) =>
      c[2].startsWith("Inspect"),
    )![2];
    expect(new TextEncoder().encode(critic).length).toBeLessThanOrEqual(190000);
    expect(promptData(critic).evidence.length).toBeGreaterThan(0);
  });
});
