import { describe, it } from "vitest";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { importNovel } from "../src/core/import";
import { applyCleaning } from "../src/core/edit";
import { generateEpub } from "../src/core/export";
import { templates } from "../src/core/templates";
import { novelText } from "./fixtures/novel";
import { png } from "./fixtures/image";
import { addImageAsset, attachIllustration } from "../src/core/media";
import { applyStylePack, createStylePack } from "../src/core/styles";
import { layoutPlan, withLayout } from "./fixtures/layout";

describe.skipIf(!process.env.BOOKLOOM_EPUB_OUTPUT)(
  "independent validator fixtures",
  () => {
    it("generates a custom style with a cover and chapter illustrations", async () => {
      const directory = process.env.BOOKLOOM_EPUB_OUTPUT!;
      await mkdir(directory, { recursive: true });
      let workspace = await importNovel(
        "灯塔.txt",
        new TextEncoder().encode(novelText),
      );
      workspace = await addImageAsset(
        workspace,
        "cover.png",
        png,
        { width: 1, height: 1 },
        "cover",
      );
      workspace.project.assets[0].knowledge = "no-spoilers";
      workspace.project.assets[0].review = "confirmed";
      workspace = await addImageAsset(
        workspace,
        "scene.png",
        png,
        { width: 1, height: 1 },
        "illustration",
      );
      workspace.project.assets[1].knowledge = "no-spoilers";
      workspace.project.assets[1].review = "confirmed";
      for (const chapter of workspace.project.chapters) {
        workspace.project = attachIllustration(
          workspace.project,
          workspace.project.assets[1].id,
          {
            chapterId: chapter.id,
            blockId: chapter.blocks[0].id,
            edge: "after",
          },
        );
        const illustration = workspace.project.illustrations.at(-1)!;
        illustration.review = "confirmed";
        illustration.caption = "海岸 <灯塔> & 来信";
        illustration.alt = "测试插图";
      }
      const pack = createStylePack(workspace.project, "灯塔风格");
      pack.design.ornament = "·";
      workspace.project = applyStylePack(workspace.project, pack);
      for (const scope of ["full", "sample"]) {
        const bytes = await generateEpub(workspace.project, {
          assetBytes: workspace.assetBytes,
          chapterIds:
            scope === "sample" ? [workspace.project.chapters[0].id] : undefined,
        });
        await writeFile(join(directory, `illustrated-${scope}.epub`), bytes);
      }
    });
    for (const template of templates) {
      it(`generates full book and sample using ${template.id}`, async () => {
        const directory = process.env.BOOKLOOM_EPUB_OUTPUT!;
        await mkdir(directory, { recursive: true });
        const { project } = await importNovel(
          "潮汐来信（示例）.txt",
          new TextEncoder().encode(novelText),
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
    it("generates full book and sample from a layout plan with illustrations", async () => {
      const directory = process.env.BOOKLOOM_EPUB_OUTPUT!;
      await mkdir(directory, { recursive: true });
      let workspace = await importNovel(
        "潮汐来信.txt",
        new TextEncoder().encode(
          `《潮汐来信》\n作者：林遥\n　　一封旧信。\n${novelText}`,
        ),
      );
      workspace.project.author = "林遥";
      workspace = await addImageAsset(
        workspace,
        "scene.png",
        png,
        { width: 1, height: 1 },
        "illustration",
      );
      workspace.project.assets[0].knowledge = "no-spoilers";
      workspace.project.assets[0].review = "confirmed";
      const chapter = workspace.project.chapters[1];
      workspace.project = attachIllustration(
        workspace.project,
        workspace.project.assets[0].id,
        { chapterId: chapter.id, blockId: chapter.blocks[0].id, edge: "after" },
      );
      workspace.project.illustrations[0].review = "confirmed";
      const [title, author] = workspace.project.chapters[0].blocks;
      const project = withLayout(
        workspace.project,
        layoutPlan(workspace.project, {
          intro: {
            chapterId: workspace.project.chapters[0].id,
            heading: "内容简介",
            omitBlockIds: [title.id, author.id],
          },
        }),
      );
      for (const scope of ["full", "sample"]) {
        const bytes = await generateEpub(project, {
          assetBytes: workspace.assetBytes,
          chapterIds: scope === "sample" ? [chapter.id] : undefined,
        });
        await writeFile(join(directory, `layout-${scope}.epub`), bytes);
      }
    });
  },
);
