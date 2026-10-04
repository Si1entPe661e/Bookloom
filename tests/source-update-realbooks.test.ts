import { expect, it } from "vitest";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { importNovel } from "../src/core/import";
import {
  applySourceComparison,
  compareSource,
  sourceAnalysisPlan,
} from "../src/core/source-update";
import { openWorkspace, serializeWorkspace } from "../src/core/project";

const directory = process.env.BOOKLOOM_TEST_BOOKS;
it.skipIf(!directory).each(["斗破苍穹.txt", "无限恐怖 (zhttty).epub"])(
  "matches the real %s without ID drift and archives a small appended source independently",
  async (name) => {
    const started = performance.now();
    const bytes = new Uint8Array(await readFile(join(directory!, name)));
    const original = await importNovel(name, bytes);
    const ids = original.project.chapters.flatMap((c) => [
      c.id,
      ...c.blocks.map((b) => b.id),
    ]);
    const duplicate = await importNovel(name, bytes);
    const comparison = await compareSource(original, duplicate);
    expect(comparison.changes).toEqual([]);
    expect(comparison.entries.some((e) => e.ambiguous)).toBe(false);
    expect(
      comparison.entries.flatMap((e) => [
        e.canonical.id,
        ...e.canonical.blocks.map((b) => b.id),
      ]),
    ).toEqual(ids);
    const partial = await importNovel(
      "新增章节.txt",
      new TextEncoder().encode(
        "第九千章 临时续作\n这是一段用于验证追加流程的测试正文。",
      ),
    );
    const update = await compareSource(original, partial, "append");
    const applied = applySourceComparison(
      update,
      update.changes.filter((c) => c.selected).map((c) => c.id),
      "end",
    );
    const next = await sourceAnalysisPlan(applied, "fixture");
    expect(next.project.production.plans[0].items).toHaveLength(1);
    expect(next.project.production.tasks).toEqual([]);
    expect(
      next.project.chapters
        .slice(0, -1)
        .flatMap((c) => [c.id, ...c.blocks.map((b) => b.id)]),
    ).toEqual(ids);
    const reopened = await openWorkspace(await serializeWorkspace(next));
    expect(reopened.sourceBytes).toEqual(bytes);
    expect(reopened.sourceFiles![partial.project.source.sha256]).toEqual(
      partial.sourceBytes,
    );
    expect(reopened.project.chapters).toHaveLength(
      original.project.chapters.length + 1,
    );
    const result = {
      sourceSha256: original.project.source.sha256,
      format: original.project.source.format,
      matchedChapters: comparison.entries.length,
      matchedBlocks: ids.length - comparison.entries.length,
      unchangedSourceDifferences: comparison.changes.length,
      appendedPlanItems: 1,
      submitted: 0,
      elapsedSeconds: Number(((performance.now() - started) / 1000).toFixed(2)),
    };
    if (process.env.BOOKLOOM_REAL_BOOK_OUTPUT) {
      await mkdir(process.env.BOOKLOOM_REAL_BOOK_OUTPUT, { recursive: true });
      await writeFile(
        join(
          process.env.BOOKLOOM_REAL_BOOK_OUTPUT,
          `${name.endsWith("txt") ? "txt" : "epub"}-source-update.json`,
        ),
        JSON.stringify(result, null, 2),
      );
    }
  },
  120_000,
);
