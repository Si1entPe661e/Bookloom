import { expect, it, vi } from "vitest";
import { importNovel } from "../src/core/import";
import type { Workspace } from "../src/core/model";
import type { ContentPosition } from "../src/core/media-schema";
import { runCreation } from "../src/platform/creation";

const png = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=",
  ),
  (c) => c.charCodeAt(0),
);
const meta = { threadId: "thread", turnId: "turn", usage: null };

it("阅读没有返回任何描写时不作为完成结果保存，再次生成会重新阅读", async () => {
  let workspace: Workspace = await importNovel(
    "晚明.txt",
    new TextEncoder().encode("第一章 迎官\n周世发在帽檐下盯着孔有德。"),
  );
  workspace.project.production.requestLimit = 50;
  let reads = 0;
  const analyse = vi.fn(
    async (requestId: string, _model: string, prompt: string) => {
      const role = workspace.project.creation.records.find(
        (r) => r.requestId === requestId,
      )!.role;
      const data = JSON.parse(prompt.slice(prompt.indexOf("\n") + 1));
      if (role === "read") {
        reads++;
        const block = workspace.project.chapters[0].blocks.find((b) =>
          b.text.includes("周世发"),
        )!;
        // The model sometimes answers at once with nothing.
        const observations =
          reads === 1
            ? []
            : [
                {
                  subject: "周世发",
                  category: "state",
                  key: "hat",
                  detail: "戴帽",
                  storyTime: null,
                  level: null,
                  within: null,
                  evidence: [
                    { blockId: block.id, start: 0, quote: "周世发在帽檐下" },
                  ],
                },
              ];
        return { ...meta, output: { observations } };
      }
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
      if (role === "scene")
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
                depiction: "帽檐压低",
                appearanceSourceIds: [],
                stateSourceIds: [],
                dressSourceIds: [],
              },
            ],
          },
        };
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
  const chapter = workspace.project.chapters[0];
  const boundary: ContentPosition = {
    chapterId: chapter.id,
    blockId: chapter.blocks.at(-1)!.id,
    edge: "after",
  };
  const run = () =>
    runCreation(
      {
        readingModel: "fast",
        imageModel: "image",
        reviewModel: "review",
        boundaries: [boundary],
        kind: "scene",
        requestLimit: 20,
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
  await expect(run()).rejects.toThrow();
  const first = workspace.project.creation.records.find(
    (r) => r.role === "read",
  )!;
  expect(first.status).toBe("failed");
  await run();
  expect(reads).toBe(2);
  expect(workspace.project.illustrations).toHaveLength(1);
});
