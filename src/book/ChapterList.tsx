import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, ListChecks, Search, X } from "lucide-react";
import type { App } from "../app/useApp";
import { chapterWords, type Project } from "../core/model";
import {
  pendingCandidates,
  structureSuggestions,
} from "../core/structure-review";
import { IconButton } from "../ui/controls";

export const wordsLabel = (words: number) =>
  words >= 10_000
    ? `${(words / 10_000).toFixed(1)} 万字`
    : `${words.toLocaleString("zh-CN")} 字`;

// The chapters as they are edited, before they become pages of a book.
export default function ChapterList({
  app,
  project,
  onOpened,
}: {
  app: App;
  project: Project;
  onOpened: () => void;
}) {
  const [search, setSearch] = useState("");
  const list = useRef<HTMLElement>(null);
  const stats = useMemo(
    () => project.chapters.map((c) => ({ chapter: c, words: chapterWords(c) })),
    [project.chapters],
  );
  const total = stats.reduce((sum, item) => sum + item.words, 0);
  const shown = stats.filter(({ chapter }) =>
    chapter.title.toLowerCase().includes(search.trim().toLowerCase()),
  );
  // Lines that may be unsplit headings, and suggestions not yet applied.
  const notice = useMemo(() => {
    if (project.source.format !== "txt") return "";
    const suggestions = structureSuggestions(project).length;
    if (suggestions) return `${suggestions} 处章节建议`;
    const headings = pendingCandidates(project).filter(
      (c) => c.current === "body",
    ).length;
    return headings ? `${headings} 行可能是标题` : "";
  }, [project]);
  const checkStructure = () => {
    app.setStructureMessage("");
    app.setModal("structure");
  };
  useEffect(() => {
    list.current
      ?.querySelector('[aria-current="page"]')
      ?.scrollIntoView?.({ block: "nearest" });
  }, [app.chapterId]);
  return (
    <>
      <div className="chapters-heading">
        <div>
          <h1 title={project.title}>{project.title || "未命名书籍"}</h1>
          <p>
            {project.chapters.length} 章 · {wordsLabel(total)}
          </p>
        </div>
        {project.source.format === "txt" && (
          <IconButton
            label="检查章节结构"
            disabled={!!app.busy}
            onClick={checkStructure}
          >
            <ListChecks size={17} />
          </IconButton>
        )}
      </div>
      <div className="search-entry sidebar-search">
        <Search size={15} />
        <input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="查找章节"
          aria-label="查找章节"
        />
        {search && (
          <IconButton
            label="清除查找"
            className="small"
            onClick={() => setSearch("")}
          >
            <X size={13} />
          </IconButton>
        )}
      </div>
      {notice && (
        <button
          type="button"
          className="structure-notice"
          disabled={!!app.busy}
          onClick={checkStructure}
        >
          <span>{notice}</span>
          <ChevronRight size={14} />
        </button>
      )}
      <nav className="sidebar-list" aria-label="书籍章节" ref={list}>
        {shown.map(({ chapter, words }, index) => (
          <div key={chapter.id} role="none">
            {chapter.volume &&
              shown[index - 1]?.chapter.volume !== chapter.volume && (
                <div className="list-heading">{chapter.volume}</div>
              )}
            <button
              type="button"
              className="nav-row chapter-row"
              disabled={!!app.busy}
              aria-current={chapter.id === app.chapterId ? "page" : undefined}
              onClick={() => {
                app.setChapterId(chapter.id);
                onOpened();
              }}
            >
              <span>{chapter.title || "未命名章节"}</span>
              <small>{chapter.blocks.length ? wordsLabel(words) : "空"}</small>
            </button>
          </div>
        ))}
        {!shown.length && <p className="sidebar-empty">没有找到章节</p>}
      </nav>
    </>
  );
}
