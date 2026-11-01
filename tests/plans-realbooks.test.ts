import { expect, it } from "vitest";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { importNovel } from "../src/core/import";
import { createPlan, addAnalysisToPlan, approvePlan } from "../src/core/plans";
import { reservedRequests } from "../src/core/budget";
import { refused } from "./support/rules";

const directory = process.env.BOOKLOOM_TEST_BOOKS;
it.skipIf(!directory).each(["斗破苍穹.txt", "无限恐怖 (zhttty).epub"])(
  "plans every nonempty source block in %s once without issuing model requests",
  async (name) => {
    const w = await importNovel(
      name,
      new Uint8Array(await readFile(join(directory!, name))),
    );
    const started = performance.now(),
      created = createPlan(w.project);
    const p = await addAnalysisToPlan(
      created.project,
      created.plan.id,
      w.project.chapters.map((c) => c.id),
      "fixture",
    );
    const plan = p.production.plans[0],
      ids: string[] = [];
    const chapters = new Map(w.project.chapters.map((c) => [c.id, c]));
    for (const item of plan.items) {
      if (item.kind !== "analysis") throw new Error("unexpected image");
      const ch = chapters.get(item.chapterId)!;
      const range = ch.blocks
        .slice(
          ch.blocks.findIndex((b) => b.id === item.fromBlockId),
          ch.blocks.findIndex((b) => b.id === item.toBlockId) + 1,
        )
        .filter((b) => b.kind !== "scene-break" && b.text.trim());
      expect(range.reduce((n, b) => n + b.text.length, 0)).toBe(
        item.characters,
      );
      expect(item.characters).toBeLessThanOrEqual(14000);
      expect(range.length).toBeLessThanOrEqual(1000);
      ids.push(...range.map((b) => b.id));
    }
    const sourceIds = w.project.chapters.flatMap((c) =>
      c.blocks
        .filter((b) => b.kind !== "scene-break" && b.text.trim())
        .map((b) => b.id),
    );
    expect(ids).toEqual(sourceIds);
    expect(new Set(ids).size).toBe(ids.length);
    expect(p.production.tasks).toHaveLength(0);
    expect(p.production.imageTasks).toHaveLength(0);
    // The default book limit cannot reserve a whole-book plan.
    expect(plan.items.length).toBeGreaterThan(p.production.requestLimit);
    await refused(() => approvePlan(p, plan.id, plan.items.length));
    expect(reservedRequests(p)).toBe(0);
    if (process.env.BOOKLOOM_REAL_BOOK_OUTPUT) {
      await mkdir(process.env.BOOKLOOM_REAL_BOOK_OUTPUT, { recursive: true });
      await writeFile(
        join(
          process.env.BOOKLOOM_REAL_BOOK_OUTPUT,
          `${name.endsWith("txt") ? "txt" : "epub"}-plan.json`,
        ),
        JSON.stringify(
          {
            sourceSha256: p.source.sha256,
            chapters: p.chapters.length,
            items: plan.items.length,
            blocks: ids.length,
            characters: plan.items.reduce(
              (n, i) => n + (i.kind === "analysis" ? i.characters : 0),
              0,
            ),
            elapsedSeconds: Number(
              ((performance.now() - started) / 1000).toFixed(2),
            ),
            submitted: 0,
          },
          null,
          2,
        ),
      );
    }
  },
  120000,
);
