import { describe, expect, it, vi } from "vitest";
import { importNovel } from "../src/core/import";
import type { Workspace } from "../src/core/model";
import {
  dressMemory,
  outputJsonSchema,
  validateCreationOutput,
  type Observation,
} from "../src/core/creation";
import {
  creationRecordSchema,
  sceneOutputSchema,
} from "../src/core/creation-schema";
import type { ContentPosition } from "../src/core/media-schema";
import { runCreation } from "../src/platform/creation";

const book = [
  "第一章 军令",
  "文登营战兵一律穿红色胖袄，头戴明盔。",
  "陈新的亲兵都穿红色作训服，腰挂腰牌。",
  "登州标营的兵穿青色号衣。",
  "第二章 迎官",
  "官道上积雪很深。",
  "周世发混在陈新的亲兵队里，在帽檐下盯着孔有德。",
  "第三章 回营",
  "周世发在雪地里策马。",
].join("\n");

type Rule = {
  quote: string;
  subject: string;
  category: Observation["category"];
  level?: Observation["level"];
  within?: string;
};
// What the reading agent finds when it looks up 周世发's groups in the
// earlier text, and what the dress lookup finds for those groups.
const rules: Rule[] = [
  {
    quote: "文登营战兵一律穿红色胖袄",
    subject: "文登营",
    category: "dress",
    level: "faction",
  },
  {
    quote: "陈新的亲兵都穿红色作训服",
    subject: "陈新亲兵",
    category: "dress",
    level: "unit",
  },
  {
    quote: "陈新的亲兵",
    subject: "陈新亲兵",
    category: "membership",
    within: "文登营",
  },
  {
    quote: "周世发混在陈新的亲兵队里",
    subject: "周世发",
    category: "membership",
    within: "陈新亲兵",
  },
  // Another army's dress, which 周世发 does not wear.
  {
    quote: "登州标营的兵穿青色号衣",
    subject: "登州标营",
    category: "dress",
    level: "faction",
  },
  // What he wears here, given as dress without a level, and a membership
  // without its group.
  { quote: "在帽檐下", subject: "周世发", category: "dress" },
  { quote: "腰挂腰牌", subject: "周世发", category: "membership" },
];
const png = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=",
  ),
  (c) => c.charCodeAt(0),
);
const meta = { threadId: "thread", turnId: "turn", usage: null };
type Call = {
  role: string;
  data: any;
  model: string;
  effort?: string;
  book?: unknown[];
};

async function fixture() {
  let workspace = await importNovel("晚明.txt", new TextEncoder().encode(book));
  workspace.project.production.requestLimit = 200;
  const calls: Call[] = [];
  // Whether the reading agent finds the dress rules this time.
  let findRules = true;
  const paragraph = (quote: string) =>
    workspace.project.chapters
      .flatMap((c) => c.blocks)
      .find((b) => b.text.includes(quote))!;
  const analyse = vi.fn(
    async (
      requestId: string,
      model: string,
      prompt: string,
      _schema: unknown,
      _images?: string[],
      effort?: string,
      book?: unknown[],
    ) => {
      const role = workspace.project.creation.records.find(
        (r) => r.requestId === requestId,
      )!.role;
      const data = JSON.parse(prompt.slice(prompt.indexOf("\n") + 1));
      calls.push({ role, data, model, effort, book });
      const observation = (r: Rule) => {
        const block = paragraph(r.quote);
        return {
          subject: r.subject,
          category: r.category,
          key: r.category === "dress" ? "uniform" : "group",
          detail: r.quote,
          storyTime: null,
          level: r.level ?? null,
          within: r.within ?? null,
          evidence: [
            {
              blockId: block.id,
              start: block.text.indexOf(r.quote),
              quote: r.quote,
            },
          ],
        };
      };
      const found = findRules
        ? rules.filter((r) =>
            role === "wardrobe"
              ? r.category === "dress" && r.level
              : r.category !== "dress" || !r.level,
          )
        : [];
      if (role === "wardrobe")
        return { ...meta, output: { observations: found.map(observation) } };
      if (role === "read")
        return {
          ...meta,
          output: {
            observations: [
              ...found.map(observation),
              ...data.slices
                .filter((s: { text: string }) => s.text.includes("周世发"))
                .map((s: { text: string }) =>
                  observation({
                    quote: s.text.slice(0, 6),
                    subject: "周世发",
                    category: "state",
                  }),
                ),
            ],
          },
        };
      if (role === "context")
        return {
          ...meta,
          output: {
            notes: data.observations.map(
              (o: { subject: string; category: string; id: string }) => ({
                subject: o.subject,
                category: o.category,
                detail: o.subject,
                sourceIds: [o.id],
              }),
            ),
          },
        };
      if (role === "scene") {
        const memory: { id: string }[] = data.dress.flatMap(
          (d: { memory: { id: string }[] }) => d.memory,
        );
        return {
          ...meta,
          output: {
            composition: "雪中官道",
            style: "水彩",
            sourceIds: data.notes.flatMap(
              (n: { sourceIds: string[] }) => n.sourceIds,
            ),
            characters: [
              {
                subject: "周世发",
                depiction: "红色作训服，腰挂腰牌",
                appearanceSourceIds: [],
                stateSourceIds: [],
                // Includes a state and a made-up ID along with the rules.
                dressSourceIds: [...memory.map((o) => o.id), "bogus"],
              },
            ],
          },
        };
      }
      return {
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
      };
    },
  );
  const run = (chapter: number) => {
    const target = workspace.project.chapters[chapter];
    const boundary: ContentPosition = {
      chapterId: target.id,
      blockId: target.blocks.at(-1)!.id,
      edge: "after",
    };
    return runCreation(
      {
        readingModel: "fast",
        imageModel: "image",
        readingEffort: "low",
        reviewModel: "review",
        boundaries: [boundary],
        kind: "scene",
        requestLimit: 100,
      },
      {
        get: () => workspace,
        set: (w: Workspace) => {
          workspace = w;
        },
        persist: async () => {},
        registered: () => {},
        cancelled: () => false,
        progress: () => {},
        analyse,
        image: async () => ({ ...meta, bytes: png, imageCalls: 1 }),
        dimensions: async () => ({ width: 1, height: 1 }),
      },
    );
  };
  return {
    run,
    calls,
    get: () => workspace,
    findRules: (value: boolean) => {
      findRules = value;
    },
  };
}
type Memory = {
  subject: string;
  memory: (Observation & { detail: string })[];
}[];
const memoryOf = (dress: Memory, subject: string) =>
  dress.find((d) => d.subject === subject)?.memory ?? [];
const levels = (memory: Observation[]) =>
  memory.map((o) => (o.category === "dress" ? o.level : o.category));

describe("多级服装记忆", () => {
  it("人物经所属亲兵、所属军队继承服装规范，场景与图片检查都收到", async () => {
    const f = await fixture();
    await f.run(1);
    const scene = f.calls.find((c) => c.role === "scene")!;
    const memory = memoryOf(scene.data.dress, "周世发");
    // Memberships first, then the army's dress, the unit's, and the
    // person's own state; another army's dress does not apply.
    expect(levels(memory)).toEqual([
      "membership",
      "membership",
      "faction",
      "unit",
      "state",
      "state",
    ]);
    expect(memory.map((o) => o.subject)).not.toContain("登州标营");
    const critic = f.calls.find((c) => c.role === "critic")!;
    expect(memoryOf(critic.data.dress, "周世发").map((o) => o.id)).toEqual(
      memory.map((o) => o.id),
    );
    // The groups' dress is looked up with the review model at its own
    // effort, searching the earlier text, for the people known to belong to
    // groups.
    const wardrobe = f.calls.find((c) => c.role === "wardrobe")!;
    expect(wardrobe).toMatchObject({ model: "review", effort: undefined });
    expect(wardrobe.book?.length).toBeGreaterThan(0);
    expect(
      wardrobe.data.people.map((p: { subject: string }) => p.subject),
    ).toEqual(["周世发"]);
    const records = f.get().project.creation.records;
    const resultOf = (role: string) =>
      (
        records.find((r) => r.role === role)!.result as {
          observations: Observation[];
        }
      ).observations;
    expect(resultOf("wardrobe").map((o) => o.level)).toEqual([
      "faction",
      "unit",
      "faction",
    ]);
    // A membership without its group is not kept from the reading; dress
    // without a level is kept as what he wears here.
    const kept = resultOf("read");
    expect(kept.filter((o) => o.category === "dress")).toHaveLength(0);
    expect(kept.filter((o) => o.category === "membership")).toHaveLength(2);
    expect(kept.find((o) => o.evidence[0].quote === "在帽檐下")).toMatchObject({
      subject: "周世发",
      category: "state",
      level: null,
    });
    // The design cites only the rules and memberships it dressed him by.
    const design = sceneOutputSchema.parse(
      f.get().project.creation.records.find((r) => r.role === "scene")!.result,
    );
    const rulesAndGroups = memory
      .filter((o) => o.category === "dress" || o.category === "membership")
      .map((o) => o.id);
    expect(design.characters[0].dressSourceIds).toEqual(rulesAndGroups);
  });

  it("前面插图找到的服装规范留在记忆中，后面的插图直接使用", async () => {
    const f = await fixture();
    await f.run(1);
    f.findRules(false);
    await f.run(2);
    const later = f.calls.filter((c) => c.role === "scene").at(-1)!;
    expect(levels(memoryOf(later.data.dress, "周世发"))).toEqual([
      "membership",
      "membership",
      "faction",
      "unit",
      "state",
    ]);
  });

  it("为后文位置做的阅读不进入前文插图的服装记忆", async () => {
    const f = await fixture();
    await f.run(2);
    f.findRules(false);
    await f.run(1);
    const earlier = f.calls.filter((c) => c.role === "scene").at(-1)!;
    expect(earlier.data.dress).toEqual([]);
    // Nobody there is known to belong to a group, so no dress lookup runs.
    expect(f.calls.filter((c) => c.role === "wardrobe")).toHaveLength(1);
  });
});

describe("服装记忆的数据规则", () => {
  const observation = (
    id: string,
    subject: string,
    category: Observation["category"],
    extra: Partial<Observation> = {},
  ): Observation => ({
    id,
    recordId: "r",
    subject,
    category,
    key: "k",
    detail: id,
    storyTime: null,
    level: null,
    within: null,
    evidence: [{ blockId: "b", start: 0, quote: id }],
    ...extra,
  });

  it("所属关系成环时仍能结束，同一层级保持原文先后", () => {
    const memory = dressMemory(
      [
        observation("a-in-b", "甲营", "membership", { within: "乙营" }),
        observation("b-in-a", "乙营", "membership", { within: "甲营" }),
        observation("p-in-a", "张三", "membership", { within: "甲营" }),
        observation("b-old", "乙营", "dress", { level: "faction" }),
        observation("a-unit", "甲营", "dress", { level: "unit" }),
        observation("b-new", "乙营", "dress", { level: "faction" }),
        observation("era", "乙营", "dress", { level: "era" }),
        observation("face", "张三", "appearance"),
        observation("other", "李四", "appearance"),
      ],
      "张三",
    );
    expect(memory.map((o) => o.id)).toEqual([
      "a-in-b",
      "b-in-a",
      "p-in-a",
      "era",
      "b-old",
      "b-new",
      "a-unit",
      "face",
    ]);
  });

  it("模型必须填写层级与所属字段，旧项目中的记录仍可读取", () => {
    const read = outputJsonSchema("read") as any;
    expect(read.properties.observations.items.required).toEqual(
      expect.arrayContaining(["level", "within"]),
    );
    const scene = outputJsonSchema("scene") as any;
    expect(scene.properties.characters.items.required).toContain(
      "dressSourceIds",
    );
    const saved = {
      id: crypto.randomUUID(),
      requestId: crypto.randomUUID(),
      key: "0".repeat(64),
      model: "fast",
      status: "completed",
      label: "",
      createdAt: new Date().toISOString(),
      dependencies: [],
      slices: [],
      structure: [],
      boundary: null,
      message: "",
      threadId: null,
      turnId: null,
      usage: null,
    };
    const oldReading = creationRecordSchema.safeParse({
      ...saved,
      role: "read",
      result: {
        observations: [
          {
            subject: "林舟",
            category: "appearance",
            key: "eyes",
            detail: "黑色眼睛",
            storyTime: null,
            evidence: [{ blockId: "b", start: 0, quote: "黑色眼睛" }],
          },
        ],
      },
    });
    const oldScene = creationRecordSchema.safeParse({
      ...saved,
      role: "scene",
      result: {
        composition: "码头",
        style: "水彩",
        sourceIds: ["r:0"],
        characters: [
          {
            subject: "林舟",
            depiction: "灰色外套",
            appearanceSourceIds: [],
            stateSourceIds: [],
          },
        ],
      },
    });
    expect(oldReading.success && oldScene.success).toBe(true);
  });

  it("层级只属于服装规范，所属只属于所属关系", () => {
    const output = validateCreationOutput(
      "read",
      {
        observations: [
          {
            subject: "林舟",
            category: "appearance",
            key: "eyes",
            detail: "黑色眼睛",
            storyTime: null,
            level: "unit",
            within: "文登营",
            evidence: [{ blockId: "b", start: 0, quote: "黑色眼睛" }],
          },
        ],
      },
      [
        {
          chapterId: crypto.randomUUID(),
          blockId: "b",
          start: 0,
          text: "林舟有一双黑色眼睛。",
          blockLength: 10,
        },
      ],
      [],
    ) as { observations: Observation[] };
    expect(output.observations[0]).toMatchObject({ level: null, within: null });
  });
});
