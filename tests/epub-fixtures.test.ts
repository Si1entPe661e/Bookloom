import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { importBook } from "../src/book/import";
import { newId } from "../src/book/model";
import { addPicture } from "../src/book/pictures";
import { exportEpub } from "../src/typeset/epub/export";
import { verifyEpub } from "../src/typeset/epub/verify";
import { looks } from "../src/typeset/looks";
import { png } from "./fixtures/image";
import { novelText } from "./fixtures/novel";

// Books in every look, with a cover and pictures, for EPUBCheck to read.
describe.skipIf(!process.env.BOOKLOOM_EPUB_OUTPUT)("EPUBCheck fixtures", () => {
  it.each(looks)("exports the $id look", async ({ id, files }) => {
    const { book: imported } = await importBook(
      "潮汐来信.txt",
      new TextEncoder().encode(`《潮汐来信》\n作者：林遥\n${novelText}`),
    );
    const { book, asset } = await addPicture(imported, {
      name: "灯塔 <&>",
      bytes: png,
    });
    const { project } = book;
    project.design = files;
    project.coverId = asset.id;
    project.figures = project.chapters.flatMap((chapter) =>
      (["opening", "text"] as const).map((slot) => ({
        id: newId(),
        assetId: asset.id,
        slot,
        chapterId: chapter.id,
        ...(slot === "text" && { blockId: chapter.blocks[0].id }),
        edge: "after" as const,
        caption: "海岸 <灯塔> & 来信",
        size: "large" as const,
      })),
    );
    const bytes = await exportEpub(book);
    expect(await verifyEpub(bytes, book)).toEqual([]);
    const directory = process.env.BOOKLOOM_EPUB_OUTPUT!;
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, `${id}.epub`), bytes);
  });
});
