import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { importBook } from "../../src/book/import";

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
  for (const version of [2, 3] as const) {
    it(`uses EPUB ${version} navigation fragments to split a shared spine document`, async () => {
      const {
        book: { project },
        notices,
      } = await importBook("fixture.epub", await multiChapterEpub(version));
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
      expect(project.chapters.map((c) => c.files)).toEqual([
        ["OEBPS/Text/story.xhtml"],
        ["OEBPS/Text/story.xhtml"],
      ]);
    });
  }

  it("keeps all text in order and reports a missing navigation anchor", async () => {
    const {
      book: { project },
      notices,
    } = await importBook("fixture.epub", await multiChapterEpub(2, true));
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
    const intact = await importBook("fixture.epub", await multiChapterEpub(2));
    expect(intact.notices).toEqual([]);
    expect(notices.length).toBeGreaterThan(0);
  });

  it("does not repeat a title that differs only in spacing, nor take it for a change", async () => {
    const zip = await JSZip.loadAsync(await multiChapterEpub(2));
    const path = "OEBPS/Text/story.xhtml";
    zip.file(
      path,
      (await zip.file(path)!.async("string")).replace(
        "第二章<br/>重逢",
        "第二章重逢",
      ),
    );
    const {
      book: { project },
      notices,
    } = await importBook(
      "fixture.epub",
      await zip.generateAsync({ type: "uint8array" }),
    );
    expect(project.chapters[1].title).toBe("第二章 重逢");
    expect(project.chapters[1].originalTitle).toBeUndefined();
    expect(project.chapters[1].blocks.map((block) => block.text)).toEqual([
      "重逢的正文。",
    ]);
  });
});
const xhtml = (body: string, title = "正文") =>
  `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>${title}</title></head><body>${body}</body></html>`;
const navPoint = (id: string, label: string, src: string, children = "") =>
  `<navPoint id="${id}"><navLabel><text>${label}</text></navLabel><content src="${src}"/>${children}</navPoint>`;
const ncx = (points: string) =>
  `<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head/><docTitle><text>回归测试</text></docTitle><navMap>${points}</navMap></ncx>`;

// An EPUB 2 package under OEBPS/ with the given manifest items, spine and files.
async function epub(
  manifest: string,
  spine: string,
  files: Record<string, string>,
) {
  const zip = new JSZip();
  zip.file("mimetype", "application/epub+zip", { compression: "STORE" });
  zip.file(
    "META-INF/container.xml",
    '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="OEBPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
  );
  zip.file(
    "OEBPS/book.opf",
    `<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="book-id" version="2.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="book-id">own-fixture</dc:identifier><dc:title>回归测试</dc:title><dc:language>zh-CN</dc:language></metadata><manifest>${manifest}<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/></manifest><spine toc="ncx">${spine}</spine></package>`,
  );
  for (const [path, content] of Object.entries(files))
    zip.file(`OEBPS/${path}`, content);
  return zip.generateAsync({ type: "uint8array" });
}
const item = (id: string) =>
  `<item id="${id}" href="Text/${id}.xhtml" media-type="application/xhtml+xml"/>`;

const titles = (chapters: { title: string }[]) =>
  chapters.map((chapter) => chapter.title);
const texts = (blocks: { text: string }[]) => blocks.map((block) => block.text);

describe("EPUB import edge cases", () => {
  it("imports text when the manifest names a navigation file that is missing", async () => {
    const bytes = await epub(
      item("one") + item("two"),
      '<itemref idref="one"/><itemref idref="two"/>',
      {
        "Text/one.xhtml": xhtml("<h1>第一章 初见</h1><p>初见的正文。</p>"),
        "Text/two.xhtml": xhtml("<h1>第二章 重逢</h1><p>重逢的正文。</p>"),
      },
    );
    const {
      book: { project },
      notices,
    } = await Promise.race([
      importBook("missing-toc.epub", bytes),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("导入在 3 秒内没有完成")), 3000),
      ),
    ]);
    expect(titles(project.chapters)).toEqual(["第一章 初见", "第二章 重逢"]);
    expect(project.chapters.map((c) => texts(c.blocks))).toEqual([
      ["初见的正文。"],
      ["重逢的正文。"],
    ]);
    expect(notices.length).toBeGreaterThan(0);
  });

  it("titles a chapter from the chapter entry when its volume entry points to the same place", async () => {
    const bytes = await epub(item("volume"), '<itemref idref="volume"/>', {
      "toc.ncx": ncx(
        navPoint(
          "v1",
          "第一卷 风起",
          "Text/volume.xhtml",
          navPoint("c1", "第一章 初见", "Text/volume.xhtml") +
            navPoint("c2", "第二章 重逢", "Text/volume.xhtml#c2"),
        ),
      ),
      "Text/volume.xhtml": xhtml(
        '<h1>第一卷 风起</h1><h2>第一章 初见</h2><p>初见的正文。</p><h2 id="c2">第二章 重逢</h2><p>重逢的正文。</p>',
      ),
    });
    const {
      book: { project },
      notices,
    } = await importBook("volume.epub", bytes);
    expect(titles(project.chapters)).toEqual(["第一章 初见", "第二章 重逢"]);
    expect(project.chapters.map((chapter) => chapter.volume)).toEqual([
      "第一卷 风起",
      "第一卷 风起",
    ]);
    expect(texts(project.chapters[0].blocks)).toEqual(["初见的正文。"]);
  });

  it("keeps spine documents outside the default reading order and reports them", async () => {
    const bytes = await epub(
      item("one") + item("notes") + item("two"),
      '<itemref idref="one"/><itemref idref="notes" linear="no"/><itemref idref="two"/>',
      {
        "toc.ncx": ncx(
          navPoint("c1", "第一章 初见", "Text/one.xhtml") +
            navPoint("c2", "第二章 重逢", "Text/two.xhtml"),
        ),
        "Text/one.xhtml": xhtml("<p>初见的正文。</p>"),
        "Text/notes.xhtml": xhtml("<h1>注释</h1><p>注释的正文。</p>"),
        "Text/two.xhtml": xhtml("<p>重逢的正文。</p>"),
      },
    );
    const {
      book: { project },
      notices,
    } = await importBook("notes.epub", bytes);
    expect(titles(project.chapters)).toEqual([
      "第一章 初见",
      "第二章 重逢",
      "注释",
    ]);
    expect(texts(project.chapters[2].blocks)).toEqual(["注释的正文。"]);
    expect(notices.length).toBeGreaterThan(0);
  });

  it("accepts navigation links with malformed percent escapes", async () => {
    const bytes = await epub(item("one"), '<itemref idref="one"/>', {
      "toc.ncx": ncx(
        navPoint("c1", "第一章 初见", "Text/one.xhtml") +
          navPoint("c2", "第二章 百分百", "Text/one.xhtml#100%"),
      ),
      "Text/one.xhtml": xhtml(
        '<p>初见的正文。</p><h2 id="100%">第二章 百分百</h2><p>后来的正文。</p>',
      ),
    });
    const {
      book: { project },
      notices,
    } = await importBook("escape.epub", bytes);
    expect(titles(project.chapters)).toEqual(["第一章 初见", "第二章 百分百"]);
  });
});

it("joins split documents in order, keeps chapter paths and excludes scripts", async () => {
  const bytes = await epub(
    item("a") + item("b"),
    '<itemref idref="a"/><itemref idref="b"/>',
    {
      "toc.ncx": ncx(navPoint("a", "水", "Text/a.xhtml")),
      "Text/a.xhtml": xhtml(
        '<p class="volume">一</p><h1>水</h1><p>前<em>段</em><script>bad</script></p>',
      ),
      "Text/b.xhtml": xhtml(
        '<div>后段<p class="volume">卷中提示</p><hr/></div>',
      ),
    },
  );
  const {
    book: { project },
  } = await importBook("split.epub", bytes);
  expect(project.chapters).toHaveLength(1);
  expect(project.chapters[0]).toMatchObject({
    title: "水",
    volume: "一",
    files: ["OEBPS/Text/a.xhtml", "OEBPS/Text/b.xhtml"],
  });
  expect(texts(project.chapters[0].blocks)).toEqual([
    "前段",
    "后段",
    "卷中提示",
    "* * *",
  ]);
});

it("rejects missing spine content even when another file is readable", async () => {
  const bytes = await epub(
    item("a") + item("b"),
    '<itemref idref="a"/><itemref idref="b"/>',
    {
      "toc.ncx": ncx(navPoint("a", "水", "Text/a.xhtml")),
      "Text/a.xhtml": xhtml("<p>甲</p>"),
    },
  );
  await expect(importBook("bad.epub", bytes)).rejects.toThrow();
});

function gif(width: number, height = 100) {
  return new Uint8Array([...Buffer.from("GIF89a"), width, 0, height, 0]);
}
it("keeps a wrapped cover and repeated illustrations, filtering by dimensions and distinct chapter count", async () => {
  const manifest =
    '<item id="art" href="Text/page.svg" media-type="image/svg+xml" properties="cover-image"/>';
  const files: Record<string, string> = {
    "Text/page.svg":
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><image xlink:href="../front.gif"/></svg>',
  };
  const ids = ["a", "b", "c", "d"];
  files["toc.ncx"] = ncx(
    ids.map((id) => navPoint(id, id, "Text/" + id + ".xhtml")).join(""),
  );
  for (const id of ids)
    files["Text/" + id + ".xhtml"] = xhtml(`<h1>${id}</h1>
 ${id === "a" ? '<img src="../scene.gif"/>' : ""}
 <p>一</p>${id !== "d" ? '<svg xmlns="http://www.w3.org/2000/svg"><image href="../same.gif"/></svg>' : ""}
 <p>二</p><img src="../border.gif"/><img src="../tiny.gif"/>`);
  const zip = await JSZip.loadAsync(
    await epub(
      manifest + ids.map(item).join(""),
      ids.map((id) => '<itemref idref="' + id + '"/>').join(""),
      files,
    ),
  );
  zip
    .file("OEBPS/front.gif", gif(120))
    .file("OEBPS/scene.gif", gif(48))
    .file("OEBPS/same.gif", gif(48))
    .file("OEBPS/border.gif", gif(80))
    .file("OEBPS/tiny.gif", gif(90, 47));
  const {
    book: { pictures, project: p },
  } = await importBook(
    "images.epub",
    await zip.generateAsync({ type: "uint8array" }),
  );
  expect(p.source.encoding).toBe("EPUB");
  expect(p.assets.map((a) => a.width).sort((a, b) => a - b)).toEqual([48, 120]);
  expect(p.assets.every((a) => a.origin === "book")).toBe(true);
  expect(pictures[p.coverId!]).toEqual(gif(120));
  expect(p.figures).toHaveLength(4);
  expect(new Set(p.figures.map((f) => f.assetId)).size).toBe(1);
  expect(p.figures[0]).toMatchObject({
    slot: "opening",
    chapterId: p.chapters[0].id,
  });
  expect(p.figures.slice(1).map((f) => f.blockId)).toEqual(
    p.chapters.slice(0, 3).map((c) => c.blocks[0].id),
  );
});

it("uses the declared SVG cover in the spine without duplicating it as an illustration", async () => {
  const manifest =
    '<item id="cover" href="cover.svg" properties="cover-image" media-type="image/svg+xml"/>' +
    item("a");
  const bytes = await epub(
    manifest,
    '<itemref idref="cover"/><itemref idref="a"/>',
    {
      "toc.ncx": ncx(navPoint("a", "一", "Text/a.xhtml")),
      "cover.svg":
        '<svg xmlns="http://www.w3.org/2000/svg"><image href="front.gif"/></svg>',
      "Text/a.xhtml": xhtml("<p>正文</p>"),
    },
  );
  const zip = await JSZip.loadAsync(bytes);
  zip.file("OEBPS/front.gif", gif(100));
  const {
    book: { project },
  } = await importBook(
    "cover.epub",
    await zip.generateAsync({ type: "uint8array" }),
  );
  expect(project.coverId).toBe(project.assets[0].id);
  expect(project.figures).toHaveLength(0);
  expect(project.chapters).toHaveLength(1);
});

it("attaches a picture that is itself a navigation target to the following chapter", async () => {
  const bytes = await epub(item("a"), '<itemref idref="a"/>', {
    "toc.ncx": ncx(
      navPoint("a", "一", "Text/a.xhtml") +
        navPoint("b", "二", "Text/a.xhtml#art"),
    ),
    "Text/a.xhtml": xhtml(
      '<p>甲</p><img id="art" src="../second.gif"/><p>乙</p>',
    ),
  });
  const zip = await JSZip.loadAsync(bytes);
  zip.file("OEBPS/second.gif", gif(80));
  const {
    book: { project },
  } = await importBook(
    "anchor.epub",
    await zip.generateAsync({ type: "uint8array" }),
  );
  expect(project.chapters.map((c) => texts(c.blocks))).toEqual([
    ["甲"],
    ["乙"],
  ]);
  expect(project.figures[0]).toMatchObject({
    slot: "opening",
    chapterId: project.chapters[1].id,
  });
  expect(project.coverId).toBeUndefined();
});
