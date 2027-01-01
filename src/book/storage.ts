import {
  createStore,
  del,
  delMany,
  get,
  getMany,
  keys,
  promisifyRequest,
  setMany,
  update,
} from "idb-keyval";
import { z } from "zod";
import { verifyBook } from "./file";
import { migrateProject, type DesignFrom } from "./migrate";
import { parseProject, type Book, type Chapter, type Project } from "./model";

const oldIndex = "bookloom-library-v1";
const draftKey = "bookloom-workspace-v1";
const legacyKey = (id: string) => "bookloom-library-book:" + id;
const indexKey = (id: string) => "index:" + id;
const chunk = 200;
const shelfItem = z.object({
  id: z.uuid(),
  title: z.string(),
  author: z.string(),
  format: z.enum(["txt", "epub"]),
  chapters: z.number().int().min(1).max(50000),
  addedAt: z.string(),
  updatedAt: z.string(),
  cover: z
    .object({
      mime: z.string(),
      bytes: z.custom<Uint8Array>(ArrayBuffer.isView),
    })
    .optional(),
});
const storedItem = shelfItem.extend({
  coverRef: z.object({ id: z.uuid(), mime: z.string() }).optional(),
  sourceHash: z.string(),
});
export type ShelfItem = z.infer<typeof shelfItem>;
interface LegacyBook {
  project: Project;
  sourceBytes: Uint8Array;
  assetBytes?: Book["pictures"];
}
function summary(p: Project, addedAt: string): ShelfItem {
  return {
    id: p.id,
    title: p.title,
    author: p.author,
    format: p.source.format,
    chapters: p.chapters.length,
    addedAt,
    updatedAt: p.updatedAt,
  };
}
const header = ({ chapters, archive, updatedAt, ...metadata }: Project) =>
  metadata;
// Keep identities without retaining the text and images of closed books.
const identities = new WeakMap<object, symbol>();
function identity(value: unknown) {
  if (!value || typeof value !== "object") return value;
  let token = identities.get(value);
  if (!token) identities.set(value, (token = Symbol()));
  return token;
}
function snapshot({ project: p, source, pictures }: Book) {
  return {
    metadata: new Map(
      Object.entries(header(p)).map(([key, value]) => [key, identity(value)]),
    ),
    source: identity(source),
    archive: identity(p.archive),
    chapters: p.chapters.map(identity),
    pictures: new Map(p.assets.map((a) => [a.id, identity(pictures[a.id])])),
  };
}

export function createShelf(designFrom?: DesignFrom) {
  const store = createStore("bookloom", "books");
  const last = new Map<string, ReturnType<typeof snapshot>>();
  const legacyHashes = new Map<string, string>();
  let legacyItems: Map<string, ShelfItem> | undefined;
  let draftId: string | undefined;
  async function legacy() {
    if (legacyItems) return legacyItems;
    const [items, draft] = await Promise.all([
      get<(ShelfItem & { sourceCover?: { sha256: string } })[]>(oldIndex),
      get<LegacyBook>(draftKey),
    ]);
    const index = new Map<string, ShelfItem>();
    for (const item of items ?? []) {
      const parsed = shelfItem.safeParse(item);
      if (parsed.success) index.set(item.id, parsed.data);
      if (item.sourceCover) legacyHashes.set(item.id, item.sourceCover.sha256);
    }
    const p = draft?.project;
    if (p && Array.isArray(p.chapters)) {
      draftId = p.id;
      if (!index.has(p.id)) index.set(p.id, summary(p, p.createdAt));
    }
    return (legacyItems = index);
  }

  async function write(book: Book, previous?: ShelfItem) {
    const { project: p, source, pictures } = book;
    const { id } = p;
    const before = last.get(id);
    const item =
      previous ??
      (await get<ShelfItem>(indexKey(id), store)) ??
      (await legacy()).get(id);
    const entry = summary(p, item?.addedAt ?? new Date().toISOString());
    const cover = p.assets.find((a) => a.id === p.coverId);
    const index = {
      ...entry,
      sourceHash: p.source.sha256,
      coverRef: cover ? { id: cover.id, mime: cover.mime } : undefined,
    };
    const writes: [string, unknown][] = [[indexKey(id), index]];
    const next = snapshot(book);
    const obsolete: string[] = [];
    if (
      !before ||
      next.metadata.size !== before.metadata.size ||
      [...next.metadata].some(
        ([key, value]) =>
          !before.metadata.has(key) || before.metadata.get(key) !== value,
      )
    )
      writes.push([id + ":metadata", header(p)]);
    if (before?.source !== next.source) writes.push([id + ":source", source]);
    if (next.archive !== before?.archive) {
      if (p.archive === undefined) obsolete.push(id + ":archive");
      else writes.push([id + ":archive", p.archive]);
    }
    const old = before?.chapters ?? [];
    for (
      let i = 0;
      i < Math.max(next.chapters.length, old.length);
      i += chunk
    ) {
      const key = id + ":run:" + i;
      if (i >= next.chapters.length) obsolete.push(key);
      else if (
        next.chapters
          .slice(i, i + chunk)
          .some((token, j) => token !== old[i + j]) ||
        (old.length > next.chapters.length && next.chapters.length < i + chunk)
      )
        writes.push([key, p.chapters.slice(i, i + chunk)]);
    }
    for (const [assetId, token] of next.pictures)
      if (token !== before?.pictures.get(assetId))
        writes.push([id + ":picture:" + assetId, pictures[assetId]]);
    for (const assetId of before?.pictures.keys() ?? [])
      if (!next.pictures.has(assetId))
        obsolete.push(id + ":picture:" + assetId);
    if (!before && item) {
      const kept = new Set(writes.map(([key]) => key));
      for (const key of await keys<string>(store))
        if (key.startsWith(id + ":") && !kept.has(key)) obsolete.push(key);
    }
    if (!obsolete.length) await setMany(writes, store);
    else
      await store("readwrite", (db) => {
        for (const key of obsolete) db.delete(key);
        for (const [key, value] of writes) db.put(value, key);
        return promisifyRequest(db.transaction);
      });
    last.set(id, next);
  }

  async function list() {
    const items = new Map(await legacy());
    const ids = (await keys<string>(store)).filter((k) =>
      k.startsWith("index:"),
    );
    const covers: { item: ShelfItem; key: string; mime: string }[] = [];
    for (const raw of await getMany<unknown>(ids, store)) {
      const parsed = storedItem.safeParse(raw);
      if (!parsed.success) continue;
      const { coverRef, sourceHash, ...item } = parsed.data;
      if (coverRef)
        covers.push({
          item,
          key: item.id + ":picture:" + coverRef.id,
          mime: coverRef.mime,
        });
      else if (item.format === "epub") {
        const previous = items.get(item.id);
        if (previous?.cover && sourceHash === legacyHashes.get(item.id))
          item.cover = previous.cover;
      }
      items.set(item.id, item);
    }
    const bytes = await getMany<Uint8Array>(
      covers.map((c) => c.key),
      store,
    );
    covers.forEach(({ item, mime }, i) => {
      if (bytes[i]) item.cover = { mime, bytes: bytes[i] };
    });
    return [...items.values()];
  }

  async function open(id: string): Promise<Book> {
    const missing = () => new Error("书籍数据缺失，请重新导入。");
    const raw = await get<ShelfItem>(indexKey(id), store);
    if (!raw) {
      const item = (await legacy()).get(id);
      const old =
        (await get<LegacyBook>(legacyKey(id))) ??
        (id === draftId ? await get<LegacyBook>(draftKey) : undefined);
      if (!old || old.project.id !== id) throw missing();
      const book = {
        project: migrateProject(old.project, designFrom),
        source: old.sourceBytes,
        pictures: old.assetBytes ?? {},
      };
      await verifyBook(book);
      await write(book, item);
      return book;
    }
    const item = shelfItem.safeParse(raw);
    if (!item.success || item.data.id !== id) throw missing();
    const meta = await get<ReturnType<typeof header>>(id + ":metadata", store);
    if (!meta || meta.id !== id || !Array.isArray(meta.assets)) throw missing();
    const runs = Array.from(
      { length: Math.ceil(raw.chapters / chunk) },
      (_, i) => id + ":run:" + i * chunk,
    );
    const [parts, images, source, archive] = await Promise.all([
      getMany<Chapter[]>(runs, store),
      getMany<Uint8Array>(
        meta.assets.map((a) => id + ":picture:" + a.id),
        store,
      ),
      get<Uint8Array>(id + ":source", store),
      get<unknown>(id + ":archive", store),
    ]);
    const chapters = parts.flat();
    if (chapters.length !== raw.chapters || !source) throw missing();
    const project = parseProject({
      ...meta,
      chapters,
      updatedAt: raw.updatedAt,
      ...(archive !== undefined ? { archive } : {}),
    });
    const pictures: Book["pictures"] = {};
    project.assets.forEach((a, i) => {
      pictures[a.id] = images[i]!;
    });
    const book = { project, source, pictures };
    await verifyBook(book);
    last.set(id, snapshot(book));
    return book;
  }

  async function remove(id: string) {
    const old = await legacy();
    if (old.has(id)) {
      await update<ShelfItem[]>(oldIndex, (items) =>
        (items ?? []).filter((item) => item.id !== id),
      );
      await del(legacyKey(id));
      if (id === draftId) await del(draftKey);
      old.delete(id);
    }
    const parts = (await keys<string>(store)).filter((key) =>
      key.startsWith(id + ":"),
    );
    await delMany([indexKey(id), ...parts], store);
    last.delete(id);
  }

  let tail = Promise.resolve();
  const pending = new Map<string, { book: Book; done: Promise<void> }>();
  function enqueue<T>(work: () => Promise<T>) {
    const result = tail.then(work);
    tail = result.then(
      () => {},
      () => {},
    );
    return result;
  }
  function save(book: Book) {
    const id = book.project.id;
    const waiting = pending.get(id);
    if (waiting) {
      waiting.book = book;
      return waiting.done;
    }
    const entry: { book: Book; done: Promise<void> } = {
      book,
      done: enqueue(() => {
        if (pending.get(id) === entry) pending.delete(id);
        return write(entry.book);
      }),
    };
    pending.set(id, entry);
    return entry.done;
  }
  return {
    list: () => {
      pending.clear();
      return enqueue(list);
    },
    open: (id: string) => {
      pending.delete(id);
      return enqueue(() => open(id));
    },
    save,
    add: (book: Book) => {
      pending.delete(book.project.id);
      return enqueue(() => write(book));
    },
    remove: (id: string) => {
      pending.delete(id);
      return enqueue(() => remove(id));
    },
  };
}
