import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import JSZip from "jszip";
import { importNovel } from "../src/core/import";
import { generateEpub, previewEpub } from "../src/core/export";
import { MAX_FLOW_BYTES, splitBody } from "../src/core/epub-package";
import { addImageAsset, attachIllustration } from "../src/core/media";
import { newId } from "../src/core/model";
import { novelText } from "./fixtures/novel";
import { png } from "./fixtures/image";

async function illustrated() {
  let workspace = await importNovel(
    "灯塔.txt",
    new TextEncoder().encode(novelText),
  );
  workspace.project.author = "林遥";
  for (const role of ["cover", "illustration"] as const) {
    workspace = await addImageAsset(
      workspace,
      `${role}.png`,
      png,
      { width: 600, height: 800 },
      role,
    );
    const asset = workspace.project.assets.at(-1)!;
    asset.knowledge = "no-spoilers";
    asset.review = "confirmed";
  }
  const chapter = workspace.project.chapters[1];
  workspace.project = attachIllustration(
    workspace.project,
    workspace.project.assets[1].id,
    { chapterId: chapter.id, blockId: chapter.blocks[0].id, edge: "after" },
  );
  workspace.project.illustrations.at(-1)!.review = "confirmed";
  return workspace;
}
async function unpack(bytes: Uint8Array) {
  const zip = await JSZip.loadAsync(bytes);
  const read = (path: string) => zip.file(`OEBPS/${path}`)!.async("string");
  const opf = new DOMParser().parseFromString(
    await read("content.opf"),
    "application/xml",
  );
  const items = new Map(
    [...opf.querySelectorAll("manifest > item")].map((item) => [
      item.getAttribute("id"),
      item,
    ]),
  );
  const spine = [...opf.querySelectorAll("spine > itemref")].map((ref) => ({
    id: ref.getAttribute("id"),
    href: items.get(ref.getAttribute("idref"))!.getAttribute("href")!,
  }));
  return { zip, read, opf, spine };
}
const text = (chapters: { blocks: { text: string }[] }[]) =>
  chapters.flatMap((c) =>
    c.blocks.map((b) => b.text.replace(/\s+/g, " ").trim()),
  );

describe("EPUB compatibility (Calibre EPUB output conventions)", () => {
  it("adds the EPUB 2 cover, guide and identifier readers look for, without changing the text", async () => {
    const workspace = await illustrated();
    const { project } = workspace;
    project.coverAssetId = project.assets[0].id;
    const bytes = await generateEpub(project, {
      assetBytes: workspace.assetBytes,
    });
    const { read, opf, spine } = await unpack(bytes);
    const cover = project.assets[0];
    expect(
      opf.querySelector('meta[name="cover"]')?.getAttribute("content"),
    ).toBe(`bookloom-image-${cover.id}`);
    expect(opf.querySelector("dc\\:identifier, identifier")?.textContent).toBe(
      `urn:uuid:${project.id}`,
    );
    expect(
      [...opf.querySelectorAll("guide > reference")].map((r) => [
        r.getAttribute("type"),
        r.getAttribute("href"),
      ]),
    ).toEqual([
      ["cover", "cover.xhtml"],
      ["toc", "toc.xhtml"],
      ["text", "chapter-0001.xhtml"],
    ]);
    expect(spine[0].href).toBe("cover.xhtml");
    const coverPage = await read("cover.xhtml");
    expect(coverPage).toContain('viewBox="0 0 600 800"');
    expect(coverPage).toContain('preserveAspectRatio="xMidYMid meet"');
    expect(await read("toc.xhtml")).toContain('epub:type="landmarks"');
    expect(await read("toc.ncx")).toContain(
      `<meta name="dtb:uid" content="urn:uuid:${project.id}"/>`,
    );
    const css = await read("style.css");
    expect(css).toMatch(/^section, article.*display: block/);
    // The block fallback must not reveal the hidden landmarks list.
    expect(css).toContain("[hidden] { display: none; }");
    // Re-importing the export finds the same chapters; the cover page adds none.
    const reopened = await importNovel("灯塔.epub", bytes);
    expect(reopened.project.chapters.map((c) => c.title)).toEqual(
      project.chapters.map((c) => c.title),
    );
    expect(text(reopened.project.chapters)).toEqual(text(project.chapters));
  });

  it("keeps a chapter's spine id when chapters are added before it", async () => {
    const { project } = await importNovel(
      "灯塔.txt",
      new TextEncoder().encode(novelText),
    );
    const last = project.chapters.at(-1)!;
    const before = (await unpack(await generateEpub(project))).spine.at(-1)!;
    const added = {
      ...project,
      chapters: [
        { ...structuredClone(project.chapters[0]), id: newId(), title: "序章" },
        ...project.chapters,
      ],
    };
    const after = (await unpack(await generateEpub(added))).spine.at(-1)!;
    expect(before.id).toBe(`ir-c-${last.id}`);
    expect(after.id).toBe(before.id);
  });

  it("splits a chapter larger than Adobe's limit into files that keep every paragraph in order", async () => {
    const paragraph = `　　${"海风越过旧码头，带来潮水和湿木头的气味。".repeat(40)}`;
    const source = [
      "第一章 长夜",
      ...Array.from({ length: 400 }, (_, i) => `${paragraph}${i}`),
      "第二章 天亮",
      "　　天亮了。",
    ].join("\n");
    const { project } = await importNovel(
      "长夜.txt",
      new TextEncoder().encode(source),
    );
    const bytes = await generateEpub(project);
    const { zip, read, spine } = await unpack(bytes);
    const parts = spine.filter((s) => s.href.startsWith("chapter-0001"));
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts)
      expect(
        (await zip.file(`OEBPS/${part.href}`)!.async("uint8array")).byteLength,
      ).toBeLessThan(MAX_FLOW_BYTES + 2048);
    expect(await read("toc.ncx")).not.toContain("chapter-0001-2.xhtml");
    const reopened = await importNovel("长夜.epub", bytes);
    expect(reopened.project.chapters.map((c) => c.title)).toEqual([
      "第一章 长夜",
      "第二章 天亮",
    ]);
    expect(text(reopened.project.chapters)).toEqual(text(project.chapters));
  });

  it("repeats a page's wrapper in each split part", () => {
    const body = `<section class="bl-chapter"><h1>长夜</h1>${Array.from(
      { length: 30 },
      (_, i) => `<p id="b-${i}">${"潮".repeat(100)}</p>`,
    ).join("")}</section>`;
    const parts = splitBody(body, 2000);
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) {
      expect(part).toMatch(/^<section class="bl-chapter">/);
      expect(part).toMatch(/<\/section>$/);
    }
    expect(parts.join("").match(/<p id/g)).toHaveLength(30);
    expect(parts[0]).toContain("<h1>长夜</h1>");
  });

  it("previews the book with only ready illustrations instead of stopping", async () => {
    const workspace = await illustrated();
    const { project } = workspace;
    project.illustrations[0].review = "candidate";
    await expect(
      generateEpub(project, { assetBytes: workspace.assetBytes }),
    ).rejects.toThrow();
    const preview = await previewEpub(project, workspace.assetBytes);
    const { zip } = await unpack(preview);
    expect(zip.file(new RegExp(project.assets[1].id))).toHaveLength(0);
    expect(
      await zip.file("OEBPS/chapter-0002.xhtml")!.async("string"),
    ).not.toContain("<figure");
  });

  const calibre =
    process.env.CALIBRE_DEBUG ||
    "/Applications/calibre.app/Contents/MacOS/calibre-debug";
  it.skipIf(!existsSync(calibre))(
    "passes Calibre's Check Book",
    async () => {
      const workspace = await illustrated();
      workspace.project.coverAssetId = workspace.project.assets[0].id;
      const directory = await mkdtemp(join(tmpdir(), "bookloom-calibre-"));
      const path = join(directory, "book.epub");
      await writeFile(
        path,
        await generateEpub(workspace.project, {
          assetBytes: workspace.assetBytes,
        }),
      );
      const script = join(directory, "check.py");
      await writeFile(
        script,
        [
          "import sys",
          "from calibre.ebooks.oeb.polish.container import get_container",
          "from calibre.ebooks.oeb.polish.check.main import run_checks",
          "for e in run_checks(get_container(sys.argv[-1], tweak_mode=True)):",
          "    print('PROBLEM', e.level, e.name, e.msg)",
          "print('CHECKED')",
        ].join("\n"),
      );
      // Calibre's first launch occasionally exits before running the script.
      let result = spawnSync(calibre, ["-e", script, path], {
        encoding: "utf8",
        timeout: 120_000,
      });
      if (!result.stdout.includes("CHECKED"))
        result = spawnSync(calibre, ["-e", script, path], {
          encoding: "utf8",
          timeout: 120_000,
        });
      expect(result.stdout, result.stderr.slice(-1500)).toContain("CHECKED");
      expect(result.stdout).not.toContain("PROBLEM");
    },
    150_000,
  );
});

const ebookConvert = join(
  process.env.CALIBRE_DEBUG
    ? join(process.env.CALIBRE_DEBUG, "..")
    : "/Applications/calibre.app/Contents/MacOS",
  "ebook-convert",
);
it.skipIf(!existsSync(ebookConvert))(
  "imports a book Calibre split for size as the chapters its contents list",
  async () => {
    const zip = new JSZip();
    zip.file("mimetype", "application/epub+zip");
    zip.file(
      "META-INF/container.xml",
      '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
    );
    zip.file(
      "OEBPS/content.opf",
      '<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">long</dc:identifier><dc:title>长夜</dc:title><dc:language>zh</dc:language></metadata><manifest><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="c2.xhtml" media-type="application/xhtml+xml"/></manifest><spine toc="ncx"><itemref idref="c1"/><itemref idref="c2"/></spine></package>',
    );
    zip.file(
      "OEBPS/toc.ncx",
      '<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head><meta name="dtb:uid" content="long"/></head><docTitle><text>长夜</text></docTitle><navMap><navPoint id="a" playOrder="1"><navLabel><text>第一章 长夜</text></navLabel><content src="c1.xhtml"/></navPoint><navPoint id="b" playOrder="2"><navLabel><text>第二章 天亮</text></navLabel><content src="c2.xhtml"/></navPoint></navMap></ncx>',
    );
    const page = (title: string, body: string) =>
      `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>${title}</title></head><body><h1>${title}</h1>${body}</body></html>`;
    zip.file(
      "OEBPS/c1.xhtml",
      page(
        "第一章 长夜",
        Array.from(
          { length: 3000 },
          (_, i) =>
            `<p>海风越过旧码头，带来潮水和湿木头的气味。林遥把那封信折好，放回铁盒里。${i}</p>`,
        ).join(""),
      ),
    );
    zip.file("OEBPS/c2.xhtml", page("第二章 天亮", "<p>天亮了。</p>"));
    const directory = await mkdtemp(join(tmpdir(), "bookloom-split-"));
    await writeFile(
      join(directory, "long.epub"),
      await zip.generateAsync({ type: "uint8array" }),
    );
    const result = spawnSync(
      ebookConvert,
      [join(directory, "long.epub"), join(directory, "split.epub")],
      { encoding: "utf8", timeout: 120_000 },
    );
    expect(result.status).toBe(0);
    const split = new Uint8Array(await readFile(join(directory, "split.epub")));
    expect(
      Object.keys((await JSZip.loadAsync(split)).files).filter((f) =>
        f.includes("_split_"),
      ).length,
    ).toBeGreaterThan(1);
    const { project } = await importNovel("长夜.epub", split);
    expect(project.chapters.map((c) => [c.title, c.blocks.length])).toEqual([
      ["第一章 长夜", 3000],
      ["第二章 天亮", 1],
    ]);
  },
  150_000,
);

describe("legacy page breaks", () => {
  it("adds the CSS 2 page-break property next to each CSS 3 break", async () => {
    const { legacyBreaks } = await import("../src/core/epub-package");
    expect(
      legacyBreaks("h1 { break-before: page; } figure{break-inside:avoid}"),
    ).toBe(
      "h1 { break-before: page; page-break-before: always; } figure{break-inside:avoid; page-break-inside: avoid}",
    );
    expect(legacyBreaks("p { break-after: column; }")).toBe(
      "p { break-after: column; }",
    );
  });
});
