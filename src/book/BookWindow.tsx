import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  Bookmark,
  BookmarkCheck,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Ellipsis,
  LibraryBig,
  Minimize2,
  PanelLeft,
  PanelRight,
  Search,
  Undo2,
} from "lucide-react";
import type { App } from "../app/useApp";
import { readPreference, writePreference } from "../app/preferences";
import AnalysisPanel from "../components/AnalysisPanel";
import { fileName, type Workspace } from "../core/model";
import { pausePlan } from "../core/plans";
import { saveFile } from "../platform/files";
import Dialog from "../ui/Dialog";
import HeaderBar from "../ui/HeaderBar";
import { Menu, MenuDivider, MenuItem } from "../ui/Menu";
import { IconButton, Range, StatusPage, ToggleGroup } from "../ui/controls";
import { useNarrow } from "../ui/useNarrow";
import BookInfoDialog from "./BookInfoDialog";
import ChapterList from "./ChapterList";
import ContentsSidebar, { type Panel } from "./ContentsSidebar";
import LayoutInspector, { type LayoutTab } from "./LayoutInspector";
import PageOverlays, { type NoteTarget } from "./PageOverlays";
import PicturesInspector, { type PicturesTab } from "./PicturesInspector";
import ReadingPopover from "./ReadingPopover";
import TextEditor, { type TextView } from "./TextEditor";
import { themeVariables } from "./theme";
import { showsPages, useBook, type BookMode } from "./useBook";

const modes = [
  { value: "read", label: "阅读" },
  { value: "design", label: "排版" },
  { value: "pictures", label: "插图" },
  { value: "text", label: "正文" },
] as const;
const mac = navigator.userAgent.includes("Mac");
const shortcut = (key: string) => (mac ? `⌘${key}` : `Ctrl+${key}`);

// One window for one book: reading it, and the same pages while its layout,
// pictures and text are worked on.
export default function BookWindow({
  app,
  workspace,
  darkApp,
}: {
  app: App;
  workspace: Workspace;
  darkApp: boolean;
}) {
  const { mode } = app;
  const project = workspace.project;
  const [picked, setPicked] = useState("");
  const book = useBook({
    workspace,
    mode,
    chapterId: app.chapterId,
    darkApp,
    onChapter: app.setChapterId,
    onPick: setPicked,
    onError: app.showError,
  });
  const { settings, theme, opened, location } = book;
  const root = useRef<HTMLDivElement>(null);
  const [panel, setPanel] = useState<Panel>("contents");
  // Reading keeps the page alone until the contents are asked for; editing
  // text needs the chapter list.
  const [readSidebar, setReadSidebar] = useState(
    () => readPreference("bookloom-sidebar") === "true",
  );
  const [workSidebar, setWorkSidebar] = useState(false);
  const [textSidebar, setTextSidebar] = useState(true);
  const [inspector, setInspector] = useState(true);
  const [layoutTab, setLayoutTab] = useState<LayoutTab>(() =>
    project.layout.active ? "smart" : "style",
  );
  const [picturesTab, setPicturesTab] = useState<PicturesTab>("create");
  const [textView, setTextView] = useState<TextView>("edit");
  const [focus, setFocus] = useState(false);
  const [fullscreen, setFullscreen] = useState(!!document.fullscreenElement);
  const [noteTarget, setNoteTarget] = useState<NoteTarget>();
  const [noteDraft, setNoteDraft] = useState("");
  const [slider, setSlider] = useState<number>();
  const narrow = useNarrow(860);
  // In a narrow window the sidebar lies over the book, so it opens only when
  // asked for.
  useEffect(() => {
    setTextSidebar(!narrow);
    setWorkSidebar(false);
    setReadSidebar(!narrow && readPreference("bookloom-sidebar") === "true");
  }, [narrow]);

  const reading = mode === "read";
  const pages = showsPages(mode);
  const working = mode === "design" || mode === "pictures";
  const sidebar = reading ? readSidebar : working ? workSidebar : textSidebar;
  const setSidebar = useCallback(
    (open: boolean) => {
      if (mode === "read") {
        setReadSidebar(open);
        writePreference("bookloom-sidebar", String(open));
      } else if (mode === "design" || mode === "pictures") setWorkSidebar(open);
      else setTextSidebar(open);
    },
    [mode],
  );
  const setMode = (next: BookMode) => {
    // Paragraph text is committed when its field loses focus.
    (document.activeElement as HTMLElement | null)?.blur();
    setFocus(false);
    app.setMode(next);
  };
  useEffect(() => setPicked(""), [app.chapterId, mode]);
  const openNote = (target: NoteTarget) => {
    setNoteTarget(target);
    setNoteDraft("annotation" in target ? target.annotation.note : "");
  };
  const search = () => {
    setPanel("search");
    setSidebar(true);
  };

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (root.current?.requestFullscreen)
        await root.current.requestFullscreen();
      else setFocus((f) => !f);
    } catch {
      app.showError("无法进入全屏，可使用专注阅读。");
    }
  }
  useEffect(() => {
    const listener = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", listener);
    return () => document.removeEventListener("fullscreenchange", listener);
  }, []);

  // Keys pressed on a page arrive from its own document through the same
  // handler.
  book.keyHandler.current = (event: KeyboardEvent) => {
    if (document.querySelector("dialog[open]")) return;
    if (event.key === "Escape") {
      if (book.image) return book.setImage(undefined);
      if (book.footnote) return book.setFootnote(undefined);
      if (book.popup) return book.clearSelection();
      setFocus(false);
      return;
    }
    if (!pages || book.image) return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") {
      event.preventDefault();
      search();
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const target = event.target as Element | null;
    if (
      target?.closest?.(
        "input, textarea, select, [contenteditable=true], [role=menu], [role=dialog], [role=radiogroup]",
      ) ||
      (target?.closest?.("button") &&
        (event.key === " " || event.key === "Enter"))
    )
      return;
    const key = event.key.toLowerCase();
    const action =
      event.key === "ArrowRight"
        ? book.turn.right
        : event.key === "ArrowLeft"
          ? book.turn.left
          : event.key === " " && event.shiftKey
            ? book.turn.prev
            : ["PageDown", "ArrowDown", " "].includes(event.key)
              ? book.turn.next
              : ["PageUp", "ArrowUp"].includes(event.key)
                ? book.turn.prev
                : reading && key === "b"
                  ? book.toggleBookmark
                  : reading && key === "f"
                    ? () => setFocus((f) => !f)
                    : undefined;
    if (!action) return;
    event.preventDefault();
    action();
  };
  useEffect(() => {
    const listener = (event: KeyboardEvent) => book.keyHandler.current(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, [book.keyHandler]);

  async function exportNotes() {
    const { annotations, bookmarks } = book.state;
    const text = `# ${book.meta.title}\n\n${annotations
      .map(
        (a) =>
          `## ${a.label || "未标明章节"}\n\n> ${a.quote.replace(/\n/g, "\n> ")}\n\n${a.note}\n`,
      )
      .join(
        "\n",
      )}\n## 书签\n\n${bookmarks.map((b) => `- ${b.label}`).join("\n")}`;
    try {
      await saveFile(
        `${fileName(`${book.meta.title}-阅读笔记`)}.md`,
        new TextEncoder().encode(text),
        "md",
      );
    } catch {
      app.showError("笔记导出失败，请重试。");
    }
  }
  function saveNote() {
    if (!noteTarget) return;
    if ("annotation" in noteTarget)
      book.updateAnnotation(
        { ...noteTarget.annotation, note: noteDraft },
        noteDraft ? "笔记已保存" : "笔记已清除",
      );
    else book.addAnnotation(noteTarget.cfi, noteTarget.quote, noteDraft);
    setNoteTarget(undefined);
  }

  const ready = opened === "ready";
  const progress = slider ?? book.progress;
  const pagesLeft = Math.max(0, book.pages.total - book.pages.page - 1);
  const slideTo = () => {
    if (slider !== undefined) book.goToFraction(slider);
    setSlider(undefined);
  };
  const shelfButton = (
    <IconButton label="返回书架" onClick={() => app.setSurface("shelf")}>
      <LibraryBig size={18} />
    </IconButton>
  );
  const inspectorShown = working && inspector;
  const menu = (
    <Menu label="更多操作" icon={<Ellipsis size={18} />}>
      {reading && (
        <>
          <MenuItem shortcut="F" onSelect={() => setFocus(true)}>
            专注阅读
          </MenuItem>
          <MenuItem onSelect={() => void toggleFullscreen()}>
            {fullscreen ? "退出全屏" : "全屏"}
          </MenuItem>
          <MenuDivider />
        </>
      )}
      <MenuItem onSelect={() => app.setModal("info")}>书籍信息</MenuItem>
      <MenuItem onSelect={() => setMode("facts")}>小说设定</MenuItem>
      <MenuItem onSelect={() => app.setModal("history")}>编辑历史</MenuItem>
      <MenuDivider />
      <MenuItem disabled={!!app.busy} onSelect={() => app.setModal("export")}>
        导出 EPUB…
      </MenuItem>
      <MenuItem
        disabled={!!app.busy}
        shortcut={shortcut("S")}
        onSelect={() => void app.saveProject()}
      >
        保存项目…
      </MenuItem>
      <MenuDivider />
      <MenuItem onSelect={() => app.setModal("account")}>账户与模型</MenuItem>
    </Menu>
  );
  const undoButton = (
    <IconButton
      label="撤销上一步"
      hint={`撤销（${shortcut("Z")}）`}
      disabled={!app.canUndo || !!app.busy}
      onClick={app.undo}
    >
      <Undo2 size={17} />
    </IconButton>
  );
  return (
    <div
      ref={root}
      className={`window book-window ${reading && focus ? "focus" : ""}`}
      data-mode={mode}
      data-scheme={reading ? (theme.dark ? "dark" : "light") : undefined}
      style={
        {
          ...(reading && themeVariables(theme)),
          "--page-line": theme.line,
          "--overlayer-highlight-opacity": theme.dark ? 0.35 : 0.4,
          "--overlayer-highlight-blend-mode": theme.dark
            ? "normal"
            : "multiply",
        } as CSSProperties
      }
    >
      {sidebar && (
        <>
          {narrow && (
            <button
              type="button"
              className="sidebar-scrim"
              aria-label="关闭侧栏"
              onClick={() => setSidebar(false)}
            />
          )}
          <aside
            className="pane sidebar"
            aria-label={pages ? "阅读侧栏" : "章节侧栏"}
          >
            <HeaderBar start={shelfButton} />
            {pages ? (
              <ContentsSidebar
                book={book}
                panel={panel}
                onPanel={setPanel}
                onInfo={() => app.setModal("info")}
                onNote={(annotation) => openNote({ annotation })}
                onExportNotes={() => void exportNotes()}
                onOpened={() => {
                  if (narrow) setSidebar(false);
                }}
              />
            ) : (
              <ChapterList
                app={app}
                project={project}
                onOpened={() => {
                  if (narrow) setSidebar(false);
                }}
              />
            )}
          </aside>
        </>
      )}
      <div className="pane content">
        <HeaderBar
          className={reading ? "reading-bar" : ""}
          start={
            <>
              {!sidebar && shelfButton}
              <IconButton
                label={sidebar ? "收起侧栏" : "展开侧栏"}
                aria-expanded={sidebar}
                onClick={() => setSidebar(!sidebar)}
              >
                <PanelLeft size={18} />
              </IconButton>
              {pages && !sidebar && (
                <IconButton
                  label="搜索全书"
                  hint={`搜索全书（${shortcut("F")}）`}
                  onClick={search}
                >
                  <Search size={17} />
                </IconButton>
              )}
              {mode === "facts" && (
                <button
                  type="button"
                  className="quiet-button"
                  onClick={() => setMode("pictures")}
                >
                  <ChevronLeft size={16} />
                  插图
                </button>
              )}
            </>
          }
          title={
            mode === "facts" ? (
              "小说设定"
            ) : (
              <ToggleGroup
                label="视图"
                className="mode-switcher"
                value={mode}
                options={modes}
                onChange={setMode}
              />
            )
          }
          end={
            <>
              {reading && (
                <>
                  <IconButton
                    label={book.currentBookmark ? "移除当前书签" : "添加书签"}
                    hint="书签（B）"
                    disabled={!ready}
                    onClick={book.toggleBookmark}
                  >
                    {book.currentBookmark ? (
                      <BookmarkCheck size={18} />
                    ) : (
                      <Bookmark size={18} />
                    )}
                  </IconButton>
                  <ReadingPopover
                    settings={settings}
                    look={book.look}
                    onChange={book.setSettings}
                  />
                </>
              )}
              {mode === "text" && (
                <ToggleGroup
                  label="正文视图"
                  value={textView}
                  options={[
                    { value: "edit", label: "编辑" },
                    { value: "compare", label: "对照原文" },
                  ]}
                  onChange={setTextView}
                />
              )}
              {!reading && undoButton}
              {mode === "design" && (
                <button
                  type="button"
                  className="primary-button export-button"
                  disabled={!!app.busy}
                  onClick={() => app.setModal("export")}
                >
                  导出 EPUB
                </button>
              )}
              {menu}
              {working && !inspectorShown && (
                <IconButton
                  label="展开设置"
                  aria-expanded={false}
                  onClick={() => setInspector(true)}
                >
                  <PanelRight size={18} />
                </IconButton>
              )}
            </>
          }
        />
        <main
          className={`book-main ${settings.mode === "scroll" && reading ? "scrolled" : ""}`}
          aria-label={pages ? "书籍正文" : undefined}
        >
          <div className="page-area" hidden={!pages}>
            {reading && (
              <div className="running-head">
                <span>{book.chapterTitle}</span>
                {focus && (
                  <IconButton
                    label="退出专注阅读"
                    hint="退出专注阅读（Esc）"
                    className="small"
                    onClick={() => setFocus(false)}
                  >
                    <Minimize2 size={15} />
                  </IconButton>
                )}
              </div>
            )}
            <div className="page-space">
              <div
                className="page-sheet"
                ref={book.stage}
                style={reading ? undefined : { background: theme.paper }}
                onWheel={(event) => book.onWheel(event.nativeEvent)}
              />
              {opened === "opening" && (
                <p className="page-message" role="status">
                  正在打开《{project.title}》…
                </p>
              )}
              {opened === "failed" && (
                <StatusPage title="这本书打不开">
                  <p role="alert">{book.openError}</p>
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => setMode("text")}
                  >
                    查看正文
                  </button>
                </StatusPage>
              )}
              {ready && book.openError && (
                <p className="page-notice" role="alert">
                  {book.openError}
                </p>
              )}
            </div>
            {reading ? (
              <>
                <div className="page-arrows">
                  <button
                    type="button"
                    aria-label="上一页"
                    disabled={!ready}
                    onClick={book.turn.left}
                  >
                    <ChevronLeft size={22} strokeWidth={1.5} />
                  </button>
                  <button
                    type="button"
                    aria-label="下一页"
                    disabled={!ready}
                    onClick={book.turn.right}
                  >
                    <ChevronRight size={22} strokeWidth={1.5} />
                  </button>
                </div>
                <footer className="reading-footer">
                  <div className="footer-facts" aria-hidden="true">
                    <span>
                      {settings.mode === "paged"
                        ? pagesLeft
                          ? `本章剩余 ${pagesLeft} 页`
                          : "本章最后一页"
                        : ""}
                    </span>
                    <span>{Math.round(progress * 100)}%</span>
                  </div>
                  <div className="footer-controls">
                    <IconButton
                      label="上一章"
                      disabled={book.tocIndex <= 0}
                      onClick={() => book.goChapter(-1)}
                    >
                      <ChevronsLeft size={17} />
                    </IconButton>
                    <IconButton
                      label="向前翻页"
                      disabled={!ready}
                      onClick={book.turn.prev}
                    >
                      <ChevronLeft size={18} />
                    </IconButton>
                    <Range
                      aria-label="全书阅读进度"
                      aria-valuetext={`${Math.round(progress * 100)}%`}
                      min={0}
                      max={1000}
                      disabled={!ready}
                      value={Math.round(progress * 1000)}
                      onChange={(e) => setSlider(Number(e.target.value) / 1000)}
                      onPointerUp={slideTo}
                      onKeyUp={slideTo}
                    />
                    <output>{Math.round(progress * 100)}%</output>
                    <IconButton
                      label="向后翻页"
                      disabled={!ready}
                      onClick={book.turn.next}
                    >
                      <ChevronRight size={18} />
                    </IconButton>
                    <IconButton
                      label="下一章"
                      disabled={
                        book.tocIndex < 0 ||
                        book.tocIndex >= book.flatToc.length - 1
                      }
                      onClick={() => book.goChapter(1)}
                    >
                      <ChevronsRight size={17} />
                    </IconButton>
                  </div>
                </footer>
              </>
            ) : (
              <footer className="sheet-footer">
                <IconButton
                  label="上一章"
                  disabled={book.tocIndex <= 0}
                  onClick={() => book.goChapter(-1)}
                >
                  <ChevronsLeft size={17} />
                </IconButton>
                <IconButton
                  label="上一页"
                  disabled={!ready}
                  onClick={book.turn.prev}
                >
                  <ChevronLeft size={18} />
                </IconButton>
                <span aria-live="polite">
                  <b>{location?.tocItem?.label?.trim() || book.meta.title}</b>
                  {book.pages.page + 1} / {book.pages.total}
                </span>
                <IconButton
                  label="下一页"
                  disabled={!ready}
                  onClick={book.turn.next}
                >
                  <ChevronRight size={18} />
                </IconButton>
                <IconButton
                  label="下一章"
                  disabled={
                    book.tocIndex < 0 ||
                    book.tocIndex >= book.flatToc.length - 1
                  }
                  onClick={() => book.goChapter(1)}
                >
                  <ChevronsRight size={17} />
                </IconButton>
              </footer>
            )}
          </div>
          {mode === "text" && (
            <TextEditor app={app} project={project} view={textView} />
          )}
          {mode === "facts" && <Facts app={app} workspace={workspace} />}
        </main>
      </div>
      {inspectorShown && (
        <aside
          className="pane inspector"
          aria-label={mode === "design" ? "排版设置" : "插图设置"}
        >
          <HeaderBar
            title={
              mode === "design" ? (
                <ToggleGroup
                  label="排版方式"
                  value={layoutTab}
                  options={[
                    { value: "style", label: "样式" },
                    { value: "smart", label: "智能排版" },
                  ]}
                  onChange={setLayoutTab}
                />
              ) : (
                <ToggleGroup
                  label="插图来源"
                  value={picturesTab}
                  options={[
                    { value: "create", label: "生成" },
                    { value: "files", label: "图片" },
                  ]}
                  onChange={setPicturesTab}
                />
              )
            }
            end={
              <IconButton
                label="收起设置"
                aria-expanded
                onClick={() => setInspector(false)}
              >
                <PanelRight size={18} />
              </IconButton>
            }
          />
          <div className="inspector-body">
            {mode === "design" ? (
              <LayoutInspector app={app} project={project} tab={layoutTab} />
            ) : (
              <PicturesInspector
                app={app}
                workspace={workspace}
                tab={picturesTab}
                picked={picked}
                onFacts={() => setMode("facts")}
              />
            )}
          </div>
        </aside>
      )}
      {book.status && (
        <div className="toasts">
          <div className="toast" role="status">
            <Check size={15} />
            {book.status}
          </div>
        </div>
      )}
      <PageOverlays
        book={book}
        onNote={openNote}
        onSearch={(text) => {
          book.setQuery(text);
          search();
        }}
        onError={app.showError}
      />
      {noteTarget && (
        <Dialog
          title={"annotation" in noteTarget ? "编辑笔记" : "添加笔记"}
          onClose={() => setNoteTarget(undefined)}
        >
          <div className="dialog-body">
            <blockquote className="note-quote">
              {"annotation" in noteTarget
                ? noteTarget.annotation.quote
                : noteTarget.quote}
            </blockquote>
            <textarea
              aria-label="笔记内容"
              maxLength={10000}
              placeholder="写下想法"
              value={noteDraft}
              onChange={(e) => setNoteDraft(e.target.value)}
              rows={5}
              autoFocus
            />
          </div>
          <footer className="dialog-actions">
            <button
              type="button"
              className="secondary-button"
              onClick={() => setNoteTarget(undefined)}
            >
              取消
            </button>
            <button type="button" className="primary-button" onClick={saveNote}>
              保存笔记
            </button>
          </footer>
        </Dialog>
      )}
      {app.modal === "info" && (
        <BookInfoDialog app={app} workspace={workspace} book={book} />
      )}
    </div>
  );
}

function Facts({ app, workspace }: { app: App; workspace: Workspace }) {
  const project = workspace.project;
  const chapter =
    project.chapters.find((c) => c.id === app.chapterId) || project.chapters[0];
  return (
    <div className="text-scroll">
      <AnalysisPanel
        workspace={workspace}
        project={project}
        chapter={chapter}
        connection={app.connection}
        running={app.running}
        onSaveDiagram={app.saveDiagram}
        onImportReference={app.importReference}
        onRebindReference={app.rebindReference}
        onPlanImage={app.queueImage}
        onRunPlan={(id) => void app.runPlan(id)}
        onPausePlan={(id) => app.applyProject((p) => pausePlan(p, id))}
        onPlanEvidence={app.setChapterId}
        onImage={(request) => void app.generateImage(request)}
        onAccount={() => app.setModal("account")}
        onRun={(model, blockId, repeat) =>
          void app.analyseChapter(model, blockId, repeat)
        }
        onCancel={() => void app.cancelAnalysis()}
        onChange={app.applyProject}
        onEvidence={(blockId) => {
          const source = project.chapters.find((c) =>
            c.blocks.some((b) => b.id === blockId),
          );
          if (!source) return;
          app.setChapterId(source.id);
          app.setMode("text");
        }}
      />
    </div>
  );
}
