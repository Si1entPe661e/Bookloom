import { describe, it, expect } from "vitest";
import JSZip from "jszip";
import {
  decodeText,
  extractXhtml,
  importNovel,
  parseTxt,
} from "../src/core/import";
import {
  applyCleaning,
  cleaningChanges,
  mergeNext,
  moveChapter,
  splitChapter,
} from "../src/core/edit";
import { openWorkspace, serializeWorkspace } from "../src/core/project";
import {
  generateEpub,
  checkExport,
  validateEpub,
  exportSnapshot,
} from "../src/core/export";
import { chapterHtml } from "../src/core/templates";
import { fileName, validateProject, type Project } from "../src/core/model";
import { refused } from "./support/rules";
import { after, laterClauses, leaks } from "./support/book";
import { readEpub, type Epub } from "./support/epub";

const novel =
  "第一卷 入城\r\n第一章 雨夜\r\n　　他推开门。  \r\n窗外  正下着雨。\r\n***\r\n第二章 来信\r\n第一章的事情，他仍记得。\r\n信中写道：<别来> & 等我。";
// Table of contents entries for chapters; volumes get entries of their own.
const chapterEntries = (epub: Epub, project: Project) => {
  const volumes = new Set(project.chapters.map((chapter) => chapter.volume));
  return epub.toc
    .map((entry) => entry.label)
    .filter((label) => !volumes.has(label));
};
const imported = () => importNovel("雨夜.txt", new TextEncoder().encode(novel));

describe("TXT import and stable source positions", () => {
  it("recognizes volumes/chapters without dropping paragraphs or treating prose as headings", () => {
    const chapters = parseTxt(novel);
    expect(chapters.map((chapter) => chapter.title)).toEqual([
      "第一章 雨夜",
      "第二章 来信",
    ]);
    expect(chapters[0].volume).toBe("第一卷 入城");
    expect(chapters[0].blocks.map((block) => block.text)).toEqual([
      "　　他推开门。  ",
      "窗外  正下着雨。",
      "***",
    ]);
    expect(chapters[0].blocks[2].kind).toBe("scene-break");
    for (const chapter of chapters)
      for (const block of chapter.blocks) {
        expect(novel.slice(block.source.start, block.source.end)).toBe(
          block.sourceText,
        );
      }
    expect(chapters[1].blocks[0].text).toBe("第一章的事情，他仍记得。");
  });
  it("retains every paragraph across a long multi-volume novel", () => {
    const lines: string[] = [];
    for (let chapter = 1; chapter <= 600; chapter++) {
      if ((chapter - 1) % 60 === 0)
        lines.push(`第${Math.ceil(chapter / 60)}卷 远行`);
      lines.push(`第${chapter}章 途中`);
      for (let paragraph = 0; paragraph < 40; paragraph++)
        lines.push(
          `这一段是第${chapter}章的第${paragraph + 1}段。海风掠过灯塔，他们继续沿着堤岸前行。`,
        );
    }
    const chapters = parseTxt(lines.join("\r\n"));
    expect(chapters).toHaveLength(600);
    const blocks = chapters.flatMap((chapter) => chapter.blocks);
    expect(blocks).toHaveLength(24_000);
    expect(new Set(blocks.map((block) => block.id)).size).toBe(24_000);
    expect(chapters.at(-1)!.blocks.at(-1)!.text).toContain("第600章的第40段");
  });
  it("preserves preface text and supports unstructured short fiction", () => {
    expect(parseTxt("序章\n故事。\n\n第一章 初见\n正文。").length).toBe(2);
    expect(parseTxt("没有标题的短篇。\n第二段。")[0].blocks.length).toBe(2);
    expect(parseTxt("导言。\n第1章 初见\n正文。")[0].title).toBe("正文");
  });
  it("retains a trailing volume heading so structure correction cannot silently discard it", () => {
    const chapters = parseTxt("第一章 初见\n正文。\n第二卷 远行");
    expect(chapters.at(-1)?.volume).toBe("第二卷 远行");
  });
  it("decodes UTF-8, UTF-16 BOM and GB18030", () => {
    expect(decodeText(new TextEncoder().encode("小说")).encoding).toBe("utf-8");
    expect(decodeText(new Uint8Array([0xff, 0xfe, 0x2d, 0x4e])).text).toBe(
      "中",
    );
    expect(decodeText(new Uint8Array([0xd6, 0xd0, 0xce, 0xc4])).text).toBe(
      "中文",
    );
  });
  it("rejects empty, unsupported and textless files", async () => {
    await refused(importNovel("a.txt", new Uint8Array()));
    await refused(importNovel("a.pdf", new TextEncoder().encode("text")));
    await refused(importNovel("a.txt", new TextEncoder().encode("  \n ")));
  });
});

describe("chapter correction and reversible cleaning", () => {
  it("retains source text, IDs and source positions after cleaning", async () => {
    const { project } = await imported();
    const cleaned = applyCleaning(project);
    // The preview lists exactly the paragraphs cleaning changes, with their result.
    const changed = cleaned.chapters.flatMap((chapter, ci) =>
      chapter.blocks
        .filter(
          (block, bi) => block.text !== project.chapters[ci].blocks[bi].text,
        )
        .map((block) => [block.id, block.text]),
    );
    expect(changed.length).toBeGreaterThan(0);
    expect(
      cleaningChanges(project).map((change) => [change.blockId, change.after]),
    ).toEqual(changed);
    expect(cleaned.chapters[0].blocks[0].text).toBe("他推开门。");
    expect(cleaned.chapters[0].blocks[0].sourceText).toBe("　　他推开门。  ");
    expect(cleaned.chapters[0].blocks[0].id).toBe(
      project.chapters[0].blocks[0].id,
    );
    expect(project.chapters[0].blocks[0].text).toBe("　　他推开门。  ");
  });
  it("splits and reorders without changing paragraph identity, and retains merged chapter title", async () => {
    const { project } = await imported();
    const originalIds = project.chapters.flatMap((chapter) =>
      chapter.blocks.map((block) => block.id),
    );
    const split = splitChapter(
      project,
      project.chapters[0].id,
      project.chapters[0].blocks[1].id,
      "雨声",
    );
    expect(split.chapters).toHaveLength(3);
    expect(
      split.chapters.flatMap((chapter) =>
        chapter.blocks.map((block) => block.id),
      ),
    ).toEqual(originalIds);
    const moved = moveChapter(split, split.chapters[1].id, 1);
    expect(moved.chapters[2].title).toBe("雨声");
    const merged = mergeNext(split, split.chapters[0].id);
    expect(merged.chapters[0].blocks[1].text).toBe("雨声");
    expect(merged.chapters[0].blocks[1].kind).toBe("heading");
  });
  it("does not split at an invalid or first paragraph, or without a title", async () => {
    const { project } = await imported();
    const before = structuredClone(project);
    const [first, second] = project.chapters[0].blocks;
    await refused(() =>
      splitChapter(project, project.chapters[0].id, first.id, "新章"),
    );
    await refused(() =>
      splitChapter(project, project.chapters[0].id, "missing", "新章"),
    );
    await refused(() =>
      splitChapter(project, project.chapters[0].id, second.id, " "),
    );
    await refused(() => mergeNext(project, project.chapters.at(-1)!.id));
    expect(project).toEqual(before);
  });
});

describe("portable project persistence", () => {
  it("keeps export content snapshots immutable and persistent after further edits", async () => {
    const workspace = await imported();
    const snapshot = await exportSnapshot(workspace.project, "book.epub");
    workspace.project.exports.push(snapshot);
    workspace.project.chapters[0].blocks[0].text = "后来修改的正文";
    const reopened = await openWorkspace(await serializeWorkspace(workspace));
    expect(reopened.project.exports[0].contentSnapshot[0].blocks[0].text).toBe(
      "　　他推开门。  ",
    );
  });
  it("produces portable file names including Windows reserved names", () => {
    expect(fileName("书名/测试:*")).toBe("书名_测试__");
    expect(fileName("CON")).toBe("_CON");
    expect(fileName("LPT1")).toBe("_LPT1");
    expect(fileName(" ")).toBe("未命名书籍");
  });
  it("round-trips source bytes, edits, IDs and metadata", async () => {
    const workspace = await imported();
    workspace.project = applyCleaning(workspace.project);
    const reopened = await openWorkspace(await serializeWorkspace(workspace));
    expect(reopened.project).toEqual(workspace.project);
    expect(reopened.sourceBytes).toEqual(workspace.sourceBytes);
  });
  it("rejects corrupted sources, duplicate IDs and unsupported schema versions", async () => {
    const workspace = await imported();
    const zip = await JSZip.loadAsync(await serializeWorkspace(workspace));
    zip.file("source/original", "tampered");
    await refused(
      openWorkspace(await zip.generateAsync({ type: "uint8array" })),
    );
    const duplicate = structuredClone(workspace.project);
    duplicate.chapters[1].id = duplicate.chapters[0].id;
    await refused(() => validateProject(duplicate));
    const duplicateBlock = structuredClone(workspace.project);
    duplicateBlock.chapters[1].blocks[0].id =
      duplicateBlock.chapters[0].blocks[0].id;
    await refused(() => validateProject(duplicateBlock));
    await refused(() =>
      validateProject({ ...workspace.project, schemaVersion: 99 }),
    );
  });
});

describe("EPUB generation, input isolation and scope", () => {
  it("imports EPUB 2 text and metadata while keeping embedded scripts out of the book", async () => {
    const zip = new JSZip();
    zip.file("mimetype", "application/epub+zip", { compression: "STORE" });
    zip.file(
      "META-INF/container.xml",
      '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
    );
    zip.file(
      "book.opf",
      '<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="book-id" version="2.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="book-id">sample</dc:identifier><dc:title>A real title</dc:title><dc:creator>A source author</dc:creator><dc:language>en</dc:language></metadata><manifest><item id="chapter" href="chapter.xhtml" media-type="application/xhtml+xml"/><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/></manifest><spine toc="ncx"><itemref idref="chapter"/></spine></package>',
    );
    zip.file(
      "toc.ncx",
      '<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head/><docTitle><text>A real title</text></docTitle><navMap><navPoint id="chapter" playOrder="1"><navLabel><text>First chapter</text></navLabel><content src="chapter.xhtml"/></navPoint></navMap></ncx>',
    );
    zip.file(
      "chapter.xhtml",
      '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>First chapter</title></head><body><h1>First chapter</h1><p>Keep this <em>inline</em> text.</p><script>doNotExecute()</script></body></html>',
    );
    const workspace = await importNovel(
      "sample.epub",
      await zip.generateAsync({ type: "uint8array" }),
    );
    expect(workspace.project.title).toBe("A real title");
    expect(workspace.project.author).toBe("A source author");
    expect(workspace.project.language).toBe("en");
    expect(
      workspace.project.chapters[0].blocks.map((block) => block.text),
    ).toEqual(["Keep this inline text."]);
    expect(workspace.project.chapters[0].title).toBe("First chapter");
  });
  it("round-trips generated EPUB chapters without importing the navigation as fiction", async () => {
    const { project } = await imported();
    project.language = "en";
    const bytes = await generateEpub(project);
    expect(new TextDecoder().decode(bytes.slice(30, 38))).toBe("mimetype");
    expect(
      new DataView(bytes.buffer, bytes.byteOffset).getUint16(8, true),
    ).toBe(0);
    const reopened = await importNovel("test.epub", bytes);
    expect(reopened.project.language).toBe("en");
    expect(reopened.project.chapters.map((chapter) => chapter.title)).toEqual(
      project.chapters.map((chapter) => chapter.title),
    );
    expect(
      reopened.project.chapters.flatMap((chapter) =>
        chapter.blocks.map((block) => block.text),
      ),
    ).toEqual(
      project.chapters.flatMap((chapter) =>
        chapter.blocks.map((block) => block.text.replace(/\s+/g, " ").trim()),
      ),
    );
  });
  it("escapes text and exports actual text with a complete navigation and manifest", async () => {
    const { project } = await imported();
    project.author = "一位作者";
    const bytes = await generateEpub(project);
    await expect(validateEpub(bytes, 2)).resolves.toBeUndefined();
    // Every paragraph parses back to its own text, markup characters included.
    const epub = await readEpub(bytes);
    const blocks = project.chapters.flatMap((chapter) => chapter.blocks);
    expect(epub.blockIds).toEqual(blocks.map((block) => block.id));
    expect(
      epub.sequence.map((item) => (item.type === "block" ? item.text : "")),
    ).toEqual(blocks.map((block) => block.text));
    expect(chapterEntries(epub, project)).toEqual(
      project.chapters.map((chapter) => chapter.title),
    );
    const html = new DOMParser().parseFromString(
      `<div xmlns="http://www.w3.org/1999/xhtml">${chapterHtml(project.chapters[1])}</div>`,
      "application/xhtml+xml",
    );
    expect(html.getElementsByTagName("parsererror")).toHaveLength(0);
    expect(html.documentElement.textContent).toContain(
      project.chapters[1].blocks.at(-1)!.text,
    );
  });
  it("exports only the selected chapter and excludes future source content, notes and rights claims", async () => {
    const { project } = await imported();
    const bytes = await generateEpub(project, {
      chapterIds: [project.chapters[0].id],
    });
    const epub = await readEpub(bytes);
    expect(epub.blockIds).toEqual(
      project.chapters[0].blocks.map((block) => block.id),
    );
    expect(chapterEntries(epub, project)).toEqual([project.chapters[0].title]);
    const text = await epub.allText();
    expect(leaks(text, laterClauses(project, after(project, 0)))).toEqual([]);
    expect(text).not.toContain(project.chapters[1].title);
    expect(text).not.toContain("All rights reserved");
    expect(text).not.toContain("Copyright");
    expect(epub.zip.file("source/original")).toBeNull();
    expect(epub.zip.file("project.json")).toBeNull();
  });
  it("omits empty optional metadata rejected by EPUBCheck instead of inventing publisher or author", async () => {
    const { project } = await imported();
    const { opf } = await readEpub(await generateEpub(project));
    expect(
      Array.from(opf.querySelector("metadata")!.children).every((item) =>
        item.textContent?.trim(),
      ),
    ).toBe(true);
    expect(
      opf.getElementsByTagNameNS("http://purl.org/dc/elements/1.1/", "creator"),
    ).toHaveLength(0);
  });
  it("names the author the way EPUB 3 does, without the EPUB 2 attributes EPUBCheck rejects", async () => {
    const { project } = await imported();
    const { opf } = await readEpub(
      await generateEpub({ ...project, author: "林遥" }),
    );
    const metadata = [...opf.querySelector("metadata")!.children];
    const creator = metadata.find((item) => item.localName === "creator")!;
    expect(creator.textContent).toBe("林遥");
    expect(
      metadata
        .filter(
          (item) =>
            item.getAttribute("refines") === `#${creator.id}` &&
            item.getAttribute("property") === "role",
        )
        .map((item) => item.textContent),
    ).toEqual(["aut"]);
    expect(
      metadata
        .flatMap((item) => [...item.attributes])
        .filter(
          (attribute) =>
            attribute.namespaceURI === "http://www.idpf.org/2007/opf",
        )
        .map((attribute) => attribute.name),
    ).toEqual([]);
  });
  it("blocks blank titles, invalid XML characters and empty scopes", async () => {
    const { project } = await imported();
    expect(
      checkExport({ ...project, title: "" }).some(
        (issue) => issue.level === "error",
      ),
    ).toBe(true);
    expect(
      checkExport(project, { chapterIds: [] }).some(
        (issue) => issue.level === "error",
      ),
    ).toBe(true);
    project.chapters[0].blocks[0].text = "乱码\u0000";
    expect(checkExport(project).some((issue) => issue.level === "error")).toBe(
      true,
    );
    await refused(generateEpub(project));
    await refused(generateEpub({ ...(await imported()).project, title: "" }));
  });
  it("extracts nested XHTML and ignores executable content without losing inline text", () => {
    const xml = new DOMParser().parseFromString(
      '<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>初见</h1><div><p>他<em>停住</em>了。</p><p>你好。<br/>再见。</p></div><script>坏指令</script><img src="remote"/></body></html>',
      "application/xhtml+xml",
    );
    const extracted = extractXhtml(xml, "chapter.xhtml");
    expect(extracted.title).toBe("初见");
    expect(extracted.blocks.map((block) => block.text)).toEqual([
      "他停住了。",
      "你好。",
      "再见。",
    ]);
    expect(extracted.media).toBe(1);
  });
});
