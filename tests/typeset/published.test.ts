import JSZip from "jszip";
import { expect, it } from "vitest";
import { importBook } from "../../src/book/import";
import { addPicture } from "../../src/book/pictures";
import { exportPublished } from "../../src/typeset/epub/published";
import { readerEdition } from "../../src/reading/position";
import { png } from "../fixtures/image";

// Large enough to count as a picture rather than an icon.
const large = new Uint8Array(png);
large[19] = large[23] = 200;
const style = "p { color: rgb(1, 2, 3) }";
async function epub(volumes = 1, chaptersEach = 1) {
  const zip = new JSZip();
  zip.file("mimetype", "application/epub+zip", { compression: "STORE" });
  zip.file(
    "META-INF/container.xml",
    '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="OEBPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
  );
  const files: [string, string][] = [];
  for (let v = 1; v <= volumes; v++) {
    files.push([
      `v${v}`,
      `<div><img src="../Images/volume.png"/></div><h1>第${v}卷</h1><p>沧海横流</p>`,
    ]);
    for (let c = 1; c <= chaptersEach; c++)
      files.push([
        `v${v}c${c}`,
        `<img src="../Images/ornament.png"/><h2>第${v}卷第${c}章</h2><p>第${c}天的<b>正文</b>。</p>`,
      ]);
  }
  const page = (body: string) =>
    `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>书</title><link rel="stylesheet" href="../style.css"/></head><body>${body}</body></html>`;
  zip.file(
    "OEBPS/book.opf",
    `<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="i" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="i">own</dc:identifier><dc:title>旧书名</dc:title><dc:creator>旧作者</dc:creator><dc:language>zh-CN</dc:language></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="css" href="style.css" media-type="text/css"/><item id="pv" href="Images/volume.png" media-type="image/png"/><item id="po" href="Images/ornament.png" media-type="image/png"/>${files.map(([id]) => `<item id="${id}" href="Text/${id}.xhtml" media-type="application/xhtml+xml"/>`).join("")}</manifest><spine>${files.map(([id]) => `<itemref idref="${id}"/>`).join("")}</spine></package>`,
  );
  zip.file(
    "OEBPS/nav.xhtml",
    `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>目录</title></head><body><nav epub:type="toc"><ol>${files.map(([id]) => `<li><a href="Text/${id}.xhtml">${id}</a></li>`).join("")}</ol></nav></body></html>`,
  );
  zip.file("OEBPS/style.css", style);
  zip.file("OEBPS/Images/volume.png", large);
  // The same picture with a byte after its end is another file.
  zip.file("OEBPS/Images/ornament.png", new Uint8Array([...large, 0]));
  for (const [id, body] of files)
    zip.file(`OEBPS/Text/${id}.xhtml`, page(body));
  return zip.generateAsync({ type: "uint8array" });
}

it("saves a published book that nobody changed byte for byte", async () => {
  const bytes = await epub();
  const { book } = await importBook("旧书.epub", bytes);
  expect(readerEdition(book.project)).toBe("source");
  expect(await exportPublished(book)).toBe(bytes);
});

it("writes a new title, author and cover into the published book and keeps its pages", async () => {
  const bytes = await epub();
  const { book } = await importBook("旧书.epub", bytes);
  const { book: next, asset } = await addPicture(book, {
    name: "新封面",
    bytes: new Uint8Array([...png, 1, 2]),
    origin: "import",
  });
  next.project.title = "新书名 & 续";
  next.project.author = "新作者";
  next.project.coverId = asset.id;
  expect(readerEdition(next.project)).toBe("source");
  const saved = await exportPublished(next);
  const { book: again } = await importBook("新书.epub", saved);
  expect(again.project).toMatchObject({
    title: "新书名 & 续",
    author: "新作者",
  });
  expect(again.pictures[again.project.coverId!]).toEqual(
    next.pictures[asset.id],
  );
  const [before, after] = await Promise.all(
    [bytes, saved].map((data) => JSZip.loadAsync(data)),
  );
  expect(Object.keys(after.files)[0]).toBe("mimetype");
  for (const path of ["OEBPS/Text/v1c1.xhtml", "OEBPS/style.css"])
    expect(await after.file(path)!.async("string")).toBe(
      await before.file(path)!.async("string"),
    );
});

it("keeps the picture that opens each volume and leaves out the chapter ornament", async () => {
  const { book } = await importBook("多卷.epub", await epub(5, 24));
  const { figures, assets, chapters } = book.project;
  expect(assets).toHaveLength(1);
  expect(figures).toHaveLength(5);
  const titles = figures.map(
    (figure) => chapters.find((c) => c.id === figure.chapterId)!.title,
  );
  expect(titles).toEqual(["v1", "v2", "v3", "v4", "v5"]);
});
