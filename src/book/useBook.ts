import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as CFI from "foliate-js/epubcfi.js";
import { Overlayer } from "foliate-js/overlayer.js";
import { activeLayout } from "../core/layout";
import { newId, type Project, type Workspace } from "../core/model";
import { pageLook, pageTheme } from "../core/page-look";
import {
  defaultReaderSettings,
  highlightColors,
  readReadingState,
  readSettings,
  writeReadingState,
  type HighlightColor,
  type HighlightStyle,
  type ReaderAnnotation,
  type ReaderBookmark,
  type ReaderEdition,
  type ReaderSettings,
  type ReadingPosition,
  type ReadingState,
} from "../core/reader";
import {
  chapterSection,
  convertLegacy,
  quoteAt,
  readerBook,
  readerBookKey,
  readerEdition,
  reanchor,
  sectionChapters,
} from "../core/reader-book";
import { footnoteStyles, pageStyles, showPages } from "./page-styles";

export type BookMode = "read" | "design" | "pictures" | "text" | "facts";
export type Popup = { x: number; y: number } & (
  | { kind: "selection"; cfi: string; quote: string }
  | { kind: "annotation"; annotation: ReaderAnnotation }
);
export type SearchGroup = {
  index: number;
  label: string;
  subitems: {
    cfi: string;
    excerpt: { pre: string; match: string; post: string };
  }[];
};
export type FlatTocItem = FoliateTOCItem & { depth: number };

// The book on screen, kept with what it was made from.
interface Shown {
  view: FoliateView;
  book: FoliateBook;
  edition: ReaderEdition;
  chapters: (string | undefined)[];
  key: string;
  source: Uint8Array;
  layoutId: string;
}
const layoutId = (project: Project) => activeLayout(project)?.record.id || "";
// Modes that show the pages of the book itself.
export const showsPages = (mode: BookMode) =>
  mode === "read" || mode === "design" || mode === "pictures";

const overlay = (a: Pick<ReaderAnnotation, "cfi" | "color" | "style">) => ({
  value: a.cfi,
  color: a.color,
  style: a.style,
});
const flatten = (items: FoliateTOCItem[], depth = 0): FlatTocItem[] =>
  items.flatMap((item) => [
    { ...item, depth },
    ...flatten(item.subitems || [], depth + 1),
  ]);
function metadataText(value: unknown): string {
  if (!value) return "";
  if (typeof value === "string") return value;
  if (Array.isArray(value))
    return value.map(metadataText).filter(Boolean).join("、");
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    if ("name" in record) return metadataText(record.name);
    return metadataText(Object.values(record)[0]);
  }
  return "";
}
// Where a range is on screen: its page is a frame with an offset of its own.
function screenRect(range: Range) {
  const frame = range.startContainer.ownerDocument?.defaultView?.frameElement;
  const outer = frame?.getBoundingClientRect();
  const inner = range.getBoundingClientRect();
  return {
    left: (outer?.left ?? 0) + inner.left,
    top: (outer?.top ?? 0) + inner.top,
    bottom: (outer?.top ?? 0) + inner.bottom,
    width: inner.width,
  };
}
// Centred over the range, or under it near the top of the window.
function popupAt(range: Range) {
  const box = screenRect(range);
  return {
    x: Math.max(
      172,
      Math.min(window.innerWidth - 172, box.left + box.width / 2),
    ),
    y:
      box.top < 150
        ? Math.min(window.innerHeight - 140, box.bottom + 10)
        : Math.max(12, box.top - 108),
  };
}

// Opens one book and keeps it open while the window switches between reading,
// layout and pictures. Style changes are put on the open pages; a change to
// the pages themselves opens a new copy behind the one on screen, which stays
// until the new one shows the same place.
export function useBook({
  workspace,
  mode,
  chapterId,
  darkApp,
  onChapter,
  onPick,
  onError,
}: {
  workspace: Workspace;
  mode: BookMode;
  chapterId: string;
  darkApp: boolean;
  onChapter: (id: string) => void;
  // A paragraph chosen on the page while placing pictures.
  onPick: (blockId: string) => void;
  onError: (message: string) => void;
}) {
  const project = workspace.project;
  const active = showsPages(mode);
  const key = useMemo(
    () => readerBookKey(project, workspace.assetBytes),
    [project, workspace.assetBytes],
  );
  const [state, setState] = useState<ReadingState>(() =>
    readReadingState(project.id),
  );
  const [settings, setSettings] = useState(readSettings);
  const [opened, setOpened] = useState<"opening" | "ready" | "failed">(
    "opening",
  );
  const [openError, setOpenError] = useState("");
  const [edition, setEdition] = useState(() =>
    readerEdition(project, workspace.assetBytes),
  );
  // The contents listed, and the copy of the book they belong to.
  const [{ toc, copy }, setContents] = useState<{
    toc: FoliateTOCItem[];
    copy?: Shown;
  }>({ toc: [] });
  const [meta, setMeta] = useState({
    title: project.title,
    author: project.author,
  });
  const [cover, setCover] = useState<{ mime: string; bytes: Uint8Array }>();
  const [location, setLocation] = useState<FoliateRelocate>();
  const [pages, setPages] = useState({ page: 0, total: 1 });
  const [visible, setVisible] = useState<{ start: string; end: string }>();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchGroup[]>([]);
  const [searching, setSearching] = useState(false);
  const [popup, setPopup] = useState<Popup>();
  const [footnote, setFootnote] = useState<{ x: number; y: number }>();
  const [image, setImage] = useState<string>();
  const [color, setColor] = useState<HighlightColor>("yellow");
  const [highlightStyle, setHighlightStyle] =
    useState<HighlightStyle>("highlight");
  const [status, setStatus] = useState("");
  const [picked, setPicked] = useState("");
  const stage = useRef<HTMLDivElement>(null);
  const footnoteBox = useRef<HTMLDivElement>(null);
  const shown = useRef<Shown | undefined>(undefined);
  const place = useRef<ReadingPosition | undefined>(undefined);
  // The last jump or page turn, done once the pages have arrived there.
  const moving = useRef<Promise<unknown>>(Promise.resolve());
  // The chapter a jump was made to. It can share a page with the one before.
  const target = useRef("");
  const lastDetail = useRef<FoliateRelocate | undefined>(undefined);
  const storageErrorShown = useRef(false);
  const searchToken = useRef(0);
  const linkRect = useRef<DOMRect | undefined>(undefined);
  const lastWheel = useRef(0);
  const annotationClicked = useRef(0);
  const keyHandler = useRef<(event: KeyboardEvent) => void>(() => {});
  const latest = useRef({
    workspace,
    mode,
    chapterId,
    state,
    settings,
    darkApp,
    onChapter,
    onPick,
    onError,
  });
  latest.current = {
    workspace,
    mode,
    chapterId,
    state,
    settings,
    darkApp,
    onChapter,
    onPick,
    onError,
  };

  // Reading follows the reader's settings. While the layout is being made the
  // pages show the book alone, on a single sheet.
  const reading = mode === "read";
  const pageSettings = useMemo<ReaderSettings>(
    () =>
      reading
        ? settings
        : {
            ...settings,
            overrideFont: false,
            overrideLayout: false,
            overrideColor: false,
            fontWeight: defaultReaderSettings.fontWeight,
            theme: "auto",
            mode: "paged",
            columns: "one",
            columnWidth: 640,
            margin: 48,
            gap: 7,
            animated: false,
          },
    [reading, settings],
  );
  const look = useMemo(
    () => pageLook(project, edition),
    // Everything the look is made of; text edits leave it unchanged.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      edition,
      project.templateId,
      project.typography,
      project.stylePack,
      project.layout.active,
      project.creation.records,
    ],
  );
  const theme = useMemo(
    () => pageTheme(look, pageSettings.theme, reading && darkApp),
    [look, pageSettings.theme, reading, darkApp],
  );
  const dressed = useRef({ pageSettings, theme, look, picked });
  dressed.current = {
    pageSettings,
    theme,
    look,
    picked: mode === "pictures" ? picked : "",
  };
  const dress = useCallback((view: FoliateView, for_?: ReaderEdition) => {
    const d = dressed.current;
    const { workspace, darkApp, mode } = latest.current;
    // A copy being opened can be the other edition of the one on screen.
    const look = for_ ? pageLook(workspace.project, for_) : d.look;
    const theme = for_
      ? pageTheme(look, d.pageSettings.theme, mode === "read" && darkApp)
      : d.theme;
    showPages(
      view,
      d.pageSettings,
      theme,
      look,
      d.picked
        ? `[id="b-${d.picked}"] { outline: 2px solid ${theme.primary}; outline-offset: 4px; border-radius: 2px; }`
        : "",
    );
  }, []);
  useEffect(() => {
    const current = shown.current;
    if (
      current &&
      current.edition === edition &&
      current.layoutId === layoutId(latest.current.workspace.project)
    )
      dress(current.view);
  }, [pageSettings, theme, look, picked, mode, edition, dress]);

  const persist = useCallback(
    (next: ReadingState) => {
      try {
        writeReadingState(project.id, next);
        storageErrorShown.current = false;
      } catch {
        if (!storageErrorShown.current) {
          storageErrorShown.current = true;
          latest.current.onError(
            "阅读进度没有保存，请先导出笔记，再检查磁盘空间。",
          );
        }
      }
    },
    [project.id],
  );
  useEffect(() => {
    const timer = setTimeout(() => persist(state), 200);
    return () => clearTimeout(timer);
  }, [state, persist]);
  useEffect(() => {
    const flush = () => persist(latest.current.state);
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [persist]);
  useEffect(() => {
    try {
      localStorage.setItem(
        "bookloom-reader-settings",
        JSON.stringify(settings),
      );
    } catch {
      latest.current.onError("阅读设置无法保存，请检查本地存储空间。");
    }
  }, [settings]);
  useEffect(() => {
    if (!status) return;
    const timer = setTimeout(() => setStatus(""), 2500);
    return () => clearTimeout(timer);
  }, [status]);

  const move = (to: (view: FoliateView) => Promise<unknown>) => {
    const view = shown.current?.view;
    if (view) moving.current = to(view).catch(() => {});
  };

  const chapterAt = (chapters: (string | undefined)[], index: number) =>
    chapters[index] ||
    // A page between chapters, such as the contents, belongs to the next one.
    chapters.slice(index).find(Boolean) ||
    latest.current.workspace.project.chapters[0].id;

  // The view on screen moved to another place.
  const arrive = useCallback((detail: FoliateRelocate) => {
    const current = shown.current;
    if (!current) return;
    const { view, chapters, edition } = current;
    lastDetail.current = detail;
    setLocation(detail);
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
    // Selecting text can report the same place again; only a new page closes
    // the toolbar.
    setVisible((previous) => {
      if (previous?.start !== start) setPopup(undefined);
      return { start, end };
    });
    const fraction = Math.min(1, Math.max(0, detail.fraction));
    const position: ReadingPosition = {
      cfi: start,
      edition,
      fraction,
      quote: quoteAt(detail.range).slice(0, 40),
      chapterId: chapters[index] || "",
    };
    place.current = position;
    // Looking through the book while making it leaves the reading place alone.
    if (latest.current.mode === "read")
      setState((s) => ({
        ...s,
        location: position,
        progress: fraction,
        lastRead: new Date().toISOString(),
      }));
    const chapter =
      target.current &&
      chapterSection(
        latest.current.workspace.project,
        chapters,
        target.current,
      ) === index
        ? target.current
        : chapterAt(chapters, index);
    target.current = "";
    if (chapter !== latest.current.chapterId) latest.current.onChapter(chapter);
  }, []);

  // Opens the book in foliate-js, the renderer Readest uses.
  useEffect(() => {
    const before = shown.current;
    if (before?.key === key && before.source === workspace.sourceBytes) return;
    // Pages out of sight are made when they are next shown.
    if (!active) return;
    let disposed = false;
    let view: FoliateView | undefined;
    const open = async () => {
      const { workspace } = latest.current;
      const { project } = workspace;
      const edition = readerEdition(project, workspace.assetBytes);
      const { makeBook } = await import("foliate-js/view.js");
      const bytes = await readerBook(workspace, edition);
      if (disposed) return;
      const book = await makeBook(
        new File([new Uint8Array(bytes)], "book.epub", {
          type: "application/epub+zip",
        }),
      );
      if (disposed || !stage.current) return book.destroy?.();
      view = document.createElement("foliate-view") as FoliateView;
      view.setAttribute("aria-label", "书籍正文");
      view.style.visibility = "hidden";
      stage.current.append(view);
      await view.open(book);
      if (disposed) return;
      const chapters = sectionChapters(project, edition, book.sections);
      dress(view, edition);
      let detail: FoliateRelocate | undefined;
      let sheet = { page: 0, total: 1 };
      view.addEventListener("relocate", (event) => {
        detail = (event as CustomEvent).detail as FoliateRelocate;
        if (view === shown.current?.view) arrive(detail);
      });
      view.renderer.addEventListener("relocate", (event) => {
        const { fraction, size } = (event as CustomEvent).detail as {
          fraction?: number;
          size?: number;
        };
        if (!size) return;
        sheet = {
          page: Math.round((fraction || 0) / size),
          total: Math.max(1, Math.round(1 / size)),
        };
        if (view === shown.current?.view) setPages(sheet);
      });
      await wire(view, book);

      // Bring saved places into this copy before showing its first page.
      const cache = new Map<number, Promise<Document>>();
      const documents = (index: number) => {
        if (!cache.has(index))
          cache.set(index, book.sections[index].createDocument());
        return cache.get(index)!;
      };
      const locate = <T extends ReadingPosition>(item: T, exact = false) =>
        reanchor(edition, book, documents, item, exact, chapters);
      let at = place.current;
      const saved = latest.current.state;
      const converted = saved.legacy
        ? await convertLegacy(
            project,
            edition,
            book,
            documents,
            saved.legacy,
            chapters,
          )
        : undefined;
      const annotations = new Map<string, ReaderAnnotation>();
      for (const a of [...saved.annotations, ...(converted?.annotations || [])])
        annotations.set(a.id, await locate(a, true));
      const bookmarks = new Map<string, ReaderBookmark>();
      for (const b of [...saved.bookmarks, ...(converted?.bookmarks || [])])
        bookmarks.set(b.id, await locate(b));
      const readingAt = saved.location || converted?.location;
      const location = readingAt && (await locate(readingAt));
      if (disposed) return;
      const settle = (s: ReadingState): ReadingState => {
        const { legacy: _converted, ...rest } = s;
        const known = new Set(
          [...s.annotations, ...s.bookmarks].map((item) => item.id),
        );
        return {
          ...rest,
          location,
          annotations: [
            ...s.annotations.map((a) => annotations.get(a.id) || a),
            ...(converted?.annotations || [])
              .filter((a) => !known.has(a.id))
              .map((a) => annotations.get(a.id)!),
          ],
          bookmarks: [
            ...s.bookmarks.map((b) => bookmarks.get(b.id) || b),
            ...(converted?.bookmarks || [])
              .filter((b) => !known.has(b.id))
              .map((b) => bookmarks.get(b.id)!),
          ],
        };
      };
      latest.current.state = settle(latest.current.state);
      setState(settle);

      // The page on screen, unless another chapter was chosen elsewhere.
      const { chapterId, mode } = latest.current;
      const start =
        !before || mode === "read"
          ? location
          : at && (!at.chapterId || at.chapterId === chapterId)
            ? await locate(at)
            : undefined;
      if (disposed) return;
      if (start?.cfi) await view.init({ lastLocation: start.cfi });
      else {
        const index = chapterSection(project, chapters, chapterId);
        target.current = chapterId;
        if (index > 0) await view.goTo(index);
        else await view.init({ showTextStart: true });
      }
      // The copy on screen could be used all this time; go where it is now.
      for (;;) {
        const last = moving.current;
        await last;
        if (disposed) return;
        if (last !== moving.current) continue;
        const now = place.current;
        if (!now || now.cfi === at?.cfi) break;
        at = now;
        const { cfi } = await locate(now);
        if (disposed) return;
        await view.goTo(
          cfi || Math.max(0, chapterSection(project, chapters, now.chapterId)),
        );
      }
      if (disposed) return;
      const previous = shown.current;
      shown.current = {
        view,
        book,
        edition,
        chapters,
        key,
        source: workspace.sourceBytes,
        layoutId: layoutId(project),
      };
      view.style.visibility = "";
      previous?.view.close();
      previous?.view.remove();
      setEdition(edition);
      setContents({ toc: book.toc || [], copy: shown.current });
      setMeta({
        title: metadataText(book.metadata?.title) || project.title,
        author: metadataText(book.metadata?.author) || project.author,
      });
      book
        .getCover?.()
        .then(async (blob) => {
          if (!disposed)
            setCover(
              blob
                ? {
                    mime: blob.type,
                    bytes: new Uint8Array(await blob.arrayBuffer()),
                  }
                : undefined,
            );
        })
        .catch(() => {});
      // Settings may have changed while the pages were being laid out.
      dress(view, edition);
      setPages(sheet);
      if (detail) arrive(detail);
      setOpenError("");
      setOpened("ready");
    };
    // A shown book waits for typing or dragging to pause.
    const timer = setTimeout(
      () =>
        open().catch((reason) => {
          if (disposed) return;
          if (view && view !== shown.current?.view) {
            view.close();
            view.remove();
          }
          const message =
            reason instanceof Error && /[一-龥]/.test(reason.message)
              ? reason.message
              : "";
          setOpenError(message || "这本书无法打开，请在「正文」中检查章节。");
          if (!shown.current) setOpened("failed");
        }),
      before ? 250 : 0,
    );
    return () => {
      disposed = true;
      clearTimeout(timer);
      if (view && view !== shown.current?.view) {
        view.close();
        view.remove();
      }
    };
    // Everything else reaches the opening book through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, active, workspace.sourceBytes]);
  useEffect(
    () => () => {
      shown.current?.view.close();
      shown.current?.view.remove();
      shown.current = undefined;
    },
    [],
  );

  // Back in reading, the book opens where reading stopped; elsewhere it follows
  // the chapter being worked on.
  useEffect(() => {
    const current = shown.current;
    if (!current || opened !== "ready" || current.key !== key) return;
    if (mode === "read") {
      const saved = latest.current.state.location;
      if (saved?.cfi && saved.cfi !== place.current?.cfi)
        move((view) => view.goTo(saved.cfi));
      else if (!saved && lastDetail.current) arrive(lastDetail.current);
    } else if (showsPages(mode)) {
      const at = lastDetail.current?.section?.current ?? 0;
      const index = chapterSection(
        latest.current.workspace.project,
        current.chapters,
        chapterId,
      );
      if (index < 0 || index === at) return;
      if (chapterAt(current.chapters, at) === chapterId) return;
      target.current = chapterId;
      move((view) => view.goTo(index));
    }
    // Moving within the book is handled by the view itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, mode === "read" ? "" : chapterId, opened, key]);
  useEffect(() => {
    setPopup(undefined);
    setFootnote(undefined);
    setImage(undefined);
  }, [mode]);
  useEffect(() => setPicked(""), [chapterId, mode]);

  async function wire(view: FoliateView, book: FoliateBook) {
    const { FootnoteHandler } = await import("foliate-js/footnotes.js");
    const footnotes = new FootnoteHandler();
    footnotes.addEventListener("before-render", (event) => {
      const popupView = (event as CustomEvent).detail.view as FoliateView;
      const r = popupView.renderer;
      r.setAttribute("flow", "scrolled");
      r.setAttribute("no-preload", "");
      r.setAttribute("no-background", "");
      for (const side of ["top", "right", "bottom", "left"])
        r.setAttribute(`margin-${side}`, "0px");
      r.setAttribute("gap", "0%");
      const d = dressed.current;
      r.setStyles(pageStyles(d.pageSettings, d.theme, d.look) + footnoteStyles);
      footnoteBox.current?.replaceChildren(popupView);
    });
    footnotes.addEventListener("render", () => {
      const rect = linkRect.current;
      setFootnote({
        x: Math.max(
          12,
          Math.min(window.innerWidth - 372, (rect?.left ?? 200) - 180),
        ),
        y:
          rect && rect.bottom + 240 < window.innerHeight
            ? rect.bottom + 8
            : Math.max(12, (rect?.top ?? 300) - 248),
      });
    });
    view.addEventListener("link", (event) => {
      const { a } = (event as CustomEvent).detail as { a: HTMLAnchorElement };
      const outer =
        a.ownerDocument.defaultView?.frameElement?.getBoundingClientRect();
      const inner = a.getBoundingClientRect();
      linkRect.current = new DOMRect(
        (outer?.left ?? 0) + inner.left,
        (outer?.top ?? 0) + inner.top,
        inner.width,
        inner.height,
      );
      footnotes.handle(book, event)?.catch(() => setFootnote(undefined));
    });
    view.addEventListener("external-link", (event) => {
      event.preventDefault();
      setStatus("书中的外部链接不会在阅读器中打开");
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
      if (latest.current.mode !== "read") return;
      const { value, range } = (event as CustomEvent).detail as {
        value: string;
        range: Range;
      };
      const annotation = latest.current.state.annotations.find(
        (a) => a.cfi === value,
      );
      annotationClicked.current = Date.now();
      if (annotation)
        setPopup({ kind: "annotation", annotation, ...popupAt(range) });
    });
    view.addEventListener("create-overlay", (event) => {
      const { index } = (event as CustomEvent).detail as { index: number };
      for (const annotation of latest.current.state.annotations) {
        if (!annotation.cfi) continue;
        try {
          if (view.resolveCFI(annotation.cfi).index === index)
            void view.addAnnotation(overlay(annotation));
        } catch {
          /* A position from an older file is shown in the notes list only. */
        }
      }
    });
    view.addEventListener("load", (event) =>
      attachDocument(((event as CustomEvent).detail as { doc: Document }).doc),
    );
  }

  function attachDocument(doc: Document) {
    doc.addEventListener("keydown", (event) => keyHandler.current(event));
    // Pressing anywhere on the page closes the toolbar; a highlight under the
    // pointer opens its own toolbar on click.
    doc.addEventListener("mousedown", () => setPopup(undefined));
    const select = () => setTimeout(() => readSelection(doc), 0);
    doc.addEventListener("mouseup", select);
    doc.addEventListener("touchend", select);
    doc.addEventListener("keyup", (event) => {
      if (event.key === "Shift") select();
    });
    doc.addEventListener("click", (event) => {
      const element = event.target as Element | null;
      if (doc.getSelection()?.toString() || element?.closest("a[href]")) return;
      const { mode, onPick } = latest.current;
      if (mode === "pictures") {
        const block = element?.closest('[id^="b-"]')?.id.slice(2);
        if (block) {
          setPicked(block);
          onPick(block);
        }
        return;
      }
      if (mode !== "read") return;
      const img = element?.closest("img, image");
      if (img) {
        const src =
          img.getAttribute("src") ||
          img.getAttribute("href") ||
          img.getAttributeNS("http://www.w3.org/1999/xlink", "href");
        if (src) {
          setImage(new URL(src, doc.baseURI).href);
          return;
        }
      }
      // Readest's click zones: the outer thirds of the page turn it.
      if (dressed.current.pageSettings.mode !== "paged" || !stage.current)
        return;
      const frame = doc.defaultView?.frameElement?.getBoundingClientRect();
      const box = stage.current.getBoundingClientRect();
      const x = (frame?.left ?? 0) + event.clientX - box.left;
      const clicked = Date.now();
      setTimeout(() => {
        if (annotationClicked.current >= clicked) return;
        if (x < box.width * 0.3) turn.left();
        else if (x > box.width * 0.7) turn.right();
      }, 0);
    });
    doc.addEventListener("wheel", onWheel, { passive: true });
  }
  function onWheel(event: WheelEvent) {
    if (dressed.current.pageSettings.mode !== "paged") return;
    const now = Date.now();
    if (now - lastWheel.current < 350 || Math.abs(event.deltaY) < 8) return;
    lastWheel.current = now;
    if (event.deltaY > 0) turn.next();
    else turn.prev();
  }
  function readSelection(doc: Document) {
    if (latest.current.mode !== "read") return;
    const selection = doc.getSelection();
    const view = shown.current?.view;
    if (!view || !selection || selection.isCollapsed || !selection.rangeCount)
      return;
    const range = selection.getRangeAt(0);
    const quote = range.toString().trim();
    if (!quote) return;
    const index = view.renderer
      .getContents()
      .find((content) => content.doc === doc)?.index;
    if (index === undefined) return;
    setPopup({
      kind: "selection",
      cfi: view.getCFI(index, range),
      quote,
      ...popupAt(range),
    });
  }
  function clearSelection() {
    setPopup(undefined);
    shown.current?.view.deselect();
  }

  const flatToc = useMemo(() => flatten(toc), [toc]);
  const current = location?.tocItem?.id;
  const chapterTitle = location?.tocItem?.label?.trim() || meta.title;
  const tocIndex = flatToc.findIndex((item) => item.id === current);
  const currentBookmark = useMemo(
    () =>
      visible &&
      state.bookmarks.find((b) => {
        if (!b.cfi || b.edition !== edition) return false;
        try {
          return (
            CFI.compare(b.cfi, visible.start) >= 0 &&
            CFI.compare(b.cfi, visible.end) <= 0
          );
        } catch {
          return false;
        }
      }),
    [state.bookmarks, visible, edition],
  );

  const chapterNow = () =>
    chapterAt(shown.current?.chapters || [], location?.section?.current ?? 0);
  function go(to: string) {
    clearSelection();
    move((view) => view.goTo(inShownCopy(to)));
  }
  // Another copy may have replaced the one whose contents are still listed, with
  // other names for the chapters' files.
  function inShownCopy(to: string) {
    const now = shown.current;
    if (!now || !copy || now === copy || to.startsWith("epubcfi(")) return to;
    const chapter = copy.chapters[copy.book.resolveHref(to)?.index ?? -1];
    const index = chapter
      ? chapterSection(latest.current.workspace.project, now.chapters, chapter)
      : -1;
    return index < 0 ? to : index;
  }
  function goChapter(direction: -1 | 1) {
    const next = flatToc[tocIndex + direction];
    if (next) go(next.href);
  }
  function toggleBookmark() {
    if (!shown.current || !visible) return;
    if (currentBookmark) {
      setState((s) => ({
        ...s,
        bookmarks: s.bookmarks.filter((b) => b.id !== currentBookmark.id),
      }));
      setStatus("书签已移除");
      return;
    }
    setState((s) => ({
      ...s,
      bookmarks: [
        ...s.bookmarks,
        {
          id: newId(),
          cfi: visible.start,
          edition,
          fraction: location?.fraction || 0,
          quote: quoteAt(location?.range).slice(0, 40),
          chapterId: chapterNow(),
          label: chapterTitle,
          createdAt: new Date().toISOString(),
        },
      ],
    }));
    setStatus("书签已添加");
  }
  function removeBookmark(id: string) {
    setState((s) => ({
      ...s,
      bookmarks: s.bookmarks.filter((item) => item.id !== id),
    }));
  }
  function addAnnotation(cfi: string, quote: string, note = "") {
    const annotation: ReaderAnnotation = {
      id: newId(),
      cfi,
      edition,
      fraction: location?.fraction || 0,
      quote,
      chapterId: chapterNow(),
      label: chapterTitle,
      note,
      color,
      style: highlightStyle,
      createdAt: new Date().toISOString(),
    };
    setState((s) => ({ ...s, annotations: [...s.annotations, annotation] }));
    void shown.current?.view.addAnnotation(overlay(annotation));
    clearSelection();
    setStatus(note ? "笔记已保存" : "已添加高亮");
  }
  function updateAnnotation(next: ReaderAnnotation, message?: string) {
    setState((s) => ({
      ...s,
      annotations: s.annotations.map((a) => (a.id === next.id ? next : a)),
    }));
    if (next.cfi) void shown.current?.view.addAnnotation(overlay(next));
    if (message) setStatus(message);
  }
  function removeAnnotation(annotation: ReaderAnnotation) {
    setState((s) => ({
      ...s,
      annotations: s.annotations.filter((a) => a.id !== annotation.id),
    }));
    if (annotation.cfi)
      void shown.current?.view.deleteAnnotation({ value: annotation.cfi });
    setPopup(undefined);
    setStatus("已删除");
  }

  // Readest searches the whole book as you type and lists matches by chapter.
  useEffect(() => {
    const view = shown.current?.view;
    const token = ++searchToken.current;
    if (!view || !query.trim()) {
      view?.clearSearch();
      setResults([]);
      setSearching(false);
      return;
    }
    const timer = setTimeout(async () => {
      setResults([]);
      setSearching(true);
      let count = 0;
      try {
        for await (const result of view.search({ query: query.trim() })) {
          if (token !== searchToken.current) return;
          if (result === "done") break;
          if ("subitems" in result) {
            count += result.subitems.length;
            setResults((r) => [...r, result]);
            if (count >= 500) break;
          }
        }
      } catch {
        /* A section that cannot be searched is skipped. */
      }
      if (token === searchToken.current) setSearching(false);
    }, 300);
    return () => clearTimeout(timer);
  }, [query, opened, edition]);

  const turn = {
    next: () => move((view) => view.next()),
    prev: () => move((view) => view.prev()),
    left: () => move((view) => view.goLeft()),
    right: () => move((view) => view.goRight()),
  };
  return {
    project,
    stage,
    footnoteBox,
    state,
    setState,
    settings,
    setSettings,
    pageSettings,
    theme,
    look,
    edition,
    opened,
    openError,
    toc,
    flatToc,
    tocIndex,
    current,
    chapterTitle,
    meta,
    cover,
    location,
    pages,
    progress: location?.fraction ?? state.progress,
    query,
    setQuery,
    results,
    searching,
    popup,
    setPopup,
    clearSelection,
    footnote,
    setFootnote,
    image,
    setImage,
    color,
    setColor,
    highlightStyle,
    setHighlightStyle,
    status,
    setStatus,
    picked,
    setPicked,
    currentBookmark,
    toggleBookmark,
    removeBookmark,
    addAnnotation,
    updateAnnotation,
    removeAnnotation,
    placed: (item: { cfi: string; edition: string }) =>
      !!item.cfi && item.edition === edition,
    go,
    goChapter,
    goToFraction: (fraction: number) =>
      move((view) => view.goToFraction(fraction)),
    turn,
    onWheel,
    keyHandler,
  };
}
export type Book = ReturnType<typeof useBook>;
