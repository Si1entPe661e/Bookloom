import { beforeEach, it, expect, vi } from "vitest";
import { createShelf } from "../../src/book/storage";
import { importBook } from "../../src/book/import";
import { editText } from "../../src/book/edit";
import { addPicture } from "../../src/book/pictures";
import { png } from "../fixtures/image";

const { old, db, writes } = vi.hoisted(() => ({
  old: new Map<string, unknown>(),
  db: new Map<string, unknown>(),
  writes: [] as string[][],
}));
vi.mock("idb-keyval", () => {
  type DB = Map<string, unknown>;
  const get = (key: string, store: DB = old) => structuredClone(store.get(key));
  const store = (_: string, run: (transaction: unknown) => unknown) =>
    run({
      delete: (key: string) => db.delete(key),
      put: (value: unknown, key: string) => db.set(key, structuredClone(value)),
    });
  const data = (target?: unknown) => (target === store ? db : old);
  return {
    createStore: () => store,
    promisifyRequest: async () => {},
    get: async (key: string, target?: unknown) => get(key, data(target)),
    getMany: async (keys: string[], target: unknown) =>
      keys.map((k) => get(k, data(target))),
    keys: async (target: unknown) => [...data(target).keys()],
    setMany: async (entries: [string, unknown][], target: unknown) => {
      writes.push(entries.map(([key]) => key));
      for (const [key, value] of entries)
        data(target).set(key, structuredClone(value));
    },
    delMany: async (keys: string[], target: unknown) =>
      keys.forEach((k) => data(target).delete(k)),
    del: async (key: string) => old.delete(key),
    update: async (key: string, f: (v: unknown) => unknown) =>
      old.set(key, f(get(key))),
  };
});
beforeEach(() => {
  db.clear();
  old.clear();
  writes.length = 0;
});
const read = async (name = "a.txt", n = 1) =>
  (
    await importBook(
      name,
      new TextEncoder().encode(
        Array.from({ length: n }, (_, i) => "第" + (i + 1) + "章\n正文。").join(
          "\n",
        ),
      ),
    )
  ).book;

it("writes only one run for an edit and no text or source bytes for design or picture changes", async () => {
  const shelf = createShelf();
  const book = await read("小说.txt", 450);
  await shelf.add(book);
  expect(writes[0].filter((k) => k.includes(":run:"))).toHaveLength(3);
  const styled = {
    ...book,
    project: { ...book.project, design: { "look.css": "a{}" } },
  };
  await shelf.save(styled);
  expect(writes[1]).toHaveLength(2);
  const { book: illustrated, asset } = await addPicture(styled, {
    name: "a.png",
    bytes: png,
  });
  const covered = {
    ...illustrated,
    project: { ...illustrated.project, coverId: asset.id },
  };
  await shelf.save(covered);
  expect(writes[2]).toHaveLength(3);
  expect(
    writes
      .slice(1)
      .flat()
      .some((k) => k.includes(":run:") || k.endsWith(":source")),
  ).toBe(false);
  const fresh = createShelf();
  const opened = await fresh.open(book.project.id);
  const id = opened.project.chapters[300].blocks[0].id;
  const edited = { ...opened, project: editText(opened.project, id, "修改") };
  await fresh.save(edited);
  expect(writes[3]).toHaveLength(2);
  expect(writes[3].filter((k) => k.includes(":run:"))).toHaveLength(1);
  expect(Array.from((await fresh.list())[0].cover!.bytes)).toEqual(
    Array.from(png),
  );
  expect(await fresh.open(book.project.id)).toEqual(edited);
  await fresh.remove(book.project.id);
  expect(db.size).toBe(0);
});

it("serializes books independently and coalesces waiting saves", async () => {
  const shelf = createShelf();
  const a = await read(),
    b = await read("b.txt");
  await Promise.all([shelf.add(a), shelf.add(b)]);
  const saves = [1, 2, 3].map((i) =>
    shelf.save({ ...a, project: { ...a.project, title: String(i) } }),
  );
  await Promise.all(saves);
  expect(writes).toHaveLength(3);
  expect((await shelf.list()).map((i) => i.title).sort()).toEqual(["3", "b"]);
  expect((await shelf.open(a.project.id)).project.title).toBe("3");
  await shelf.remove(a.project.id);
  expect(await shelf.open(b.project.id)).toEqual(b);
  await expect(shelf.open(a.project.id)).rejects.toThrow();
  expect(await shelf.list()).toHaveLength(1);
});

it("lists legacy books and a separate draft before converting just the opened book", async () => {
  const a = await read(),
    draft = await read("draft.txt");
  const { version, ...project } = a.project;
  const key = "bookloom-library-book:" + project.id;
  old.set("bookloom-library-v1", [
    {
      id: project.id,
      title: "a",
      author: "",
      format: "txt",
      chapters: 1,
      addedAt: "early",
      updatedAt: project.updatedAt,
    },
  ]);
  old.set(key, {
    project: { ...project, schemaVersion: 11 },
    sourceBytes: a.source,
  });
  old.set("bookloom-workspace-v1", {
    project: { ...project, id: draft.project.id, schemaVersion: 1 },
    sourceBytes: draft.source,
  });
  const design = vi.fn(() => ({ "a.css": "b{}" }));
  const shelf = createShelf(design);
  expect(await shelf.list()).toHaveLength(2);
  expect(writes).toHaveLength(0);
  expect(design).not.toHaveBeenCalled();
  expect((await shelf.open(project.id)).project.design).toEqual({
    "a.css": "b{}",
  });
  expect((await shelf.list()).find((i) => i.id === project.id)?.addedAt).toBe(
    "early",
  );
  await createShelf(design).open(project.id);
  expect(design).toHaveBeenCalledTimes(1);
  expect(old.has(key)).toBe(true);
  await shelf.remove(project.id);
  expect(old.has(key)).toBe(false);
  expect((await shelf.open(draft.project.id)).project.version).toBe(12);
  await shelf.remove(draft.project.id);
  expect(await createShelf().list()).toEqual([]);
  expect(old.has("bookloom-workspace-v1")).toBe(false);
});

it("keeps cover bytes out of index updates, discards obsolete keys and respects add boundaries", async () => {
  const shelf = createShelf();
  const { book, asset } = await addPicture(await read("parts.txt", 201), {
    bytes: png,
    name: "a.png",
  });
  const p = { ...book.project, coverId: asset.id };
  await shelf.add({ ...book, project: p });
  await shelf.save({ ...book, project: { ...p, title: "重命名" } });
  expect((await shelf.list())[0].cover?.bytes.length).toBe(png.length);
  expect(db.get(writes.at(-1)![0])).not.toHaveProperty("cover.bytes");
  const small = {
    ...book,
    pictures: {},
    project: { ...book.project, assets: [], chapters: p.chapters.slice(0, 1) },
  };
  await Promise.all([
    shelf.save(book),
    shelf.add({ ...book, project: p }),
    shelf.save(small),
  ]);
  expect(await shelf.open(p.id)).toEqual(small);
  expect((await shelf.list())[0].cover).toBeUndefined();
  expect(
    [...db.keys()].filter(
      (k) => k.includes(":picture:") || k.includes(":run:"),
    ),
  ).toHaveLength(1);
});
