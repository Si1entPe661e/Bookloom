import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { Workspace } from "../core/model";
import { readSettings, readerThemes } from "../core/reader";
import {
  chapterSection,
  readerBook,
  readerBookKey,
  readerEdition,
  sectionChapters,
} from "../core/reader-book";
import { applyReaderSettings } from "./reader/book-styles";
import { themeVariables } from "./reader/theme";

// The book as the reader shows it: the same EPUB, engine and reading settings,
// opened at the chosen chapter.
export default function BookPreview({
  workspace,
  chapterId,
}: {
  workspace: Workspace;
  chapterId: string;
}) {
  const project = workspace.project;
  const key = useMemo(
    () => readerBookKey(project, workspace.assetBytes),
    [project, workspace.assetBytes],
  );
  const [settings] = useState(readSettings);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [pages, setPages] = useState({ page: 0, total: 1 });
  const container = useRef<HTMLDivElement>(null);
  const viewRef = useRef<FoliateView | null>(null);
  const sectionsRef = useRef<(string | undefined)[]>([]);
  const shownChapter = useRef("");
  const workspaceRef = useRef(workspace);
  const chapterRef = useRef(chapterId);
  workspaceRef.current = workspace;
  chapterRef.current = chapterId;

  // A changed book opens in a new view; the previous one stays on screen
  // until the new one shows the same chapter.
  useEffect(() => {
    let disposed = false;
    let view: FoliateView | undefined;
    const open = async () => {
      const current = workspaceRef.current;
      const edition = readerEdition(current.project, current.assetBytes);
      const bytes = await readerBook(current, edition);
      const { makeBook } = await import("foliate-js/view.js");
      const book = await makeBook(
        new File([new Uint8Array(bytes)], "book.epub", {
          type: "application/epub+zip",
        }),
      );
      if (disposed || !container.current) return book.destroy?.();
      view = document.createElement("foliate-view") as FoliateView;
      view.setAttribute("aria-label", "书籍预览");
      view.style.visibility = "hidden";
      container.current.append(view);
      await view.open(book);
      if (disposed) return;
      applyReaderSettings(view, settings);
      let latest = { page: 0, total: 1 };
      view.renderer.addEventListener("relocate", (event) => {
        const { fraction, size } = (event as CustomEvent).detail as {
          fraction?: number;
          size?: number;
        };
        if (!size) return;
        latest = {
          page: Math.round((fraction || 0) / size),
          total: Math.max(1, Math.round(1 / size)),
        };
        if (view === viewRef.current) setPages(latest);
      });
      const sections = sectionChapters(current.project, edition, book.sections);
      const target = chapterRef.current;
      const index = chapterSection(current.project, sections, target);
      if (index >= 0) await view.goTo(index);
      else await view.init({ showTextStart: true });
      if (disposed) return;
      const shown = viewRef.current;
      viewRef.current = view;
      sectionsRef.current = sections;
      shownChapter.current = target;
      view.style.visibility = "";
      shown?.close();
      shown?.remove();
      setPages(latest);
      setError("");
      setReady(true);
      if (chapterRef.current !== target) show(chapterRef.current);
    };
    // A shown book waits for edits to pause, so dragging a slider does not
    // rebuild the whole book at every step.
    const timer = setTimeout(
      () =>
        open().catch((reason) => {
          if (disposed) return;
          setError(
            reason instanceof Error && reason.message
              ? reason.message
              : "预览无法打开。",
          );
        }),
      viewRef.current ? 400 : 0,
    );
    return () => {
      disposed = true;
      clearTimeout(timer);
      if (view && view !== viewRef.current) {
        view.close();
        view.remove();
      }
    };
    // The book is rebuilt only when its key says it changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, workspace.sourceBytes]);
  useEffect(
    () => () => {
      viewRef.current?.close();
      viewRef.current?.remove();
      viewRef.current = null;
    },
    [],
  );
  function show(id: string) {
    const view = viewRef.current;
    if (!view || shownChapter.current === id) return;
    shownChapter.current = id;
    const index = chapterSection(
      workspaceRef.current.project,
      sectionsRef.current,
      id,
    );
    if (index >= 0) void view.goTo(index).catch(() => {});
  }
  useEffect(() => show(chapterId), [chapterId]);

  const paged = settings.mode === "paged";
  return (
    <div
      className="book-preview"
      style={themeVariables(readerThemes[settings.theme])}
    >
      <div className="book-preview-page">
        <div className="book-preview-views" ref={container} />
        {!ready && !error && (
          <p className="book-preview-message" role="status">
            正在打开…
          </p>
        )}
        {error && (
          <p className="book-preview-message" role="alert">
            {error}
          </p>
        )}
      </div>
      <footer className="book-preview-controls">
        <button
          className="quiet-button"
          disabled={!ready}
          onClick={() => void viewRef.current?.prev()}
        >
          <ChevronLeft size={16} />
          上一页
        </button>
        {paged && ready && (
          <span aria-live="polite">
            {pages.page + 1} / {pages.total} 页
          </span>
        )}
        <button
          className="quiet-button"
          disabled={!ready}
          onClick={() => void viewRef.current?.next()}
        >
          下一页
          <ChevronRight size={16} />
        </button>
      </footer>
    </div>
  );
}
