import * as CFI from "foliate-js/epubcfi.js";
import { Overlayer } from "foliate-js/overlayer.js";
import { notify, reason } from "../app/notify";
import { createStore, type Store } from "../app/store";
import {
  newId,
  type Book,
  type DesignFiles,
  type Point,
  type Project,
} from "../book/model";
import { designFiles } from "../typeset/compile";
import { liveBook, liveArt, type LiveBook } from "./live-book";
import {
  dress,
  madePageCss,
  noteCss,
  publishedColors,
  publishedPageCss,
  type PageColors,
} from "./look";
import {
  chapterSection,
  convertLegacy,
  quoteAt,
  readerEdition,
  sheetOf,
  reanchor,
  sectionChapters,
} from "./position";
import {
  highlightColors,
  readSettings,
  writeSettings,
  type HighlightColor,
  type HighlightStyle,
  type ReaderSettings,
} from "./settings";
import {
  readReadingState,
  writeReadingState,
  type ReaderAnnotation,
  type ReaderBookmark,
  type ReaderEdition,
  type ReadingPosition,
  type ReadingState,
} from "./state";

export interface Place {
  fraction: number;
  start: string;
  end: string;
  quote: string;
  title: string;
  tocId?: number;
  chapterId: string;
  // The last paragraph on screen: what has been read ends here.
  point: Point;
  page: number;
  total: number;
}
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
export type Popup =
  | { kind: "selection"; cfi: string; quote: string; point: Point; box: Box }
  | { kind: "annotation"; annotation: ReaderAnnotation; box: Box };
export interface SearchGroup {
  index: number;
  label: string;
  subitems: {
    cfi: string;
    excerpt: { pre: string; match: string; post: string };
  }[];
}
export type TocEntry = FoliateTOCItem & { depth: number };
interface ReaderState {
  status: "opening" | "ready" | "failed";
  message: string;
  edition: ReaderEdition;
  toc: TocEntry[];
  place?: Place;
  colors: PageColors;
  settings: ReaderSettings;
  saved: ReadingState;
  popup?: Popup;
  // Where the link to an open footnote is, and how tall the note is.
  note?: Box & { height: number };
  image?: string;
  pen: { color: HighlightColor; style: HighlightStyle };
}
interface Shown {
  view: FoliateView;
  book: FoliateBook;
  live?: LiveBook;
  edition: ReaderEdition;
  chapters: (string | undefined)[];
  project: Project;
  files: DesignFiles | null;
}

const flatten = (items: FoliateTOCItem[], depth = 0): TocEntry[] =>
  items.flatMap((item) => [
    { ...item, depth },
    ...flatten(item.subitems || [], depth + 1),
  ]);
const overlay = (a: Pick<ReaderAnnotation, "cfi" | "color" | "style">) => ({
  value: a.cfi,
  color: a.color,
  style: a.style,
});
// A page is a frame with an offset of its own.
function onScreen(range: Range | Element): Box {
  const doc =
    range instanceof Element || "ownerDocument" in range
      ? (range as Element).ownerDocument
      : (range as Range).startContainer.ownerDocument;
  const outer = doc?.defaultView?.frameElement?.getBoundingClientRect();
  const inner = range.getBoundingClientRect();
  return {
    left: (outer?.left ?? 0) + inner.left,
    top: (outer?.top ?? 0) + inner.top,
    right: (outer?.left ?? 0) + inner.right,
    bottom: (outer?.top ?? 0) + inner.bottom,
  };
}
const compact = (text: string) => text.replace(/\s+/g, "");
// Words that were searched for are marked softly rather than boxed in red.
Overlayer.outline = (rects) => Overlayer.highlight(rects, { color: "#f0a020" });

// What decides the pages themselves; everything else is put on open pages.
const samePages = (a: Project, b: Project) =>
  a.chapters === b.chapters &&
  a.figures === b.figures &&
  a.title === b.title &&
  a.author === b.author;

// Opens one book in foliate-js and keeps its place, notes and settings. A
// change to the pages opens a new copy behind the one on screen, which stays
// until the new one shows the same place.
export class Reader {
  readonly state: Store<ReaderState>;
  onKey: (event: KeyboardEvent) => void = () => {};
  // A click on the middle of the page.
  onPress: () => void = () => {};
  private stage?: HTMLElement;
  private noteBox?: HTMLElement;
  private shown?: Shown;
  private wanted?: { book: Book; files: DesignFiles | null };
  private opening = 0;
  private dark = false;
  private moving: Promise<unknown> = Promise.resolve();
  private turning: { waiting?: number } = {};
  private target = "";
  private last?: FoliateRelocate;
  private sheet = { page: 1, total: 1 };
  private linkBox?: Box;
  private wheeled = 0;
  private noted = 0;
  private saveTimer?: ReturnType<typeof setTimeout>;

  constructor(readonly id: string) {
    this.state = createStore<ReaderState>({
      status: "opening",
      message: "",
      edition: "made",
      toc: [],
      colors: {
        paper: "#ffffff",
        ink: "#24262a",
        primary: "#35679d",
        dark: false,
      },
      settings: readSettings(),
      saved: readReadingState(id),
      pen: { color: "yellow", style: "highlight" },
    });
  }
  mount(stage: HTMLElement, noteBox: HTMLElement) {
    addEventListener("pagehide", this.flush);
    this.stage = stage;
    this.noteBox = noteBox;
    if (this.wanted) void this.open();
  }
  dispose() {
    this.flush();
    removeEventListener("pagehide", this.flush);
    this.opening++;
    this.shown?.view.close();
    this.shown?.view.remove();
    this.shown = undefined;
    this.stage = undefined;
  }

  // Shows this state of the book.
  show(book: Book, dark: boolean) {
    this.dark = dark;
    const edition = readerEdition(book.project);
    const files = edition === "made" ? designFiles(book.project) : null;
    const before = this.wanted;
    this.wanted = { book, files };
    if (!this.stage) return;
    if (
      this.shown &&
      before &&
      before.files === files &&
      this.shown.edition === edition &&
      samePages(before.book.project, book.project)
    ) {
      this.dressPages();
      return;
    }
    void this.open();
  }

  private look(edition: ReaderEdition, files: DesignFiles | null) {
    const { settings } = this.state.get();
    if (edition === "made" && files) {
      const dressed = dress(files, settings, this.dark);
      return {
        colors: dressed.colors,
        css: madePageCss(dressed, settings),
        design: dressed.design,
      };
    }
    const colors = publishedColors(settings, this.dark);
    return { colors, css: publishedPageCss(settings, colors) };
  }
  // Puts settings and colours on the pages that are open.
  private dressPages(shown = this.shown) {
    if (!shown) return;
    const { settings } = this.state.get();
    const look = this.look(shown.edition, shown.files);
    if (look.design && shown.live) {
      shown.live.wear(look.design);
      const art = liveArt(look.design);
      for (const { doc } of shown.view.renderer.getContents())
        for (const image of Array.from(doc.images)) {
          const path = /#(art\/[a-z0-9-]+\.svg)$/.exec(image.src)?.[1];
          if (path) image.src = art(path);
        }
    }
    const renderer = shown.view.renderer;
    const attributes: Record<string, string> = {
      flow: settings.mode === "scroll" ? "scrolled" : "paginated",
      "max-column-count": settings.columns === "two" ? "2" : "1",
      "max-inline-size": `${settings.columnWidth}px`,
      "max-block-size": `${Math.max(1440, screen.height)}px`,
      "margin-top": "56px",
      "margin-bottom": "48px",
      "margin-left": `${settings.margin}px`,
      "margin-right": `${settings.margin}px`,
      gap: `${settings.gap}%`,
    };
    for (const [name, value] of Object.entries(attributes))
      if (renderer.getAttribute(name) !== value)
        renderer.setAttribute(name, value);
    renderer.toggleAttribute("animated", settings.animated);
    renderer.setStyles(look.css);
    if (shown === this.shown) this.state.set({ colors: look.colors });
  }

  private async open() {
    const turn = ++this.opening;
    const stale = () => turn !== this.opening || !this.stage;
    const { book, files } = this.wanted!;
    const { project } = book;
    const edition: ReaderEdition = files ? "made" : "source";
    // The colours of the page are there before the page is.
    if (!this.shown)
      this.state.set({ colors: this.look(edition, files).colors });
    let view: FoliateView | undefined;
    try {
      const { makeBook } = await import("foliate-js/view.js");
      const live = files ? liveBook(book, files) : undefined;
      const opened: FoliateBook =
        live ||
        (await makeBook(
          new File([new Uint8Array(book.source)], "book.epub", {
            type: "application/epub+zip",
          }),
        ));
      if (stale()) return opened.destroy?.();
      view = document.createElement("foliate-view") as FoliateView;
      view.setAttribute("aria-label", "书籍正文");
      view.style.visibility = "hidden";
      this.stage!.append(view);
      await view.open(opened);
      if (stale()) return view.remove();
      const next: Shown = {
        view,
        book: opened,
        live,
        edition,
        chapters: sectionChapters(project, edition, opened.sections),
        project,
        files,
      };
      this.dressPages(next);
      let detail: FoliateRelocate | undefined;
      let sheet = { page: 1, total: 1 };
      // The renderer speaks first, so the page numbers are known by the time
      // the view tells the place.
      view.renderer.addEventListener(
        "relocate",
        (event) => {
          const { fraction = 0, size = 0 } = (event as CustomEvent).detail;
          if (size) sheet = sheetOf(fraction, size);
          if (this.shown === next) this.sheet = sheet;
        },
        { capture: true },
      );
      view.addEventListener("relocate", (event) => {
        detail = (event as CustomEvent).detail as FoliateRelocate;
        if (this.shown === next) this.arrive(detail);
      });
      await this.wire(next);
      await this.bringPlaces(next, stale);
      if (stale()) return this.drop(next);
      await this.settle(next, stale);
      if (stale()) return this.drop(next);
      const previous = this.shown;
      this.shown = next;
      this.sheet = sheet;
      view.style.visibility = "";
      if (previous) this.drop(previous);
      this.state.set({
        status: "ready",
        message: "",
        edition,
        toc: flatten(opened.toc || []),
      });
      // Settings may have changed while the pages were laid out.
      this.dressPages(next);
      if (detail) this.arrive(detail);
    } catch (error) {
      if (turn !== this.opening) return;
      if (view && view !== this.shown?.view) view.remove();
      const message = reason(error, "这本书无法显示。");
      if (this.shown) notify(message, { tone: "error" });
      else this.state.set({ status: "failed", message });
    }
  }
  private drop(shown: Shown) {
    shown.view.close();
    shown.view.remove();
  }
  // Saved places, notes and highlights are found again in this copy.
  private async bringPlaces(next: Shown, stale: () => boolean) {
    const cache = new Map<number, Promise<Document>>();
    const documents = (index: number) => {
      if (!cache.has(index))
        cache.set(index, next.book.sections[index].createDocument());
      return cache.get(index)!;
    };
    const locate = <T extends ReadingPosition>(item: T, exact = false) =>
      reanchor(next.edition, next.book, documents, item, exact, next.chapters);
    const { saved } = this.state.get();
    const converted = saved.legacy
      ? await convertLegacy(
          next.project,
          next.edition,
          next.book,
          documents,
          saved.legacy,
          next.chapters,
        )
      : undefined;
    const annotations = new Map<string, ReaderAnnotation>();
    for (const a of [...saved.annotations, ...(converted?.annotations || [])])
      annotations.set(a.id, await locate(a, true));
    const bookmarks = new Map<string, ReaderBookmark>();
    for (const b of [...saved.bookmarks, ...(converted?.bookmarks || [])])
      bookmarks.set(b.id, await locate(b));
    const at = saved.location || converted?.location;
    const location = at && (await locate(at));
    if (stale()) return;
    this.state.set(({ saved: { legacy: _, ...now } }) => ({
      saved: {
        ...now,
        // Reading went on meanwhile; settle() follows it.
        location: now.location === saved.location ? location : now.location,
        annotations: [
          ...now.annotations.map((a) => annotations.get(a.id) || a),
          ...(converted?.annotations || [])
            .filter((a) => !now.annotations.some((b) => b.id === a.id))
            .map((a) => annotations.get(a.id)!),
        ],
        bookmarks: [
          ...now.bookmarks.map((b) => bookmarks.get(b.id) || b),
          ...(converted?.bookmarks || [])
            .filter((b) => !now.bookmarks.some((c) => c.id === b.id))
            .map((b) => bookmarks.get(b.id)!),
        ],
      },
    }));
    this.locateIn = locate;
  }
  private locateIn: <T extends ReadingPosition>(item: T) => Promise<T> = async (
    item,
  ) => item;
  // Turns the new copy to where the reader is, following page turns made while
  // it was being opened.
  private async settle(next: Shown, stale: () => boolean) {
    let at = this.state.get().saved.location;
    if (at?.cfi) await next.view.init({ lastLocation: at.cfi });
    else if (at?.chapterId)
      await next.view.goTo(
        Math.max(0, chapterSection(next.project, next.chapters, at.chapterId)),
      );
    else await next.view.init({ showTextStart: false });
    for (;;) {
      const last = this.moving;
      await last;
      if (stale()) return;
      if (last !== this.moving) continue;
      const now = this.state.get().saved.location;
      if (!now || now.cfi === at?.cfi || !this.shown) return;
      at = now;
      const { cfi } = await this.locateIn(now);
      if (stale()) return;
      await next.view.goTo(
        cfi ||
          Math.max(
            0,
            chapterSection(next.project, next.chapters, now.chapterId),
          ),
      );
      // The place is now written in the terms of this copy.
      if (cfi !== now.cfi) at = this.state.get().saved.location;
      return;
    }
  }

  private arrive(detail: FoliateRelocate) {
    const shown = this.shown;
    if (!shown) return;
    const { view, chapters, edition } = shown;
    this.last = detail;
    const index = detail.section?.current ?? 0;
    let start = detail.cfi,
      end = detail.cfi;
    if (detail.range) {
      const first = detail.range.cloneRange();
      first.collapse(true);
      const last = detail.range.cloneRange();
      last.collapse(false);
      start = view.getCFI(index, first);
      end = view.getCFI(index, last);
    }
    const fraction = Math.min(1, Math.max(0, detail.fraction));
    const jumped =
      this.target &&
      chapterSection(shown.project, chapters, this.target) === index
        ? this.target
        : "";
    this.target = "";
    const chapterId = jumped || this.chapterAt(index);
    const quote = quoteAt(detail.range).slice(0, 40);
    const place: Place = {
      fraction,
      start,
      end,
      quote,
      title: detail.tocItem?.label?.trim() || shown.project.title,
      tocId: detail.tocItem?.id,
      chapterId,
      point: this.pointAt(shown, chapterId, detail.range),
      ...this.sheet,
    };
    const { place: before, popup } = this.state.get();
    const location: ReadingPosition = {
      cfi: start,
      edition,
      fraction,
      quote,
      chapterId: chapters[index] || "",
    };
    this.state.set(({ saved }) => ({
      place,
      // Selecting text can report the same place again; only another page
      // closes the toolbar.
      ...(before?.start !== start && popup && { popup: undefined }),
      saved: {
        ...saved,
        location,
        progress: fraction,
        lastRead: new Date().toISOString(),
      },
    }));
    this.save();
  }
  private chapterAt(index: number) {
    const chapters = this.shown?.chapters || [];
    // A page between chapters belongs to the next one.
    return (
      chapters[index] ||
      chapters.slice(index).find(Boolean) ||
      chapters.filter(Boolean).at(-1) ||
      this.shown!.project.chapters[0].id
    );
  }
  // The paragraph a range ends in.
  private pointAt(shown: Shown, chapterId: string, range?: Range): Point {
    let node: Node | null = range?.endContainer || null;
    if (node?.nodeType === 3) node = node.parentNode;
    const element = node as Element | null;
    const own = element?.closest?.('[id^="b-"]');
    if (own) return { chapterId, blockId: own.id.slice(2) };
    const chapter = shown.project.chapters.find((c) => c.id === chapterId);
    const text = compact(
      element?.closest?.("p, li, blockquote, h1, h2, h3, h4, div")
        ?.textContent || "",
    ).slice(0, 80);
    const block =
      text.length > 3
        ? chapter?.blocks.find((b) => compact(b.text).startsWith(text))
        : undefined;
    return { chapterId, ...(block && { blockId: block.id }) };
  }

  private async wire(shown: Shown) {
    const { view, book } = shown;
    const { FootnoteHandler } = await import("foliate-js/footnotes.js");
    const footnotes = new FootnoteHandler();
    footnotes.addEventListener("before-render", (event) => {
      const popup = (event as CustomEvent).detail.view as FoliateView;
      const r = popup.renderer;
      r.setAttribute("flow", "scrolled");
      r.setAttribute("no-preload", "");
      r.setAttribute("no-background", "");
      for (const side of ["top", "right", "bottom", "left"])
        r.setAttribute(`margin-${side}`, "0px");
      r.setAttribute("gap", "0%");
      r.setStyles(this.look(shown.edition, shown.files).css + noteCss);
      this.noteBox?.replaceChildren(popup);
    });
    footnotes.addEventListener("render", (event) => {
      const popup = (event as CustomEvent).detail.view as FoliateView;
      const doc = popup.renderer.getContents()[0]?.doc as Document | undefined;
      const text = doc?.createRange();
      text?.selectNodeContents(doc!.body);
      const height = text?.getBoundingClientRect().height || 0;
      this.state.set({ note: this.linkBox && { ...this.linkBox, height } });
    });
    view.addEventListener("link", (event) => {
      const { a } = (event as CustomEvent).detail as { a: HTMLAnchorElement };
      this.linkBox = onScreen(a);
      footnotes
        .handle(book, event)
        ?.catch(() => this.state.set({ note: undefined }));
    });
    view.addEventListener("external-link", (event) => {
      event.preventDefault();
      const { href } = (event as CustomEvent).detail as { href: string };
      notify(href, {
        action: {
          label: "复制链接",
          run: () => void navigator.clipboard.writeText(href),
        },
      });
    });
    view.addEventListener("draw-annotation", (event) => {
      const { draw, annotation } = (event as CustomEvent).detail as {
        draw: (fn: unknown, options: Record<string, unknown>) => void;
        annotation: ReturnType<typeof overlay>;
      };
      draw(Overlayer[annotation.style], {
        color: highlightColors[annotation.color],
      });
    });
    view.addEventListener("show-annotation", (event) => {
      const { value, range } = (event as CustomEvent).detail as {
        value: string;
        range: Range;
      };
      this.noted = Date.now();
      const annotation = this.state
        .get()
        .saved.annotations.find((a) => a.cfi === value);
      if (annotation)
        this.state.set({
          popup: { kind: "annotation", annotation, box: onScreen(range) },
        });
    });
    view.addEventListener("create-overlay", (event) => {
      const { index } = (event as CustomEvent).detail as { index: number };
      for (const annotation of this.state.get().saved.annotations) {
        if (!annotation.cfi) continue;
        try {
          if (view.resolveCFI(annotation.cfi).index === index)
            void view.addAnnotation(overlay(annotation));
        } catch {
          /* It stays in the list of notes. */
        }
      }
    });
    view.addEventListener("load", (event) =>
      this.attach((event as CustomEvent).detail.doc as Document),
    );
  }
  private attach(doc: Document) {
    doc.addEventListener("keydown", (event) => this.onKey(event));
    doc.addEventListener("mousedown", () => this.closeLayers());
    const select = () => setTimeout(() => this.readSelection(doc), 0);
    doc.addEventListener("mouseup", select);
    doc.addEventListener("touchend", select);
    doc.addEventListener("keyup", (event) => {
      if (event.key === "Shift") select();
    });
    let open = false;
    doc.addEventListener("mousedown", () => (open = this.hasLayers()), true);
    doc.addEventListener("click", (event) => {
      const element = event.target as Element | null;
      if (doc.getSelection()?.toString() || element?.closest("a[href]")) return;
      const image = element?.closest("img, image");
      const src =
        image &&
        (image.getAttribute("src") ||
          image.getAttribute("href") ||
          image.getAttributeNS("http://www.w3.org/1999/xlink", "href"));
      if (src && !src.startsWith("data:image/svg"))
        return this.state.set({ image: new URL(src, doc.baseURI).href });
      // The click that closed a toolbar does nothing else.
      if (open || !this.stage) return;
      const frame = doc.defaultView?.frameElement?.getBoundingClientRect();
      const box = this.stage.getBoundingClientRect();
      const x = (frame?.left ?? 0) + event.clientX - box.left;
      const paged = this.state.get().settings.mode === "paged";
      const at = Date.now();
      setTimeout(() => {
        if (this.noted >= at) return;
        if (paged && x < box.width * 0.28) this.left();
        else if (paged && x > box.width * 0.72) this.right();
        else this.onPress();
      }, 0);
    });
    doc.addEventListener("wheel", this.wheel, { passive: true });
  }
  wheel = (event: WheelEvent) => {
    if (this.state.get().settings.mode !== "paged") return;
    const now = Date.now();
    const distance =
      Math.abs(event.deltaY) > Math.abs(event.deltaX)
        ? event.deltaY
        : event.deltaX;
    if (now - this.wheeled < 380 || Math.abs(distance) < 8) return;
    this.wheeled = now;
    if (distance > 0) this.next();
    else this.prev();
  };
  private readSelection(doc: Document) {
    const shown = this.shown;
    const selection = doc.getSelection();
    if (!shown || !selection || selection.isCollapsed || !selection.rangeCount)
      return;
    const range = selection.getRangeAt(0);
    const quote = range.toString().trim();
    const index = shown.view.renderer
      .getContents()
      .find((content) => content.doc === doc)?.index;
    if (!quote || index === undefined) return;
    this.state.set({
      popup: {
        kind: "selection",
        cfi: shown.view.getCFI(index, range),
        quote,
        point: this.pointAt(shown, this.chapterAt(index), range),
        box: onScreen(range),
      },
    });
  }

  private hasLayers() {
    const { popup, note } = this.state.get();
    return !!popup || !!note;
  }
  closeLayers() {
    if (this.hasLayers()) this.state.set({ popup: undefined, note: undefined });
  }
  deselect() {
    this.closeLayers();
    this.shown?.view.deselect();
  }

  // foliate-js drops a request that comes while a page is turning, so each one
  // waits for the last. Turns still waiting give way to a jump.
  private move(to: (view: FoliateView) => Promise<unknown>) {
    const view = this.shown?.view;
    this.turning = {};
    if (view) return this.after(view, to);
  }
  private after(
    view: FoliateView,
    to: (view: FoliateView) => Promise<unknown>,
  ) {
    this.moving = this.moving
      .then(() => (this.shown?.view === view ? to(view) : undefined))
      .catch(() => {});
    return this.moving;
  }
  private turn(to: (view: FoliateView) => Promise<unknown>) {
    const view = this.shown?.view;
    const { turning } = this;
    const waiting = turning.waiting ?? 0;
    // A key held down should not go on turning pages once it is let go.
    if (!view || waiting > 2) return;
    turning.waiting = waiting + 1;
    void this.after(view, async (view) => {
      if (this.turning === turning) await to(view);
      turning.waiting!--;
    });
  }
  next = () => this.turn((view) => view.next());
  prev = () => this.turn((view) => view.prev());
  left = () => this.turn((view) => view.goLeft());
  right = () => this.turn((view) => view.goRight());
  go = (target: string) => {
    this.deselect();
    this.move((view) => view.goTo(target));
  };
  goToFraction(fraction: number) {
    this.move((view) => view.goToFraction(fraction));
  }
  goToPoint({ chapterId, blockId }: Point) {
    const shown = this.shown;
    if (!shown) return;
    const index = chapterSection(shown.project, shown.chapters, chapterId);
    if (index < 0) return;
    this.deselect();
    this.target = chapterId;
    this.move(async (view) => {
      if (blockId) {
        const doc = await shown.book.sections[index].createDocument();
        const block = shown.project.chapters
          .find((c) => c.id === chapterId)
          ?.blocks.find((b) => b.id === blockId);
        const found =
          doc.getElementById(`b-${blockId}`) ||
          Array.from(doc.querySelectorAll("p, li, h1, h2, h3")).find(
            (el) =>
              block && compact(el.textContent || "") === compact(block.text),
          );
        if (found) {
          const range = doc.createRange();
          range.selectNodeContents(found);
          range.collapse(true);
          return view.goTo(
            CFI.joinIndir(
              shown.book.sections[index].cfi!,
              CFI.fromRange(range),
            ),
          );
        }
      }
      return view.goTo(index);
    });
  }
  goToToc(step: -1 | 1) {
    const { toc, place } = this.state.get();
    const at = toc.findIndex((item) => item.id === place?.tocId);
    const next = toc[at + step];
    if (next) this.go(next.href);
  }

  change(settings: Partial<ReaderSettings>) {
    this.state.set((state) => ({
      settings: { ...state.settings, ...settings },
    }));
    try {
      writeSettings(this.state.get().settings);
    } catch {
      /* The setting still holds until the app closes. */
    }
    this.dressPages();
  }

  private save() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(this.flush, 400);
  }
  private failed = false;
  // Writes only what changed here: another reader of this book may have saved
  // since this one read its state.
  private flush = () => {
    if (this.saveTimer === undefined) return;
    clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    try {
      writeReadingState(this.id, this.state.get().saved);
      this.failed = false;
    } catch {
      if (!this.failed)
        notify("阅读进度没有保存，请检查磁盘空间。", { tone: "error" });
      this.failed = true;
    }
  };
  private changeSaved(change: (saved: ReadingState) => Partial<ReadingState>) {
    this.state.set(({ saved }) => ({ saved: { ...saved, ...change(saved) } }));
    this.save();
  }
  bookmarkHere(): ReaderBookmark | undefined {
    const { place, saved, edition } = this.state.get();
    if (!place) return undefined;
    return saved.bookmarks.find((b) => {
      if (!b.cfi || b.edition !== edition) return false;
      try {
        return (
          CFI.compare(b.cfi, place.start) >= 0 &&
          CFI.compare(b.cfi, place.end) <= 0
        );
      } catch {
        return false;
      }
    });
  }
  toggleBookmark = () => {
    const { place, edition } = this.state.get();
    if (!place) return;
    const here = this.bookmarkHere();
    if (here) return this.removeBookmark(here.id);
    this.changeSaved(({ bookmarks }) => ({
      bookmarks: [
        ...bookmarks,
        {
          id: newId(),
          cfi: place.start,
          edition,
          fraction: place.fraction,
          quote: place.quote,
          chapterId: place.chapterId,
          label: place.title,
          createdAt: new Date().toISOString(),
        },
      ],
    }));
  };
  removeBookmark(id: string) {
    this.changeSaved(({ bookmarks }) => ({
      bookmarks: bookmarks.filter((b) => b.id !== id),
    }));
  }
  annotate(
    { cfi, quote, point }: Extract<Popup, { kind: "selection" }>,
    pen = this.state.get().pen,
    note = "",
  ) {
    const { place, edition } = this.state.get();
    const annotation: ReaderAnnotation = {
      id: newId(),
      cfi,
      edition,
      fraction: place?.fraction || 0,
      quote,
      chapterId: point.chapterId,
      label: place?.title || "",
      note,
      ...pen,
      createdAt: new Date().toISOString(),
    };
    this.state.set({ pen });
    this.changeSaved(({ annotations }) => ({
      annotations: [...annotations, annotation],
    }));
    void this.shown?.view.addAnnotation(overlay(annotation));
    this.deselect();
    return annotation;
  }
  updateAnnotation(next: ReaderAnnotation) {
    this.changeSaved(({ annotations }) => ({
      annotations: annotations.map((a) => (a.id === next.id ? next : a)),
    }));
    if (next.cfi) void this.shown?.view.addAnnotation(overlay(next));
    const { popup } = this.state.get();
    if (popup?.kind === "annotation" && popup.annotation.id === next.id)
      this.state.set({ popup: { ...popup, annotation: next } });
  }
  removeAnnotation({ id, cfi }: ReaderAnnotation) {
    this.changeSaved(({ annotations }) => ({
      annotations: annotations.filter((a) => a.id !== id),
    }));
    if (cfi) void this.shown?.view.deleteAnnotation({ value: cfi });
    this.closeLayers();
  }

  // Finds words in the whole book, chapter by chapter.
  async *search(query: string): AsyncGenerator<SearchGroup> {
    const view = this.shown?.view;
    if (!view) return;
    let count = 0;
    for await (const result of view.search({ query })) {
      if (result === "done") return;
      if ("subitems" in result) {
        count += result.subitems.length;
        yield result as SearchGroup;
        if (count >= 500) return;
      }
    }
  }
  clearSearch() {
    this.shown?.view.clearSearch();
  }
}
