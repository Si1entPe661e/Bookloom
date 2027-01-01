import JSZip from "jszip";

// A small published EPUB with a style of its own, a footnote and two chapters.
export async function publishedEpub() {
  const zip = new JSZip();
  const page = (body: string) =>
    `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>书</title><link rel="stylesheet" href="style.css"/></head><body>${body}</body></html>`;
  const text = (name: string) =>
    Array.from(
      { length: 12 },
      (_, i) =>
        `<p>${name}的第${"一二三四五六七八九十甲乙"[i]}段。${"潮水拍着木桩，船还没有来。".repeat(6)}</p>`,
    ).join("");
  zip.file("mimetype", "application/epub+zip", { compression: "STORE" });
  zip.file(
    "META-INF/container.xml",
    '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="OEBPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
  );
  zip.file(
    "OEBPS/book.opf",
    '<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="i" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="i">own</dc:identifier><dc:title>出版</dc:title><dc:creator>叶岸</dc:creator><dc:language>zh-CN</dc:language></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="css" href="style.css" media-type="text/css"/><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/><item id="b" href="b.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>',
  );
  zip.file(
    "OEBPS/nav.xhtml",
    '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>目录</title></head><body><nav epub:type="toc"><ol><li><a href="a.xhtml">第一章 渡口</a></li><li><a href="b.xhtml">第二章 归船</a></li></ol></nav></body></html>',
  );
  zip.file("OEBPS/style.css", "h1 { color: rgb(160, 32, 32) }");
  zip.file(
    "OEBPS/a.xhtml",
    page(
      `<h1>第一章 渡口</h1><p>旧地名<a epub:type="noteref" href="#n1">1</a>。</p>${text("渡口")}<aside epub:type="footnote" id="n1"><p>今属海州。</p></aside>`,
    ),
  );
  zip.file("OEBPS/b.xhtml", page(`<h1>第二章 归船</h1>${text("归船")}`));
  return zip.generateAsync({ type: "uint8array" });
}
