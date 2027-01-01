import { beforeEach, expect, it, vi } from "vitest";
import { importBook } from "../../src/book/import";
import { addPicture } from "../../src/book/pictures";
import { png } from "../fixtures/image";

vi.mock("../../src/book/storage", () => ({
  createShelf: () => ({ save: async () => {} }),
}));
vi.mock("../../src/app/codex", () => ({}));
const { library } = await import("../../src/app/library");
const { notices } = await import("../../src/app/notify");
const { deletePicture, galleryOf, placePicture } =
  await import("../../src/app/drawings");
const { readerEdition } = await import("../../src/reading/position");

const project = () => library.get().book!.project;
let drawn: string;
beforeEach(async () => {
  const { book: imported } = await importBook(
    "渡口.txt",
    new TextEncoder().encode("第一章 渡口\n船来了。\n第二章 归船\n船走了。"),
  );
  const { book, asset } = await addPicture(imported, {
    name: "渡口",
    bytes: png,
    origin: "drawn",
  });
  drawn = asset.id;
  library.set({ book, undo: [], redo: [] });
  notices.set({ list: [] });
});
const published = () => {
  const { book } = library.get();
  library.set({
    book: {
      ...book!,
      project: {
        ...book!.project,
        source: { ...book!.project.source, format: "epub" },
        chapters: book!.project.chapters.map((chapter, i) => ({
          ...chapter,
          files: [`${i}.xhtml`],
        })),
      },
    },
  });
};

it("offers the published pages back when a picture takes a book off them", () => {
  published();
  expect(readerEdition(project())).toBe("source");
  placePicture(drawn, { chapterId: project().chapters[0].id });
  expect(readerEdition(project())).toBe("made");
  const [notice] = notices.get().list;
  notice.action!.run();
  expect(readerEdition(project())).toBe("source");
  expect(project().figures).toEqual([]);
});

it("puts a picture after its paragraph, as one step to take back", () => {
  const [chapter] = project().chapters;
  placePicture(drawn, { chapterId: chapter.id, blockId: chapter.blocks[0].id });
  expect(project().figures).toMatchObject([
    { assetId: drawn, slot: "text", blockId: chapter.blocks[0].id },
  ]);
  expect(readerEdition(project())).toBe("made");
  notices.get().list[0].action!.run();
  expect(project().figures).toEqual([]);
});

it("takes a deleted picture out of the pages and off the cover too", () => {
  placePicture(drawn, { chapterId: project().chapters[0].id });
  library.set(({ book }) => ({
    book: { ...book!, project: { ...book!.project, coverId: drawn } },
  }));
  deletePicture(drawn);
  expect(galleryOf(project())).toEqual([]);
  expect(project().figures).toEqual([]);
  expect(project().coverId).toBeUndefined();
});
