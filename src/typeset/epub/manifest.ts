import {
  BlobReader,
  BlobWriter,
  ZipReader,
  type Entry,
} from "foliate-js/vendor/zip.js";
import type { Checkpoint } from "./batch";
import { attr, brokenLink, Problem, scanXml } from "./scan";

interface Item {
  id: string;
  path: string;
  mime: string;
  ids: Set<string>;
}

const origin = "https://book.invalid/";
function target(base: string, href: string) {
  if (!href.trim()) throw new Problem(brokenLink);
  const url = new URL(href, origin + base);
  if (!url.href.startsWith(origin)) throw new Problem(brokenLink);
  return {
    path: decodeURIComponent(url.pathname.slice(1)),
    fragment: decodeURIComponent(url.hash.slice(1)),
  };
}

export function openArchive(bytes: Uint8Array) {
  // JSZip reads an entire central directory in a single turn. Foliate's
  // reader can yield between entries and verifies CRCs as it extracts them.
  return new ZipReader(new BlobReader(new Blob([new Uint8Array(bytes)])), {
    useWebWorkers: false,
    checkSignature: true,
  });
}

export async function readManifest(reader: ZipReader, checkpoint: Checkpoint) {
  const files = new Map<string, Entry>();
  for await (const entry of reader.getEntriesGenerator()) {
    if (entry.directory) continue;
    if (files.has(entry.filename))
      throw new Problem("书籍文件重复，请重新导出。");
    files.set(entry.filename, entry);
    await checkpoint();
  }
  const decoder = new TextDecoder("utf-8", { fatal: true });
  async function binary(path: string) {
    const file = files.get(path);
    if (!file || file.uncompressedSize > 32 * 1024 * 1024)
      throw new Problem("书籍文件不完整，请重新导出。");
    const blob = await file.getData(new BlobWriter());
    return new Uint8Array(await blob.arrayBuffer());
  }
  const read = async (path: string) => decoder.decode(await binary(path));
  if ((await read("mimetype")) !== "application/epub+zip")
    throw new Problem("文件格式有误，请重新导出 EPUB。");
  let opf = "";
  await scanXml(await read("META-INF/container.xml"), checkpoint, (tag) => {
    if (tag.local === "rootfile") opf = attr(tag, "full-path");
  });

  const items = new Map<string, Item>();
  const byPath = new Map<string, Item>();
  const ids = new Set<string>();
  const spine: string[] = [];
  const guide = new Map<string, string>();
  const refs: string[] = [];
  let cover = "";
  let coverMeta = "";
  let nav = "";
  let ncx = "";
  await scanXml(await read(opf), checkpoint, (tag) => {
    const id = attr(tag, "id");
    if (id) {
      if (ids.has(id)) throw new Problem("书中有重复页面，请检查排版后导出。");
      ids.add(id);
    }
    const refines = attr(tag, "refines");
    if (refines) refs.push(refines.slice(1));
    switch (tag.local) {
      case "package":
        refs.push(attr(tag, "unique-identifier"));
        break;
      case "item": {
        const { path } = target(opf, attr(tag, "href"));
        if (!id || !files.has(path) || byPath.has(path))
          throw new Problem("书页或图片文件不完整，请重新导出。");
        const item = {
          id,
          path,
          mime: attr(tag, "media-type"),
          ids: new Set<string>(),
        };
        items.set(id, item);
        byPath.set(path, item);
        const properties = attr(tag, "properties").split(/\s+/);
        if (properties.includes("nav")) nav = id;
        if (properties.includes("cover-image")) cover = id;
        break;
      }
      case "spine":
        ncx = attr(tag, "toc");
        break;
      case "itemref":
        spine.push(attr(tag, "idref"));
        break;
      case "meta":
        if (attr(tag, "name") === "cover") coverMeta = attr(tag, "content");
        break;
      case "reference":
        guide.set(attr(tag, "type"), attr(tag, "href"));
        break;
    }
  });

  if (refs.some((id) => !ids.has(id))) throw new Problem(brokenLink);
  if (
    !spine.includes(nav) ||
    items.get(ncx)?.mime !== "application/x-dtbncx+xml"
  )
    throw new Problem("目录不完整，请检查章节后重新导出。");
  if (coverMeta && !items.has(coverMeta)) throw new Problem(brokenLink);
  const reading = new Set(spine);
  if (
    reading.size !== spine.length ||
    spine.some((id) => items.get(id)?.mime !== "application/xhtml+xml") ||
    [...items.values()].some(
      (item) => item.mime === "application/xhtml+xml" && !reading.has(item.id),
    )
  )
    throw new Problem("阅读顺序不完整，请检查章节后重新导出。");

  // References can point forward to a later chapter or drawing.
  const fragments: { item: Item; fragment: string }[] = [];
  const link = (base: string, href: string) => {
    const { path, fragment } = target(base, href);
    const item = byPath.get(path);
    if (!item) throw new Problem(brokenLink);
    if (fragment) fragments.push({ item, fragment });
    return path;
  };
  for (const [kind, href] of guide) guide.set(kind, link(opf, href));
  return {
    items,
    spine,
    guide,
    nav,
    ncx,
    cover,
    coverMeta,
    read,
    binary,
    link,
    fragments,
  };
}
