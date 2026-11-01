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
  CreationStop,
  observationsAt,
  readingEffort,
  recoverCreation,
  retainCreationOnUndo,
  safeNotes,
  safeNotesAt,
  scopeStructure,
  validateCreationOutput,
} from "../src/core/creation";
import {
  assertCanRequest,
  remainingRequests,
  requestCount,
  RequestLimitError,
} from "../src/core/budget";
import { creationAssetCurrent } from "../src/core/creation-validity";
import { illustrationReady, resolvePosition } from "../src/core/media";
import type { ContentPosition } from "../src/core/media-schema";
import type { CreationRecord } from "../src/core/creation-schema";
import { serializeWorkspace, openWorkspace } from "../src/core/project";
import { runCreation, type CreationOptions } from "../src/platform/creation";
import { ModelError } from "../src/platform/codex";
import { generateEpub } from "../src/core/export";
import { after, chapterEnds, laterClauses, leaks, split } from "./support/book";
import { figureNeighbours, readEpub } from "./support/epub";
import { creationModel, modelMeta, type Call } from "./support/model";
import { refused } from "./support/rules";

type Note = {
  subject: string;
  category: "appearance" | "state" | "geography" | "setting" | "style";
  key: string;
  storyTime?: string;
  // Names the reading agent looks up in the earlier text.
  mentions?: string[];
};
type Story = { title: string; paragraphs: (Note & { text: string })[] }[];

// What a reading model notes about each paragraph of the test book.
const story: Story = [
  {
    title: "第一章 初见",
    paragraphs: [
      {
        text: "林舟有一双黑色眼睛。",
        subject: "林舟",
        category: "appearance",
        key: "eyes",
      },
      {
        text: "林舟穿着灰色旧外套，走进码头。",
        subject: "林舟",
        category: "state",
        key: "clothing",
        mentions: ["码头"],
      },
    ],
  },
  {
    title: "第二章 夜雨",
    paragraphs: [
      {
        text: "东岸与码头之间隔着一条河。",
        subject: "码头",
        category: "geography",
        key: "location",
        mentions: ["码头"],
      },
    ],
  },
  {
    title: "第三章 归来",
    paragraphs: [
      {
        text: "多年后，林舟的脸上多了一道伤疤，换上红色制服。",
        subject: "林舟",
        category: "state",
        key: "clothing",
        storyTime: "多年后",
      },
    ],
  },
];
const png = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=",
  ),
  (c) => c.charCodeAt(0),
);
const passingReview = {
  plot: true,
  identity: true,
  state: true,
  spoilers: true,
  style: true,
  quality: true,
  issues: [],
};
const failingReview = {
  ...passingReview,
  state: false,
  issues: ["衣着与原文不符"],
};

async function fixture(criticPass = true, book = story) {
  let workspace = await importNovel(
    "雨舟.txt",
    new TextEncoder().encode(
      book
        .flatMap((c) => [c.title, ...c.paragraphs.map((p) => p.text)])
        .join("\n"),
    ),
  );
  workspace.project.production.requestLimit = 200;
  // Notes follow the paragraph, so an edited paragraph keeps its subject.
  const notes = new Map<string, Note>(
    workspace.project.chapters.flatMap((chapter, c) =>
      chapter.blocks.map((block, b) => [block.id, book[c].paragraphs[b]]),
    ),
  );
  const noteFor = (blockId: string): Note =>
    notes.get(blockId) || {
      subject: "林舟",
      category: "state",
      key: "clothing",
    };
  const observation = (
    blockId: string,
    text: string,
    start: number,
    note = noteFor(blockId),
  ) => ({
    subject: note.subject,
    category: note.category,
    key: note.key,
    detail: text,
    storyTime: note.storyTime ?? null,
    evidence: [{ blockId, start, quote: text }],
  });
  const respond = (call: Call): unknown => {
    const { role, data } = call;
    if (role === "read") {
      const inSlices = new Set(
        data.slices.map((s: { blockId: string }) => s.blockId),
      );
      const names = new Set(
        data.slices.flatMap(
          (s: { blockId: string }) => noteFor(s.blockId).mentions || [],
        ),
      );
      // With the book tools the agent finds earlier paragraphs about the same
      // places, counting the offset wrong as models often do.
      const searched = (call.book || [])
        .filter(
          (b) =>
            !inSlices.has(b.blockId) &&
            (noteFor(b.blockId).mentions || []).some((n) => names.has(n)),
        )
        .map((b) => observation(b.blockId, b.text, 99));
      return {
        observations: [
          ...searched,
          ...data.slices.map(
            (s: { blockId: string; start: number; text: string }) =>
              observation(s.blockId, s.text, s.start),
          ),
        ],
      };
    }
    if (role === "critic") return criticPass ? passingReview : failingReview;
    if (role === "scene") {
      const passage: { text: string }[] = data.passage;
      const appearance: { id: string; detail: string }[] = data.appearance;
      const state = (
        data.notes as {
          category: string;
          detail: string;
          sourceIds: string[];
        }[]
      ).filter(
        (n) =>
          n.category === "state" &&
          passage.some((b) => b.text.includes(n.detail)),
      );
      return {
        composition: passage.map((b) => b.text.slice(0, 200)).join(" "),
        style: "水彩",
        sourceIds: [
          ...new Set(
            data.notes.flatMap((n: { sourceIds: string[] }) => n.sourceIds),
          ),
        ],
        characters: [
          {
            subject: "林舟",
            depiction:
              [...appearance, ...state].map((o) => o.detail).join("，") ||
              "林舟",
            appearanceSourceIds: appearance.map((o) => o.id),
            stateSourceIds: state.flatMap((n) => n.sourceIds),
          },
        ],
      };
    }
    // Summaries keep every note with the observations it came from.
    const list: {
      subject: string;
      category: string;
      detail: string;
      id?: string;
      sourceIds?: string[];
    }[] = data.observations || data.notes;
    return {
      notes: list.map((o) => ({
        subject: o.subject,
        category: o.category,
        detail: o.detail,
        sourceIds: o.sourceIds || [o.id],
      })),
    };
  };
  const model = creationModel(() => workspace, respond);
  const image = vi.fn(
    async (
      _request: string,
      _model: string,
      _prompt: string,
      _references: string[],
    ) => ({ ...modelMeta, bytes: png, imageCalls: 1 }),
  );
  const persist = vi.fn(async (_w: Workspace) => {});
  const hooks = {
    get: () => workspace,
    set: (w: Workspace) => {
      workspace = w;
    },
    persist,
    registered: vi.fn(),
    cancelled: () => false,
    progress: vi.fn(),
    analyse: model.analyse,
    image,
    dimensions: async () => ({ width: 1, height: 1 }),
  };
  const options: CreationOptions = {
    readingModel: "fast",
    imageModel: "image",
    reviewModel: "review",
    boundaries: [after(workspace.project, 0)],
    kind: "scene",
  };
  return {
    hooks,
    options,
    model,
    analyse: model.analyse,
    image,
    persist,
    get: () => workspace,
  };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
const imagePrompts = (f: Fixture) => f.image.mock.calls.map((c) => c[2]);
const imageReferences = (f: Fixture) => f.image.mock.calls.map((c) => c[3]);
const requestText = (call: Call) =>
  [call.prompt, ...(call.book || []).map((b) => b.text)].join("\n");

describe("创作的原文边界和缓存", () => {
  it("只阅读插图所在章节，画面和图片检查都不包含后文，重做复用结果", async () => {
    const f = await fixture();
    const boundary = f.options.boundaries[0];
    await runCreation(f.options, f.hooks);
    const w = f.get(),
      p = w.project,
      first = p.chapters[0];
    const later = laterClauses(p, boundary);
    expect(later.length).toBeGreaterThan(0);
    // Every record reads only the chapter of the illustration; nothing
    // summarizes the whole book for one chapter's picture.
    expect(
      p.creation.records.every((r) =>
        r.slices.every((s) => s.chapterId === first.id),
      ),
    ).toBe(true);
    expect(
      p.creation.records.some((r) => ["section", "book"].includes(r.role)),
    ).toBe(false);
    expect(
      f.model
        .of("read")
        .flatMap((c) =>
          c.data.slices.map((s: { blockId: string }) => s.blockId),
        ),
    ).toEqual(expect.arrayContaining(first.blocks.map((b) => b.id)));
    for (const call of f.model.calls)
      expect(leaks(requestText(call), later), call.role).toEqual([]);

    expect(p.illustrations).toHaveLength(1);
    expect(p.illustrations[0].position).toEqual(boundary);
    expect(illustrationReady(p, p.illustrations[0])).toBe(true);
    // The picture is drawn from the scene design, and the check sees the
    // picture itself.
    const scene = p.creation.records.find((r) => r.role === "scene")!;
    const [imagePrompt] = imagePrompts(f);
    expect(imagePrompt).toContain(
      (scene.result as { composition: string }).composition,
    );
    expect(leaks(imagePrompt, later)).toEqual([]);
    const [critic] = f.model.of("critic");
    expect(critic.images).toEqual([
      `data:image/png;base64,${btoa(String.fromCharCode(...png))}`,
    ]);
    expect(f.persist).toHaveBeenCalled();

    const calls = f.model.calls.length;
    await runCreation(f.options, f.hooks);
    expect(f.model.calls).toHaveLength(calls);
    expect(f.image).toHaveBeenCalledTimes(1);
    expect(f.get().project.illustrations).toHaveLength(1);

    const restored = await openWorkspace(await serializeWorkspace(f.get()));
    expect(restored.project.creation.records).toEqual(p.creation.records);
    expect(
      illustrationReady(restored.project, restored.project.illustrations[0]),
    ).toBe(true);

    const epub = await readEpub(
      await generateEpub(p, {
        chapterIds: [first.id],
        assetBytes: w.assetBytes,
      }),
    );
    expect(figureNeighbours(epub, p.illustrations[0].id)?.before).toBe(
      boundary.blockId,
    );
    const figure = epub.figures.find((x) => x.id === p.illustrations[0].id)!;
    expect(await epub.bytes(figure.image)).toEqual(png);
    // Nothing of the making process or the later text ships with the book.
    const shipped = await epub.allText();
    const internal = [
      ...p.creation.records.flatMap((r) => [r.id, r.requestId]),
      ...allObservations(p).map((o) => o.id),
      ...(
        scene.result as { characters: { depiction: string }[] }
      ).characters.map((c) => c.depiction),
    ];
    expect(internal.filter((value) => shipped.includes(value))).toEqual([]);
    expect(leaks(shipped, later)).toEqual([]);
  });
  it("没有通过检查的图片保留为候选，不插入、不无限重试", async () => {
    const f = await fixture(false);
    await refused(runCreation(f.options, f.hooks));
    expect(f.get().project.assets[0].review).toBe("needs-review");
    expect(f.get().project.illustrations).toHaveLength(0);
    await refused(runCreation(f.options, f.hooks));
    expect(f.image).toHaveBeenCalledTimes(1);
    f.model.override((call, fallback) =>
      call.role === "critic" ? passingReview : fallback(call),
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
    const old = f.get().project.assets[0];
    const changed = structuredClone(f.get());
    changed.project.chapters[0].blocks[0].text = "林舟有一双蓝色眼睛。";
    f.hooks.set(changed);
    await runCreation(f.options, f.hooks);
    const p = f.get().project;
    expect(p.illustrations).toHaveLength(1);
    expect(p.illustrations[0].assetId).not.toBe(old.id);
    expect(p.assets.map((a) => a.id)).toContain(old.id);
    expect(illustrationReady(p, p.illustrations[0])).toBe(true);
  });
  it("阅读代理按需搜索前文，只能看到插入位置之前的正文", async () => {
    const f = await fixture();
    const boundary = after(f.get().project, 1);
    f.options.boundaries = [boundary];
    f.options.kind = "map";
    await runCreation(f.options, f.hooks);
    const p = f.get().project;
    const { earlier } = split(p, boundary);
    const later = laterClauses(p, boundary);
    // The agent can search exactly the text before the map.
    const reads = f.model.of("read");
    expect(reads.length).toBeGreaterThan(0);
    for (const read of reads) {
      expect(read.book!.map((b) => b.text)).toEqual(earlier);
      expect(leaks(requestText(read), later)).toEqual([]);
    }
    // The earlier paragraph the agent found reaches the scene design.
    const dock = p.chapters[0].blocks[1];
    const [scene] = f.model.of("scene");
    expect(scene.prompt).toContain(p.chapters[1].blocks[0].text);
    expect(scene.prompt).toContain(dock.text);
    expect(leaks(scene.prompt, later)).toEqual([]);
    // Its quote is located in the text and kept with the reading, so editing
    // that paragraph later makes the map out of date.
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
      middle = after(f.get().project, 0, 0);
    await runCreation({ ...f.options, boundaries: [middle] }, f.hooks);
    const [scene] = f.model.of("scene");
    expect(scene.prompt).toContain(f.get().project.chapters[0].blocks[0].text);
    expect(leaks(scene.prompt, laterClauses(f.get().project, middle))).toEqual(
      [],
    );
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
    const error = await refused(runCreation(f.options, f.hooks));
    expect(error).toBeInstanceOf(ModelError);
    expect((error as ModelError).code).toBe("unknown");
    expect(f.get().project.creation.records[0].status).toBe("unknown");
    // The same request is not sent again until the user decides.
    await refused(runCreation(f.options, f.hooks));
    expect(f.analyse).toHaveBeenCalledTimes(1);
    expect(f.get().project.creation.records[0].status).toBe("unknown");
    const running = structuredClone(f.get().project);
    running.creation.records[0].status = "running";
    expect(recoverCreation(running).creation.records[0].status).toBe("unknown");

    const disk = await fixture();
    disk.persist.mockRejectedValueOnce(new Error("disk full"));
    expect(await refused(runCreation(disk.options, disk.hooks))).toBeInstanceOf(
      CreationStop,
    );
    expect(disk.analyse).not.toHaveBeenCalled();
    expect(disk.get().project.creation.records[0].status).toBe("failed");
  });
  it("每个模型调用先持久化，所有辅助角色共用本书请求上限", async () => {
    const f = await fixture();
    f.get().project.production.requestLimit = 1;
    expect(await refused(runCreation(f.options, f.hooks))).toBeInstanceOf(
      RequestLimitError,
    );
    expect(f.analyse).toHaveBeenCalledTimes(1);
    expect(f.get().project.creation.records).toHaveLength(1);
    expect(f.persist.mock.invocationCallOrder[0]).toBeLessThan(
      f.analyse.mock.invocationCallOrder[0],
    );
    expect(
      await refused(() => assertCanRequest(f.get().project)),
    ).toBeInstanceOf(RequestLimitError);
  });
  it("新书的默认请求上限够全书范围生成多张插图", async () => {
    const fresh = await importNovel(
      "新书.txt",
      new TextEncoder().encode("第一章 初见\n林舟穿着灰色旧外套。"),
    );
    const f = await fixture();
    f.get().project.production.requestLimit =
      fresh.project.production.requestLimit;
    f.options.boundaries = f.get().project.chapters.map((c) => ({
      chapterId: c.id,
      blockId: c.blocks.at(-1)!.id,
      edge: "after",
    }));
    await runCreation(f.options, f.hooks);
    expect(f.get().project.illustrations).toHaveLength(
      f.get().project.chapters.length,
    );
    expect(requestCount(f.get().project)).toBeLessThanOrEqual(
      fresh.project.production.requestLimit,
    );
  });
  it("本书上限停止整轮并给出已用次数，提高上限后继续，不重发已完成的请求", async () => {
    const f = await fixture();
    f.get().project.production.requestLimit = 3;
    f.options.boundaries = f.get().project.chapters.map((c) => ({
      chapterId: c.id,
      blockId: c.blocks.at(-1)!.id,
      edge: "after",
    }));
    const stopped = await refused(runCreation(f.options, f.hooks));
    // The limit stops the whole run instead of being skipped per chapter.
    expect(stopped).toBeInstanceOf(RequestLimitError);
    expect(stopped).toMatchObject({ used: 3, reserved: 0, limit: 3 });
    expect(remainingRequests(f.get().project)).toBe(0);
    expect(f.get().project.illustrations).toHaveLength(0);
    f.get().project.production.requestLimit = 100;
    await runCreation(f.options, f.hooks);
    expect(f.get().project.illustrations).toHaveLength(
      f.get().project.chapters.length,
    );
    // Every saved request was sent once: the continued run reused the first three.
    expect(f.analyse.mock.calls.length + f.image.mock.calls.length).toBe(
      requestCount(f.get().project),
    );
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
    await refused(runCreation(f.options, f.hooks));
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
            { blockId: first.id, start: 0, quote: `${first.text}之外的话` },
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
          { ...state, sourceIds: [state.id, "x"] },
          { ...state, detail: "无依据", sourceIds: ["x"] },
        ].map(({ subject, category, detail, sourceIds }) => ({
          subject,
          category,
          detail,
          sourceIds,
        })),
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
          detail: "后来的衣着",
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
    const visible = (boundary: ContentPosition) =>
      bookBefore(p, boundary).map((b) => [b.chapter, b.text]);
    const [first, second] = p.chapters;
    expect(visible(after(p, 1, 0))).toEqual([
      ...first.blocks.map((b) => [first.title, b.text]),
      [second.title, second.blocks[0].text],
    ]);
    expect(visible(after(p, 0, 0))).toEqual([
      [first.title, first.blocks[0].text],
    ]);
  });
});

describe("创作流程的中断、性能与范围", () => {
  it("阅读与整理使用低思考强度，构图与检查沿用模型默认", async () => {
    const f = await fixture();
    await runCreation({ ...f.options, readingEffort: "low" }, f.hooks);
    const reading = f.model.calls.filter((c) =>
      ["read", "section", "book", "context"].includes(c.role),
    );
    const designing = f.model.calls.filter((c) =>
      ["scene", "critic"].includes(c.role),
    );
    expect(reading.length).toBeGreaterThan(0);
    expect(designing.map((c) => c.role).sort()).toEqual(["critic", "scene"]);
    expect(reading.every((c) => c.effort === "low")).toBe(true);
    expect(designing.every((c) => c.effort === undefined)).toBe(true);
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
    const error = await refused(runCreation(f.options, hooks));
    expect((error as ModelError).code).toBe("cancelled");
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
    const boundary = after(large, -1);
    const started = performance.now();
    const allowed = observationsAt(large, boundary);
    const structure = scopeStructure(large, boundary);
    const elapsed = performance.now() - started;
    expect(elapsed).toBeLessThan(1500);
    expect(allowed).toEqual(naiveObservationsAt(large, boundary));
    expect(structure).toHaveLength(large.chapters.length);
  }, 60000);
  it("全书范围中某章失败时继续处理其余章节，结果未知时立即停止", async () => {
    const f = await fixture();
    const p = f.get().project;
    f.options.boundaries = chapterEnds(p);
    const failing = p.chapters[0].blocks.at(-1)!.id;
    f.model.override((call, fallback) =>
      call.role === "critic" &&
      call.data.passage.some((b: { blockId: string }) => b.blockId === failing)
        ? failingReview
        : fallback(call),
    );
    await refused(runCreation(f.options, f.hooks));
    // One picture per chapter; the one that failed its check is not inserted.
    expect(f.image).toHaveBeenCalledTimes(p.chapters.length);
    const placed = f.get().project.illustrations.map((i) => i.position);
    expect(placed).toEqual(f.options.boundaries.slice(1));
    // Running again repaints nothing, including the failed chapter.
    await refused(runCreation(f.options, f.hooks));
    expect(f.image).toHaveBeenCalledTimes(p.chapters.length);

    const g = await fixture();
    g.options.boundaries = chapterEnds(g.get().project);
    g.model.override((call, fallback) => {
      if (call.role === "critic") throw new ModelError("unknown", "结果未知");
      return fallback(call);
    });
    await refused(runCreation(g.options, g.hooks));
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
    f.model.override((call, fallback) =>
      call.role === "section"
        ? {
            notes: Array.from({ length: 60 }, (_, i) => ({
              subject: "风格",
              category: "style",
              detail: `${i}${"雨".repeat(590)}`,
              sourceIds: [call.data.observations[0].id],
            })),
          }
        : fallback(call),
    );
    await runCreation(f.options, f.hooks);
    expect(f.get().project.illustrations).toHaveLength(1);
  });
  it("画面依据逐级缩短时继续汇总，不因分组数量不变而停止", async () => {
    const f = await fixture();
    f.options.boundaries = [after(f.get().project, 2)];
    f.model.override((call, fallback) => {
      const list: { id?: string; sourceIds?: string[]; detail: string }[] =
        call.data.observations || call.data.notes;
      if (call.role === "read")
        return {
          observations: Array.from({ length: 30 }, (_, i) => ({
            subject: "地理",
            category: "setting",
            key: `place${i}`,
            detail: "mist ".repeat(118),
            storyTime: null,
            evidence: [
              {
                blockId: call.data.slices[0].blockId,
                start: call.data.slices[0].start,
                quote: call.data.slices[0].text,
              },
            ],
          })),
        };
      if (call.role === "section" || call.role === "book")
        return {
          notes: [
            {
              subject: "地理",
              category: "setting",
              detail: "雾",
              sourceIds: list[0].sourceIds || [list[0].id],
            },
          ],
        };
      if (call.role === "context")
        return {
          notes: list.map((o) => ({
            subject: "地理",
            category: "setting",
            detail: o.detail.slice(0, Math.ceil(o.detail.length * 0.8)),
            sourceIds: o.sourceIds || [o.id],
          })),
        };
      return fallback(call);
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
    const eyes = story[0].paragraphs[0];
    const f = await fixture(true, [
      { title: "第一章 初见", paragraphs: [eyes] },
      story[1],
      {
        title: "第三章 再见",
        paragraphs: [{ ...eyes, text: "林舟有一双黑色眼睛，望向远方。" }],
      },
    ]);
    const w = structuredClone(f.get());
    w.project.spoilerMode = "full";
    f.hooks.set(w);
    const [first, , last] = chapterEnds(f.get().project);
    await runCreation({ ...f.options, boundaries: [last] }, f.hooks);
    expect(f.get().project.illustrations).toHaveLength(1);
    await runCreation({ ...f.options, boundaries: [first] }, f.hooks);
    expect(imageReferences(f)).toHaveLength(2);
    expect(imageReferences(f)[1]).toEqual([]);
  });
  it("检查未完成的图片继续检查，不再次生图", async () => {
    const f = await fixture(false);
    await refused(runCreation(f.options, f.hooks));
    f.model.override((call, fallback) => {
      if (call.role === "critic")
        throw new ModelError("invalidOutput", "检查结果格式无效");
      return fallback(call);
    });
    await refused(
      runCreation(
        { ...f.options, redoAssetId: f.get().project.assets[0].id },
        f.hooks,
      ),
    );
    const unchecked = f.get().project.assets[1];
    expect(unchecked.creation!.criticId).toBeNull();
    f.model.override((call, fallback) =>
      call.role === "critic" ? passingReview : fallback(call),
    );
    await runCreation(f.options, f.hooks);
    expect(f.image).toHaveBeenCalledTimes(2);
    expect(f.get().project.illustrations.map((i) => i.assetId)).toEqual([
      unchecked.id,
    ]);
  });
  it("图片检查的原文依据超过请求大小时按字节截取", async () => {
    // A long chapter gives more cited observations than one request holds.
    const f = await fixture(true, [
      ...story.slice(0, 2),
      {
        title: "第三章 雾港",
        paragraphs: Array.from({ length: 5 }, (_, i) => ({
          text: `${i}${"雾".repeat(10000)}`,
          subject: "地理",
          category: "setting" as const,
          key: "fog",
        })),
      },
    ]);
    const boundary = after(f.get().project, 2);
    f.options.boundaries = [boundary];
    f.model.override((call, fallback) => {
      if (call.role === "read")
        return {
          observations: Array.from({ length: 60 }, (_, i) => ({
            subject: "地理",
            category: "setting",
            key: `place${i}`,
            detail: "雾".repeat(600),
            storyTime: null,
            // Long quotes: together they are far larger than one request.
            evidence: [0, 1, 2, 3].map((part) => ({
              blockId: call.data.slices[0].blockId,
              start: call.data.slices[0].start + part * 1200,
              quote: call.data.slices[0].text.slice(
                part * 1200,
                (part + 1) * 1200,
              ),
            })),
          })),
        };
      if (call.role === "context")
        return {
          notes: [
            {
              subject: "地理",
              category: "setting",
              detail: "雾",
              sourceIds: (call.data.observations || call.data.notes).flatMap(
                (o: { id?: string; sourceIds?: string[] }) =>
                  o.sourceIds || [o.id],
              ),
            },
          ],
        };
      return fallback(call);
    });
    // An oversized request stops the run, so finishing shows the check fit.
    await runCreation(f.options, f.hooks);
    expect(f.get().project.illustrations).toHaveLength(1);
    const [critic] = f.model.of("critic");
    const cited = observationsAt(f.get().project, boundary).length;
    expect(critic.data.evidence.length).toBeGreaterThan(0);
    expect(critic.data.evidence.length).toBeLessThan(cited);
  });
});
