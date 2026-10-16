import { get, setMany, del } from "idb-keyval";
import { assetAllowedAt } from "./media";
import { validateProject, type Workspace } from "./model";

export interface LibraryBook {
  id: string;
  title: string;
  author: string;
  format: string;
  chapters: number;
  addedAt: string;
  updatedAt: string;
  cover?: { mime: string; bytes: Uint8Array };
}
const INDEX = "bookloom-library-v1";
const bookKey = (id: string) => `bookloom-library-book:${id}`;
let writes = Promise.resolve();
export async function listLibrary(): Promise<LibraryBook[]> {
  return (await get<LibraryBook[]>(INDEX)) || [];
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
      const book: LibraryBook = {
        id: p.id,
        title: p.title,
        author: p.author,
        format: p.source.format,
        chapters: p.chapters.length,
        addedAt: previous?.addedAt || new Date().toISOString(),
        updatedAt: p.updatedAt,
        ...(asset && bytes ? { cover: { mime: asset.mime, bytes } } : {}),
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
