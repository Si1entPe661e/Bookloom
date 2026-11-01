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
    expect(Object.keys(zip.files)).toEqual(["style.json"]);
    expect(await zip.file("style.json")!.async("string")).not.toContain(
      "海风掠过灯塔",
    );
    const opened = await openStylePack(bytes);
    expect(opened).toEqual(pack);
    const project = applyStylePack(workspace.project, opened);
    expect(project.typography.fontSize).toBe(20);
    expect(bookCss(project)).toContain("background: #eff4f6");
    expect(bookCss(project)).toContain("text-align: start");
    const epub = await JSZip.loadAsync(await generateEpub(project));
    const html = await Promise.all(
      Object.values(epub.files)
        .filter((file) => file.name.endsWith(".xhtml"))
        .map((file) => file.async("string")),
    );
    expect(html.join("")).toContain('class="bookloom-ornament"');
    const roundTrip = await importNovel(
      "styled.epub",
      await generateEpub(project),
    );
    expect(
      roundTrip.project.chapters.flatMap((chapter) =>
        chapter.blocks.map((block) => block.text),
      ),
    ).toEqual(
      project.chapters.flatMap((chapter) =>
        chapter.blocks.map((block) => block.text),
      ),
    );
  });
  it("rejects executable styles, account fields, unsupported formats and missing manifests", async () => {
    const pack = createStylePack((await imported()).project, "test");
    for (const value of [
      { ...pack, css: "@import url(remote)" },
      { ...pack, token: "credential" },
      { ...pack, formatVersion: 2 },
      { ...pack, design: { ...pack.design, paper: "url(remote)" } },
    ]) {
      const zip = new JSZip();
      zip.file("style.json", JSON.stringify(value));
      await expect(
        openStylePack(await zip.generateAsync({ type: "uint8array" })),
      ).rejects.toThrow("暂不支持");
    }
    await expect(
      openStylePack(await new JSZip().generateAsync({ type: "uint8array" })),
    ).rejects.toThrow("清单");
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
    await expect(
      openWorkspace(await zip.generateAsync({ type: "uint8array" })),
    ).rejects.toThrow("已损坏");
    const missing = structuredClone(workspace.project);
    missing.assets = [];
    expect(() => validateProject(missing)).toThrow("插图文件缺失");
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
    await expect(
      addImageAsset(
        workspace,
        "new.png",
        png,
        { width: 1, height: 1 },
        "illustration",
      ),
    ).rejects.toThrow("160 MB");
    const zip = new JSZip();
    zip.file("project.json", JSON.stringify(workspace.project));
    zip.file("source/original", workspace.sourceBytes);
    await expect(
      openWorkspace(await zip.generateAsync({ type: "uint8array" })),
    ).rejects.toThrow("160 MB");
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
    asset.revealedAt = { chapterId: project.chapters[1].id, edge: "before" };
    expect(assetAllowedAt(project, asset, item.position)).toBe(false);
    expect(
      checkExport(project).some((issue) =>
        issue.message.includes("涉及的剧情之前"),
      ),
    ).toBe(true);
    project.spoilerMode = "full";
    expect(assetAllowedAt(project, asset, item.position)).toBe(true);
    asset.knowledge = "unreviewed";
    expect(assetAllowedAt(project, asset, item.position)).toBe(false);
  });
  it("requires a fresh review when the anchor paragraph changes or disappears", async () => {
    const { project } = await illustrated();
    const item = project.illustrations[0];
    expect(illustrationReady(project, item)).toBe(true);
    project.chapters[0].blocks[0].text = "改写后的海岸。";
    expect(illustrationReady(project, item)).toBe(false);
    await expect(
      generateEpub(project, { assetBytes: { [project.assets[0].id]: png } }),
    ).rejects.toThrow("复查");
    item.anchorText = project.chapters[0].blocks[0].text;
    expect(illustrationReady(project, item)).toBe(true);
    project.chapters[0].blocks.shift();
    expect(illustrationReady(project, item)).toBe(false);
    expect(
      checkExport(project).some((issue) => issue.message.includes("位置缺失")),
    ).toBe(true);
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
    const zip = await JSZip.loadAsync(
      await generateEpub(workspace.project, {
        assetBytes: workspace.assetBytes,
      }),
    );
    const opfPath = Object.keys(zip.files).find((path) =>
      path.endsWith(".opf"),
    )!;
    const opf = new DOMParser().parseFromString(
      await zip.file(opfPath)!.async("string"),
      "application/xml",
    );
    expect(opf.querySelectorAll('item[media-type="image/png"]')).toHaveLength(
      2,
    );
    expect(opf.querySelector('item[properties="cover-image"]')).not.toBeNull();
    const texts = await Promise.all(
      Object.values(zip.files)
        .filter((file) => file.name.endsWith(".xhtml"))
        .map((file) => file.async("string")),
    );
    const html = texts.find((text) => text.includes("海岸插图"))!;
    const doc = new DOMParser().parseFromString(html, "application/xhtml+xml");
    expect(doc.querySelectorAll("figure")).toHaveLength(2);
    const block = doc.getElementById(
      `b-${workspace.project.chapters[0].blocks[0].id}`,
    )!;
    expect(block.nextElementSibling!.localName).toBe("figure");
    expect(
      block.nextElementSibling!.nextElementSibling!.querySelector("figcaption")!
        .textContent,
    ).toBe("第二幅");
    expect(doc.querySelector("figcaption")!.textContent).toBe(
      "海岸 <远处> & 灯塔",
    );
    expect(doc.querySelector("img")!.getAttribute("src")).not.toMatch(
      /^(https?:|file:|data:)/,
    );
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
    const zip = await JSZip.loadAsync(
      await generateEpub(workspace.project, {
        chapterIds: [workspace.project.chapters[0].id],
        assetBytes: workspace.assetBytes,
      }),
    );
    expect(Object.keys(zip.files).some((path) => path.includes(futureId))).toBe(
      false,
    );
    const texts = await Promise.all(
      Object.values(zip.files)
        .filter((file) => !file.dir)
        .map((file) => file.async("string")),
    );
    expect(texts.join("")).not.toContain("结局中的秘密");
    await expect(
      generateEpub(workspace.project, { assetBytes: workspace.assetBytes }),
    ).rejects.toThrow("尚未确认");
  });
});
