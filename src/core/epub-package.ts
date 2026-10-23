import JSZip from "jszip";
import { escapeXml } from "./templates";
import type { NavNode } from "./layout";

// Writes an EPUB 3 package that keeps the EPUB 2 structures older readers rely
// on, following Calibre's EPUB output: an NCX, a guide, a cover meta element,
// an SVG cover page and HTML files split below the size Adobe RMSDK handles.

export interface EpubDocument {
  // Stable manifest id. The spine itemref carries a derived id, so reading
  // positions survive chapters being added or removed before this one.
  id: string;
  href: string;
  title: string;
  body: string;
  beforeToc?: boolean;
}
export interface EpubImage {
  id: string;
  href: string;
  mime: string;
  bytes: Uint8Array;
}
export interface EpubPackage {
  identifier: string;
  title: string;
  author: string;
  language: string;
  date: string;
  modified: string;
  css: string;
  documents: EpubDocument[];
  images: EpubImage[];
  toc: NavNode[];
  cover?: { image: EpubImage; width: number; height: number };
}

// Calibre's default flow size; Adobe Digital Editions fails on larger files.
export const MAX_FLOW_BYTES = 260 * 1024;
export const COVER_HREF = "cover.xhtml";
export const NAV_HREF = "toc.xhtml";
const NCX_HREF = "toc.ncx";
const CSS_HREF = "style.css";
const TOC_TITLE = "目录";

// Older renderers do not know HTML5 sectioning elements and lay them out inline.
export const COMPAT_CSS = `section, article, aside, nav, header, footer, figure, figcaption, main { display: block; }
[hidden] { display: none; }`;

// Adobe RMSDK and older WebKit readers only know the CSS 2 page-break names.
export function legacyBreaks(css: string) {
  return css.replace(
    /(^|[;{\s])break-(before|after|inside)\s*:\s*(page|always|avoid|avoid-page|left|right)\b([^;}]*)/g,
    (match, lead, side, value, rest) =>
      `${match}; page-break-${side}: ${value === "page" ? "always" : value === "avoid-page" ? "avoid" : value}${rest}`,
  );
}

export const itemrefId = (id: string) => `ir-${id}`;

export function xhtmlDocument({
  title,
  language,
  body,
  head = `<link rel="stylesheet" type="text/css" href="${CSS_HREF}" />`,
}: {
  title: string;
  language: string;
  body: string;
  head?: string;
}) {
  const lang = escapeXml(language);
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${lang}" lang="${lang}">
<head>
<meta charset="UTF-8" />
<title>${escapeXml(title)}</title>
${head}
</head>
<body>
${body}
</body>
</html>`;
}

function coverDocument(book: EpubPackage) {
  const { image, width, height } = book.cover!;
  return xhtmlDocument({
    title: "封面",
    language: book.language,
    head: `<meta name="calibre:cover" content="true" />
<style type="text/css">
@page { padding: 0; margin: 0; }
body { text-align: center; padding: 0; margin: 0; }
div { padding: 0; margin: 0; }
</style>`,
    body: `<div>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" version="1.1" width="100%" height="100%" viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid meet">
<image width="${width}" height="${height}" xlink:href="${escapeXml(image.href)}" />
</svg>
</div>`,
  });
}

function navList(nodes: NavNode[]): string {
  return `<ol>${nodes
    .map(
      (node) =>
        `<li><a href="${escapeXml(node.href || "")}">${escapeXml(node.title)}</a>${node.children.length ? navList(node.children) : ""}</li>`,
    )
    .join("")}</ol>`;
}

function navDocument(book: EpubPackage, start?: string) {
  const landmarks = [
    book.cover && { type: "cover", href: COVER_HREF, title: "封面" },
    { type: "toc", href: NAV_HREF, title: TOC_TITLE },
    start && { type: "bodymatter", href: start, title: "正文" },
  ].filter((item): item is { type: string; href: string; title: string } =>
    Boolean(item),
  );
  return xhtmlDocument({
    title: book.title,
    language: book.language,
    body: `<nav epub:type="toc" id="toc"><h1>${TOC_TITLE}</h1>${navList(book.toc)}</nav>
<nav epub:type="landmarks" id="landmarks" hidden="hidden"><ol>${landmarks
      .map(
        (item) =>
          `<li><a epub:type="${item.type}" href="${escapeXml(item.href)}">${item.title}</a></li>`,
      )
      .join("")}</ol></nav>`,
  });
}

function ncxDocument(book: EpubPackage) {
  // Entries for the same file share a play order, as the NCX format requires.
  const orders = new Map<string, number>();
  let id = 0,
    depth = 1;
  const point = (node: NavNode, level: number): string => {
    depth = Math.max(depth, level);
    const href = node.href || "";
    if (!orders.has(href)) orders.set(href, orders.size + 1);
    return `<navPoint id="bl-nav-${++id}" playOrder="${orders.get(href)}"><navLabel><text>${escapeXml(node.title)}</text></navLabel><content src="${escapeXml(href)}"/>${node.children.map((child) => point(child, level + 1)).join("")}</navPoint>`;
  };
  const before = new Set(
    book.documents.filter((d) => d.beforeToc).map((d) => d.href),
  );
  const leading = book.toc.filter((node) => before.has(node.href || ""));
  const points = [
    ...leading.map((node) => point(node, 1)),
    point({ title: TOC_TITLE, href: NAV_HREF, children: [] }, 1),
    ...book.toc
      .filter((node) => !leading.includes(node))
      .map((node) => point(node, 1)),
  ].join("");
  return `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1" xml:lang="${escapeXml(book.language)}">
<head>
<meta name="dtb:uid" content="${escapeXml(book.identifier)}"/>
<meta name="dtb:depth" content="${depth}"/>
<meta name="dtb:totalPageCount" content="0"/>
<meta name="dtb:maxPageNumber" content="0"/>
</head>
<docTitle><text>${escapeXml(book.title)}</text></docTitle>
<navMap>${points}</navMap>
</ncx>`;
}

function packageDocument(book: EpubPackage, start?: string) {
  const item = (id: string, href: string, type: string, properties = "") =>
    `<item id="${escapeXml(id)}" href="${escapeXml(href)}" media-type="${type}"${properties ? ` properties="${properties}"` : ""}/>`;
  const leading = book.documents.filter((d) => d.beforeToc);
  const rest = book.documents.filter((d) => !d.beforeToc);
  const itemref = (id: string) =>
    `<itemref idref="${escapeXml(id)}" id="${escapeXml(itemrefId(id))}"/>`;
  const author = book.author.trim();
  return `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="BookId" xml:lang="${escapeXml(book.language)}" prefix="ibooks: http://vocabulary.itunes.apple.com/rdf/ibooks/vocabulary-extensions-1.0/">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf">
<dc:identifier id="BookId">${escapeXml(book.identifier)}</dc:identifier>
<dc:title id="title">${escapeXml(book.title)}</dc:title>
${author ? `<dc:creator id="creator" opf:role="aut">${escapeXml(author)}</dc:creator>\n<meta refines="#creator" property="role" scheme="marc:relators">aut</meta>\n` : ""}<dc:language>${escapeXml(book.language)}</dc:language>
<dc:date>${escapeXml(book.date)}</dc:date>
<meta property="dcterms:modified">${escapeXml(book.modified)}</meta>
<meta property="ibooks:specified-fonts">true</meta>
${book.cover ? `<meta name="cover" content="${escapeXml(book.cover.image.id)}"/>\n` : ""}</metadata>
<manifest>
${[
  item("ncx", NCX_HREF, "application/x-dtbncx+xml"),
  item("nav", NAV_HREF, "application/xhtml+xml", "nav"),
  item("css", CSS_HREF, "text/css"),
  book.cover && item("cover", COVER_HREF, "application/xhtml+xml", "svg"),
  ...book.images.map((image) =>
    item(
      image.id,
      image.href,
      image.mime,
      image.id === book.cover?.image.id ? "cover-image" : "",
    ),
  ),
  ...book.documents.map((d) => item(d.id, d.href, "application/xhtml+xml")),
]
  .filter(Boolean)
  .join("\n")}
</manifest>
<spine toc="ncx">
${[
  book.cover && itemref("cover"),
  ...leading.map((d) => itemref(d.id)),
  itemref("nav"),
  ...rest.map((d) => itemref(d.id)),
]
  .filter(Boolean)
  .join("\n")}
</spine>
<guide>
${[
  book.cover && `<reference type="cover" title="封面" href="${COVER_HREF}"/>`,
  `<reference type="toc" title="${TOC_TITLE}" href="${NAV_HREF}"/>`,
  start && `<reference type="text" title="正文" href="${escapeXml(start)}"/>`,
]
  .filter(Boolean)
  .join("\n")}
</guide>
</package>`;
}

// The reader's copy is stored uncompressed: it is opened at once and never saved.
export async function packageEpub(
  book: EpubPackage,
  compression: "DEFLATE" | "STORE" = "DEFLATE",
): Promise<Uint8Array> {
  const start = book.documents.find((d) => !d.beforeToc)?.href;
  const zip = new JSZip();
  // The mimetype entry comes first and uncompressed, as OCF requires.
  zip.file("mimetype", "application/epub+zip", { compression: "STORE" });
  zip.file(
    "META-INF/container.xml",
    `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
  );
  zip.file("OEBPS/content.opf", packageDocument(book, start));
  zip.file(`OEBPS/${NAV_HREF}`, navDocument(book, start));
  zip.file(`OEBPS/${NCX_HREF}`, ncxDocument(book));
  zip.file(`OEBPS/${CSS_HREF}`, `${COMPAT_CSS}\n${legacyBreaks(book.css)}`);
  if (book.cover) zip.file(`OEBPS/${COVER_HREF}`, coverDocument(book));
  for (const image of book.images)
    zip.file(`OEBPS/${image.href}`, image.bytes, { compression: "STORE" });
  for (const document of book.documents)
    zip.file(
      `OEBPS/${document.href}`,
      xhtmlDocument({
        title: document.title,
        language: book.language,
        body: document.body,
      }),
    );
  return zip.generateAsync({
    type: "uint8array",
    compression,
    mimeType: "application/epub+zip",
  });
}

// Body markup parsed on its own: the returned document's root is the body.
export function parseBody(body: string) {
  return new DOMParser().parseFromString(
    `<body xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">${body}</body>`,
    "application/xhtml+xml",
  );
}
const namespaces = / xmlns(:epub)?="[^"]*"/g;
export function serializeBody(document: Document) {
  const serializer = new XMLSerializer();
  return Array.from(document.documentElement.childNodes, (node) =>
    serializer.serializeToString(node).replace(namespaces, ""),
  ).join("");
}

// Splits a document body into parts below the flow size at block boundaries,
// repeating its wrapping elements, as Calibre's split transform does. The text
// stays in order, so the original-text check still applies to the parts.
export function splitBody(body: string, limit = MAX_FLOW_BYTES): string[] {
  const size = (text: string) => new TextEncoder().encode(text).byteLength;
  if (size(body) <= limit) return [body];
  const document = parseBody(body);
  const root = document.documentElement;
  if (document.querySelector("parsererror")) return [body];
  // The container is the element whose children are the paragraphs.
  let container: Element = root;
  while (container.children.length === 1) container = container.children[0];
  const serializer = new XMLSerializer();
  const children = Array.from(container.childNodes);
  const wrappers: Element[] = [];
  for (let el: Element | null = container; el && el !== root;)
    (wrappers.unshift(el), (el = el.parentElement));
  const open = wrappers
    .map((el) =>
      serializer
        .serializeToString(el.cloneNode(false))
        .replace(namespaces, "")
        .replace(/\/>$|><\/[^>]+>$/, ">"),
    )
    .join("");
  const close = wrappers
    .map((el) => `</${el.tagName}>`)
    .reverse()
    .join("");
  const parts: string[] = [];
  let current = "";
  for (const child of children) {
    const html = serializer.serializeToString(child).replace(namespaces, "");
    if (current && size(open + current + html + close) > limit) {
      parts.push(open + current + close);
      current = "";
    }
    current += html;
  }
  if (current) parts.push(open + current + close);
  return parts;
}
