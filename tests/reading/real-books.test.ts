import { existsSync, readFileSync } from "node:fs";
import { EPUB } from "foliate-js/epub.js";
import * as CFI from "foliate-js/epubcfi.js";
import JSZip from "jszip";
import { expect, it } from "vitest";
import { importBook } from "../../src/book/import";
import { liveBook } from "../../src/reading/live-book";
import {
  chapterSection,
  findText,
  reanchor,
  sameText,
  sectionChapters,
} from "../../src/reading/position";
import { defaultFiles } from "../../src/typeset/design";

for (const name of ["无限恐怖 (zhttty).epub", "晚明.epub"]) {
  const path = "test_books/" + name;
  it.skipIf(!existsSync(path))(
    "restores a late highlight across editions of " + name,
    async () => {
      const bytes = new Uint8Array(readFileSync(path));
      const { book } = await importBook(name, bytes);
      const { project } = book;
      const zip = await JSZip.loadAsync(bytes);
      const epub = await new EPUB({
        entries: Object.keys(zip.files).map((filename) => ({ filename })),
        getSize: () => 1,
        loadText: async (path) => zip.file(path)?.async("string") ?? null,
        loadBlob: async (path) => zip.file(path)?.async("blob") ?? null,
      }).init();
      try {
        const files = sectionChapters(project, "source", epub.sections);
        const chapter = project.chapters
          .slice()
          .reverse()
          .find((c) => c.blocks.some((b) => b.text.trim().length >= 32))!;
        const index = chapterSection(project, files, chapter.id);
        expect(index).toBeGreaterThan(0);
        expect(files[index]).toBe(chapter.id);
        const quote = chapter.blocks
          .find((b) => b.text.trim().length >= 32)!
          .text.trim()
          .slice(0, 32);
        const source = await epub.sections[index].createDocument();
        const selection = findText(source, quote)!;
        const cfi = CFI.joinIndir(
          epub.sections[index].cfi!,
          CFI.fromRange(selection),
        );
        const live = liveBook(book, defaultFiles);
        const chapters = sectionChapters(project, "made", live.sections);
        const documents = (at: number) => live.sections[at].createDocument();
        const saved = {
          chapterId: chapter.id,
          cfi,
          edition: "source" as const,
          fraction: 0.96,
          quote,
        };
        const placed = await reanchor(
          "made",
          live,
          documents,
          saved,
          true,
          chapters,
        );
        const result = live.resolveCFI!(placed.cfi);
        expect(chapters[result.index]).toBe(chapter.id);
        const range = result.anchor(await documents(result.index));
        expect(sameText(range!.toString(), quote)).toBe(true);
      } finally {
        epub.destroy();
      }
    },
    90000,
  );
}
