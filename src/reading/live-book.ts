import * as CFI from "foliate-js/epubcfi.js";
import type { Asset, Book, DesignFiles } from "../book/model";
import {
  contents,
  typeset,
  type Links,
  type NavEntry,
  type Page,
} from "../typeset/compile";
import { artUrl } from "../typeset/art";
import { designOf, type Design } from "../typeset/design";
import { escapeXml } from "../typeset/markup";

// The book made here, opened without packing it into a file first: every page
// is set the moment the reader comes to it.
export interface LiveBook extends FoliateBook {
  pages: Page[];
  // Another look for the pages still to come; the same pages, other colours.
  wear(design: Design): void;
}

// Object URLs of pictures, shared by everything that shows them.
const urls = new WeakMap<Uint8Array, string>();
export function pictureUrl(bytes: Uint8Array | undefined, mime: string) {
  if (!bytes) return "data:,";
  let url = urls.get(bytes);
  if (!url) {
    url = URL.createObjectURL(
      new Blob([new Uint8Array(bytes)], { type: mime }),
    );
    urls.set(bytes, url);
  }
  return url;
}
// Drawings say which file they are, so that a change of colour can find them.
export const liveArt = (design: Design) => (path: string) =>
  design.art[path] ? `${artUrl(design.art[path])}#${path}` : "data:,";
export const liveLinks = (book: Book, design: Design): Links => ({
  picture: (asset: Asset) => pictureUrl(book.pictures[asset.id], asset.mime),
  art: liveArt(design),
});

const tocOf = (entries: NavEntry[]): FoliateTOCItem[] =>
  entries.map((entry) => ({
    label: entry.title,
    href: entry.page || "",
    subitems: entry.children.length ? tocOf(entry.children) : null,
  }));

export function liveBook(book: Book, files: DesignFiles): LiveBook {
  const { project } = book;
  let design = designOf(files);
  const { pages } = typeset(project, design);
  const index = new Map(pages.map((page, i) => [page.id, i]));
  const html = (page: Page) =>
    `<!doctype html><html lang="${escapeXml(project.language)}"><head><meta charset="utf-8"><title>${escapeXml(page.title)}</title></head><body class="${page.body}">${page.html(liveLinks(book, design))}</body></html>`;
  // Places saved in the packed book of earlier versions named a part of a
  // split chapter by a number after its id.
  const sectionOf = (id: string | undefined) =>
    id?.startsWith("ir-")
      ? (index.get(id.slice(3)) ?? index.get(id.slice(3).replace(/-\d+$/, "")))
      : undefined;
  return {
    pages,
    wear(next) {
      design = next;
    },
    metadata: {
      title: project.title,
      author: project.author,
      language: project.language,
    },
    toc: tocOf(contents(pages)),
    sections: pages.map((page, i) => ({
      id: page.id,
      cfi: `/6/${(i + 1) * 2}[ir-${page.id}]`,
      size: page.size,
      load: async () => `live:${page.id}`,
      loadContent: async () => html(page),
      unload() {},
      createDocument: async () =>
        new DOMParser().parseFromString(html(page), "text/html"),
      resolveHref: (href: string) => href,
    })),
    resolveHref(href) {
      const at = index.get(href);
      return at === undefined ? null : { index: at, anchor: () => 0 };
    },
    resolveCFI(cfi) {
      const parts = CFI.parse(cfi) as CfiParts;
      const place = (parts.parent ?? parts).shift()?.at(-1);
      const at = sectionOf(place?.id) ?? (place ? place.index / 2 - 1 : -1);
      return {
        index: at >= 0 && at < pages.length ? at : -1,
        anchor: (doc) => CFI.toRange(doc, parts),
      };
    },
    splitTOCHref: (href: string) => [href],
    getTOCFragment: () => null,
    isExternal: (href: string) => /^\w+:/.test(href),
  };
}
type CfiPath = { index: number; id?: string }[];
type CfiParts = CfiPath[] & { parent?: CfiPath[] };
