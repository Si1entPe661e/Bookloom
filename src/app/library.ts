import { importBook } from "../book/import";
import { unpackBook } from "../book/file";
import type { Book, Project } from "../book/model";
import { createShelf, type ShelfItem } from "../book/storage";
import { designFromLegacy } from "../typeset/legacy";
import { notify, notifyError } from "./notify";
import { createStore } from "./store";

// The shelf, and the one book that is open.
export type Mode = "read" | "design";
interface Library {
  shelf: ShelfItem[] | null;
  book: Book | null;
  mode: Mode;
  opening: string;
  importing: { name: string; done: number; total: number } | null;
  undo: Project[];
  redo: Project[];
}
export const library = createStore<Library>({
  shelf: null,
  book: null,
  mode: "read",
  opening: "",
  importing: null,
  undo: [],
  redo: [],
});
export const shelf = createShelf(designFromLegacy);

export async function loadShelf() {
  try {
    library.set({ shelf: await shelf.list() });
  } catch (error) {
    library.set({ shelf: [] });
    notifyError(error, "书架无法读取，请重新打开应用。");
  }
}

let saving: Promise<unknown> = Promise.resolve();
export function saveBook() {
  const { book } = library.get();
  if (book)
    saving = shelf
      .save(book)
      .catch((error) => notifyError(error, "修改没有保存，请检查磁盘空间。"));
  return saving;
}

const show = (book: Book, mode: Mode = "read") =>
  library.set({ book, mode, opening: "", undo: [], redo: [] });

export async function openBook(id: string, mode: Mode = "read") {
  library.set({ opening: id });
  try {
    const book = await shelf.open(id);
    if (library.get().opening === id) show(book, mode);
  } catch (error) {
    library.set({ opening: "" });
    notifyError(error, "这本书无法打开。");
  }
}
export async function closeBook() {
  await saveBook();
  library.set({ book: null, undo: [], redo: [] });
  await loadShelf();
}
export async function removeBook(id: string) {
  try {
    await shelf.remove(id);
    localStorage.removeItem(`bookloom-reading:${id}`);
  } catch (error) {
    notifyError(error, "没有删除成功，请再试一次。");
  }
  await loadShelf();
}

export async function importFile(name: string, bytes: Uint8Array) {
  library.set({ importing: { name, done: 0, total: 0 } });
  try {
    let book: Book;
    if (/\.bookloom$/i.test(name)) {
      book = await unpackBook(bytes, designFromLegacy);
      if (library.get().shelf?.some((item) => item.id === book.project.id)) {
        notify("书架上已有这本书，已打开。");
        return openBook(book.project.id);
      }
    } else {
      const result = await importBook(name, bytes, {
        onProgress: (done, total) =>
          library.set({ importing: { name, done, total } }),
      });
      book = result.book;
      result.notices.forEach((notice) => notify(notice));
    }
    await shelf.add(book);
    show(book);
    void loadShelf();
  } catch (error) {
    notifyError(error, "这个文件无法导入。");
  } finally {
    library.set({ importing: null });
  }
}

const HISTORY = 60;
// Every change to the open book goes through here, so it can be taken back
// and is saved. Changes of one kind made in a row count as one step.
let lastStep = { key: "", at: 0 };
export function changeBook(
  change: (book: Book) => Book,
  { step = "", silent = false }: { step?: string; silent?: boolean } = {},
) {
  const { book, undo } = library.get();
  if (!book) return;
  const next = change(book);
  if (next === book || next.project === book.project) {
    if (next !== book) library.set({ book: next });
    return;
  }
  const now = Date.now();
  const joined =
    !!step && lastStep.key === step && now - lastStep.at < 1500 && undo.length;
  // What arrives by itself stays when an earlier step is taken back.
  if (silent) {
    const also = (project: Project) => change({ ...book, project }).project;
    library.set({
      book: next,
      undo: undo.map(also),
      redo: library.get().redo.map(also),
    });
  } else {
    lastStep = { key: step, at: now };
    library.set({
      book: next,
      undo: joined ? undo : [...undo.slice(1 - HISTORY), book.project],
      redo: [],
    });
  }
  void saveBook();
}
export const changeProject = (
  change: (project: Project) => Project,
  options?: { step?: string; silent?: boolean },
) =>
  changeBook((book) => {
    const project = change(book.project);
    return project === book.project ? book : { ...book, project };
  }, options);

function travel(from: "undo" | "redo", to: "undo" | "redo") {
  const state = library.get();
  const project = state[from].at(-1);
  if (!project || !state.book) return;
  lastStep = { key: "", at: 0 };
  library.set({
    book: { ...state.book, project },
    [from]: state[from].slice(0, -1),
    [to]: [...state[to], state.book.project],
  });
  void saveBook();
}
export const undo = () => travel("undo", "redo");
export const redo = () => travel("redo", "undo");
export const setMode = (mode: Mode) => library.set({ mode });
