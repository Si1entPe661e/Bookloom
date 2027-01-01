import { existsSync, readFileSync } from "node:fs";
import { it, expect } from "vitest";
import { importBook } from "../../src/book/import";
import { sha256 } from "../../src/book/model";

// Frozen v11 importNovel results, so the check survives removal of the old importer.
for (const [name, count, hash] of [
  [
    "无限恐怖 (zhttty).epub",
    818,
    "5ecdf1315f98ed2e05e1d7427529ed4857cf14a510ff894327be1f0e36526ee6",
  ],
  [
    "晚明.epub",
    582,
    "cb58e48aad665561b9dbdd3b157b1638aaf565ccb84ecb4da4b627ecd33fe865",
  ],
] as const) {
  const path = "test_books/" + name;
  it.skipIf(!existsSync(path))(
    "matches v11 chapter titles, volumes and paragraphs in " + name,
    async () => {
      const {
        book: { project },
      } = await importBook(name, new Uint8Array(readFileSync(path)));
      const data = project.chapters.map((c) => [
        c.title,
        c.volume,
        c.blocks.map((b) => b.text),
      ]);
      expect(data.length).toBe(count);
      expect(await sha256(new TextEncoder().encode(JSON.stringify(data)))).toBe(
        hash,
      );
      expect(project.source.encoding).toBe("EPUB");
      expect(project.coverId).toBeTruthy();
      expect(project.chapters.every((c) => c.files?.length)).toBe(true);
    },
    90000,
  );
}
for (const [name, count] of [
  ["斗破苍穹.txt", 1649],
  ["晚明.txt", 575],
  ["无限恐怖 (zhttty).txt", 778],
] as const) {
  const path = "test_books/" + name;
  it.skipIf(!existsSync(path))(
    "imports " + name,
    async () => {
      const {
        book: { project },
      } = await importBook(name, new Uint8Array(readFileSync(path)));
      expect(project.chapters).toHaveLength(count);
      if (count === 1649)
        expect(project.chapters.flatMap((c) => c.blocks)).toHaveLength(79671);
    },
    30000,
  );
}
