import { beforeEach, expect, it, vi } from "vitest";
import { importNovel } from "../src/core/import";
import {
  listLibrary,
  openLibraryBook,
  removeLibraryBook,
  saveLibraryBook,
} from "../src/core/library";
const database = vi.hoisted(() => new Map<string, unknown>());
vi.mock("idb-keyval", () => ({
  get: async (key: string) => database.get(key),
  setMany: async (entries: [string, unknown][]) => {
    for (const [key, value] of entries)
      database.set(key, structuredClone(value));
  },
  del: async (key: string) => {
    database.delete(key);
  },
}));
beforeEach(() => database.clear());
it("retains multiple books during concurrent saves and opens complete project resources", async () => {
  const [a, b] = await Promise.all([
    importNovel("甲.txt", new TextEncoder().encode("第一章 海岸\n海风。")),
    importNovel("乙.txt", new TextEncoder().encode("第一章 灯塔\n灯光。")),
  ]);
  await Promise.all([saveLibraryBook(a), saveLibraryBook(b)]);
  expect(await listLibrary()).toHaveLength(2);
  const recovered = await openLibraryBook(a.project.id);
  expect(recovered.project.chapters).toEqual(a.project.chapters);
  expect(Array.from(recovered.sourceBytes)).toEqual(Array.from(a.sourceBytes));
  const addedAt = (await listLibrary())[0].addedAt;
  await saveLibraryBook({
    ...a,
    project: { ...a.project, title: "更新后的书名" },
  });
  expect(await listLibrary()).toHaveLength(2);
  expect(
    (await listLibrary()).find((book) => book.id === a.project.id),
  ).toMatchObject({ title: "更新后的书名", addedAt });
  await removeLibraryBook(a.project.id);
  expect((await listLibrary()).map((book) => book.id)).toEqual([b.project.id]);
  await expect(openLibraryBook(a.project.id)).rejects.toThrow("未找到");
});
it("shows the same cover on the shelf as the reader allows", async () => {
  const workspace = await importNovel(
    "丙.txt",
    new TextEncoder().encode("第一章 海岸\n海风。"),
  );
  const id = crypto.randomUUID();
  const bytes = new Uint8Array([1, 2, 3]);
  const project = {
    ...workspace.project,
    spoilerMode: "full" as const,
    coverAssetId: id,
    assets: [
      {
        id,
        name: "cover.png",
        mime: "image/png" as const,
        sha256: "a".repeat(64),
        byteLength: 3,
        width: 10,
        height: 10,
        role: "cover" as const,
        review: "confirmed" as const,
        knowledge: "position" as const,
        revealedAt: {
          chapterId: workspace.project.chapters[0].id,
          edge: "after" as const,
        },
        createdAt: new Date().toISOString(),
        source: "",
        license: "",
      },
    ],
  };
  await saveLibraryBook({
    ...workspace,
    project,
    assetBytes: { [id]: bytes },
  });
  expect(Array.from((await listLibrary())[0].cover?.bytes ?? [])).toEqual([
    1, 2, 3,
  ]);
});
