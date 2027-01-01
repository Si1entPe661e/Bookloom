import { afterEach, it, expect, vi } from "vitest";
import JSZip from "jszip";
import { importBook } from "../../src/book/import";
import { newId } from "../../src/book/model";
import { editText } from "../../src/book/edit";
import { packBook, unpackBook, MAX_PROJECT_BYTES } from "../../src/book/file";
import { migrateProject } from "../../src/book/migrate";
import { pictureInfo, addPicture } from "../../src/book/pictures";
import { png } from "../fixtures/image";
import { refused } from "../support/rules";

const read = async () =>
  (
    await importBook(
      "a.txt",
      new TextEncoder().encode("第一章 雨\n甲\n乙\n第二章 雪\n丙"),
    )
  ).book;
async function legacy() {
  const book = await read();
  const { asset } = await addPicture(book, { name: "旧图", bytes: png });
  const { version, ...p } = book.project;
  const chapters = p.chapters.map((c, i) => ({
    ...c,
    originalTitle: i ? c.title : "旧标题",
    blocks: c.blocks.map((b, j) => ({
      ...b,
      sourceText: j ? b.text : "原文",
      source: { path: "Text/" + j, start: 0, end: 1 },
    })),
  }));
  const position = {
    chapterId: chapters[0].id,
    blockId: chapters[0].blocks[1].id,
    edge: "before",
  };
  const candidate = { ...asset, id: newId(), role: "map", review: "candidate" };
  return {
    ...p,
    schemaVersion: 11,
    source: { ...p.source, format: "epub" },
    chapters,
    sourceBaseline: structuredClone(chapters),
    assets: [
      {
        ...asset,
        role: "relationship",
        creation: { recordId: newId() },
        revealedAt: position,
      },
      candidate,
    ],
    illustrations: [
      {
        id: newId(),
        assetId: asset.id,
        position,
        caption: "桥",
        review: "confirmed",
      },
      { id: newId(), assetId: candidate.id, position, review: "candidate" },
    ],
    coverAssetId: asset.id,
    creation: { records: [{ id: newId() }] },
    layout: { active: "old" },
    knowledge: { facts: [{ text: "甲" }] },
    production: { tasks: [{ id: newId() }] },
    stylePack: { design: { imageWidth: 60 } },
    templateId: "press",
    typography: { indent: true },
    spoilerMode: "position",
    sourceHistory: [{ id: newId() }],
  };
}
it("migrates legacy versions once, preserving authored material and stable anchors", async () => {
  const input = await legacy();
  const snapshot = structuredClone(input);
  const design = vi.fn(() => ({ "a.css": "p{}" }));
  const p = migrateProject(input, design);
  expect(input).toEqual(snapshot);
  expect(p.version).toBe(12);
  expect(p.chapters[0]).toMatchObject({
    originalTitle: "旧标题",
    files: ["Text/0", "Text/1"],
  });
  expect(p.chapters[1]).not.toHaveProperty("originalTitle");
  expect(p.chapters[0].blocks[0]).toMatchObject({
    text: "甲",
    original: "原文",
  });
  expect(p.chapters[0].blocks[1]).not.toHaveProperty("original");
  expect(p.archive).toMatchObject({
    knowledge: input.knowledge,
    layout: input.layout,
    production: input.production,
    sourceHistory: input.sourceHistory,
    stylePack: input.stylePack,
  });
  expect(p.archive).not.toHaveProperty("sourceBaseline");
  expect(design).toHaveBeenCalledWith({
    records: input.creation.records,
    layout: input.layout,
    stylePack: input.stylePack,
    templateId: input.templateId,
    typography: input.typography,
  });
  expect(p.coverId).toBe(input.coverAssetId);
  expect(p.assets.map((a) => a.kind)).toEqual(["chart", "map"]);
  expect(p.assets[0].origin).toBe("drawn");
  expect(p.figures).toHaveLength(1);
  expect(p.figures[0]).toMatchObject({
    ...input.illustrations[0].position,
    size: "medium",
    slot: "text",
    caption: "桥",
  });
  expect(migrateProject(p, design)).toStrictEqual(p);
  expect(design).toHaveBeenCalledTimes(1);
  input.sourceBaseline[0].title = "before";
  expect(migrateProject(input).archive).toMatchObject({
    sourceBaseline: input.sourceBaseline,
  });
  for (let schemaVersion = 1; schemaVersion <= 10; schemaVersion++)
    expect(migrateProject({ ...input, schemaVersion }).version).toBe(12);
  for (const schemaVersion of [0, 13])
    expect(() => migrateProject({ ...input, schemaVersion })).toThrow();
});
it("opens old archives without requiring previous source versions", async () => {
  const old = await legacy();
  const zip = new JSZip()
    .file("project.json", JSON.stringify(old))
    .file("source/original", (await read()).source);
  for (const asset of old.assets) zip.file("assets/" + asset.id, png);
  const book = await unpackBook(
    await zip.generateAsync({ type: "uint8array" }),
  );
  expect(book.project).toEqual(migrateProject(old));
  expect(Object.keys(book.pictures)).toHaveLength(2);
  expect((await unpackBook(await packBook(book))).project).toEqual(
    book.project,
  );
});
it("round-trips edits and picture metadata, rejects tampered bytes, duplicate IDs and absent files", async () => {
  const { book, asset } = await addPicture(await read(), {
    name: "封面",
    origin: "drawn",
    request: "灯",
    bytes: png,
  });
  book.project = editText(
    book.project,
    book.project.chapters[0].blocks[0].id,
    "改",
  );
  const bytes = await packBook(book);
  const saved = await unpackBook(bytes);
  expect(saved.project).toEqual(book.project);
  expect(Array.from(saved.source)).toEqual(Array.from(book.source));
  expect(Array.from(saved.pictures[asset.id])).toEqual(Array.from(png));
  for (const path of ["source/original", "assets/" + asset.id]) {
    const zip = await JSZip.loadAsync(bytes);
    const corrupt = await zip.file(path)!.async("uint8array");
    corrupt[corrupt.length - 1] ^= 1;
    zip.file(path, corrupt);
    await refused(unpackBook(await zip.generateAsync({ type: "uint8array" })));
    zip.remove(path);
    await refused(unpackBook(await zip.generateAsync({ type: "uint8array" })));
  }
  await refused(
    packBook({ ...book, source: new Uint8Array(book.source.length) }),
  );
  const [c] = book.project.chapters;
  await refused(
    packBook({ ...book, project: { ...book.project, chapters: [c, c] } }),
  );
  await refused(
    packBook({
      ...book,
      project: {
        ...book.project,
        source: { ...book.project.source, byteLength: 161 * 1024 * 1024 },
      },
    }),
  );
});
it("reads PNG, GIF, progressive JPEG and three WebP headers from bounded byte views", () => {
  expect(pictureInfo(png)).toEqual({ mime: "image/png", width: 1, height: 1 });
  const gif = Buffer.from("xxGIF87a\x40\x01\x50\x00", "binary").subarray(2);
  expect(pictureInfo(gif)).toEqual({
    mime: "image/gif",
    width: 320,
    height: 80,
  });
  expect(
    pictureInfo(
      new Uint8Array([
        255, 216, 255, 225, 0, 4, 1, 2, 255, 194, 0, 10, 8, 0, 75, 1, 0,
      ]),
    ),
  ).toEqual({ mime: "image/jpeg", width: 256, height: 75 });
  for (const [tag, data] of [
    ["VP8X", [0, 0, 0, 0, 63, 0, 0, 99, 0, 0]],
    ["VP8L", [47, 63, 192, 24, 0]],
    ["VP8 ", [0, 0, 0, 157, 1, 42, 64, 0, 100, 0]],
  ] as const) {
    const webp = Buffer.concat([
      Buffer.from("RIFF....WEBP" + tag + "...."),
      Buffer.from(data),
    ]);
    expect(pictureInfo(webp)).toEqual({
      mime: "image/webp",
      width: 64,
      height: 100,
    });
  }
  for (const bytes of [
    png.slice(0, 23),
    new Uint8Array([255, 216, 255, 224, 0, 0]),
    Buffer.from("RIFF....WEBPVP8L"),
  ])
    expect(() => pictureInfo(bytes)).toThrow();
});
// Counts the bytes JSZip inflates from archive entries while a test runs.
function inflatedBytes() {
  type Stream = {
    on(event: "data", callback: (chunk: ArrayLike<unknown>) => void): unknown;
  };
  const prototype = Object.getPrototypeOf(
    new JSZip().file("a", "b").file("a")!,
  ) as { internalStream(type: string): Stream };
  const internalStream = prototype.internalStream;
  const counter = { bytes: 0 };
  vi.spyOn(prototype, "internalStream").mockImplementation(function (
    this: unknown,
    type: string,
  ) {
    const stream = internalStream.call(this, type);
    stream.on("data", (chunk) => {
      counter.bytes += chunk.length;
    });
    return stream;
  });
  return counter;
}
// Text from a four-letter alphabet compresses only about 4:1, so the archive stays small
// while inflating the whole entry would be many times the read limit.
function lowEntropyText(length: number) {
  let seed = 7;
  let text = "";
  for (let i = 0; i < length; i++) {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    text += "abcd"[seed >> 29];
  }
  return text;
}

afterEach(() => {
  vi.restoreAllMocks();
});

it("refuses to save a project archive that could not be reopened", async () => {
  const workspace = await read();
  vi.spyOn(JSZip.prototype, "generateAsync").mockResolvedValue(
    new Uint8Array(MAX_PROJECT_BYTES + 1) as never,
  );
  await refused(packBook(workspace));
});

it("stops inflating a project source that is larger than its recorded size", async () => {
  const workspace = await read();
  const zip = await JSZip.loadAsync(await packBook(workspace));
  zip.file("source/original", lowEntropyText(3 * 1024 * 1024));
  const bytes = await zip.generateAsync({
    type: "uint8array",
    compression: "DEFLATE",
  });
  const inflated = inflatedBytes();
  await refused(unpackBook(bytes));
  expect(inflated.bytes).toBeLessThan(1024 * 1024);
});

it("preserves pictures referenced only by exports and rejects conflicting snapshot hashes", async () => {
  const input = await legacy();
  const archived = { ...input.assets[0], id: newId() };
  const project = migrateProject({
    ...input,
    exports: [{ assetSnapshot: [archived] }],
  });
  expect(project.assets.map((a) => a.id)).toContain(archived.id);
  expect(() =>
    migrateProject({
      ...input,
      exports: [
        { assetSnapshot: [{ ...input.assets[0], sha256: "0".repeat(64) }] },
      ],
    }),
  ).toThrow();
});

it("rejects duplicate candidate IDs and reversed source offsets in older archives", async () => {
  const input = await legacy();
  const [first, second] = input.illustrations;
  expect(() =>
    migrateProject({
      ...input,
      illustrations: [first, { ...second, id: first.id }],
    }),
  ).toThrow();
  input.chapters[0].blocks[0].source.start = 5;
  expect(() => migrateProject(input)).toThrow();
});
