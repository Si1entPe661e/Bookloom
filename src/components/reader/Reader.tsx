import {
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  BookOpen,
  Bookmark,
  BookmarkCheck,
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Copy,
  Download,
  Highlighter,
  Info,
  LibraryBig,
  List,
  Focus,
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
import {
  chapterWords,
  fileName,
  newId,
  type Workspace,
} from "../../core/model";
import {
  annotationSegments,
  readReadingState,
  readSettings,
  readerFonts,
  readerThemes,
  resolveLocation,
  searchBook,
  writeReadingState,
  type HighlightRange,
  type ReadingLocation,
  type ReadingState,
  type ReaderAnnotation,
  type ReaderSettings as Settings,
} from "../../core/reader";
import { assetAllowedAt } from "../../core/media";
import { saveFile } from "../../platform/files";
import IllustratedChapterBody from "../IllustratedChapterBody";
import Dialog from "../Dialog";
import BookCover from "./BookCover";
import ReaderSettings from "./ReaderSettings";
import {
  alignSpreads,
  captureLocation,
  jumpToLocation,
  selectionRanges,
  viewportMetrics,
} from "./reader-dom";
import { themeVariables } from "./theme";

type Panel = "contents" | "search" | "bookmarks" | "notes";
type SelectedText = {
  ranges: HighlightRange[];
  quote: string;
  x: number;
  y: number;
};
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
  const [state, setState] = useState<ReadingState>(() =>
    readReadingState(project.id),
  );
  const [chapterId, setChapterId] = useState(
    () =>
      resolveLocation(
        project,
        readReadingState(project.id).location ||
          (initialChapterId
            ? {
                chapterId: initialChapterId,
                blockId: "",
                offset: 0,
                fraction: 0,
              }
            : undefined),
      ).chapterId,
  );
  const [settings, setSettings] = useState(readSettings);
  const [sidebar, setSidebar] = useState(window.innerWidth > 900);
  const [panel, setPanel] = useState<Panel>("contents");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [focus, setFocus] = useState(false);
  const [fullscreen, setFullscreen] = useState(!!document.fullscreenElement);
  const [query, setQuery] = useState("");
  const [tocQuery, setTocQuery] = useState("");
  const [pagination, setPagination] = useState({ page: 0, total: 1 });
  const [selection, setSelection] = useState<SelectedText>();
  const [noteDraft, setNoteDraft] = useState("");
  const [editingNote, setEditingNote] = useState<ReaderAnnotation>();
  const [noteOpen, setNoteOpen] = useState(false);
  const [selectionColor, setSelectionColor] =
    useState<ReaderAnnotation["color"]>("yellow");
  const [status, setStatus] = useState("");
  const viewport = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const stateRef = useRef(state);
  const settingsRef = useRef(settings);
  const target = useRef<ReadingLocation | undefined>(state.location);
  const frame = useRef(0);
  const restoring = useRef(false);
  const storageErrorShown = useRef(false);
  const touchStart = useRef<{ x: number; y: number } | undefined>(undefined);
  stateRef.current = state;
  settingsRef.current = settings;
  const chapter =
    project.chapters.find((c) => c.id === chapterId) || project.chapters[0];
  const chapterIndex = project.chapters.indexOf(chapter);
  const chapterWeights = useMemo(
    () => project.chapters.map((c) => Math.max(1, chapterWords(c))),
    [project.chapters],
  );
  const totalWords = useMemo(
    () => chapterWeights.reduce((n, w) => n + w, 0),
    [chapterWeights],
  );
  const previousWords = useMemo(
    () => chapterWeights.slice(0, chapterIndex).reduce((n, w) => n + w, 0),
    [chapterWeights, chapterIndex],
  );
  const deferredQuery = useDeferredValue(query);
  const results = useMemo(
    () => searchBook(project, deferredQuery),
    [project.chapters, deferredQuery],
  );
  const annotations = useMemo(
    () => state.annotations.filter((a) => a.chapterId === chapter.id),
    [state.annotations, chapter.id],
  );
  const theme = readerThemes[settings.theme];
  const currentBookmark = state.bookmarks.find(
    (b) =>
      b.chapterId === chapter.id &&
      b.blockId === (state.location?.blockId || "") &&
      Math.abs(b.offset - (state.location?.offset || 0)) <= 2 &&
      Math.abs(b.fraction - (state.location?.fraction || 0)) < 0.02,
  );
  const cover = useMemo(() => {
    const asset = project.assets.find(
      (a) =>
        a.id === project.coverAssetId &&
        a.review === "confirmed" &&
        assetAllowedAt(project, a, null),
    );
    const bytes = asset && workspace.assetBytes?.[asset.id];
    return asset && bytes ? { mime: asset.mime, bytes } : undefined;
  }, [project, workspace.assetBytes]);
  const style = {
    ...themeVariables(theme),
    "--r-font": readerFonts[settings.font].value,
    "--r-size": `${settings.fontSize}px`,
    "--r-weight": settings.fontWeight,
    "--r-leading": settings.lineHeight,
    "--r-gap": `${settings.paragraphGap}em`,
    "--r-width": `${settings.width}px`,
    "--r-indent": settings.indent ? "2em" : "0",
    "--r-columns": settings.columns === "two" ? 2 : 1,
  } as CSSProperties;
  const persist = useCallback(
    (next: ReadingState) => {
      try {
        writeReadingState(project.id, next);
        storageErrorShown.current = false;
      } catch {
        if (!storageErrorShown.current) {
          storageErrorShown.current = true;
          onError("阅读记录未能保存，请导出笔记并检查本地存储空间。");
        }
      }
    },
    [project.id, onError],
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
      cancelAnimationFrame(frame.current);
    };
  }, [persist]);
  useEffect(() => {
    try {
      localStorage.setItem(
        "bookloom-reader-settings",
        JSON.stringify(settings),
      );
    } catch {
      onError("阅读设置无法保存，请检查本地存储空间。");
    }
  }, [settings, onError]);
  useEffect(() => {
    if (!status) return;
    const timer = setTimeout(() => setStatus(""), 2500);
    return () => clearTimeout(timer);
  }, [status]);
  const capture = useCallback(() => {
    const element = viewport.current;
    if (!element || restoring.current) return;
    const paged = settingsRef.current.mode === "paged";
    const location = captureLocation(element, chapter.id, paged);
    const metrics = viewportMetrics(element);
    if (paged)
      setPagination((p) =>
        p.page === metrics.page && p.total === metrics.total
          ? p
          : { page: metrics.page, total: metrics.total },
      );
    const fraction = location.fraction;
    const progress = Math.max(
      0,
      Math.min(
        1,
        (previousWords + chapterWeights[chapterIndex] * fraction) / totalWords,
      ),
    );
    setState((s) => ({
      ...s,
      location,
      progress,
      lastRead: new Date().toISOString(),
    }));
  }, [chapter.id, chapterIndex, chapterWeights, totalWords, previousWords]);
  const scheduleCapture = useCallback(() => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(capture);
  }, [capture]);
  const restore = useCallback(
    (location?: ReadingLocation) => {
      const element = viewport.current;
      if (!element) return;
      restoring.current = true;
      jumpToLocation(
        element,
        resolveLocation(
          project,
          location || {
            chapterId: chapter.id,
            blockId: "",
            offset: 0,
            fraction: 0,
          },
        ),
        settingsRef.current.mode === "paged",
      );
      restoring.current = false;
      scheduleCapture();
    },
    [project.chapters, chapter.id, scheduleCapture],
  );
  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    let active = true,
      resizeFrame = 0;
    const position =
      target.current?.chapterId === chapter.id
        ? target.current
        : stateRef.current.location?.chapterId === chapter.id
          ? stateRef.current.location
          : undefined;
    target.current = undefined;
    restore(position);
    const reflow = () => {
      cancelAnimationFrame(resizeFrame);
      resizeFrame = requestAnimationFrame(() => {
        if (active)
          restore(
            stateRef.current.location?.chapterId === chapter.id
              ? stateRef.current.location
              : position,
          );
      });
    };
    let lastWidth = element.clientWidth,
      lastHeight = element.clientHeight;
    const observer = new ResizeObserver(() => {
      const width = element.clientWidth,
        height = element.clientHeight;
      // ResizeObserver reports once on attachment. The initial layout is already
      // restored above; replaying it can overwrite a scroll made in the meantime.
      if (width === lastWidth && height === lastHeight) return;
      lastWidth = width;
      lastHeight = height;
      reflow();
    });
    observer.observe(element);
    element.addEventListener("load", reflow, true);
    document.fonts.addEventListener("loadingdone", reflow);
    return () => {
      active = false;
      observer.disconnect();
      cancelAnimationFrame(resizeFrame);
      element.removeEventListener("load", reflow, true);
      document.fonts.removeEventListener("loadingdone", reflow);
    };
  }, [chapter.id, settings, sidebar, focus, restore]);

  function navigate(location: ReadingLocation) {
    setSelection(undefined);
    window.getSelection()?.removeAllRanges();
    if (location.chapterId === chapter.id) {
      // Record the target before closing the narrow sidebar: that relayout
      // restores the stored location, which would otherwise still be the old one.
      setState((s) => ({ ...s, location }));
      restore(location);
    } else {
      target.current = location;
      setChapterId(location.chapterId);
    }
    if (window.innerWidth < 760) setSidebar(false);
  }
  function goChapter(index: number, end = false) {
    const next = project.chapters[index];
    if (next)
      navigate({
        chapterId: next.id,
        blockId: "",
        offset: 0,
        fraction: end ? 1 : 0,
      });
  }
  function page(direction: -1 | 1) {
    const element = viewport.current;
    if (!element) return;
    if (settings.mode === "paged") {
      alignSpreads(element);
      const { page: current, total, stride } = viewportMetrics(element);
      if (direction < 0 && current <= 0) goChapter(chapterIndex - 1, true);
      else if (direction > 0 && current >= total - 1)
        goChapter(chapterIndex + 1);
      else {
        element.scrollLeft = (current + direction) * stride;
        scheduleCapture();
      }
    } else {
      if (direction < 0 && element.scrollTop <= 1)
        goChapter(chapterIndex - 1, true);
      else if (
        direction > 0 &&
        element.scrollTop + element.clientHeight >= element.scrollHeight - 2
      )
        goChapter(chapterIndex + 1);
      else
        element.scrollBy({
          top: direction * element.clientHeight * 0.85,
          behavior: "instant",
        });
    }
  }
  function openPanel(next: Panel) {
    setPanel(next);
    setSidebar((s) => panel !== next || !s);
  }
  function addBookmark() {
    const location = stateRef.current.location || {
      chapterId: chapter.id,
      blockId: "",
      offset: 0,
      fraction: 0,
    };
    setState((s) => ({
      ...s,
      bookmarks: currentBookmark
        ? s.bookmarks.filter((b) => b.id !== currentBookmark.id)
        : [
            ...s.bookmarks,
            {
              ...location,
              id: newId(),
              label: chapter.title,
              createdAt: new Date().toISOString(),
            },
          ],
    }));
    setStatus(currentBookmark ? "书签已移除" : "书签已添加");
  }
  function selectText() {
    if (noteOpen) return;
    const native = window.getSelection();
    if (
      !native ||
      native.isCollapsed ||
      !native.rangeCount ||
      !viewport.current
    ) {
      setSelection(undefined);
      return;
    }
    const range = native.getRangeAt(0);
    if (!viewport.current.contains(range.commonAncestorContainer)) {
      setSelection(undefined);
      return;
    }
    const ranges = selectionRanges(viewport.current, range);
    const quote = ranges.map((r) => r.quote).join("\n");
    if (!quote.trim()) {
      setSelection(undefined);
      return;
    }
    const box = range.getBoundingClientRect();
    setSelection({
      ranges,
      quote,
      x: Math.max(
        12,
        Math.min(window.innerWidth - 300, box.left + box.width / 2 - 145),
      ),
      y: Math.max(64, Math.min(window.innerHeight - 124, box.top - 58)),
    });
  }
  function saveAnnotation(note = "") {
    if (editingNote)
      setState((s) => ({
        ...s,
        annotations: s.annotations.map((a) =>
          a.id === editingNote.id ? { ...a, note } : a,
        ),
      }));
    else if (selection)
      setState((s) => ({
        ...s,
        annotations: [
          ...s.annotations,
          {
            id: newId(),
            chapterId: chapter.id,
            ranges: selection.ranges,
            quote: selection.quote,
            note,
            color: selectionColor,
            createdAt: new Date().toISOString(),
          },
        ],
      }));
    setSelection(undefined);
    setEditingNote(undefined);
    setNoteOpen(false);
    window.getSelection()?.removeAllRanges();
    setStatus(note ? "笔记已保存" : editingNote ? "笔记已清除" : "已添加高亮");
  }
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
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !document.querySelector("dialog[open]")) {
        setFocus(false);
        setSelection(undefined);
        return;
      }
      if (
        event.target instanceof Element &&
        event.target.closest(
          "input, textarea, select, [contenteditable=true], dialog",
        )
      )
        return;
      if (
        event.target instanceof Element &&
        event.target.closest("button") &&
        (event.key === " " || event.key === "Enter")
      )
        return;
      if (settingsOpen || infoOpen || noteOpen) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") {
        event.preventDefault();
        setSidebar(true);
        setPanel("search");
        return;
      }
      if (
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        window.getSelection()?.toString()
      )
        return;
      if (
        ["ArrowRight", "PageDown", " "].includes(event.key) ||
        (settings.mode === "paged" && event.key === "ArrowDown")
      ) {
        event.preventDefault();
        page(event.key === " " && event.shiftKey ? -1 : 1);
      }
      if (
        ["ArrowLeft", "PageUp"].includes(event.key) ||
        (settings.mode === "paged" && event.key === "ArrowUp")
      ) {
        event.preventDefault();
        page(-1);
      }
      if (event.key.toLowerCase() === "b") {
        event.preventDefault();
        addBookmark();
      }
      if (event.key.toLowerCase() === "f") {
        event.preventDefault();
        setFocus((f) => !f);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  useEffect(() => {
    if (sidebar && panel === "search") searchInput.current?.focus();
  }, [sidebar, panel]);
  async function exportNotes() {
    const text = `# ${project.title}\n\n${state.annotations.map((a) => `## ${project.chapters.find((c) => c.id === a.chapterId)?.title || "原章节已调整"}\n\n> ${a.quote.replace(/\n/g, "\n> ")}\n\n${a.note}\n`).join("\n")}\n## 书签\n\n${state.bookmarks.map((b) => `- ${b.label}`).join("\n")}`;
    try {
      await saveFile(
        `${fileName(`${project.title}-阅读笔记`)}.md`,
        new TextEncoder().encode(text),
        "md",
      );
    } catch {
      onError("笔记导出失败，请重试。");
    }
  }
  const first =
    chapterIndex === 0 &&
    (settings.mode === "paged"
      ? pagination.page === 0
      : (state.location?.fraction || 0) <= 0);
  const last =
    chapterIndex === project.chapters.length - 1 &&
    (settings.mode === "paged"
      ? pagination.page === pagination.total - 1
      : (state.location?.fraction || 0) >= 0.999);
  const tocItems = project.chapters.filter((c) =>
    c.title.toLowerCase().includes(tocQuery.toLowerCase()),
  );
  const notedCount = state.annotations.filter((a) => a.note).length;
  const pagesLeft = Math.max(0, pagination.total - pagination.page - 1);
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
                title={project.title}
                author={project.author}
                cover={cover}
                small
              />
              <div>
                <h1 title={project.title}>{project.title}</h1>
                <p>{project.author || "作者未填写"}</p>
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
                  placeholder={`在 ${project.chapters.length} 章中查找`}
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
                  {tocItems.map((c, i, list) => (
                    <div key={c.id}>
                      {c.volume &&
                        (i === 0 || list[i - 1].volume !== c.volume) && (
                          <div className="reader-volume">{c.volume}</div>
                        )}
                      <button
                        className={`${c.id === chapter.id ? "current" : ""} ${c.volume ? "nested" : ""}`}
                        aria-current={c.id === chapter.id ? "page" : undefined}
                        onClick={() =>
                          navigate({
                            chapterId: c.id,
                            blockId: "",
                            offset: 0,
                            fraction: 0,
                          })
                        }
                      >
                        {c.id === chapter.id && <BookOpen size={15} />}
                        <span>{c.title || "未命名章节"}</span>
                      </button>
                    </div>
                  ))}
                  {tocQuery && !tocItems.length && (
                    <p className="reader-empty">没有找到章节</p>
                  )}
                </nav>
              )}
              {panel === "search" && (
                <div className="reader-search-results" aria-live="polite">
                  {deferredQuery.trim() ? (
                    <>
                      <p className="reader-result-count">
                        {results.length >= 200
                          ? "显示前 200 处匹配"
                          : `${results.length} 处匹配`}
                      </p>
                      {results.map((result, i) => (
                        <button
                          key={`${result.blockId}:${result.offset}`}
                          onClick={() =>
                            navigate({
                              chapterId: result.chapterId,
                              blockId: result.blockId,
                              offset: result.offset,
                              fraction: 0,
                            })
                          }
                        >
                          <small>
                            {i + 1} · {result.chapterTitle}
                          </small>
                          <p>
                            {result.before}
                            <mark>{result.match}</mark>
                            {result.after}
                          </p>
                        </button>
                      ))}
                      {!results.length && (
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
                      <button
                        onClick={() => navigate(resolveLocation(project, b))}
                      >
                        <p>{b.label}</p>
                        <small>
                          {project.chapters.some((c) => c.id === b.chapterId)
                            ? new Date(b.createdAt).toLocaleDateString("zh-CN")
                            : "原章节已调整"}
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
                  {state.annotations.map((a, i, list) => {
                    const title =
                      project.chapters.find((c) => c.id === a.chapterId)
                        ?.title || "原章节已调整";
                    return (
                      <div key={a.id}>
                        {(i === 0 || list[i - 1].chapterId !== a.chapterId) && (
                          <div className="reader-note-chapter">{title}</div>
                        )}
                        <div className="reader-note">
                          <button
                            className="reader-note-jump"
                            aria-label={`跳到笔记：${a.quote.slice(0, 20)}`}
                            onClick={() =>
                              navigate(
                                resolveLocation(project, {
                                  chapterId: a.chapterId,
                                  blockId: a.ranges[0]?.blockId || "",
                                  offset: a.ranges[0]?.start || 0,
                                  fraction: 0,
                                }),
                              )
                            }
                          >
                            {a.note && <p>{a.note}</p>}
                            <blockquote className={`highlight-${a.color}`}>
                              {a.quote}
                            </blockquote>
                          </button>
                          <div className="reader-note-actions">
                            <span>
                              {new Date(a.createdAt).toLocaleDateString(
                                "zh-CN",
                              )}
                            </span>
                            <button
                              className="reader-icon"
                              aria-label="编辑笔记"
                              onClick={() => {
                                setEditingNote(a);
                                setNoteDraft(a.note);
                                setNoteOpen(true);
                              }}
                            >
                              <PencilLine size={14} />
                            </button>
                            <button
                              className="reader-icon"
                              aria-label="删除高亮或笔记"
                              onClick={() =>
                                setState((s) => ({
                                  ...s,
                                  annotations: s.annotations.filter(
                                    (item) => item.id !== a.id,
                                  ),
                                }))
                              }
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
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
                onClick={() => openPanel("search")}
              >
                <Search size={18} />
              </button>
            )}
          </div>
          <span className="reader-topbar-title" title={project.title}>
            {project.title}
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
              onClick={() => onStudio(chapter.id)}
            >
              <PencilLine size={15} />
              <span>创作</span>
            </button>
          </div>
        </header>
        <div className="reader-running-head">
          <span>{chapter.title}</span>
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
            ref={viewport}
            tabIndex={0}
            aria-label="阅读正文"
            onScroll={scheduleCapture}
            onMouseUp={selectText}
            onKeyUp={(e) => {
              if (e.key === "Shift") selectText();
            }}
            onTouchStart={(e) => {
              touchStart.current = {
                x: e.touches[0].clientX,
                y: e.touches[0].clientY,
              };
            }}
            onTouchEnd={(e) => {
              const start = touchStart.current;
              const dx = start ? e.changedTouches[0].clientX - start.x : 0,
                dy = start ? e.changedTouches[0].clientY - start.y : 0;
              if (
                settings.mode === "paged" &&
                Math.abs(dx) > 65 &&
                Math.abs(dx) > Math.abs(dy) * 1.5 &&
                !window.getSelection()?.toString()
              )
                page(dx > 0 ? -1 : 1);
              else selectText();
            }}
          >
            <article
              className="reader-document"
              lang={project.language}
              key={chapter.id}
            >
              {chapter.volume && (
                <p className="reader-chapter-volume">{chapter.volume}</p>
              )}
              <h2>{chapter.title}</h2>
              <IllustratedChapterBody
                project={project}
                chapter={chapter}
                assetBytes={workspace.assetBytes}
                visibleBlocks={chapter.blocks.length}
                reader
                renderText={(text, blockId) =>
                  annotationSegments(text, blockId, annotations).map(
                    (segment) =>
                      segment.annotation ? (
                        <mark
                          key={segment.start}
                          className={`reader-highlight highlight-${segment.annotation.color}`}
                          title={segment.annotation.note || "高亮"}
                          onClick={() => {
                            setEditingNote(segment.annotation);
                            setNoteDraft(segment.annotation!.note);
                            setNoteOpen(true);
                          }}
                        >
                          {segment.text}
                        </mark>
                      ) : (
                        <span key={segment.start}>{segment.text}</span>
                      ),
                  )
                }
              />
              {!chapter.blocks.length && (
                <p className="reader-empty">此章节暂无正文。</p>
              )}
              {chapterIndex === project.chapters.length - 1 && (
                <div className="reader-book-end">
                  <span>全书完</span>
                  <button
                    onClick={() => {
                      setState((s) => ({ ...s, finished: !s.finished }));
                      setStatus(
                        state.finished ? "已恢复为正在阅读" : "已标记为读完",
                      );
                    }}
                  >
                    <CheckCheck size={15} />
                    {state.finished ? "已读完 · 重新阅读" : "标记为读完"}
                  </button>
                </div>
              )}
            </article>
            <div className="reader-spread-end" aria-hidden="true" />
          </div>
        </div>
        <div className="reader-page-nav">
          <button
            className="reader-page-arrow"
            aria-label="上一页"
            disabled={first}
            onClick={() => page(-1)}
          >
            <ChevronLeft size={22} strokeWidth={1.5} />
          </button>
          <button
            className="reader-page-arrow"
            aria-label="下一页"
            disabled={last}
            onClick={() => page(1)}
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
                : `全书 ${Math.round(state.progress * 100)}%`}
            </span>
          </div>
          <span className="reader-position-label">
            {settings.mode === "paged"
              ? `${pagination.page + 1} / ${pagination.total} 页`
              : `本章 ${Math.round((state.location?.fraction || 0) * 100)}%`}
          </span>
          <div className="reader-footer-bar">
            <button
              className="reader-icon"
              aria-label="上一章"
              title="上一章"
              disabled={chapterIndex === 0}
              onClick={() => goChapter(chapterIndex - 1)}
            >
              <ChevronsLeft size={17} />
            </button>
            <button
              className="reader-icon"
              aria-label="向前翻页"
              title="向前翻页"
              disabled={first}
              onClick={() => page(-1)}
            >
              <ChevronLeft size={18} />
            </button>
            <input
              className="reader-progress-slider"
              type="range"
              aria-label="全书阅读进度"
              min="0"
              max="1000"
              value={Math.round(state.progress * 1000)}
              style={
                {
                  "--progress": `${state.progress * 100}%`,
                } as CSSProperties
              }
              onChange={(e) => {
                const desired = (Number(e.target.value) / 1000) * totalWords;
                let sum = 0,
                  index = 0;
                while (
                  index < chapterWeights.length - 1 &&
                  sum + chapterWeights[index] < desired
                )
                  sum += chapterWeights[index++];
                navigate({
                  chapterId: project.chapters[index].id,
                  blockId: "",
                  offset: 0,
                  fraction: Math.min(
                    1,
                    Math.max(0, (desired - sum) / chapterWeights[index]),
                  ),
                });
              }}
            />
            <span className="reader-progress-label">
              {Math.round(state.progress * 100)}%
            </span>
            <button
              className="reader-icon"
              aria-label="向后翻页"
              title="向后翻页"
              disabled={last}
              onClick={() => page(1)}
            >
              <ChevronRight size={18} />
            </button>
            <button
              className="reader-icon"
              aria-label="下一章"
              title="下一章"
              disabled={chapterIndex === project.chapters.length - 1}
              onClick={() => goChapter(chapterIndex + 1)}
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
      {selection && !noteOpen && (
        <div
          className="reader-selection-toolbar"
          role="toolbar"
          aria-label="选中文字操作"
          style={{ left: selection.x, top: selection.y }}
          onMouseDown={(e) => e.preventDefault()}
        >
          <div className="reader-selection-actions">
            <button onClick={() => saveAnnotation()}>
              <Highlighter size={16} />
              高亮
            </button>
            <button
              onClick={() => {
                setEditingNote(undefined);
                setNoteDraft("");
                setNoteOpen(true);
              }}
            >
              <NotebookPen size={16} />
              笔记
            </button>
            <button
              aria-label="复制选中文字"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(selection.quote);
                  setSelection(undefined);
                  setStatus("已复制");
                } catch {
                  onError("无法复制，请使用系统复制快捷键。");
                }
              }}
            >
              <Copy size={16} />
            </button>
            <button
              aria-label="关闭选中文字操作"
              onClick={() => {
                setSelection(undefined);
                window.getSelection()?.removeAllRanges();
              }}
            >
              <X size={15} />
            </button>
          </div>
          <div className="reader-highlight-colors">
            {(["yellow", "green", "blue", "pink"] as const).map((color, i) => (
              <button
                key={color}
                aria-label={["黄色高亮", "绿色高亮", "蓝色高亮", "粉色高亮"][i]}
                aria-pressed={selectionColor === color}
                className={`highlight-${color}`}
                onClick={() => setSelectionColor(color)}
              >
                {selectionColor === color && <Check size={12} />}
              </button>
            ))}
          </div>
        </div>
      )}
      {settingsOpen && (
        <ReaderSettings
          settings={settings}
          onChange={setSettings}
          onClose={() => setSettingsOpen(false)}
        />
      )}
      {noteOpen && (
        <Dialog
          title={editingNote ? "编辑笔记" : "添加笔记"}
          onClose={() => {
            setNoteOpen(false);
            setEditingNote(undefined);
            setSelection(undefined);
          }}
        >
          <div className="reader-note-editor">
            <blockquote>{editingNote?.quote || selection?.quote}</blockquote>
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
              onClick={() => {
                setNoteOpen(false);
                setSelection(undefined);
                setEditingNote(undefined);
              }}
            >
              取消
            </button>
            <button
              className="primary-button"
              onClick={() => saveAnnotation(noteDraft)}
            >
              保存笔记
            </button>
          </footer>
        </Dialog>
      )}
      {infoOpen && (
        <Dialog title="书籍信息" onClose={() => setInfoOpen(false)}>
          <div className="reader-book-details">
            <BookCover
              title={project.title}
              author={project.author}
              cover={cover}
            />
            <h2>{project.title}</h2>
            <p>{project.author || "作者未填写"}</p>
            <dl>
              <dt>章节</dt>
              <dd>{project.chapters.length} 章</dd>
              <dt>字数</dt>
              <dd>{totalWords.toLocaleString("zh-CN")} 字</dd>
              <dt>文件</dt>
              <dd>{project.source.name}</dd>
              <dt>阅读进度</dt>
              <dd>{Math.round(state.progress * 100)}%</dd>
            </dl>
            <button
              className="reader-text-button"
              onClick={() => setState((s) => ({ ...s, finished: !s.finished }))}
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
