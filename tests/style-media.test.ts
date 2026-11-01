import { projectSchema } from "../src/core/model";
import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { importNovel } from "../src/core/import";
import { newId, validateProject } from "../src/core/model";
import { openWorkspace, serializeWorkspace } from "../src/core/project";
import {
  applyStylePack,
  createStylePack,
  openStylePack,
  serializeStylePack,
} from "../src/core/styles";
import {
  addImageAsset,
  assetAllowedAt,
  attachIllustration,
  chapterIllustrations,
  illustrationReady,
  moveIllustration,
  resolvePosition,
} from "../src/core/media";
import { checkExport, exportSnapshot, generateEpub } from "../src/core/export";
import { mergeNext, splitChapter } from "../src/core/edit";
import { bookCss } from "../src/core/templates";

import { png } from "./fixtures/image";
import { readEpub } from "./support/epub";
import { refused } from "./support/rules";

const blockTexts = (p: { chapters: { blocks: { text: string }[] }[] }) =>
  p.chapters.flatMap((chapter) => chapter.blocks.map((block) => block.text));
// Export errors reported for a chapter, without depending on their wording.
const chapterErrors = (
  project: Parameters<typeof checkExport>[0],
  chapterId: string,
) =>
  checkExport(project).filter(
    (issue) => issue.level === "error" && issue.chapterId === chapterId,
  );
const imported = () =>
  importNovel(
    "灯塔.txt",
    new TextEncoder().encode(
      "第一章 海岸\n海风掠过灯塔。\n船靠岸了。\n第二章 来信\n信里藏着后来的消息。",
    ),
  );
async function illustrated() {
  let workspace = await addImageAsset(
    await imported(),
    "海岸.png",
    png,
    { width: 1, height: 1 },
    "illustration",
  );
  const position = {
    chapterId: workspace.project.chapters[0].id,
    blockId: workspace.project.chapters[0].blocks[0].id,
    edge: "after" as const,
  };
  workspace.project = attachIllustration(
    workspace.project,
    workspace.project.assets[0].id,
    position,
  );
  workspace.project.assets[0].knowledge = "no-spoilers";
  workspace.project.assets[0].review = "confirmed";
  workspace.project.illustrations[0].review = "confirmed";
  return workspace;
}

describe("portable style packs", () => {
  it("shares only design data, keeps book text out, and uses the same rules for EPUB", async () => {
    const workspace = await imported();
    const pack = createStylePack(workspace.project, "海岸排版");
    pack.author = "编辑者";
    pack.license = "CC0";
    pack.design.paper = "#eff4f6";
    pack.design.ornament = "·";
    pack.design.headingAlign = "start";
    pack.typography.fontSize = 20;
    const bytes = await serializeStylePack(pack);
    const zip = await JSZip.loadAsync(bytes);
    // The pack is its manifest alone, with no text from the book.
    expect(Object.keys(zip.files)).toEqual(["style.json"]);
    const manifest = await zip.file("style.json")!.async("string");
    for (const chapter of workspace.project.chapters)
      for (const text of [chapter.title, ...chapter.blocks.map((b) => b.text)])
        expect(manifest).not.toContain(text);
    const opened = await openStylePack(bytes);
    expect(opened).toEqual(pack);
    const project = applyStylePack(workspace.project, opened);
    expect(project.typography.fontSize).toBe(20);

    // The editor's rules and the exported book's give the same page.
    const paper = (() => {
      const el = document.createElement("i");
      el.style.color = pack.design.paper;
      return el.style.color;
    })();
    const epub = await readEpub(await generateEpub(project));
    const sheet = epub.manifest.find((item) => item.mediaType === "text/css")!;
    for (const css of [bookCss(project), (await epub.string(sheet.path))!]) {
      document.head.innerHTML = `<style>${css}</style>`;
      document.body.innerHTML = `<h1>${project.chapters[0].title}</h1><p>${project.chapters[0].blocks[0].text}</p>`;
      expect(getComputedStyle(document.body).backgroundColor).toBe(paper);
      expect(getComputedStyle(document.querySelector("h1")!).textAlign).toBe(
        pack.design.headingAlign,
      );
    }
    document.head.innerHTML = "";
    // The ornament sits between each chapter title and its first paragraph.
    for (const chapter of project.chapters) {
      const first = epub.sequence.find(
        (item) => item.type === "block" && item.id === chapter.blocks[0].id,
      )!;
      const text = epub.docs.get(first.doc)!.documentElement.textContent!;
      const between = text.slice(
        text.indexOf(chapter.title) + chapter.title.length,
        text.indexOf(chapter.blocks[0].text),
      );
      expect(between).toContain(pack.design.ornament);
    }
    const roundTrip = await importNovel(
      "styled.epub",
      await generateEpub(project),
    );
    expect(blockTexts(roundTrip.project)).toEqual(blockTexts(project));
  });
  it("rejects executable styles, account fields, unsupported formats and missing manifests", async () => {
    const pack = createStylePack((await imported()).project, "test");
    const packed = (value: unknown) => {
      const zip = new JSZip();
      zip.file("style.json", JSON.stringify(value));
      return zip.generateAsync({ type: "uint8array" });
    };
    expect(await openStylePack(await packed(pack))).toEqual(pack);
    for (const value of [
      { ...pack, css: "@import url(remote)" },
      { ...pack, token: "credential" },
      { ...pack, formatVersion: 2 },
      { ...pack, design: { ...pack.design, paper: "url(remote)" } },
    ])
      await refused(openStylePack(await packed(value)));
    await refused(
      openStylePack(await new JSZip().generateAsync({ type: "uint8array" })),
    );
  });
  it("requires media review after visual direction changes while preserving prior snapshots", async () => {
    const workspace = await illustrated();
    const snapshot = await exportSnapshot(workspace.project, "first.epub");
    expect(snapshot.spoilerMode).toBe("position");
    workspace.project.exports.push(snapshot);
    workspace.project.spoilerMode = "full";
    const pack = createStylePack(workspace.project, "style");
    let next = applyStylePack(workspace.project, pack);
    expect(next.assets[0].review).toBe("confirmed");
    pack.visualDirection = "铅笔速写";
    next = applyStylePack(next, pack);
    expect(next.assets[0].review).toBe("needs-review");
    expect(next.exports[0].assetSnapshot[0].review).toBe("confirmed");
    expect(next.exports[0].spoilerMode).toBe("position");
  });
});

describe("image assets and portable project v2", () => {
  it("migrates P1 projects and export snapshots without changing original IDs", async () => {
    const workspace = await imported();
    const snapshot = await exportSnapshot(workspace.project, "old.epub");
    const legacy = {
      ...workspace.project,
      schemaVersion: 1,
      assets: undefined,
      illustrations: undefined,
      spoilerMode: undefined,
      exports: [
        {
          ...snapshot,
          assetSnapshot: undefined,
          illustrationSnapshot: undefined,
        },
      ],
    };
    const project = validateProject(legacy);
    expect(project.schemaVersion).toBe(projectSchema.shape.schemaVersion.value);
    expect(project.assets).toEqual([]);
    expect(project.exports[0].assetSnapshot).toEqual([]);
    expect(project.chapters).toEqual(workspace.project.chapters);
    const zip = new JSZip();
    zip.file("project.json", JSON.stringify(legacy));
    zip.file("source/original", workspace.sourceBytes);
    expect(
      (await openWorkspace(await zip.generateAsync({ type: "uint8array" })))
        .project,
    ).toEqual(project);
  });
  it("persists exact media bytes and detects image tampering and missing references", async () => {
    const workspace = await illustrated();
    const id = workspace.project.assets[0].id;
    const bytes = await serializeWorkspace(workspace);
    const reopened = await openWorkspace(bytes);
    expect(reopened.assetBytes![id]).toEqual(png);
    expect(reopened.project).toEqual(workspace.project);
    const zip = await JSZip.loadAsync(bytes);
    zip.file(`assets/${id}`, png.slice(0, -1));
    await refused(
      openWorkspace(await zip.generateAsync({ type: "uint8array" })),
    );
    const missing = structuredClone(workspace.project);
    missing.assets = [];
    await refused(() => validateProject(missing));
  });
  it("retains exported image versions when the current illustration has been undone", async () => {
    const workspace = await illustrated();
    workspace.project.exports.push(
      await exportSnapshot(workspace.project, "illustrated.epub"),
    );
    const id = workspace.project.assets[0].id;
    workspace.project.assets = [];
    workspace.project.illustrations = [];
    const reopened = await openWorkspace(await serializeWorkspace(workspace));
    expect(reopened.assetBytes![id]).toEqual(png);
    expect(reopened.project.exports[0].assetSnapshot[0].id).toBe(id);
  });
  it("refuses an image over 20 MB without changing the project", async () => {
    const workspace = await imported();
    const large = new Uint8Array(20 * 1024 * 1024 + 1);
    large.set(png);
    await refused(
      addImageAsset(
        workspace,
        "large.png",
        large,
        { width: 1, height: 1 },
        "illustration",
      ),
    );
    expect(workspace.project.assets).toEqual([]);
    expect(workspace.project.coverAssetId).toBeFalsy();
  });
  it("counts historical image versions toward the project size limit", async () => {
    const workspace = await illustrated();
    const snapshot = await exportSnapshot(workspace.project, "old.epub");
    snapshot.assetSnapshot = Array.from({ length: 8 }, () => ({
      ...workspace.project.assets[0],
      id: newId(),
      byteLength: 20 * 1024 * 1024,
    }));
    workspace.project = {
      ...workspace.project,
      assets: [],
      illustrations: [],
      exports: [snapshot],
    };
    const add = (w: typeof workspace) =>
      addImageAsset(w, "new.png", png, { width: 1, height: 1 }, "illustration");
    // The same image fits once the historical versions are small.
    expect(
      (
        await add({
          ...workspace,
          project: {
            ...workspace.project,
            exports: [{ ...snapshot, assetSnapshot: [] }],
          },
        })
      ).project.assets,
    ).toHaveLength(1);
    await refused(add(workspace));
    expect(workspace.project.assets).toEqual([]);
    const zip = new JSZip();
    zip.file("project.json", JSON.stringify(workspace.project));
    zip.file("source/original", workspace.sourceBytes);
    await refused(
      openWorkspace(await zip.generateAsync({ type: "uint8array" })),
    );
  });
});

describe("reading positions, review and spoiler boundaries", () => {
  it("follows stable paragraphs through splitting and merging without listing a moved image twice", async () => {
    const workspace = await illustrated();
    const originalChapter = workspace.project.chapters[0];
    const item = workspace.project.illustrations[0];
    workspace.project = moveIllustration(workspace.project, item.id, {
      chapterId: originalChapter.id,
      blockId: originalChapter.blocks[1].id,
      edge: "after",
    });
    const split = splitChapter(
      workspace.project,
      originalChapter.id,
      originalChapter.blocks[1].id,
      "靠岸",
    );
    expect(
      resolvePosition(split, split.illustrations[0].position)?.chapterId,
    ).toBe(split.chapters[1].id);
    expect(chapterIllustrations(split, originalChapter.id)).toHaveLength(0);
    expect(chapterIllustrations(split, split.chapters[1].id)).toHaveLength(1);
    const merged = mergeNext(split, originalChapter.id);
    expect(
      resolvePosition(merged, merged.illustrations[0].position)?.chapterId,
    ).toBe(originalChapter.id);
    expect(chapterIllustrations(merged, originalChapter.id)).toHaveLength(1);
  });
  it("uses reading order and paragraph edges to filter images, including cover art", async () => {
    const { project } = await illustrated();
    const item = project.illustrations[0];
    const asset = project.assets[0];
    asset.knowledge = "position";
    asset.revealedAt = { ...item.position };
    expect(
      assetAllowedAt(project, asset, { ...item.position, edge: "before" }),
    ).toBe(false);
    expect(assetAllowedAt(project, asset, item.position)).toBe(true);
    expect(assetAllowedAt(project, asset, null)).toBe(false);
    const chapterId = item.position.chapterId;
    expect(chapterErrors(project, chapterId)).toEqual([]);
    asset.revealedAt = { chapterId: project.chapters[1].id, edge: "before" };
    expect(assetAllowedAt(project, asset, item.position)).toBe(false);
    // An image placed before the story it shows blocks the export.
    expect(chapterErrors(project, chapterId)).not.toEqual([]);
    await refused(generateEpub(project, { assetBytes: { [asset.id]: png } }));
    project.spoilerMode = "full";
    expect(assetAllowedAt(project, asset, item.position)).toBe(true);
    expect(chapterErrors(project, chapterId)).toEqual([]);
    asset.knowledge = "unreviewed";
    expect(assetAllowedAt(project, asset, item.position)).toBe(false);
  });
  it("requires a fresh review when the anchor paragraph changes or disappears", async () => {
    const { project } = await illustrated();
    const item = project.illustrations[0];
    expect(illustrationReady(project, item)).toBe(true);
    const chapterId = item.position.chapterId;
    project.chapters[0].blocks[0].text = "改写后的海岸。";
    expect(illustrationReady(project, item)).toBe(false);
    expect(chapterErrors(project, chapterId)).not.toEqual([]);
    await refused(
      generateEpub(project, { assetBytes: { [project.assets[0].id]: png } }),
    );
    item.anchorText = project.chapters[0].blocks[0].text;
    expect(illustrationReady(project, item)).toBe(true);
    expect(chapterErrors(project, chapterId)).toEqual([]);
    project.chapters[0].blocks.shift();
    expect(illustrationReady(project, item)).toBe(false);
    expect(chapterErrors(project, chapterId)).not.toEqual([]);
    await refused(
      generateEpub(project, { assetBytes: { [project.assets[0].id]: png } }),
    );
  });
});

describe("illustrated EPUB output", () => {
  it("exports a long text-only book within the interactive time budget", async () => {
    const workspace = await importNovel(
      "long.txt",
      new TextEncoder().encode(
        Array.from(
          { length: 1200 },
          (_, index) => `第${index + 1}章 远行\n海风掠过灯塔，他们继续前行。`,
        ).join("\n"),
      ),
    );
    const start = performance.now();
    const bytes = await generateEpub(workspace.project);
    expect(bytes.length).toBeGreaterThan(100_000);
    expect(performance.now() - start).toBeLessThan(15_000);
  }, 30_000);
  it("embeds cover art and ordered figures using local manifest resources and escaped captions", async () => {
    let workspace = await illustrated();
    workspace = await addImageAsset(
      workspace,
      "cover.png",
      png,
      { width: 1, height: 1 },
      "cover",
    );
    workspace.project.assets[1].knowledge = "no-spoilers";
    workspace.project.assets[1].review = "confirmed";
    workspace.project.illustrations[0].caption = "海岸 <远处> & 灯塔";
    workspace.project.illustrations[0].alt = "海岸插图";
    workspace.project = attachIllustration(
      workspace.project,
      workspace.project.assets[0].id,
      workspace.project.illustrations[0].position,
    );
    workspace.project.illustrations[1].review = "confirmed";
    workspace.project.illustrations[1].caption = "第二幅";
    const { project } = workspace;
    const [illustration, cover] = project.assets;
    const [one, two] = project.illustrations;
    const epub = await readEpub(
      await generateEpub(project, { assetBytes: workspace.assetBytes }),
    );
    // Only the illustration and the cover ship, as files in the book.
    const images = epub.manifest.filter((item) =>
      item.mediaType.startsWith("image/"),
    );
    expect(images).toHaveLength(2);
    for (const image of images)
      expect(await epub.bytes(image.path)).toEqual(png);
    expect(images.map((i) => i.path)).toContain(epub.cover!.path);
    expect(cover.id).toBe(project.coverAssetId);
    // Both figures follow the paragraph they belong to, in the order placed.
    const block = project.chapters[0].blocks;
    const at = epub.sequence.findIndex(
      (item) => item.type === "block" && item.id === block[0].id,
    );
    expect(
      epub.sequence.slice(at, at + 4).map((item) => [item.type, item.id]),
    ).toEqual([
      ["block", block[0].id],
      ["figure", one.id],
      ["figure", two.id],
      ["block", block[1].id],
    ]);
    const figurePath = images.find((i) => i.path !== epub.cover!.path)!.path;
    expect(epub.figures.map((f) => f.image)).toEqual([figurePath, figurePath]);
    expect(illustration.id).toBe(one.assetId);
    const img = (id: string) =>
      epub.docs
        .get(epub.figures.find((f) => f.id === id)!.doc)!
        .getElementById(`illustration-${id}`)!
        .getElementsByTagName("img")[0];
    for (const figure of epub.figures)
      expect(img(figure.id).getAttribute("src")).not.toMatch(
        /^(https?:|file:|data:)/,
      );
    expect(img(one.id).getAttribute("alt")).toBe(one.alt);
    // Captions arrive as text, special characters included.
    const captionOf = (id: string) =>
      epub.docs
        .get(epub.figures.find((f) => f.id === id)!.doc)!
        .getElementById(`illustration-${id}`)!.textContent;
    expect(captionOf(one.id)).toContain(one.caption);
    expect(captionOf(two.id)).toContain(two.caption);
  });
  it("excludes future images and their descriptions from sample exports", async () => {
    let workspace = await illustrated();
    workspace = await addImageAsset(
      workspace,
      "结局.png",
      png,
      { width: 1, height: 1 },
      "illustration",
    );
    const futureId = workspace.project.assets[1].id;
    workspace.project = attachIllustration(workspace.project, futureId, {
      chapterId: workspace.project.chapters[1].id,
      edge: "after",
    });
    workspace.project.illustrations[1].caption = "结局中的秘密";
    expect(
      checkExport(workspace.project, {
        chapterIds: [workspace.project.chapters[0].id],
      }).filter((issue) => issue.level === "error"),
    ).toEqual([]);
    const future = workspace.project.illustrations[1];
    const epub = await readEpub(
      await generateEpub(workspace.project, {
        chapterIds: [workspace.project.chapters[0].id],
        assetBytes: workspace.assetBytes,
      }),
    );
    expect(epub.blockIds).toEqual(
      workspace.project.chapters[0].blocks.map((b) => b.id),
    );
    expect(epub.figures.map((f) => f.id)).toEqual([
      workspace.project.illustrations[0].id,
    ]);
    expect(
      epub.manifest.filter((item) => item.mediaType.startsWith("image/")),
    ).toHaveLength(1);
    const everything = await epub.allText();
    expect(everything).not.toContain(futureId);
    expect(everything).not.toContain(future.caption);
    // The full book includes the unreviewed image, so it is refused.
    await refused(
      generateEpub(workspace.project, { assetBytes: workspace.assetBytes }),
    );
  });
});
