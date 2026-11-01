import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import JSZip from "jszip";
import { importNovel } from "../src/core/import";
import { generateEpub, previewEpub } from "../src/core/export";
import {
  MAX_FLOW_BYTES,
  legacyBreaks,
  parseBody,
  splitBody,
} from "../src/core/epub-package";
import { addImageAsset, attachIllustration } from "../src/core/media";
import { newId, type Project } from "../src/core/model";
import { novelText } from "./fixtures/novel";
import { png } from "./fixtures/image";
import { readEpub, type Epub } from "./support/epub";
import { refused } from "./support/rules";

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

const resolve = (base: string, href: string) =>
  decodeURIComponent(new URL(href, `https://book.invalid/${base}`).pathname)
    .slice(1)
    .split("#")[0];
const xml = (text: string) =>
  new DOMParser().parseFromString(text, "application/xml");
const blockTexts = (chapters: Project["chapters"]) =>
  chapters.flatMap((c) =>
    c.blocks.map((b) => b.text.replace(/\s+/g, " ").trim()),
  );
// The spine document that holds a paragraph of the project.
const docOf = (epub: Epub, blockId: string) =>
  epub.sequence.find((item) => item.type === "block" && item.id === blockId)
    ?.doc;
async function ncx(epub: Epub) {
  const id = epub.opf.getElementsByTagName("spine")[0].getAttribute("toc")!;
  const path = epub.manifest.find((item) => item.id === id)!.path;
  const doc = xml((await epub.string(path))!);
  return {
    uid: [...doc.getElementsByTagName("meta")]
      .find((m) => m.getAttribute("name") === "dtb:uid")
      ?.getAttribute("content"),
    targets: [...doc.getElementsByTagName("content")].map((c) =>
      resolve(path, c.getAttribute("src")!),
    ),
  };
}
// Image files a spine document shows, as HTML images or SVG images.
function imagesShown(epub: Epub, path: string) {
  const doc = epub.docs.get(path)!;
  return [
    ...[...doc.getElementsByTagName("img")].map((i) => i.getAttribute("src")),
    ...[
      ...doc.getElementsByTagNameNS("http://www.w3.org/2000/svg", "image"),
    ].map(
      (i) =>
        i.getAttributeNS("http://www.w3.org/1999/xlink", "href") ||
        i.getAttribute("href"),
    ),
  ].map((src) => resolve(path, src!));
}

describe("EPUB compatibility (Calibre EPUB output conventions)", () => {
  it("adds the EPUB 2 cover, guide and identifier readers look for, without changing the text", async () => {
    const workspace = await illustrated();
    const { project } = workspace;
    const coverAsset = project.assets.find((a) => a.role === "cover")!;
    expect(project.coverAssetId).toBe(coverAsset.id);
    const bytes = await generateEpub(project, {
      assetBytes: workspace.assetBytes,
    });
    const epub = await readEpub(bytes);
    const first = project.chapters[0].blocks[0].id;

    // EPUB 2 readers find the cover through <meta name="cover">.
    const coverId = [...epub.opf.getElementsByTagName("meta")]
      .find((m) => m.getAttribute("name") === "cover")
      ?.getAttribute("content");
    const coverItem = epub.manifest.find((item) => item.id === coverId)!;
    expect(coverItem.mediaType).toMatch(/^image\//);
    expect(await epub.bytes(coverItem.path)).toEqual(png);
    expect(epub.cover?.path).toBe(coverItem.path);

    // The package's unique identifier is the NCX uid and stays the same on re-export.
    const uniqueId = epub.opf.documentElement.getAttribute("unique-identifier");
    const identifier = [
      ...epub.opf.getElementsByTagNameNS(
        "http://purl.org/dc/elements/1.1/",
        "identifier",
      ),
    ].find((el) => el.getAttribute("id") === uniqueId)?.textContent;
    expect(identifier).toBeTruthy();
    expect(identifier).toContain(project.id);
    expect((await ncx(epub)).uid).toBe(identifier);
    const again = await readEpub(
      await generateEpub(project, { assetBytes: workspace.assetBytes }),
    );
    expect(again.metadata.identifier).toBe(identifier);

    // The guide points at the cover page, the contents and the first text page.
    const guide = Object.fromEntries(
      [...epub.opf.getElementsByTagName("reference")].map((r) => [
        r.getAttribute("type"),
        resolve(epub.opfPath, r.getAttribute("href")!),
      ]),
    );
    const nav = epub.manifest.find((item) => item.properties.includes("nav"))!;
    expect(imagesShown(epub, guide.cover)).toEqual([coverItem.path]);
    expect(guide.toc).toBe(nav.path);
    expect(guide.text).toBe(docOf(epub, first));
    expect(epub.spine[0]).toBe(guide.cover);

    // The SVG cover page scales the whole image to the page without distortion.
    const svg = epub.docs
      .get(guide.cover)!
      .getElementsByTagNameNS("http://www.w3.org/2000/svg", "svg")[0];
    expect(svg.getAttribute("viewBox")).toBe(
      `0 0 ${coverAsset.width} ${coverAsset.height}`,
    );
    expect(svg.getAttribute("preserveAspectRatio")).toMatch(/meet/);

    // EPUB 3 landmarks name the same three places.
    const navDoc = xml((await epub.string(nav.path))!);
    const landmarks = [...navDoc.getElementsByTagName("nav")].find((n) =>
      /\blandmarks\b/.test(
        n.getAttributeNS("http://www.idpf.org/2007/ops", "type") || "",
      ),
    )!;
    expect(
      Object.fromEntries(
        [...landmarks.getElementsByTagName("a")].map((a) => [
          a.getAttributeNS("http://www.idpf.org/2007/ops", "type"),
          resolve(nav.path, a.getAttribute("href")!),
        ]),
      ),
    ).toEqual({
      cover: guide.cover,
      toc: nav.path,
      bodymatter: guide.text,
    });

    // Older renderers lay out HTML5 sections as blocks, and the landmarks
    // list stays hidden even so.
    const sheet = epub.manifest.find((item) => item.mediaType === "text/css")!;
    document.head.innerHTML = `<style>${await epub.string(sheet.path)}</style>`;
    document.body.innerHTML = new XMLSerializer().serializeToString(
      navDoc.getElementsByTagName("body")[0],
    );
    const rules = [
      ...(document.querySelector("style")!.sheet as CSSStyleSheet).cssRules,
    ] as CSSStyleRule[];
    for (const tag of ["section", "article", "figure", "nav"])
      expect(
        rules.some(
          (rule) =>
            rule.selectorText &&
            document.createElement(tag).matches(rule.selectorText) &&
            rule.style.display === "block",
        ),
        tag,
      ).toBe(true);
    const hidden = [...document.querySelectorAll("nav")].find((n) =>
      n.hasAttribute("hidden"),
    )!;
    expect(getComputedStyle(hidden).display).toBe("none");
    document.head.innerHTML = "";

    // Re-importing the export finds the same chapters; the cover page adds none.
    const reopened = await importNovel("灯塔.epub", bytes);
    expect(reopened.project.chapters.map((c) => c.title)).toEqual(
      project.chapters.map((c) => c.title),
    );
    expect(blockTexts(reopened.project.chapters)).toEqual(
      blockTexts(project.chapters),
    );
  });

  it("keeps a chapter's spine id when chapters are added before it", async () => {
    const { project } = await importNovel(
      "灯塔.txt",
      new TextEncoder().encode(novelText),
    );
    const last = project.chapters.at(-1)!.blocks[0].id;
    // The id of the spine entry showing the last chapter, which reading
    // positions saved in the book refer to.
    const spineId = async (p: Project) => {
      const epub = await readEpub(await generateEpub(p));
      const item = epub.manifest.find((i) => i.path === docOf(epub, last))!;
      const ref = [...epub.opf.getElementsByTagName("itemref")].find(
        (r) => r.getAttribute("idref") === item.id,
      )!;
      return {
        id: ref.getAttribute("id"),
        index: epub.spine.indexOf(item.path),
      };
    };
    const before = await spineId(project);
    const after = await spineId({
      ...project,
      chapters: [
        { ...structuredClone(project.chapters[0]), id: newId(), title: "序章" },
        ...project.chapters,
      ],
    });
    expect(before.id).toBeTruthy();
    expect(after.index).toBeGreaterThan(before.index);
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
    const epub = await readEpub(bytes);
    const [long, short] = project.chapters;
    const parts = [
      ...new Set(long.blocks.map((b) => docOf(epub, b.id)).filter(Boolean)),
    ] as string[];
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts)
      expect((await epub.bytes(part))!.byteLength).toBeLessThan(
        MAX_FLOW_BYTES + 2048,
      );
    // Every paragraph appears once, in book order.
    expect(epub.blockIds).toEqual(
      project.chapters.flatMap((c) => c.blocks.map((b) => b.id)),
    );
    // Each chapter has one contents entry, at its first part.
    for (const targets of [
      epub.toc.map((entry) => entry.path),
      (await ncx(epub)).targets,
    ]) {
      expect(targets.filter((t) => parts.includes(t))).toEqual([parts[0]]);
      expect(targets).toContain(docOf(epub, short.blocks[0].id));
    }
    const reopened = await importNovel("长夜.epub", bytes);
    expect(reopened.project.chapters.map((c) => c.title)).toEqual(
      project.chapters.map((c) => c.title),
    );
    expect(blockTexts(reopened.project.chapters)).toEqual(
      blockTexts(project.chapters),
    );
  });

  it("repeats a page's wrapper in each split part", () => {
    const body = `<section class="bl-chapter"><h1>长夜</h1>${Array.from(
      { length: 30 },
      (_, i) => `<p id="b-${i}">${"潮".repeat(100)}</p>`,
    ).join("")}</section>`;
    const wrapper = (html: string) => {
      const root = parseBody(html).documentElement;
      expect(root.children).toHaveLength(1);
      const el = root.children[0];
      return {
        tag: el.localName,
        attributes: [...el.attributes].map((a) => [a.name, a.value]),
      };
    };
    const parts = splitBody(body, 2000);
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) expect(wrapper(part)).toEqual(wrapper(body));
    const ids = parts.flatMap((part) =>
      [...parseBody(part).querySelectorAll("[id]")].map((el) => el.id),
    );
    expect(ids).toEqual(Array.from({ length: 30 }, (_, i) => `b-${i}`));
    expect(parseBody(parts[0]).documentElement.textContent).toMatch(/^长夜/);
    expect(
      parts.slice(1).map((p) => parseBody(p).documentElement.textContent),
    ).not.toContainEqual(expect.stringContaining("长夜"));
  });

  it("previews the book with only ready illustrations instead of stopping", async () => {
    const workspace = await illustrated();
    const { project } = workspace;
    const pending = project.illustrations[0];
    pending.review = "candidate";
    await refused(generateEpub(project, { assetBytes: workspace.assetBytes }));
    const preview = await readEpub(
      await previewEpub(project, workspace.assetBytes),
    );
    expect(preview.figures).toEqual([]);
    expect(await preview.allText()).not.toContain(pending.assetId);
    // Only the cover ships; the pending illustration's image does not.
    expect(
      preview.manifest
        .filter((item) => item.mediaType.startsWith("image/"))
        .map((item) => item.path),
    ).toEqual([preview.cover!.path]);
    expect(preview.blockIds).toEqual(
      project.chapters.flatMap((c) => c.blocks.map((b) => b.id)),
    );
  });

  const calibre =
    process.env.CALIBRE_DEBUG ||
    "/Applications/calibre.app/Contents/MacOS/calibre-debug";
  it.skipIf(!existsSync(calibre))(
    "passes Calibre's Check Book",
    async () => {
      const workspace = await illustrated();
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
    const chapters = [
      {
        title: "第一章 长夜",
        paragraphs: Array.from(
          { length: 3000 },
          (_, i) =>
            `海风越过旧码头，带来潮水和湿木头的气味。林遥把那封信折好，放回铁盒里。${i}`,
        ),
      },
      { title: "第二章 天亮", paragraphs: ["天亮了。"] },
    ];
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
      `<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head><meta name="dtb:uid" content="long"/></head><docTitle><text>长夜</text></docTitle><navMap>${chapters
        .map(
          (c, i) =>
            `<navPoint id="n${i}" playOrder="${i + 1}"><navLabel><text>${c.title}</text></navLabel><content src="c${i + 1}.xhtml"/></navPoint>`,
        )
        .join("")}</navMap></ncx>`,
    );
    chapters.forEach((c, i) =>
      zip.file(
        `OEBPS/c${i + 1}.xhtml`,
        `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>${c.title}</title></head><body><h1>${c.title}</h1>${c.paragraphs.map((p) => `<p>${p}</p>`).join("")}</body></html>`,
      ),
    );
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
    // Calibre really split the long chapter across several spine files.
    expect((await readEpub(split)).spine.length).toBeGreaterThan(
      chapters.length,
    );
    const { project } = await importNovel("长夜.epub", split);
    expect(
      project.chapters.map((c) => [c.title, c.blocks.map((b) => b.text)]),
    ).toEqual(chapters.map((c) => [c.title, c.paragraphs]));
  },
  150_000,
);

describe("legacy page breaks", () => {
  // Declarations per rule, without depending on how they are written out.
  const declarations = (css: string) =>
    [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].map(([, selector, body]) => [
      selector.trim(),
      Object.fromEntries(
        body
          .split(";")
          .map((d) => d.split(":").map((s) => s.trim()))
          .filter(([name]) => name),
      ),
    ]);

  it("adds the CSS 2 page-break property next to each CSS 3 break", () => {
    expect(
      declarations(
        legacyBreaks("h1 { break-before: page; } figure{break-inside:avoid}"),
      ),
    ).toEqual([
      ["h1", { "break-before": "page", "page-break-before": "always" }],
      ["figure", { "break-inside": "avoid", "page-break-inside": "avoid" }],
    ]);
    // Column breaks have no CSS 2 equivalent.
    expect(declarations(legacyBreaks("p { break-after: column; }"))).toEqual([
      ["p", { "break-after": "column" }],
    ]);
  });
});
