import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  Bookmark,
  BookmarkCheck,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Copy,
  Download,
  Focus,
  Highlighter,
  Info,
  LibraryBig,
  List,
  Maximize,
  Minimize,
  Minimize2,
  NotebookPen,
  PanelLeftClose,
  PanelLeftOpen,
  PencilLine,
  Search,
  Trash2,
  X,
} from "lucide-react";
import * as CFI from "foliate-js/epubcfi.js";
import { Overlayer } from "foliate-js/overlayer.js";
import { bookWords, fileName, newId, type Workspace } from "../../core/model";
import {
  highlightColors,
  readerFonts,
  readReadingState,
  readSettings,
  readerThemes,
  writeReadingState,
  type HighlightColor,
  type HighlightStyle,
  type ReaderAnnotation,
  type ReadingPosition,
  type ReadingState,
} from "../../core/reader";
import {
  convertLegacy,
  quoteAt,
  readerEdition,
  reanchor,
  sectionChapters,
} from "../../core/reader-book";
import { previewEpub } from "../../core/export";
import { saveFile } from "../../platform/files";
import Dialog from "../Dialog";
import BookCover from "./BookCover";
import ReaderSettings from "./ReaderSettings";
import { bookStyles, fontFaces, footnoteStyles } from "./book-styles";
import { themeVariables } from "./theme";

type Panel = "contents" | "search" | "bookmarks" | "notes";
type Popup = {
  x: number;
  y: number;
  below: boolean;
} & (
  | { kind: "selection"; cfi: string; quote: string }
  | { kind: "annotation"; annotation: ReaderAnnotation }
);
type SearchGroup = {
  index: number;
  label: string;
  subitems: {
    cfi: string;
    excerpt: { pre: string; match: string; post: string };
  }[];
};
const colorNames: Record<HighlightColor, string> = {
  yellow: "黄色",
  red: "红色",
  green: "绿色",
  blue: "蓝色",
  violet: "紫色",
};
const styleNames: Record<HighlightStyle, string> = {
  highlight: "底色",
  underline: "下划线",
  squiggly: "波浪线",
};
const overlay = (a: Pick<ReaderAnnotation, "cfi" | "color" | "style">) => ({
  value: a.cfi,
  color: a.color,
  style: a.style,
});
const flatten = (
  items: FoliateTOCItem[],
  depth = 0,
): (FoliateTOCItem & { depth: number })[] =>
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
// Visible on screen: the element's own iframe offset plus its rect inside it.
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
function popupAt(range: Range) {
  const box = screenRect(range);
  const below = box.top < 120;
  return {
    x: Math.max(
      12,
      Math.min(window.innerWidth - 332, box.left + box.width / 2 - 160),
    ),
    y: below
      ? Math.min(window.innerHeight - 140, box.bottom + 10)
      : Math.max(12, box.top - 104),
    below,
  };
}

function TocTree({
  items,
  current,
  expanded,
  onToggle,
  onOpen,
  depth = 0,
}: {
  items: FoliateTOCItem[];
  current?: number;
  expanded: Set<number>;
  onToggle: (id: number) => void;
  onOpen: (href: string) => void;
  depth?: number;
}): ReactNode {
  return items.map((item) => {
    const id = item.id ?? -1;
    const children = item.subitems?.length ? item.subitems : undefined;
    const open = expanded.has(id);
    return (
      <div key={id} role="none">
        <div
          className={`reader-toc-item ${id === current ? "current" : ""}`}
          style={{ "--depth": depth } as CSSProperties}
        >
          {children ? (
            <button
              className="reader-toc-toggle"
              aria-label={open ? `收起 ${item.label}` : `展开 ${item.label}`}
              aria-expanded={open}
              onClick={() => onToggle(id)}
            >
              <ChevronDown size={14} />
            </button>
          ) : (
            <span className="reader-toc-toggle" aria-hidden="true" />
          )}
          <button
            className="reader-toc-label"
            aria-current={id === current ? "page" : undefined}
            onClick={() => onOpen(item.href)}
          >
            {item.label.trim() || "未命名章节"}
          </button>
        </div>
        {children && open && (
          <TocTree
            items={children}
            current={current}
            expanded={expanded}
            onToggle={onToggle}
            onOpen={onOpen}
            depth={depth + 1}
          />
        )}
      </div>
    );
  });
}

export default function Reader({
  workspace,
  onLibrary,
  onStudio,
  onError,
  initialChapterId,
}: {
  workspace: Workspace;
  onLibrary: () => void;
  onStudio: (chapterId: string) => void;
  onError: (message: string) => void;
  initialChapterId?: string;
}) {
  const project = workspace.project;
  // Decided once per opening, so the CFIs saved while reading stay in one edition.
  const [edition] = useState(() =>
    readerEdition(project, workspace.assetBytes),
  );
  const [state, setState] = useState<ReadingState>(() =>
    readReadingState(project.id),
  );
  const [settings, setSettings] = useState(readSettings);
  const [opened, setOpened] = useState<"opening" | "ready" | "failed">(
    "opening",
  );
  const [toc, setToc] = useState<FoliateTOCItem[]>([]);
  const [meta, setMeta] = useState({
    title: project.title,
    author: project.author,
  });
  const [cover, setCover] = useState<{ mime: string; bytes: Uint8Array }>();
  const [location, setLocation] = useState<FoliateRelocate>();
  const [pages, setPages] = useState({ page: 0, total: 1 });
  const [visible, setVisible] = useState<{ start: string; end: string }>();
  const [sidebar, setSidebar] = useState(window.innerWidth > 900);
  const [panel, setPanel] = useState<Panel>("contents");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [focus, setFocus] = useState(false);
  const [fullscreen, setFullscreen] = useState(!!document.fullscreenElement);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchGroup[]>([]);
  const [searching, setSearching] = useState(false);
  const [tocQuery, setTocQuery] = useState("");
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [popup, setPopup] = useState<Popup>();
  const [noteTarget, setNoteTarget] = useState<
    { annotation: ReaderAnnotation } | { cfi: string; quote: string }
  >();
  const [noteDraft, setNoteDraft] = useState("");
  const [footnote, setFootnote] = useState<{ x: number; y: number }>();
  const [image, setImage] = useState<string>();
  const [color, setColor] = useState<HighlightColor>("yellow");
  const [highlightStyle, setHighlightStyle] =
    useState<HighlightStyle>("highlight");
  const [status, setStatus] = useState("");
  const [slider, setSlider] = useState<number>();
  const root = useRef<HTMLDivElement>(null);
  const container = useRef<HTMLDivElement>(null);
  const footnoteBox = useRef<HTMLDivElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const viewRef = useRef<FoliateView>(null);
  const stateRef = useRef(state);
  const settingsRef = useRef(settings);
  const storageErrorShown = useRef(false);
  const searchToken = useRef(0);
  const linkRect = useRef<DOMRect | undefined>(undefined);
  const chaptersRef = useRef<(string | undefined)[]>([]);
  const keyHandler = useRef<(event: KeyboardEvent) => void>(() => {});
  const lastWheel = useRef(0);
  const annotationClicked = useRef(0);
  stateRef.current = state;
  settingsRef.current = settings;
  const theme = readerThemes[settings.theme];
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const persist = useCallback(
    (next: ReadingState) => {
      try {
        writeReadingState(project.id, next);
        storageErrorShown.current = false;
      } catch {
        if (!storageErrorShown.current) {
          storageErrorShown.current = true;
          onErrorRef.current(
            "阅读记录未能保存，请导出笔记并检查本地存储空间。",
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
    const flush = () => persist(stateRef.current);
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
      onErrorRef.current("阅读设置无法保存，请检查本地存储空间。");
    }
  }, [settings]);
  useEffect(() => {
    if (!status) return;
    const timer = setTimeout(() => setStatus(""), 2500);
    return () => clearTimeout(timer);
  }, [status]);

  // Opens the book in foliate-js, the renderer Readest uses.
  useEffect(() => {
    let disposed = false;
    let view: FoliateView | undefined;
    const open = async () => {
      const { makeBook } = await import("foliate-js/view.js");
      const { FootnoteHandler } = await import("foliate-js/footnotes.js");
      const bytes =
        edition === "source"
          ? workspace.sourceBytes
          : await previewEpub(project, workspace.assetBytes);
      const book = await makeBook(
        new File([new Uint8Array(bytes)], "book.epub", {
          type: "application/epub+zip",
        }),
      );
      if (disposed || !container.current) return book.destroy?.();
      view = document.createElement("foliate-view") as FoliateView;
      view.setAttribute("aria-label", "书籍正文");
      container.current.append(view);
      await view.open(book);
      if (disposed) return;
      viewRef.current = view;
      const chapters = sectionChapters(project, edition, book.sections);
      chaptersRef.current = chapters;
      setToc(book.toc || []);
      setMeta({
        title: metadataText(book.metadata?.title) || project.title,
        author: metadataText(book.metadata?.author) || project.author,
      });
      book
        .getCover?.()
        .then(async (blob) => {
          if (blob && !disposed)
            setCover({
              mime: blob.type,
              bytes: new Uint8Array(await blob.arrayBuffer()),
            });
        })
        .catch(() => {});
      applySettings(view);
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
        const s = settingsRef.current;
        r.setStyles(
          bookStyles(
            s,
            readerThemes[s.theme],
            fontFaces(readerFonts[s.font].value),
          ) + footnoteStyles,
        );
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
        const detail = (event as CustomEvent).detail as {
          a: HTMLAnchorElement;
        };
        const frame = detail.a.ownerDocument.defaultView?.frameElement;
        const outer = frame?.getBoundingClientRect();
        const inner = detail.a.getBoundingClientRect();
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
        const { value, range } = (event as CustomEvent).detail as {
          value: string;
          range: Range;
        };
        const annotation = stateRef.current.annotations.find(
          (a) => a.cfi === value,
        );
        annotationClicked.current = Date.now();
        if (annotation)
          setPopup({ kind: "annotation", annotation, ...popupAt(range) });
      });
      view.addEventListener("create-overlay", (event) => {
        const { index } = (event as CustomEvent).detail as { index: number };
        for (const annotation of stateRef.current.annotations) {
          if (!annotation.cfi) continue;
          try {
            if (view!.resolveCFI(annotation.cfi).index === index)
              void view!.addAnnotation(overlay(annotation));
          } catch {
            /* A position from an older file is shown in the notes list only. */
          }
        }
      });
      view.addEventListener("load", (event) => {
        const { doc, index } = (event as CustomEvent).detail as {
          doc: Document;
          index: number;
        };
        attachDocument(doc);
        void index;
      });
      view.addEventListener("relocate", (event) => {
        const detail = (event as CustomEvent).detail as FoliateRelocate;
        setLocation(detail);
        const index = detail.section?.current ?? 0;
        let start = detail.cfi,
          end = detail.cfi;
        if (detail.range) {
          const first = detail.range.cloneRange();
          first.collapse(true);
          const last = detail.range.cloneRange();
          last.collapse(false);
          start = view!.getCFI(index, first);
          end = view!.getCFI(index, last);
        }
        // Selecting text can report the same place again; only a new page
        // closes the toolbar.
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
        setState((s) => ({
          ...s,
          location: position,
          progress: fraction,
          lastRead: new Date().toISOString(),
        }));
      });
      view.renderer.addEventListener("relocate", (event) => {
        const { fraction, size } = (event as CustomEvent).detail as {
          fraction?: number;
          size?: number;
        };
        if (size)
          setPages({
            page: Math.round((fraction || 0) / size),
            total: Math.max(1, Math.round(1 / size)),
          });
      });

      // Bring saved places into this edition before showing the page.
      const cache = new Map<number, Promise<Document>>();
      const documents = (index: number) => {
        if (!cache.has(index))
          cache.set(index, book.sections[index].createDocument());
        return cache.get(index)!;
      };
      let saved = stateRef.current;
      if (saved.legacy) {
        const converted = await convertLegacy(
          project,
          edition,
          book,
          documents,
          saved.legacy,
          chapters,
        );
        saved = {
          ...saved,
          location: saved.location || converted.location,
          bookmarks: [...saved.bookmarks, ...converted.bookmarks],
          annotations: [...saved.annotations, ...converted.annotations],
          legacy: undefined,
        };
      }
      const annotations: ReaderAnnotation[] = [];
      for (const a of saved.annotations)
        annotations.push(
          await reanchor(edition, book, documents, a, true, chapters),
        );
      const bookmarks = [];
      for (const b of saved.bookmarks)
        bookmarks.push(
          await reanchor(edition, book, documents, b, false, chapters),
        );
      const location = saved.location
        ? await reanchor(
            edition,
            book,
            documents,
            saved.location,
            false,
            chapters,
          )
        : undefined;
      if (disposed) return;
      const { legacy: _converted, ...rest } = saved;
      stateRef.current = { ...rest, annotations, bookmarks, location };
      setState(stateRef.current);
      const start =
        !location?.cfi && initialChapterId
          ? chapters.indexOf(initialChapterId)
          : undefined;
      if (location?.cfi) await view.init({ lastLocation: location.cfi });
      else if (start !== undefined && start >= 0) await view.goTo(start);
      else await view.init({ showTextStart: true });
      if (!disposed) setOpened("ready");
    };
    open().catch(() => {
      if (disposed) return;
      setOpened("failed");
      onErrorRef.current("这本书无法打开，请重新导入或在创作中检查章节。");
    });
    return () => {
      disposed = true;
      viewRef.current = null;
      view?.close();
      view?.remove();
    };
    // The book opens once; settings and state reach it through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function applySettings(view: FoliateView) {
    const s = settingsRef.current;
    const r = view.renderer;
    r.setAttribute("flow", s.mode === "scroll" ? "scrolled" : "paginated");
    r.setAttribute("max-column-count", s.columns === "two" ? "2" : "1");
    r.setAttribute("max-inline-size", `${s.columnWidth}px`);
    r.setAttribute(
      "max-block-size",
      `${Math.max(1440, window.screen.height)}px`,
    );
    r.setAttribute("margin-top", `${s.margin}px`);
    r.setAttribute("margin-bottom", `${s.margin}px`);
    r.setAttribute("margin-left", "16px");
    r.setAttribute("margin-right", "16px");
    r.setAttribute("gap", `${s.gap}%`);
    r.toggleAttribute("animated", s.animated);
    r.setStyles(
      bookStyles(
        s,
        readerThemes[s.theme],
        fontFaces(readerFonts[s.font].value),
      ),
    );
  }
  useEffect(() => {
    if (viewRef.current) applySettings(viewRef.current);
  }, [settings]);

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
      const target = event.target as Element | null;
      if (doc.getSelection()?.toString() || target?.closest("a[href]")) return;
      const img = target?.closest("img, image");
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
      if (settingsRef.current.mode !== "paged" || !container.current) return;
      const frame = doc.defaultView?.frameElement?.getBoundingClientRect();
      const box = container.current.getBoundingClientRect();
      const x = (frame?.left ?? 0) + event.clientX - box.left;
      const clicked = Date.now();
      setTimeout(() => {
        if (annotationClicked.current >= clicked) return;
        if (x < box.width * 0.3) void viewRef.current?.goLeft();
        else if (x > box.width * 0.7) void viewRef.current?.goRight();
      }, 0);
    });
    doc.addEventListener("wheel", onWheel, { passive: true });
  }
  function onWheel(event: WheelEvent) {
    if (settingsRef.current.mode !== "paged") return;
    const now = Date.now();
    if (now - lastWheel.current < 350 || Math.abs(event.deltaY) < 8) return;
    lastWheel.current = now;
    void (event.deltaY > 0 ? viewRef.current?.next() : viewRef.current?.prev());
  }
  function readSelection(doc: Document) {
    const selection = doc.getSelection();
    const view = viewRef.current;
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
    viewRef.current?.deselect();
  }

  const flatToc = useMemo(() => flatten(toc), [toc]);
  const current = location?.tocItem?.id;
  const chapterTitle = location?.tocItem?.label?.trim() || meta.title;
  const tocIndex = flatToc.findIndex((item) => item.id === current);
  // Keep the current chapter's volume open in the contents.
  useEffect(() => {
    if (current === undefined) return;
    const path: number[] = [];
    const walk = (items: FoliateTOCItem[], parents: number[]): boolean =>
      items.some((item) =>
        item.id === current
          ? (path.push(...parents), true)
          : walk(item.subitems || [], [...parents, item.id ?? -1]),
      );
    walk(toc, []);
    if (path.length)
      setExpanded((e) =>
        path.every((id) => e.has(id)) ? e : new Set([...e, ...path]),
      );
  }, [current, toc]);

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

  function chapterIdNow() {
    const index = location?.section?.current ?? 0;
    return (
      chaptersRef.current[index] ||
      // A page between chapters, such as the contents, opens the chapter after it.
      chaptersRef.current.slice(index).find(Boolean) ||
      project.chapters[0].id
    );
  }
  function go(target: string | number) {
    clearSelection();
    void viewRef.current?.goTo(target);
    if (window.innerWidth < 760) setSidebar(false);
  }
  function goChapter(direction: -1 | 1) {
    const next = flatToc[tocIndex + direction];
    if (next) go(next.href);
  }
  function addBookmark() {
    const view = viewRef.current;
    if (!view || !visible) return;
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
          chapterId: chapterIdNow(),
          label: chapterTitle,
          createdAt: new Date().toISOString(),
        },
      ],
    }));
    setStatus("书签已添加");
  }
  function addAnnotation(cfi: string, quote: string, note = "") {
    const annotation: ReaderAnnotation = {
      id: newId(),
      cfi,
      edition,
      fraction: location?.fraction || 0,
      quote,
      chapterId: chapterIdNow(),
      label: chapterTitle,
      note,
      color,
      style: highlightStyle,
      createdAt: new Date().toISOString(),
    };
    setState((s) => ({ ...s, annotations: [...s.annotations, annotation] }));
    void viewRef.current?.addAnnotation(overlay(annotation));
    clearSelection();
    setStatus(note ? "笔记已保存" : "已添加高亮");
  }
  function updateAnnotation(next: ReaderAnnotation, message?: string) {
    setState((s) => ({
      ...s,
      annotations: s.annotations.map((a) => (a.id === next.id ? next : a)),
    }));
    if (next.cfi) void viewRef.current?.addAnnotation(overlay(next));
    if (message) setStatus(message);
  }
  function removeAnnotation(annotation: ReaderAnnotation) {
    setState((s) => ({
      ...s,
      annotations: s.annotations.filter((a) => a.id !== annotation.id),
    }));
    if (annotation.cfi)
      void viewRef.current?.deleteAnnotation({ value: annotation.cfi });
    setPopup(undefined);
    setStatus("已删除");
  }
  function saveNote() {
    if (!noteTarget) return;
    if ("annotation" in noteTarget)
      updateAnnotation(
        { ...noteTarget.annotation, note: noteDraft },
        noteDraft ? "笔记已保存" : "笔记已清除",
      );
    else addAnnotation(noteTarget.cfi, noteTarget.quote, noteDraft);
    setNoteTarget(undefined);
  }

  // Readest searches the whole book as you type and lists matches by chapter.
  useEffect(() => {
    const view = viewRef.current;
    const token = ++searchToken.current;
    if (!view || panel !== "search" || !query.trim()) {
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
  }, [query, panel, opened]);

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (root.current?.requestFullscreen)
        await root.current.requestFullscreen();
      else setFocus((f) => !f);
    } catch {
      onError("无法进入全屏，可使用专注阅读。");
    }
  }
  useEffect(() => {
    const listener = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", listener);
    return () => document.removeEventListener("fullscreenchange", listener);
  }, []);
  keyHandler.current = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      if (document.querySelector("dialog[open]")) return;
      if (image) return setImage(undefined);
      if (footnote) return setFootnote(undefined);
      if (popup) return clearSelection();
      setFocus(false);
      return;
    }
    const target = event.target as Element | null;
    if (
      target?.closest?.(
        "input, textarea, select, [contenteditable=true], dialog",
      ) ||
      (target?.closest?.("button") &&
        (event.key === " " || event.key === "Enter"))
    )
      return;
    if (settingsOpen || infoOpen || noteTarget || image) return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") {
      event.preventDefault();
      setSidebar(true);
      setPanel("search");
      setTimeout(() => searchInput.current?.focus(), 0);
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const view = viewRef.current;
    if (!view) return;
    if (event.key === "ArrowRight") {
      event.preventDefault();
      void view.goRight();
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      void view.goLeft();
    } else if (["PageDown", "ArrowDown", " "].includes(event.key)) {
      event.preventDefault();
      void (event.key === " " && event.shiftKey ? view.prev() : view.next());
    } else if (["PageUp", "ArrowUp"].includes(event.key)) {
      event.preventDefault();
      void view.prev();
    } else if (event.key.toLowerCase() === "b") {
      event.preventDefault();
      addBookmark();
    } else if (event.key.toLowerCase() === "f") {
      event.preventDefault();
      setFocus((f) => !f);
    }
  };
  useEffect(() => {
    const listener = (event: KeyboardEvent) => keyHandler.current(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);
  useEffect(() => {
    if (sidebar && panel === "search") searchInput.current?.focus();
  }, [sidebar, panel]);

  async function exportNotes() {
    const text = `# ${meta.title}\n\n${state.annotations
      .map(
        (a) =>
          `## ${a.label || "未标明章节"}\n\n> ${a.quote.replace(/\n/g, "\n> ")}\n\n${a.note}\n`,
      )
      .join(
        "\n",
      )}\n## 书签\n\n${state.bookmarks.map((b) => `- ${b.label}`).join("\n")}`;
    try {
      await saveFile(
        `${fileName(`${meta.title}-阅读笔记`)}.md`,
        new TextEncoder().encode(text),
        "md",
      );
    } catch {
      onError("笔记导出失败，请重试。");
    }
  }

  const tocMatches = tocQuery.trim()
    ? flatToc.filter((item) =>
        item.label.toLowerCase().includes(tocQuery.trim().toLowerCase()),
      )
    : [];
  const notedCount = state.annotations.filter((a) => a.note).length;
  const pagesLeft = Math.max(0, pages.total - pages.page - 1);
  const progress = slider ?? location?.fraction ?? state.progress;
  const resultCount = results.reduce((n, g) => n + g.subitems.length, 0);
  const placed = (item: { cfi: string; edition: string }) =>
    !!item.cfi && item.edition === edition;
  const style = {
    ...themeVariables(theme),
    "--overlayer-highlight-opacity": theme.dark ? 0.35 : 0.4,
    "--overlayer-highlight-blend-mode": theme.dark ? "normal" : "multiply",
  } as CSSProperties;
  return (
    <div
      ref={root}
      className={`reader-root ${sidebar ? "reader-has-sidebar" : ""} ${focus ? "reader-focus" : ""} reader-${settings.theme}`}
      style={style}
    >
      {sidebar && (
        <>
          <button
            className="reader-sidebar-scrim"
            aria-label="关闭阅读侧栏"
            onClick={() => setSidebar(false)}
          />
          <aside className="reader-sidebar" aria-label="阅读侧栏">
            <div className="reader-sidebar-header">
              <button
                className="reader-icon"
                aria-label="收起阅读侧栏"
                title="收起侧栏"
                aria-expanded
                onClick={() => setSidebar(false)}
              >
                <PanelLeftClose size={18} />
              </button>
              <button
                className={`reader-icon ${panel === "search" ? "selected" : ""}`}
                aria-label="搜索全书"
                title="搜索全书（⌘/Ctrl+F）"
                aria-pressed={panel === "search"}
                onClick={() =>
                  setPanel(panel === "search" ? "contents" : "search")
                }
              >
                <Search size={18} />
              </button>
            </div>
            <div className="reader-book-identity">
              <BookCover
                title={meta.title}
                author={meta.author}
                cover={cover}
                small
              />
              <div>
                <h1 title={meta.title}>{meta.title}</h1>
                <p>{meta.author || "作者未知"}</p>
              </div>
              <button
                className="reader-icon reader-icon-round"
                aria-label="书籍信息"
                title="书籍信息"
                onClick={() => setInfoOpen(true)}
              >
                <Info size={16} />
              </button>
            </div>
            {panel === "contents" && (
              <label className="reader-panel-search">
                <Search size={14} />
                <input
                  aria-label="筛选目录"
                  placeholder={`在 ${flatToc.length} 项目录中查找`}
                  value={tocQuery}
                  onChange={(e) => setTocQuery(e.target.value)}
                />
              </label>
            )}
            {panel === "search" && (
              <div className="reader-panel-search-row">
                <label className="reader-panel-search">
                  <Search size={14} />
                  <input
                    ref={searchInput}
                    aria-label="搜索正文"
                    placeholder="搜索全书"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                  {query && (
                    <button
                      aria-label="清除正文搜索"
                      onClick={() => setQuery("")}
                    >
                      <X size={13} />
                    </button>
                  )}
                </label>
                <button
                  className="reader-text-button"
                  aria-label="返回目录"
                  onClick={() => setPanel("contents")}
                >
                  取消
                </button>
              </div>
            )}
            <div className="reader-sidebar-content">
              {panel === "contents" && (
                <nav className="reader-toc" aria-label="阅读目录">
                  {tocQuery.trim() ? (
                    <>
                      {tocMatches.map((item) => (
                        <div
                          key={item.id}
                          className={`reader-toc-item ${item.id === current ? "current" : ""}`}
                        >
                          <span
                            className="reader-toc-toggle"
                            aria-hidden="true"
                          />
                          <button
                            className="reader-toc-label"
                            aria-current={
                              item.id === current ? "page" : undefined
                            }
                            onClick={() => go(item.href)}
                          >
                            {item.label.trim() || "未命名章节"}
                          </button>
                        </div>
                      ))}
                      {!tocMatches.length && (
                        <p className="reader-empty">没有找到章节</p>
                      )}
                    </>
                  ) : (
                    <TocTree
                      items={toc}
                      current={current}
                      expanded={expanded}
                      onToggle={(id) =>
                        setExpanded((e) => {
                          const next = new Set(e);
                          if (next.has(id)) next.delete(id);
                          else next.add(id);
                          return next;
                        })
                      }
                      onOpen={go}
                    />
                  )}
                  {opened === "ready" && !toc.length && (
                    <p className="reader-empty">这本书没有目录</p>
                  )}
                </nav>
              )}
              {panel === "search" && (
                <div className="reader-search-results" aria-live="polite">
                  {query.trim() ? (
                    <>
                      <p className="reader-result-count">
                        {searching
                          ? `正在搜索… 已找到 ${resultCount} 处`
                          : resultCount >= 500
                            ? "显示前 500 处匹配"
                            : `${resultCount} 处匹配`}
                      </p>
                      {results.map((group) => (
                        <div key={group.index}>
                          <div className="reader-note-chapter">
                            {group.label.trim() || "未命名章节"}
                          </div>
                          {group.subitems.map((item) => (
                            <button key={item.cfi} onClick={() => go(item.cfi)}>
                              <p>
                                {item.excerpt.pre}
                                <mark>{item.excerpt.match}</mark>
                                {item.excerpt.post}
                              </p>
                            </button>
                          ))}
                        </div>
                      ))}
                      {!searching && !resultCount && (
                        <p className="reader-empty">没有找到这段文字</p>
                      )}
                    </>
                  ) : (
                    <p className="reader-empty">
                      查找人物、地点，或记得的一句话。
                    </p>
                  )}
                </div>
              )}
              {panel === "bookmarks" && (
                <>
                  <div className="reader-panel-heading">
                    <h2>{state.bookmarks.length} 个书签</h2>
                  </div>
                  {!state.bookmarks.length && (
                    <div className="reader-panel-empty">
                      <Bookmark size={28} strokeWidth={1.3} />
                      <p>把想再读的地方留个记号。</p>
                      <button
                        className="reader-text-button"
                        onClick={addBookmark}
                      >
                        添加当前书签
                      </button>
                    </div>
                  )}
                  {state.bookmarks.map((b) => (
                    <div className="reader-saved-item" key={b.id}>
                      <button disabled={!placed(b)} onClick={() => go(b.cfi)}>
                        <p>{b.label}</p>
                        <small>
                          {placed(b)
                            ? `${new Date(b.createdAt).toLocaleDateString("zh-CN")} · ${Math.round(b.fraction * 100)}%`
                            : "原文已调整，位置未找到"}
                        </small>
                      </button>
                      <button
                        className="reader-icon"
                        aria-label={`删除书签 ${b.label}`}
                        onClick={() =>
                          setState((s) => ({
                            ...s,
                            bookmarks: s.bookmarks.filter(
                              (item) => item.id !== b.id,
                            ),
                          }))
                        }
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  ))}
                </>
              )}
              {panel === "notes" && (
                <>
                  <div className="reader-panel-heading">
                    <h2>
                      {state.annotations.length} 处高亮 · {notedCount} 条笔记
                    </h2>
                    <button
                      className="reader-icon"
                      aria-label="导出阅读笔记"
                      title="导出阅读笔记"
                      disabled={
                        !state.annotations.length && !state.bookmarks.length
                      }
                      onClick={() => void exportNotes()}
                    >
                      <Download size={16} />
                    </button>
                  </div>
                  {!state.annotations.length && (
                    <div className="reader-panel-empty">
                      <NotebookPen size={28} strokeWidth={1.3} />
                      <p>选中正文，添加高亮或写下想法。</p>
                    </div>
                  )}
                  {state.annotations.map((a, i, list) => (
                    <div key={a.id}>
                      {(i === 0 || list[i - 1].label !== a.label) && (
                        <div className="reader-note-chapter">
                          {a.label || "未标明章节"}
                        </div>
                      )}
                      <div className="reader-note">
                        <button
                          className="reader-note-jump"
                          aria-label={`跳到笔记：${a.quote.slice(0, 20)}`}
                          disabled={!placed(a)}
                          onClick={() => go(a.cfi)}
                        >
                          {a.note && <p>{a.note}</p>}
                          <blockquote
                            className={`highlight-${a.color} highlight-style-${a.style}`}
                          >
                            {a.quote}
                          </blockquote>
                        </button>
                        <div className="reader-note-actions">
                          <span>
                            {placed(a)
                              ? new Date(a.createdAt).toLocaleDateString(
                                  "zh-CN",
                                )
                              : "原文已调整，位置未找到"}
                          </span>
                          <button
                            className="reader-icon"
                            aria-label="编辑笔记"
                            onClick={() => {
                              setNoteTarget({ annotation: a });
                              setNoteDraft(a.note);
                            }}
                          >
                            <PencilLine size={14} />
                          </button>
                          <button
                            className="reader-icon"
                            aria-label="删除高亮或笔记"
                            onClick={() => removeAnnotation(a)}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </>
              )}
            </div>
            <nav className="reader-sidebar-tabs" aria-label="阅读工具">
              {(
                [
                  { id: "contents", icon: List, label: "目录" },
                  { id: "notes", icon: NotebookPen, label: "笔记" },
                  { id: "bookmarks", icon: Bookmark, label: "书签" },
                ] as const
              ).map(({ id, icon: Icon, label }) => (
                <button
                  key={id}
                  className={panel === id ? "selected" : ""}
                  aria-label={label}
                  title={label}
                  aria-pressed={panel === id}
                  onClick={() => setPanel(id)}
                >
                  <Icon size={18} />
                </button>
              ))}
            </nav>
          </aside>
        </>
      )}
      <main
        className={`reader-main reader-mode-${settings.mode}`}
        aria-label="书籍正文"
      >
        <header className="reader-topbar">
          <div className="reader-topbar-start">
            {!sidebar && (
              <button
                className="reader-icon"
                aria-label="展开阅读侧栏"
                title="展开侧栏"
                aria-expanded={false}
                onClick={() => setSidebar(true)}
              >
                <PanelLeftOpen size={18} />
              </button>
            )}
            <button
              className="reader-icon"
              aria-label="返回书架"
              title="返回书架"
              onClick={onLibrary}
            >
              <LibraryBig size={18} />
            </button>
            <button
              className={`reader-icon ${currentBookmark ? "selected" : ""}`}
              aria-label={currentBookmark ? "移除当前书签" : "添加书签"}
              title="书签（B）"
              disabled={opened !== "ready"}
              onClick={addBookmark}
            >
              {currentBookmark ? (
                <BookmarkCheck size={18} />
              ) : (
                <Bookmark size={18} />
              )}
            </button>
            {!sidebar && (
              <button
                className="reader-icon"
                aria-label="搜索全书"
                title="搜索全书（⌘/Ctrl+F）"
                onClick={() => {
                  setSidebar(true);
                  setPanel("search");
                }}
              >
                <Search size={18} />
              </button>
            )}
          </div>
          <span className="reader-topbar-title" title={meta.title}>
            {meta.title}
          </span>
          <div className="reader-topbar-end">
            <button
              className="reader-icon reader-aa"
              aria-label="阅读设置"
              title="阅读设置"
              onClick={() => setSettingsOpen(true)}
            >
              Aa
            </button>
            <button
              className="reader-icon"
              aria-label="专注阅读"
              title="专注阅读（F），Esc 退出"
              onClick={() => setFocus(true)}
            >
              <Focus size={17} />
            </button>
            <button
              className="reader-icon reader-fullscreen"
              aria-label={fullscreen ? "退出全屏" : "全屏阅读"}
              title={fullscreen ? "退出全屏" : "全屏阅读"}
              onClick={() => void toggleFullscreen()}
            >
              {fullscreen ? <Minimize size={17} /> : <Maximize size={17} />}
            </button>
            <button
              className="reader-studio-link"
              aria-label="创作"
              title="创作"
              onClick={() => onStudio(chapterIdNow())}
            >
              <PencilLine size={15} />
              <span>创作</span>
            </button>
          </div>
        </header>
        <div className="reader-running-head">
          <span>{chapterTitle}</span>
          {focus && (
            <button
              className="reader-icon"
              aria-label="退出专注阅读"
              title="退出专注阅读（Esc）"
              onClick={() => setFocus(false)}
            >
              <Minimize2 size={15} />
            </button>
          )}
        </div>
        <div className="reader-canvas">
          <div
            className="reader-viewport"
            ref={container}
            onWheel={(e) => onWheel(e.nativeEvent)}
          />
          {opened === "opening" && (
            <p className="reader-opening" role="status">
              正在打开《{project.title}》…
            </p>
          )}
        </div>
        <div className="reader-page-nav">
          <button
            className="reader-page-arrow"
            aria-label="上一页"
            disabled={opened !== "ready"}
            onClick={() => void viewRef.current?.goLeft()}
          >
            <ChevronLeft size={22} strokeWidth={1.5} />
          </button>
          <button
            className="reader-page-arrow"
            aria-label="下一页"
            disabled={opened !== "ready"}
            onClick={() => void viewRef.current?.goRight()}
          >
            <ChevronRight size={22} strokeWidth={1.5} />
          </button>
        </div>
        <footer className="reader-footer">
          <div className="reader-footer-info" aria-hidden="true">
            <span>
              {settings.mode === "paged"
                ? pagesLeft
                  ? `本章剩余 ${pagesLeft} 页`
                  : "本章最后一页"
                : `全书 ${Math.round(progress * 100)}%`}
            </span>
          </div>
          <span className="reader-position-label">
            {settings.mode === "paged"
              ? `${pages.page + 1} / ${pages.total} 页`
              : chapterTitle}
          </span>
          <div className="reader-footer-bar">
            <button
              className="reader-icon"
              aria-label="上一章"
              title="上一章"
              disabled={tocIndex <= 0}
              onClick={() => goChapter(-1)}
            >
              <ChevronsLeft size={17} />
            </button>
            <button
              className="reader-icon"
              aria-label="向前翻页"
              title="向前翻页"
              disabled={opened !== "ready"}
              onClick={() => void viewRef.current?.prev()}
            >
              <ChevronLeft size={18} />
            </button>
            <input
              className="reader-progress-slider"
              type="range"
              aria-label="全书阅读进度"
              min="0"
              max="1000"
              disabled={opened !== "ready"}
              value={Math.round(progress * 1000)}
              style={{ "--progress": `${progress * 100}%` } as CSSProperties}
              onChange={(e) => setSlider(Number(e.target.value) / 1000)}
              onPointerUp={() => {
                if (slider !== undefined)
                  void viewRef.current?.goToFraction(slider);
                setSlider(undefined);
              }}
              onKeyUp={() => {
                if (slider !== undefined)
                  void viewRef.current?.goToFraction(slider);
                setSlider(undefined);
              }}
            />
            <span className="reader-progress-label">
              {Math.round(progress * 100)}%
            </span>
            <button
              className="reader-icon"
              aria-label="向后翻页"
              title="向后翻页"
              disabled={opened !== "ready"}
              onClick={() => void viewRef.current?.next()}
            >
              <ChevronRight size={18} />
            </button>
            <button
              className="reader-icon"
              aria-label="下一章"
              title="下一章"
              disabled={tocIndex < 0 || tocIndex >= flatToc.length - 1}
              onClick={() => goChapter(1)}
            >
              <ChevronsRight size={17} />
            </button>
          </div>
        </footer>
      </main>
      {status && (
        <div className="reader-status" role="status">
          <Check size={14} />
          {status}
        </div>
      )}
      {popup && (
        <div
          className="reader-selection-toolbar"
          role="toolbar"
          aria-label={popup.kind === "selection" ? "选中文字操作" : "高亮操作"}
          style={{ left: popup.x, top: popup.y }}
          onMouseDown={(e) => e.preventDefault()}
        >
          <div className="reader-selection-actions">
            {popup.kind === "selection" ? (
              <>
                <button onClick={() => addAnnotation(popup.cfi, popup.quote)}>
                  <Highlighter size={16} />
                  高亮
                </button>
                <button
                  onClick={() => {
                    setNoteTarget({ cfi: popup.cfi, quote: popup.quote });
                    setNoteDraft("");
                    clearSelection();
                  }}
                >
                  <NotebookPen size={16} />
                  笔记
                </button>
                <button
                  aria-label="在全书中搜索选中文字"
                  onClick={() => {
                    setQuery(popup.quote.slice(0, 60));
                    setPanel("search");
                    setSidebar(true);
                    clearSelection();
                  }}
                >
                  <Search size={16} />
                </button>
              </>
            ) : (
              <>
                <button
                  onClick={() => {
                    setNoteTarget({ annotation: popup.annotation });
                    setNoteDraft(popup.annotation.note);
                    setPopup(undefined);
                  }}
                >
                  <NotebookPen size={16} />
                  {popup.annotation.note ? "编辑笔记" : "笔记"}
                </button>
                <button
                  aria-label="删除高亮"
                  onClick={() => removeAnnotation(popup.annotation)}
                >
                  <Trash2 size={16} />
                </button>
              </>
            )}
            <button
              aria-label="复制文字"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(
                    popup.kind === "selection"
                      ? popup.quote
                      : popup.annotation.quote,
                  );
                  clearSelection();
                  setStatus("已复制");
                } catch {
                  onError("无法复制，请使用系统复制快捷键。");
                }
              }}
            >
              <Copy size={16} />
            </button>
            <button aria-label="关闭文字操作" onClick={clearSelection}>
              <X size={15} />
            </button>
          </div>
          <div className="reader-highlight-colors">
            {(Object.keys(highlightColors) as HighlightColor[]).map((c) => {
              const active =
                popup.kind === "selection"
                  ? color === c
                  : popup.annotation.color === c;
              return (
                <button
                  key={c}
                  aria-label={`${colorNames[c]}高亮`}
                  aria-pressed={active}
                  className={`highlight-${c}`}
                  onClick={() => {
                    setColor(c);
                    if (popup.kind === "annotation") {
                      const next = { ...popup.annotation, color: c };
                      updateAnnotation(next);
                      setPopup({ ...popup, annotation: next });
                    }
                  }}
                >
                  {active && <Check size={12} />}
                </button>
              );
            })}
            <span className="reader-highlight-divider" aria-hidden="true" />
            {(Object.keys(styleNames) as HighlightStyle[]).map((s) => {
              const active =
                popup.kind === "selection"
                  ? highlightStyle === s
                  : popup.annotation.style === s;
              return (
                <button
                  key={s}
                  aria-label={styleNames[s]}
                  title={styleNames[s]}
                  aria-pressed={active}
                  className={`reader-style-swatch style-${s} ${active ? "selected" : ""}`}
                  onClick={() => {
                    setHighlightStyle(s);
                    if (popup.kind === "annotation") {
                      const next = { ...popup.annotation, style: s };
                      updateAnnotation(next);
                      setPopup({ ...popup, annotation: next });
                    }
                  }}
                >
                  A
                </button>
              );
            })}
          </div>
        </div>
      )}
      <div
        className="reader-footnote"
        role="dialog"
        aria-label="注释"
        hidden={!footnote}
        style={footnote ? { left: footnote.x, top: footnote.y } : undefined}
      >
        <div className="reader-footnote-body" ref={footnoteBox} />
        <button
          className="reader-icon"
          aria-label="关闭注释"
          onClick={() => setFootnote(undefined)}
        >
          <X size={15} />
        </button>
      </div>
      {footnote && (
        <button
          className="reader-footnote-scrim"
          aria-label="关闭注释"
          tabIndex={-1}
          onClick={() => setFootnote(undefined)}
        />
      )}
      {image && (
        <div
          className="reader-image-viewer"
          role="dialog"
          aria-label="查看图片"
          onClick={() => setImage(undefined)}
        >
          <img src={image} alt="书中图片" />
          <button
            className="reader-icon"
            aria-label="关闭图片"
            onClick={() => setImage(undefined)}
          >
            <X size={18} />
          </button>
        </div>
      )}
      {settingsOpen && (
        <ReaderSettings
          settings={settings}
          onChange={setSettings}
          onClose={() => setSettingsOpen(false)}
        />
      )}
      {noteTarget && (
        <Dialog
          title={"annotation" in noteTarget ? "编辑笔记" : "添加笔记"}
          onClose={() => setNoteTarget(undefined)}
        >
          <div className="reader-note-editor">
            <blockquote>
              {"annotation" in noteTarget
                ? noteTarget.annotation.quote
                : noteTarget.quote}
            </blockquote>
            <label>
              我的想法
              <textarea
                aria-label="笔记内容"
                maxLength={10000}
                placeholder="写下此刻的想法…"
                value={noteDraft}
                onChange={(e) => setNoteDraft(e.target.value)}
                rows={5}
                autoFocus
              />
            </label>
          </div>
          <footer className="dialog-footer">
            <button
              className="secondary-button"
              onClick={() => setNoteTarget(undefined)}
            >
              取消
            </button>
            <button className="primary-button" onClick={saveNote}>
              保存笔记
            </button>
          </footer>
        </Dialog>
      )}
      {infoOpen && (
        <Dialog title="书籍信息" onClose={() => setInfoOpen(false)}>
          <div className="reader-book-details">
            <BookCover title={meta.title} author={meta.author} cover={cover} />
            <h2>{meta.title}</h2>
            <p>{meta.author || "作者未知"}</p>
            <dl>
              <dt>目录</dt>
              <dd>{flatToc.length} 项</dd>
              <dt>字数</dt>
              <dd>{bookWords(project).toLocaleString("zh-CN")} 字</dd>
              <dt>文件</dt>
              <dd>{project.source.name}</dd>
              <dt>显示</dt>
              <dd>{edition === "source" ? "原书排版" : "Bookloom 排版"}</dd>
              <dt>阅读进度</dt>
              <dd>{Math.round(state.progress * 100)}%</dd>
            </dl>
            <button
              className="reader-text-button"
              onClick={() => {
                setState((s) => ({ ...s, finished: !s.finished }));
                setStatus(state.finished ? "已恢复为正在阅读" : "已标记为读完");
              }}
            >
              <CheckCheck size={16} />
              {state.finished ? "恢复为正在阅读" : "标记为读完"}
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
