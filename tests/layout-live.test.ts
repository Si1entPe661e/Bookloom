import { describe, expect, it } from "vitest";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { importNovel } from "../src/core/import";
import { generateEpub } from "../src/core/export";
import {
  activeLayout,
  bindLayoutRefs,
  bookAuthor,
  layoutOutputSchema,
  layoutPrompt,
  layoutRequestData,
  resolveLayout,
} from "../src/core/layout";
import {
  defaultLayoutChoices,
  layoutPlanSchema,
} from "../src/core/layout-schema";
import { liveCodex } from "./fixtures/codex-live";
import { withLayout } from "./fixtures/layout";

// Opt-in: sends real requests through the user's ChatGPT subscription.
// BOOKLOOM_LIVE_LAYOUT=1 BOOKLOOM_TEST_BOOKS=test_books npx vitest run tests/layout-live.test.ts
const directory = process.env.BOOKLOOM_TEST_BOOKS;
const output = process.env.BOOKLOOM_REAL_BOOK_OUTPUT || "output/layout-live";
const books = (process.env.BOOKLOOM_LIVE_BOOKS || "斗破苍穹.txt").split(",");

describe.skipIf(!process.env.BOOKLOOM_LIVE_LAYOUT || !directory)(
  "layout plans from the real model",
  () => {
    for (const name of books)
      it(`plans, renders and verifies ${name}`, async () => {
        const codex = await liveCodex(process.env.BOOKLOOM_CODEX_PATH);
        try {
          const model =
            process.env.BOOKLOOM_LIVE_MODEL ||
            codex.models.find((m) => m.isDefault)?.model ||
            codex.models[0].model;
          const { project } = await importNovel(
            name,
            new Uint8Array(await readFile(join(directory!, name))),
          );
          const data = layoutRequestData(project, defaultLayoutChoices, null);
          const prompt = layoutPrompt(data);
          const stem = name.replace(/\.(txt|epub)$/i, "");
          // BOOKLOOM_LIVE_REUSE renders a saved answer again without a request.
          const saved = process.env.BOOKLOOM_LIVE_REUSE
            ? await readFile(join(output, `${stem}-plan.json`), "utf8")
                .then((text) => JSON.parse(text))
                .catch(() => undefined)
            : undefined;
          const result = saved
            ? { output: saved.plan, seconds: saved.seconds, usage: saved.usage }
            : await codex.analyse(model, prompt, layoutOutputSchema());
          const plan = bindLayoutRefs(
            project,
            layoutPlanSchema.parse(result.output),
          );
          const resolved = resolveLayout(project, plan);
          await mkdir(output, { recursive: true });
          await writeFile(
            join(output, `${stem}-plan.json`),
            JSON.stringify(
              {
                model,
                seconds: result.seconds,
                usage: result.usage,
                promptBytes: new TextEncoder().encode(prompt).length,
                notes: resolved.notes,
                errors: resolved.errors,
                plan: result.output,
              },
              null,
              2,
            ),
          );
          expect(resolved.errors).toEqual([]);
          const designed = withLayout(
            {
              ...project,
              author: project.author || bookAuthor(project, plan),
            },
            plan,
          );
          expect(activeLayout(designed)).toBeDefined();
          for (const scope of ["full", "sample"] as const) {
            const story = designed.chapters.find(
              (c) => /^第[一1]+[章回]/.test(c.title) && c.blocks.length,
            );
            const bytes = await generateEpub(designed, {
              chapterIds: scope === "sample" && story ? [story.id] : undefined,
            });
            await writeFile(join(output, `${stem}-${scope}.epub`), bytes);
          }
        } finally {
          await codex.close();
        }
      }, 600_000);
  },
);
