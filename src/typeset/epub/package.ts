import JSZip from "jszip";
import { parse } from "postcss";
import { sha256, type Asset, type Book, type Project } from "../../book/model";
import { pictureInfo } from "../../book/pictures";
import {
  contents,
  designCss,
  type NavEntry,
  type TypesetBook,
} from "../compile";
import { escapeXml } from "../markup";
import type { Checkpoint } from "./batch";
import { cssLinks } from "./scan";
import { byteSize, MAX_FLOW_BYTES, splitBody } from "./split";

const XHTML = "application/xhtml+xml";
const CSS = "style.css";
const NAV = "toc.xhtml";
const COVER = "cover.xhtml";
const NCX = "toc.ncx";
const TOC = "目录";
const container = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`;

// Keep the entire UUID so even pages with a common prefix have distinct paths.
const shortId = (id: string) =>
  id.replace(/[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}/i, (uuid) =>
    BigInt("0x" + uuid.replaceAll("-", "")).toString(36),
  );
const filename = (id: string) => shortId(id) + ".xhtml";
const identifier = (project: Project) => `urn:uuid:${project.id}`;
const imageId = (asset: Asset) => `img-${asset.id}`;
function imagePath(asset: Asset) {
  const extension = asset.mime === "image/jpeg" ? "jpg" : asset.mime.slice(6);
  return `images/${shortId(asset.id)}.${extension}`;
}

// Older WebKit and Adobe readers only understand CSS 2 page breaks.
export function legacyBreaks(css: string) {
  const sheet = parse(css, { map: false });
  sheet.walkDecls(/^break-(before|after|inside)$/i, (decl) => {
    const value = decl.value.toLowerCase();
    if (!/^(page|always|avoid-page|avoid|left|right|auto)$/.test(value)) return;
    decl.cloneAfter({
      prop: "page-" + decl.prop.toLowerCase(),
      value:
        value === "page" ? "always" : value === "avoid-page" ? "avoid" : value,
    });
  });
  return sheet.toString();
}

const compatCss = `section, article, aside, nav, header, footer, figure, figcaption, main { display: block; }
[hidden] { display: none; }`;

function xhtml(
  language: string,
  title: string,
  classes = "",
  head = `<link rel="stylesheet" type="text/css" href="${CSS}"/>`,
) {
  const lang = escapeXml(language);
  const opening = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${lang}" lang="${lang}">
<head>
<meta charset="UTF-8"/>
<title>${escapeXml(title)}</title>
${head}
</head>
<body${classes ? ` class="${escapeXml(classes)}"` : ""}>
`;
  return (body: string) => `${opening}${body}\n</body>\n</html>`;
}

function coverPage(language: string, asset: Asset) {
  const { width, height } = asset;
  const head = `<meta name="calibre:cover" content="true"/>
<style type="text/css">
@page { padding: 0; margin: 0; }
body, div { text-align: center; padding: 0; margin: 0; }
</style>`;
  return xhtml(
    language,
    "封面",
    "",
    head,
  )(`<div>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" version="1.1" width="100%" height="100%" viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid meet">
<image width="${width}" height="${height}" xlink:href="${imagePath(asset)}"/>
</svg>
</div>`);
}

interface Landmark {
  type: string;
  title: string;
  href: string;
}

function navList(entries: NavEntry[]): string {
  return `<ol>${entries
    .map(
      ({ title, page, children }) =>
        `<li><a href="${filename(page!)}">${escapeXml(title)}</a>${children.length ? navList(children) : ""}</li>`,
    )
    .join("")}</ol>`;
}

function navigation(project: Project, toc: NavEntry[], landmarks: Landmark[]) {
  const links = landmarks.map(
    ({ type, href, title }) =>
      `<li><a epub:type="${type}" href="${href}">${title}</a></li>`,
  );
  return xhtml(
    project.language,
    project.title,
  )(
    `<nav epub:type="toc" id="toc"><h1>${TOC}</h1>${navList(toc)}</nav>
<nav epub:type="landmarks" id="landmarks" hidden="hidden"><ol>${links.join("")}</ol></nav>`,
  );
}

function ncx(project: Project, toc: NavEntry[], front: Set<string>) {
  // Volumes without a page share their first chapter's play order.
  const orders = new Map<string, number>();
  let serial = 0;
  let depth = 1;
  function point(entry: NavEntry, level: number): string {
    depth = Math.max(depth, level);
    const href = entry.page === "nav" ? NAV : filename(entry.page!);
    if (!orders.has(href)) orders.set(href, orders.size + 1);
    return `<navPoint id="bl-nav-${++serial}" playOrder="${orders.get(href)}"><navLabel><text>${escapeXml(entry.title)}</text></navLabel><content src="${href}"/>${entry.children.map((child) => point(child, level + 1)).join("")}</navPoint>`;
  }
  const points = [
    ...toc.filter((node) => front.has(node.page!)),
    { title: TOC, page: "nav", children: [] },
    ...toc.filter((node) => !front.has(node.page!)),
  ].map((node) => point(node, 1));
  return `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1" xml:lang="${project.language}">
<head>
<meta name="dtb:uid" content="${identifier(project)}"/>
<meta name="dtb:depth" content="${depth}"/>
<meta name="dtb:totalPageCount" content="0"/>
<meta name="dtb:maxPageNumber" content="0"/>
</head>
<docTitle><text>${escapeXml(project.title)}</text></docTitle>
<navMap>${points.join("")}</navMap>
</ncx>`;
}

function opf(
  project: Project,
  manifest: string[],
  spine: string[],
  landmarks: Landmark[],
  cover?: Asset,
) {
  const author = project.author.trim();
  const modified = new Date().toISOString().replace(/\.\d+Z$/, "Z");
  const date = project.createdAt.slice(0, 10);
  return `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="BookId" xml:lang="${project.language}" prefix="ibooks: http://vocabulary.itunes.apple.com/rdf/ibooks/vocabulary-extensions-1.0/">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="BookId">${identifier(project)}</dc:identifier>
<dc:title id="title">${escapeXml(project.title)}</dc:title>
${author ? `<dc:creator id="creator">${escapeXml(author)}</dc:creator>\n<meta refines="#creator" property="role" scheme="marc:relators">aut</meta>\n` : ""}<dc:language>${project.language}</dc:language>
${date ? `<dc:date>${escapeXml(date)}</dc:date>\n` : ""}<meta property="dcterms:modified">${modified}</meta>
<meta property="ibooks:specified-fonts">true</meta>
${cover ? `<meta name="cover" content="${imageId(cover)}"/>\n` : ""}</metadata>
<manifest>
${manifest.join("\n")}
</manifest>
<spine toc="ncx">
${spine.map((id) => `<itemref idref="${id}" id="ir-${id}"/>`).join("\n")}
</spine>
<guide>
${landmarks.map(({ type, title, href }) => `<reference type="${type === "bodymatter" ? "text" : type}" title="${title}" href="${href}"/>`).join("\n")}
</guide>
</package>`;
}

export async function packageEpub(
  { project, pictures }: Book,
  { design, pages }: TypesetBook,
  checkpoint: Checkpoint,
  progress: (done: number) => void,
) {
  const zip = new JSZip();
  zip.file("mimetype", "application/epub+zip", { compression: "STORE" });
  zip.file("META-INF/container.xml", container);
  const manifest: string[] = [];
  const encoder = new TextEncoder();
  // Encode before JSZip chunks strings, which can cut a surrogate pair in two.
  function add(
    id: string,
    href: string,
    mime: string,
    data: string | Uint8Array,
    properties = "",
  ) {
    manifest.push(
      `<item id="${id}" href="${href}" media-type="${mime}"${properties ? ` properties="${properties}"` : ""}/>`,
    );
    if (typeof data === "string")
      zip.file("OEBPS/" + href, encoder.encode(data));
    else zip.file("OEBPS/" + href, data, { compression: "STORE" });
  }

  const used = new Set<Asset>();
  const candidates = new Map<string, Asset>();
  const picture = (asset: Asset) => {
    const path = imagePath(asset);
    candidates.set(path, asset);
    return path;
  };
  const css = designCss(design, (path) => path);
  const drawings = new Set(cssLinks(css));
  const art = (path: string) => {
    drawings.add(path);
    return path;
  };

  const cover = project.assets.find((asset) => asset.id === project.coverId);
  if (project.coverId && !cover) throw new Error("封面缺失，请重新选择封面。");
  const landmarks: Landmark[] = [];
  const spine: string[] = [];
  if (cover) {
    used.add(cover);
    add("cover", COVER, XHTML, coverPage(project.language, cover), "svg");
    spine.push("cover");
    landmarks.push({ type: "cover", href: COVER, title: "封面" });
  }
  landmarks.push({ type: "toc", href: NAV, title: TOC });
  const start = pages.find((page) => !page.front);
  if (start)
    landmarks.push({
      type: "bodymatter",
      href: filename(start.id),
      title: "正文",
    });

  const front = new Set(
    pages.filter((page) => page.front).map((page) => page.id),
  );
  const toc = contents(pages);
  // EPUB navigation requires a target even when every section opts out.
  if (!toc.length)
    toc.push({ title: project.title, page: pages[0].id, children: [] });
  add("nav", NAV, XHTML, navigation(project, toc, landmarks), "nav");
  add("ncx", NCX, "application/x-dtbncx+xml", ncx(project, toc, front));
  add("css", CSS, "text/css", compatCss + "\n" + legacyBreaks(css));
  await checkpoint(true);

  const rest: string[] = [];
  for (const [index, page] of pages.entries()) {
    const wrap = xhtml(project.language, page.title, page.body);
    const body = page.html({ picture, art });
    // A template condition can discard an already rendered picture slot.
    if (candidates.size) {
      for (const [, path] of body.matchAll(/\bsrc="(images\/[^"]+)"/g)) {
        const asset = candidates.get(path);
        if (asset) used.add(asset);
      }
      candidates.clear();
    }
    const parts = await splitBody(
      body,
      MAX_FLOW_BYTES - byteSize(wrap("")),
      checkpoint,
    );
    for (const [i, part] of parts.entries()) {
      const id = i ? `${page.id}.${i + 1}` : page.id;
      add(id, filename(id), XHTML, wrap(part));
      (page.front ? spine : rest).push(id);
    }
    progress(index + 1);
    await checkpoint();
  }

  for (const path of drawings) {
    const svg = design.art[path];
    if (!svg) throw new Error("装饰图缺失，请检查排版文件。");
    add("art-" + path.slice(4, -4), path, "image/svg+xml", svg);
  }
  for (const asset of used) {
    const bytes = pictures[asset.id];
    if (
      !bytes ||
      bytes.length !== asset.byteLength ||
      (await sha256(bytes)) !== asset.sha256 ||
      pictureInfo(bytes).mime !== asset.mime
    )
      throw new Error(`图片「${asset.name}」缺失或损坏，请重新添加。`);
    add(
      imageId(asset),
      imagePath(asset),
      asset.mime,
      bytes,
      asset === cover ? "cover-image" : "",
    );
    await checkpoint();
  }
  zip.file(
    "OEBPS/content.opf",
    encoder.encode(
      opf(project, manifest, [...spine, "nav", ...rest], landmarks, cover),
    ),
  );
  return zip;
}
