import { describe, it } from "vitest";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { importNovel } from "../src/core/import";
import { applyCleaning } from "../src/core/edit";
import { generateEpub } from "../src/core/export";
import { templates } from "../src/core/templates";
import { demoText } from "../src/demo";

describe.skipIf(!process.env.BOOKLOOM_EPUB_OUTPUT)(
  "independent validator fixtures",
  () => {
    for (const template of templates) {
      it(`generates full book and sample using ${template.id}`, async () => {
        const directory = process.env.BOOKLOOM_EPUB_OUTPUT!;
        await mkdir(directory, { recursive: true });
        const { project } = await importNovel(
          "潮汐来信（示例）.txt",
          new TextEncoder().encode(demoText),
        );
        const cleaned = applyCleaning(project);
        cleaned.templateId = template.id;
        cleaned.author = "Bookloom 示例";
        for (const scope of ["full", "sample"]) {
          const bytes = await generateEpub(
            cleaned,
            scope === "sample" ? { chapterIds: [cleaned.chapters[0].id] } : {},
          );
          await writeFile(
            join(directory, `${template.id}-${scope}.epub`),
            bytes,
          );
        }
      });
    }
  },
);
