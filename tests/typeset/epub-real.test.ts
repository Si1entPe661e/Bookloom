import { existsSync, readFileSync } from "node:fs";
import { clearInterval, setInterval } from "node:timers";
import { expect, it } from "vitest";
import { sha256, type Chapter } from "../../src/book/model";
import { importBook } from "../../src/book/import";
import { defaultFiles } from "../../src/typeset/design";
import { exportEpub } from "../../src/typeset/epub/export";

function textHash(chapters: Chapter[]) {
  return sha256(
    new TextEncoder().encode(
      chapters
        .flatMap((chapter) =>
          chapter.blocks.map((block) => block.text.replace(/\s+/g, " ").trim()),
        )
        .join("\n"),
    ),
  );
}

for (const name of [
  "斗破苍穹.txt",
  "无限恐怖 (zhttty).epub",
  "晚明.epub",
  "无限恐怖 (zhttty).txt",
  "晚明.txt",
]) {
  const path = "test_books/" + name;
  it.skipIf(!existsSync(path))(
    "exports and verifies " + name,
    async () => {
      const { book } = await importBook(
        name,
        new Uint8Array(readFileSync(path)),
      );
      // Without a title page, which would come back as a chapter.
      book.project.design = defaultFiles;
      const start = performance.now();
      let previous = start;
      let longest = 0;
      let ticks = 0;
      const sample = () => {
        const now = performance.now();
        longest = Math.max(longest, now - previous);
        previous = now;
        ticks++;
      };
      const timer = setInterval(sample, 1);
      const bytes = await exportEpub(book).finally(() => {
        clearInterval(timer);
        sample();
      });
      const { chapters } = book.project;
      console.info(name, {
        chapters: chapters.length,
        paragraphs: chapters.reduce((n, c) => n + c.blocks.length, 0),
        bytes: bytes.length,
        exportMs: Math.round(previous - start),
        longestTimerGapMs: Number(longest.toFixed(1)),
      });
      expect(ticks).toBeGreaterThan(2);
      const { book: reopened } = await importBook("reopened.epub", bytes);
      const titles = (chapters: Chapter[]) =>
        chapters.map((c) => c.title.replace(/\s+/g, " ").trim());
      expect(titles(reopened.project.chapters)).toEqual(titles(chapters));
      expect(await textHash(reopened.project.chapters)).toBe(
        await textHash(chapters),
      );
    },
    150_000,
  );
}
