import JSZip from "jszip";
import { EPUB } from "foliate-js/epub.js";
import { newId, sha256, type Asset, type Chapter, type Figure } from "../model";
import { MAX_IMAGE_BYTES, MAX_RESOURCE_BYTES, pictureInfo } from "../pictures";
import { assemble } from "./base";
import {
  extractChapters,
  imageHref,
  navigationTargets,
  type Occurrence,
} from "./xhtml";
import { readZipEntry } from "./zip-entry";

function loader(zip: JSZip) {
  let remaining = 512 * 1024 * 1024;
  async function read(path: string, limit = remaining) {
    const file = zip.file(path);
    if (!file) return null;
    const bytes = await readZipEntry(
      file,
      Math.min(limit, remaining),
      "EPUB 解压后过大，请先拆分书籍。",
    );
    remaining -= bytes.length;
    return bytes;
  }
  const epub: EPUB = new EPUB({
    entries: Object.keys(zip.files).map((filename) => ({ filename })),
    getSize(path) {
      return (
        (zip.file(path) as { _data?: { uncompressedSize: number } } | null)
          ?._data?.uncompressedSize ?? 0
      );
    },
    async loadText(path) {
      const bytes = await read(path);
      if (!bytes) return null;
      const text = new TextDecoder().decode(bytes);
      // Foliate decodes TOC links twice. Protect literal percent signs.
      if (path === epub.resources?.ncxPath || path === epub.resources?.navPath)
        return text.replace(/\b(?:src|href)=(["']).*?\1/g, (link) =>
          link.replace(/%(?:25|(?![\da-f]{2}))/gi, "%2525"),
        );
      return text;
    },
    async loadBlob(path) {
      const bytes = await read(path);
      return bytes ? new Blob([new Uint8Array(bytes)]) : null;
    },
  });
  return { epub, read };
}

type Read = ReturnType<typeof loader>["read"];
async function coverPath({ resources: r }: EPUB, read: Read) {
  const meta = Array.from(r.opf.getElementsByTagNameNS("*", "meta"))
    .find((m) => m.getAttribute("name") === "cover")
    ?.getAttribute("content");
  const declared =
    r.manifest.find((i) => i.properties?.includes("cover-image")) ??
    (meta ? (r.manifest.find((i) => i.id === meta) ?? r.cover) : undefined);
  const path =
    declared?.href ??
    r.guide?.find((i) => i.type.includes("cover"))?.href.split("#")[0];
  if (!path) return;
  if (
    !/\.(svg|x?html?)$/i.test(path) &&
    !/svg|html/.test(declared?.mediaType ?? "")
  )
    return path;
  const data = await read(path, MAX_IMAGE_BYTES);
  if (!data) return;
  const doc = new DOMParser().parseFromString(
    new TextDecoder().decode(data),
    "application/xml",
  );
  const image = doc.querySelector("image,img");
  const href = image && imageHref(image);
  if (href)
    return decodeURIComponent(
      new URL(href, "https://book.invalid/" + path).pathname.slice(1),
    );
}

async function collectPictures(
  epub: EPUB,
  read: Read,
  uses: Occurrence[],
  chapterCount: number,
  sourceSize: number,
  notices: string[],
) {
  const cover = await coverPath(epub, read);
  const pictures: Record<string, Uint8Array> = {};
  const assets: Asset[] = [];
  const figures: Figure[] = [];
  const paths = new Map<string, Asset>();
  const hashes = new Map<
    string,
    { asset: Asset; bytes: Uint8Array; chapters: Set<string> }
  >();
  let size = sourceSize;
  for (const path of new Set([cover, ...uses.map((u) => u.href)])) {
    if (!path) continue;
    const bytes = await read(path, MAX_IMAGE_BYTES);
    if (!bytes) continue;
    let info;
    try {
      info = pictureInfo(bytes);
    } catch {
      continue;
    }
    if (path !== cover && Math.min(info.width, info.height) < 48) continue;
    const hash = await sha256(bytes);
    let record = hashes.get(hash);
    if (!record) {
      const asset: Asset = {
        ...info,
        id: newId(),
        name: path.split("/").pop()!,
        sha256: hash,
        byteLength: bytes.length,
        kind: "image",
        origin: "book",
        request: "",
        note: "",
        createdAt: new Date().toISOString(),
      };
      record = { asset, bytes, chapters: new Set() };
      hashes.set(hash, record);
    }
    paths.set(path, record.asset);
  }
  const coverId = cover ? paths.get(cover)?.id : undefined;
  if (cover && !coverId) notices.push("封面无法读取，请重新选择封面。");
  for (const use of uses) {
    const asset = paths.get(use.href);
    if (asset) hashes.get(asset.sha256)!.chapters.add(use.chapterId);
  }
  // A picture at the head of every chapter is an ornament of that edition. One
  // that opens each volume is still a picture of the book.
  const ornament = (asset: Asset) =>
    hashes.get(asset.sha256)!.chapters.size > Math.max(3, chapterCount / 20);
  for (const { asset, bytes } of hashes.values()) {
    if (asset.id !== coverId && ornament(asset)) continue;
    size += bytes.length;
    if (size > MAX_RESOURCE_BYTES)
      throw new Error("原文和图片超过 160 MB，请先缩小图片。");
    assets.push(asset);
    pictures[asset.id] = bytes;
  }
  for (const { href, chapterId, blockId } of uses) {
    const asset = paths.get(href);
    if (!asset || ornament(asset) || Math.min(asset.width, asset.height) < 48)
      continue;
    figures.push({
      id: newId(),
      assetId: asset.id,
      slot: blockId ? "text" : "opening",
      chapterId,
      blockId,
      edge: "after",
      caption: "",
      size: "large",
    });
  }
  return { assets, figures, coverId, pictures };
}

export async function importEpub(
  name: string,
  bytes: Uint8Array,
  progress?: (done: number, total: number) => void,
) {
  const invalid = () => new Error("无法读取 EPUB，请检查文件是否完整。");
  const zip = await JSZip.loadAsync(bytes).catch(() => {
    throw invalid();
  });
  const { epub, read } = loader(zip);
  try {
    await epub.init().catch(() => {
      throw invalid();
    });
    const { opf, navPath, ncxPath, spine } = epub.resources;
    if (spine.length !== epub.sections.length) throw invalid();
    const metadata = (key: string) =>
      opf.getElementsByTagNameNS("*", key)[0]?.textContent?.trim() || "";
    const language = metadata("language");
    const targets = navigationTargets(epub.toc ?? []);
    const notices: string[] = [];
    if (!targets.size && (navPath || ncxPath))
      notices.push("目录无法读取，已按阅读顺序导入，请检查章节。");
    const imageCover = epub.resources.cover;
    const sections = epub.sections.filter(
      (s) =>
        s.id !== navPath &&
        !(
          s.id === imageCover?.href && imageCover.mediaType.startsWith("image/")
        ),
    );
    sections.sort(
      (a, b) => Number(a.linear === "no") - Number(b.linear === "no"),
    );
    if (sections.some((s) => s.linear === "no"))
      notices.push("附加内容已放在书末，请检查位置。");
    const chapters: Chapter[] = [];
    const uses: Occurrence[] = [];
    let previousTitle = "";
    let missing = 0;
    for (const [i, section] of sections.entries()) {
      if (!zip.file(section.id)) throw invalid();
      const sectionTargets = targets.get(section.id) ?? [];
      const doc = await section.createDocument().catch(() => {
        throw invalid();
      });
      const title =
        doc.querySelector("head > title")?.textContent?.trim() || "";
      const result = extractChapters(
        doc,
        section.id,
        sectionTargets,
        title || `第 ${i + 1} 章`,
      );
      missing += result.missingAnchors;
      const last = chapters.at(-1);
      const first = result.chapters[0];
      // A split file repeats its document title but has no navigation entry.
      if (
        last &&
        targets.size &&
        !sectionTargets.length &&
        title &&
        title === previousTitle &&
        result.chapters.length === 1 &&
        first.title.replace(/\s/g, "") === title.replace(/\s/g, "") &&
        first.blocks[0]?.kind !== "heading"
      ) {
        for (const u of result.pictures) {
          u.chapterId = last.id;
          u.blockId ??= last.blocks.at(-1)?.id;
        }
        last.files!.push(section.id);
        for (const block of first.blocks) last.blocks.push(block);
      } else chapters.push(...result.chapters);
      for (const use of result.pictures)
        uses.push({
          ...use,
          href: section.resolveHref(use.href).split("#")[0],
        });
      previousTitle = title;
      progress?.(i + 1, sections.length);
    }
    if (missing) notices.push(`目录中有 ${missing} 个位置未找到，请检查章节。`);
    const { pictures, ...media } = await collectPictures(
      epub,
      read,
      uses,
      chapters.length,
      bytes.length,
      notices,
    );
    return assemble(
      name,
      bytes,
      "epub",
      "EPUB",
      {
        ...media,
        chapters,
        title: metadata("title"),
        author: metadata("creator"),
        language: /^[a-zA-Z]{2,8}(?:-[a-zA-Z0-9]{1,8})*$/.test(language)
          ? language
          : "und",
      },
      notices,
      pictures,
    );
  } finally {
    epub.destroy();
  }
}
