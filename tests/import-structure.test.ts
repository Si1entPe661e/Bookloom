import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { importNovel, parseTxt } from "../src/core/import";

async function multiChapterEpub(version: 2 | 3, missingAnchor = false) {
  const zip = new JSZip();
  zip.file("mimetype", "application/epub+zip", { compression: "STORE" });
  zip.file(
    "META-INF/container.xml",
    '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="OEBPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
  );
  const navigation =
    version === 2
      ? '<item id="nav" href="Navigation/toc.ncx" media-type="application/x-dtbncx+xml"/>'
      : '<item id="nav" href="Navigation/nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>';
  zip.file(
    "OEBPS/book.opf",
    `<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="book-id" version="${version}.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="book-id">own-fixture</dc:identifier><dc:title>多章目录测试</dc:title><dc:language>zh-CN</dc:language></metadata><manifest><item id="text" href="Text/story.xhtml" media-type="application/xhtml+xml"/>${navigation}</manifest><spine${version === 2 ? ' toc="nav"' : ""}><itemref idref="text"/></spine></package>`,
  );
  const fragment = missingAnchor ? "missing" : "%E7%AC%AC%E4%BA%8C%E7%AB%A0";
  zip.file(
    "OEBPS/Navigation/toc.ncx",
    `<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head/><docTitle><text>多章目录测试</text></docTitle><navMap><navPoint id="first"><navLabel><text>第一章 初见</text></navLabel><content src="../Text/story.xhtml"/></navPoint><navPoint id="second"><navLabel><text>第二章 重逢</text></navLabel><content src="../Text/story.xhtml#${fragment}"/></navPoint></navMap></ncx>`,
  );
  zip.file(
    "OEBPS/Navigation/nav.xhtml",
    `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>目录</title></head><body><nav epub:type="toc"><ol><li><a href="../Text/story.xhtml">第一章 初见</a><ol><li><a href="../Text/story.xhtml#${fragment}">第二章 重逢</a></li></ol></li></ol></nav></body></html>`,
  );
  zip.file(
    "OEBPS/Text/story.xhtml",
    '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>小说正文</title></head><body><h2 title="第一章 初见"/><p>初见的正文。</p><h4>章内小节</h4><p>小节的正文。</p><div id="第二章"><h2>第二章<br/>重逢</h2><p>重逢的正文。</p></div></body></html>',
  );
  return zip.generateAsync({ type: "uint8array" });
}

describe("structure patterns from real novels", () => {
  it("recognizes 正文-prefixed headings, punctuation in titles and preserves the source title", () => {
    const text =
      "书籍简介。\r\n正文 第一章 初见\r\n　　正文。\r\n正文 第二章 重逢！\r\n第一回合的接触，武器便是被击落。\r\n第三章 尾声？\r\n结尾。";
    const chapters = parseTxt(text);
    expect(chapters.map((chapter) => chapter.title)).toEqual([
      "正文",
      "第一章 初见",
      "第二章 重逢！",
      "第三章 尾声？",
    ]);
    expect(chapters[1].originalTitle).toBe("正文 第一章 初见");
    expect(chapters[2].blocks[0].text).toBe("第一回合的接触，武器便是被击落。");
    for (const chapter of chapters)
      for (const block of chapter.blocks)
        expect(text.slice(block.source.start, block.source.end)).toBe(
          block.sourceText,
        );
  });

  for (const version of [2, 3] as const) {
    it(`uses EPUB ${version} navigation fragments to split a shared spine document`, async () => {
      const { project } = await importNovel(
        "fixture.epub",
        await multiChapterEpub(version),
      );
      expect(project.chapters.map((chapter) => chapter.title)).toEqual([
        "第一章 初见",
        "第二章 重逢",
      ]);
      expect(
        project.chapters.map((chapter) =>
          chapter.blocks.map((block) => block.text),
        ),
      ).toEqual([
        ["初见的正文。", "章内小节", "小节的正文。"],
        ["重逢的正文。"],
      ]);
      const blocks = project.chapters.flatMap((chapter) => chapter.blocks);
      expect(
        blocks.every((block) => block.source.path === "Text/story.xhtml"),
      ).toBe(true);
      expect(blocks.map((block) => block.source.start)).toEqual(
        [...blocks.map((block) => block.source.start)].sort((a, b) => a - b),
      );
    });
  }

  it("keeps all text in order and reports a missing navigation anchor", async () => {
    const { project } = await importNovel(
      "fixture.epub",
      await multiChapterEpub(2, true),
    );
    expect(project.chapters).toHaveLength(1);
    expect(project.chapters[0].title).toBe("第一章 初见");
    expect(project.chapters[0].blocks.map((block) => block.text)).toContain(
      "重逢的正文。",
    );
    // Every paragraph is still there, in source order.
    expect(project.chapters[0].blocks.map((block) => block.text)).toEqual([
      "初见的正文。",
      "章内小节",
      "小节的正文。",
      "第二章 重逢",
      "重逢的正文。",
    ]);
    // The unresolved entry is reported; the intact book reports nothing.
    const intact = await importNovel("fixture.epub", await multiChapterEpub(2));
    expect(intact.project.importWarnings).toEqual([]);
    expect(project.importWarnings.length).toBeGreaterThan(0);
  });

  it("keeps the original heading but avoids repeating a title that differs only in spacing", async () => {
    const zip = await JSZip.loadAsync(await multiChapterEpub(2));
    const path = "OEBPS/Text/story.xhtml";
    zip.file(
      path,
      (await zip.file(path)!.async("string")).replace(
        "第二章<br/>重逢",
        "第二章重逢",
      ),
    );
    const { project } = await importNovel(
      "fixture.epub",
      await zip.generateAsync({ type: "uint8array" }),
    );
    expect(project.chapters[1].title).toBe("第二章 重逢");
    expect(project.chapters[1].originalTitle).toBe("第二章重逢");
    expect(project.chapters[1].blocks.map((block) => block.text)).toEqual([
      "重逢的正文。",
    ]);
  });
});
