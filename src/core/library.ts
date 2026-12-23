import { get, set, setMany, del } from "idb-keyval";
import JSZip from "jszip";
import { assetAllowedAt } from "./media";
import { newId, validateProject, type Workspace } from "./model";

export interface LibraryBook {
  id: string;
  title: string;
  author: string;
  format: string;
  chapters: number;
  addedAt: string;
  updatedAt: string;
  cover?: { mime: string; bytes: Uint8Array };
  // The imported EPUB's own cover, kept while the source file is unchanged.
  sourceCover?: { sha256: string; mime: string; bytes: Uint8Array } | null;
}
const coverTypes = /^image\/(png|jpeg|gif|webp)$/;
// The cover an EPUB declares: EPUB 3 cover-image, or the EPUB 2 cover meta.
export async function epubCover(bytes: Uint8Array) {
  try {
    const zip = await JSZip.loadAsync(bytes);
    const container = await zip.file("META-INF/container.xml")?.async("string");
    const path = container?.match(/full-path="([^"]+)"/)?.[1];
    const opfText = path && (await zip.file(path)?.async("string"));
    if (!path || !opfText) return null;
    const opf = new DOMParser().parseFromString(opfText, "application/xml");
    const items = [...opf.getElementsByTagName("item")];
    const metaId = [...opf.getElementsByTagName("meta")]
      .find((m) => m.getAttribute("name") === "cover")
      ?.getAttribute("content");
    const item =
      items.find((i) =>
        i.getAttribute("properties")?.split(/\s+/).includes("cover-image"),
      ) || items.find((i) => i.getAttribute("id") === metaId);
    const type = item?.getAttribute("media-type") || "";
    const href = item?.getAttribute("href");
    if (!href || !coverTypes.test(type)) return null;
    const file = decodeURIComponent(
      new URL(href, `https://book.invalid/${path}`).pathname.slice(1),
    );
    const data = await zip.file(file)?.async("uint8array");
    return data ? { mime: type, bytes: data } : null;
  } catch {
    return null;
  }
}
const INDEX = "bookloom-library-v1";
const bookKey = (id: string) => `bookloom-library-book:${id}`;
let writes = Promise.resolve();
export async function listLibrary(): Promise<LibraryBook[]> {
  return (await get<LibraryBook[]>(INDEX)) || [];
}
// The shelf, with the covers of EPUBs added before the shelf read them.
export function loadShelf(): Promise<LibraryBook[]> {
  const operation = writes
    .catch(() => {})
    .then(async () => {
      const books = await listLibrary();
      let changed = false;
      for (const book of books) {
        if (book.format !== "epub" || book.sourceCover !== undefined) continue;
        const workspace = await get<Workspace>(bookKey(book.id));
        if (!workspace) continue;
        const cover = await epubCover(workspace.sourceBytes);
        book.sourceCover = cover && {
          ...cover,
          sha256: workspace.project.source.sha256,
        };
        if (cover && !book.cover) book.cover = cover;
        changed = true;
      }
      if (changed) await set(INDEX, books);
      return books;
    });
  writes = operation.then(() => {});
  return operation;
}
export function saveLibraryBook(workspace: Workspace) {
  const operation = writes
    .catch(() => {})
    .then(async () => {
      const books = await listLibrary();
      const p = workspace.project;
      const previous = books.find((b) => b.id === p.id);
      // Same rule as the reader, so the shelf never shows a stale or hidden cover.
      const asset = p.assets.find(
        (a) =>
          a.id === p.coverAssetId &&
          a.review === "confirmed" &&
          assetAllowedAt(p, a, null),
      );
      const bytes = asset && workspace.assetBytes?.[asset.id];
      const sourceCover =
        p.source.format !== "epub"
          ? null
          : previous?.sourceCover?.sha256 === p.source.sha256
            ? previous.sourceCover
            : await epubCover(workspace.sourceBytes).then(
                (cover) => cover && { ...cover, sha256: p.source.sha256 },
              );
      const book: LibraryBook = {
        id: p.id,
        title: p.title,
        author: p.author,
        format: p.source.format,
        chapters: p.chapters.length,
        addedAt: previous?.addedAt || new Date().toISOString(),
        updatedAt: p.updatedAt,
        sourceCover,
        ...(asset && bytes
          ? { cover: { mime: asset.mime, bytes } }
          : sourceCover
            ? { cover: { mime: sourceCover.mime, bytes: sourceCover.bytes } }
            : {}),
      };
      // The index and the complete workspace commit in one IndexedDB transaction.
      await setMany([
        [bookKey(p.id), workspace],
        [INDEX, [...books.filter((b) => b.id !== p.id), book]],
      ]);
    });
  writes = operation;
  return operation;
}
export async function openLibraryBook(id: string): Promise<Workspace> {
  const workspace = await get<Workspace>(bookKey(id));
  if (!workspace) throw new Error("这本书的本地文件未找到，请重新导入。");
  return { ...workspace, project: validateProject(workspace.project) };
}
// A project file takes the place of the same book on the shelf only when nothing
// done to that book would be lost; otherwise it opens as a book of its own.
export async function besideShelf(opened: Workspace): Promise<Workspace> {
  const { project } = opened;
  const kept = await openLibraryBook(project.id).catch(() => undefined);
  if (
    !kept ||
    project.updatedAt > kept.project.updatedAt ||
    JSON.stringify(project) === JSON.stringify(kept.project)
  )
    return opened;
  return { ...opened, project: { ...project, id: newId() } };
}
export function removeLibraryBook(id: string) {
  const operation = writes
    .catch(() => {})
    .then(async () => {
      const books = await listLibrary();
      await setMany([[INDEX, books.filter((b) => b.id !== id)]]);
      await del(bookKey(id));
    });
  writes = operation;
  return operation;
}
