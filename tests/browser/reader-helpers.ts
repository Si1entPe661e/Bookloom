import { expect, type FrameLocator, type Page } from "@playwright/test";
import JSZip from "jszip";
import { png } from "../fixtures/image";

export async function importBook(
  page: Page,
  name: string,
  data: string | Uint8Array,
  first = true,
) {
  if (first) {
    await page.goto("/");
    await expect(
      page.getByRole("button", { name: "导入小说", exact: true }).first(),
    ).toBeEnabled();
  }
  await page.getByLabel("选择小说文件", { exact: true }).setInputFiles({
    name,
    mimeType: name.endsWith(".epub") ? "application/epub+zip" : "text/plain",
    buffer: Buffer.from(data),
  });
  await bookShown(page);
}

// The reader is mounted and foliate-js has drawn the first page.
export async function bookShown(page: Page, timeout = 30_000) {
  await expect(page.locator(".reader-root")).toBeVisible({ timeout });
  await expect(page.locator("foliate-view iframe").first()).toBeAttached({
    timeout,
  });
  await expect(page.locator(".reader-opening")).toHaveCount(0, { timeout });
}

export const runningHead = (page: Page) =>
  page.locator(".reader-running-head > span");

// The book page that currently contains the given text.
export async function frameWith(
  page: Page,
  text: string,
  frames = page.locator("foliate-view iframe"),
) {
  let found = -1;
  await expect
    .poll(
      async () => {
        const count = await frames.count();
        for (let i = 0; i < count; i++) {
          const body =
            (await frames
              .nth(i)
              .contentFrame()
              .locator("body")
              .textContent()
              .catch(() => "")) || "";
          if (body.includes(text)) return (found = i);
        }
        return -1;
      },
      { timeout: 15_000 },
    )
    .toBeGreaterThanOrEqual(0);
  return frames.nth(found).contentFrame();
}

// The book pages in the 创作 and editor previews.
export const previewFrames = (page: Page) =>
  page.locator(".book-preview foliate-view iframe");

// The preview page that shows this text, once the preview has opened it.
export const previewPage = (page: Page, text: string) =>
  frameWith(page, text, previewFrames(page));

// The text of matching elements in the preview's loaded pages; a replaced
// view counts until it is removed.
export async function previewTexts(page: Page, selector: string) {
  const texts: string[] = [];
  for (const frame of await previewFrames(page).all())
    texts.push(
      ...(await frame
        .contentFrame()
        .locator(selector)
        .allTextContents()
        .catch(() => [])),
    );
  return texts;
}
export const previewCount = async (page: Page, selector: string) =>
  (await previewTexts(page, selector)).length;

// Selects text inside a book page the way a pointer drag ends.
export async function selectText(frame: FrameLocator, text: string) {
  await frame.locator("body").evaluate((body, text) => {
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const index = node.nodeValue!.indexOf(text);
      if (index < 0) continue;
      const range = document.createRange();
      range.setStart(node, index);
      range.setEnd(node, index + text.length);
      const selection = getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      return;
    }
    throw new Error(`Text not found: ${text}`);
  }, text);
}

export async function readingState(page: Page) {
  return page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) =>
      k.startsWith("bookloom-reading:"),
    );
    return key ? JSON.parse(localStorage.getItem(key)!) : undefined;
  });
}

// A small published EPUB with its own stylesheet, an illustration, a cover,
// a footnote and EPUB 3 navigation.
export async function styledEpub() {
  const zip = new JSZip();
  zip.file("mimetype", "application/epub+zip", { compression: "STORE" });
  zip.file(
    "META-INF/container.xml",
    '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
  );
  zip.file(
    "OEBPS/content.opf",
    `<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">styled-fixture</dc:identifier><dc:title>海港纪事</dc:title><dc:creator>沈青</dc:creator><dc:language>zh-CN</dc:language><meta property="dcterms:modified">2026-01-01T00:00:00Z</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="css" href="Styles/book.css" media-type="text/css"/><item id="cover" href="Images/cover.png" media-type="image/png" properties="cover-image"/><item id="map" href="Images/map.png" media-type="image/png"/><item id="c1" href="Text/c1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="Text/c2.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>`,
  );
  zip.file(
    "OEBPS/nav.xhtml",
    '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>目录</title></head><body><nav epub:type="toc"><ol><li><a href="Text/c1.xhtml">第一卷 港口</a><ol><li><a href="Text/c1.xhtml">第一章 灯火</a></li><li><a href="Text/c2.xhtml">第二章 地图</a></li></ol></li></ol></nav></body></html>',
  );
  zip.file(
    "OEBPS/Styles/book.css",
    "h1.title { color: rgb(160, 32, 32); text-align: center; } p.lead { color: rgb(20, 80, 140); } img.map { width: 80%; }",
  );
  zip.file("OEBPS/Images/cover.png", png);
  zip.file("OEBPS/Images/map.png", png);
  const page = (title: string, body: string) =>
    `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="zh-CN"><head><title>${title}</title><link rel="stylesheet" type="text/css" href="../Styles/book.css"/></head><body>${body}</body></html>`;
  zip.file(
    "OEBPS/Text/c1.xhtml",
    page(
      "第一章 灯火",
      `<h1 class="title">第一章 灯火</h1><p class="lead">港口的灯一盏盏亮起来<a epub:type="noteref" href="#n1">1</a>。</p>${"<p>海风越过旧码头，带来潮水和湿木头的气味。</p>".repeat(30)}<aside epub:type="footnote" id="n1"><p>旧港在城东，民国时扩建。</p></aside>`,
    ),
  );
  zip.file(
    "OEBPS/Text/c2.xhtml",
    page(
      "第二章 地图",
      '<h1 class="title">第二章 地图</h1><p>她在桌上摊开那张旧地图。</p><p><img class="map" src="../Images/map.png" alt="旧港地图"/></p><p>地图边缘写着一行小字。</p>',
    ),
  );
  return zip.generateAsync({ type: "uint8array" });
}
