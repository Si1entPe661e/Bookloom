import { beforeEach, expect, it, vi } from "vitest";
import { importNovel } from "../src/core/import";
import JSZip from "jszip";
import { png } from "./fixtures/image";
import { refused } from "./support/rules";
import {
  listLibrary,
  loadShelf,
  openLibraryBook,
  removeLibraryBook,
  saveLibraryBook,
} from "../src/core/library";
const database = vi.hoisted(() => new Map<string, unknown>());
vi.mock("idb-keyval", () => ({
  get: async (key: string) => database.get(key),
  set: async (key: string, value: unknown) => {
    database.set(key, structuredClone(value));
  },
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
  await refused(openLibraryBook(a.project.id));
  // Removing one book leaves the other complete.
  const other = await openLibraryBook(b.project.id);
  expect(other.project.chapters).toEqual(b.project.chapters);
  expect(Array.from(other.sourceBytes)).toEqual(Array.from(b.sourceBytes));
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
  expect(Array.from((await listLibrary())[0].cover?.bytes ?? [])).toEqual(
    Array.from(bytes),
  );
});

// A published EPUB whose cover is declared only the EPUB 2 way.
async function coveredEpub() {
  const zip = new JSZip();
  zip.file("mimetype", "application/epub+zip");
  zip.file(
    "META-INF/container.xml",
    '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="OPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
  );
  zip.file(
    "OPS/book.opf",
    '<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">cover</dc:identifier><dc:title>封面书</dc:title><dc:language>zh</dc:language><meta name="cover" content="cover-image"/></metadata><manifest><item id="cover-image" href="images/front.png" media-type="image/png"/><item id="c" href="c.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c"/></spine></package>',
  );
  zip.file("OPS/images/front.png", png);
  zip.file(
    "OPS/c.xhtml",
    '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>第一章</title></head><body><h1>第一章 封面</h1><p>正文。</p></body></html>',
  );
  return zip.generateAsync({ type: "uint8array" });
}
it("shows an imported EPUB's own cover on the shelf, including books added before covers were read", async () => {
  const book = await importNovel("封面书.epub", await coveredEpub());
  await saveLibraryBook(book);
  expect(Array.from((await listLibrary())[0].cover!.bytes)).toEqual(
    Array.from(png),
  );
  // An entry saved by an earlier version has no source cover recorded.
  const index = database.get("bookloom-library-v1") as Record<
    string,
    unknown
  >[];
  delete index[0].cover;
  delete index[0].sourceCover;
  const [shelf] = await loadShelf();
  expect(shelf.cover?.mime).toBe("image/png");
  expect(
    (database.get("bookloom-library-v1") as { cover?: unknown }[])[0].cover,
  ).toBeDefined();
});
