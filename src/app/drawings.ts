import {
  chapterOf,
  newId,
  type Asset,
  type Figure,
  type Point,
  type Project,
} from "../book/model";
import { addFigure } from "../book/edit";
import { addPicture } from "../book/pictures";
import { drawPicture, type DrawStep } from "../pictures/agent";
import { account, chosenModel, connect } from "./codex";
import { readerEdition } from "../reading/position";
import { changeBook, changeProject, library, undo } from "./library";
import { notify, reason } from "./notify";
import { createStore } from "./store";

// Pictures being drawn. Several can be under way while the reader reads on.
export interface Drawing {
  id: string;
  bookId: string;
  request: string;
  // What the reader pressed, when the words were not their own.
  label?: string;
  upTo?: Point;
  passage?: string;
  from?: string;
  place?: Point;
  status: "waiting" | "running" | "failed";
  step?: DrawStep;
  startedAt: number;
  message: string;
}
export const drawings = createStore<{ list: Drawing[]; fresh: string | null }>({
  list: [],
  fresh: null,
});
const controllers = new Map<string, AbortController>();
const AT_ONCE = 3;

const change = (id: string, part: Partial<Drawing>) =>
  drawings.set(({ list }) => ({
    list: list.map((item) => (item.id === id ? { ...item, ...part } : item)),
  }));

export type DrawingRequest = Pick<
  Drawing,
  "request" | "label" | "upTo" | "passage" | "from" | "place"
>;
export function draw(request: DrawingRequest) {
  const { book } = library.get();
  if (!book) return;
  const drawing: Drawing = {
    ...request,
    id: newId(),
    bookId: book.project.id,
    status: "waiting",
    startedAt: Date.now(),
    message: "",
  };
  drawings.set(({ list }) => ({ list: [drawing, ...list] }));
  pump();
}
export function retryDrawing(id: string) {
  change(id, {
    status: "waiting",
    step: undefined,
    message: "",
    startedAt: Date.now(),
  });
  pump();
}
export function stopDrawing(id: string) {
  controllers.get(id)?.abort();
  controllers.delete(id);
  drawings.set(({ list }) => ({ list: list.filter((item) => item.id !== id) }));
  pump();
}
function pump() {
  const { list } = drawings.get();
  const running = list.filter((item) => item.status === "running").length;
  list
    .filter((item) => item.status === "waiting")
    .reverse()
    .slice(0, Math.max(0, AT_ONCE - running))
    .forEach((item) => void run(item));
}
async function run(drawing: Drawing) {
  const { id, bookId } = drawing;
  const own = new AbortController();
  controllers.set(id, own);
  change(id, { status: "running", step: { kind: "reading" } });
  try {
    const { book } = library.get();
    if (!book || book.project.id !== bookId) return stopDrawing(id);
    if (account.get().status !== "ready" && !(await connect()))
      throw new Error(account.get().message || "登录 ChatGPT 后就可以画图。");
    const result = await drawPicture({
      book,
      request: drawing.request,
      upTo: drawing.upTo,
      passage: drawing.passage,
      from: book.project.assets.find((asset) => asset.id === drawing.from),
      ...chosenModel(),
      signal: own.signal,
      onStep: (step) => change(id, { step }),
    });
    const now = library.get().book;
    if (own.signal.aborted || !now || now.project.id !== bookId) return;
    let next = now;
    const added: Asset[] = [];
    for (const picture of result.pictures) {
      const kept = await addPicture(next, {
        ...picture,
        origin: "drawn",
        request: drawing.label || drawing.request,
        upTo: drawing.upTo,
      });
      next = kept.book;
      added.push(kept.asset);
    }
    changeBook(
      (book) => ({
        ...book,
        pictures: { ...book.pictures, ...next.pictures },
        project: {
          ...book.project,
          assets: [...book.project.assets, ...added],
          storyNotes: [...book.project.storyNotes, ...result.notes].slice(
            -5000,
          ),
          updatedAt: new Date().toISOString(),
        },
      }),
      { silent: true },
    );
    controllers.delete(id);
    drawings.set(({ list }) => ({
      list: list.filter((item) => item.id !== id),
      fresh: added[0].id,
    }));
    if (drawing.place) placePicture(added[0].id, drawing.place);
  } catch (error) {
    if (own.signal.aborted) return;
    controllers.delete(id);
    change(id, {
      status: "failed",
      message: reason(error, "这次没有画出来，请再试一次。"),
    });
  } finally {
    pump();
  }
}
library.subscribe(() => {
  const id = library.get().book?.project.id;
  for (const item of drawings.get().list)
    if (item.bookId !== id) stopDrawing(item.id);
});

// Puts a picture into the book: after a paragraph, or at the head of a chapter.
export function placePicture(
  assetId: string,
  point: Point,
  slot: Figure["slot"] = point.blockId ? "text" : "opening",
) {
  const before = library.get().book?.project;
  changeProject((project) => {
    const chapter = chapterOf(project, point);
    if (!chapter) return project;
    return addFigure(project, {
      id: newId(),
      assetId,
      slot,
      chapterId: chapter.id,
      ...(slot === "text" && point.blockId && { blockId: point.blockId }),
      edge: "after",
      caption: "",
      size: "large",
    });
  });
  const now = library.get().book?.project;
  if (!before || !now || now === before) return;
  // The publisher's own pages cannot take a picture in, so the book is then
  // shown as it is typeset here.
  notify(
    readerEdition(before) === readerEdition(now)
      ? "已插入。"
      : "已插入，这本书改用 Bookloom 的排版。",
    { action: { label: "撤销", run: undo } },
  );
}
export function deletePicture(id: string) {
  changeProject((project) => ({
    ...project,
    assets: project.assets.filter((asset) => asset.id !== id),
    figures: project.figures.filter((figure) => figure.assetId !== id),
    coverId: project.coverId === id ? undefined : project.coverId,
    updatedAt: new Date().toISOString(),
  }));
  if (drawings.get().fresh === id) drawings.set({ fresh: null });
}
export async function importPicture(name: string, bytes: Uint8Array) {
  const { book } = library.get();
  if (!book) return undefined;
  try {
    const { asset, book: next } = await addPicture(book, {
      name: name.replace(/\.\w+$/, ""),
      bytes,
      origin: "import",
    });
    changeBook(
      (now) => ({
        ...now,
        pictures: { ...now.pictures, [asset.id]: next.pictures[asset.id] },
        project: { ...now.project, assets: [...now.project.assets, asset] },
      }),
      { silent: true },
    );
    return asset;
  } catch (error) {
    notify(reason(error, "这张图片无法使用。"), { tone: "error" });
    return undefined;
  }
}
export const galleryOf = (project: Project) =>
  project.assets.filter((asset) => asset.origin !== "book").reverse();
