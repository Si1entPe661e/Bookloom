import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  Bookmark,
  ChevronRight,
  Download,
  Info,
  List,
  NotebookPen,
  PencilLine,
  Search,
  Trash2,
  X,
} from "lucide-react";
import BookCover from "../ui/BookCover";
import { IconButton, ToggleGroup } from "../ui/controls";
import type { ReaderAnnotation } from "../core/reader";
import type { Book } from "./useBook";

export type Panel = "contents" | "search" | "bookmarks" | "notes";
const day = (date: string) => new Date(date).toLocaleDateString("zh-CN");
const lost = "正文已修改，找不到原位置";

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
}) {
  return items.map((item) => {
    const id = item.id ?? -1;
    const open = expanded.has(id);
    const children = item.subitems?.length ? item.subitems : undefined;
    return (
      <div key={id} role="none">
        <div
          className="toc-item"
          data-current={id === current || undefined}
          style={{ "--depth": depth } as CSSProperties}
        >
          <button
            type="button"
            className="toc-label"
            aria-current={id === current ? "page" : undefined}
            onClick={() => onOpen(item.href)}
          >
            {item.label.trim() || "未命名章节"}
          </button>
          {children && (
            <button
              type="button"
              className="toc-toggle"
              aria-label={open ? `收起 ${item.label}` : `展开 ${item.label}`}
              aria-expanded={open}
              onClick={() => onToggle(id)}
            >
              <ChevronRight size={15} />
            </button>
          )}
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

// The open book's contents, search results, bookmarks and notes.
export default function ContentsSidebar({
  book,
  panel,
  onPanel,
  onInfo,
  onNote,
  onExportNotes,
  onOpened,
}: {
  book: Book;
  panel: Panel;
  onPanel: (panel: Panel) => void;
  onInfo: () => void;
  onNote: (annotation: ReaderAnnotation) => void;
  onExportNotes: () => void;
  // Something in the list was opened; a sidebar over the page closes.
  onOpened: () => void;
}) {
  const [filter, setFilter] = useState("");
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const searchInput = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const { state, toc, flatToc, current, meta, query, setQuery } = book;
  const open = (target: string) => {
    book.go(target);
    onOpened();
  };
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
  useEffect(() => {
    list.current
      ?.querySelector("[data-current]")
      ?.scrollIntoView?.({ block: "center" });
  }, [panel, toc]);
  useEffect(() => {
    list.current
      ?.querySelector("[data-current]")
      ?.scrollIntoView?.({ block: "nearest" });
  }, [current, expanded]);
  useEffect(() => {
    if (panel === "search") searchInput.current?.focus();
  }, [panel]);
  const matches = filter.trim()
    ? flatToc.filter((item) =>
        item.label.toLowerCase().includes(filter.trim().toLowerCase()),
      )
    : [];
  const found = book.results.reduce((n, g) => n + g.subitems.length, 0);
  const noted = state.annotations.filter((a) => a.note).length;
  return (
    <>
      <div className="sidebar-book">
        <BookCover
          title={meta.title}
          author={meta.author}
          cover={book.cover}
          small
        />
        <div>
          <h1 title={meta.title}>{meta.title}</h1>
          <p>{meta.author || "作者未知"}</p>
        </div>
        <IconButton label="书籍信息" onClick={onInfo}>
          <Info size={17} />
        </IconButton>
      </div>
      <ToggleGroup
        label="阅读工具"
        className="sidebar-tabs"
        value={panel}
        onChange={onPanel}
        options={[
          {
            value: "contents",
            label: "目录",
            icon: <List size={16} />,
            iconOnly: true,
          },
          {
            value: "search",
            label: "搜索",
            icon: <Search size={15} />,
            iconOnly: true,
          },
          {
            value: "bookmarks",
            label: "书签",
            icon: <Bookmark size={15} />,
            iconOnly: true,
          },
          {
            value: "notes",
            label: "笔记",
            icon: <NotebookPen size={15} />,
            iconOnly: true,
          },
        ]}
      />
      {panel === "contents" && flatToc.length > 12 && (
        <div className="search-entry sidebar-search">
          <Search size={15} />
          <input
            aria-label="筛选目录"
            placeholder={`在 ${flatToc.length} 项目录中查找`}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          {filter && (
            <IconButton
              label="清除目录筛选"
              className="small"
              onClick={() => setFilter("")}
            >
              <X size={13} />
            </IconButton>
          )}
        </div>
      )}
      {panel === "search" && (
        <div className="search-entry sidebar-search">
          <Search size={15} />
          <input
            ref={searchInput}
            aria-label="搜索正文"
            placeholder="搜索全书"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <IconButton
              label="清除正文搜索"
              className="small"
              onClick={() => setQuery("")}
            >
              <X size={13} />
            </IconButton>
          )}
        </div>
      )}
      <div className="sidebar-list" ref={list}>
        {panel === "contents" && (
          <nav aria-label="阅读目录">
            {filter.trim() ? (
              <>
                {matches.map((item) => (
                  <div
                    key={item.id}
                    className="toc-item"
                    data-current={item.id === current || undefined}
                  >
                    <button
                      type="button"
                      className="toc-label"
                      aria-current={item.id === current ? "page" : undefined}
                      onClick={() => open(item.href)}
                    >
                      {item.label.trim() || "未命名章节"}
                    </button>
                  </div>
                ))}
                {!matches.length && (
                  <p className="sidebar-empty">没有找到章节</p>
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
                    if (!next.delete(id)) next.add(id);
                    return next;
                  })
                }
                onOpen={open}
              />
            )}
            {book.opened === "ready" && !toc.length && (
              <p className="sidebar-empty">这本书没有目录</p>
            )}
          </nav>
        )}
        {panel === "search" && (
          <div className="search-results" aria-live="polite">
            {query.trim() ? (
              <>
                <p className="search-count">
                  {book.searching
                    ? `正在搜索… 已找到 ${found} 处`
                    : found >= 500
                      ? "显示前 500 处匹配"
                      : `${found} 处匹配`}
                </p>
                {book.results.map((group) => (
                  <div key={group.index}>
                    <div className="list-heading">
                      {group.label.trim() || "未命名章节"}
                    </div>
                    {group.subitems.map((item) => (
                      <button
                        type="button"
                        className="search-result"
                        key={item.cfi}
                        onClick={() => open(item.cfi)}
                      >
                        {item.excerpt.pre}
                        <mark>{item.excerpt.match}</mark>
                        {item.excerpt.post}
                      </button>
                    ))}
                  </div>
                ))}
              </>
            ) : (
              <p className="sidebar-empty">查找人物、地点，或记得的一句话</p>
            )}
          </div>
        )}
        {panel === "bookmarks" && (
          <>
            {!state.bookmarks.length && (
              <div className="sidebar-empty">
                <p>还没有书签</p>
                <button
                  type="button"
                  className="secondary-button"
                  disabled={book.opened !== "ready"}
                  onClick={book.toggleBookmark}
                >
                  添加当前书签
                </button>
              </div>
            )}
            {state.bookmarks.map((b) => (
              <div className="saved-item" key={b.id}>
                <button
                  type="button"
                  disabled={!book.placed(b)}
                  onClick={() => open(b.cfi)}
                >
                  <p>{b.label}</p>
                  <small>
                    {book.placed(b)
                      ? `${day(b.createdAt)} · ${Math.round(b.fraction * 100)}%`
                      : lost}
                  </small>
                </button>
                <IconButton
                  label={`删除书签 ${b.label}`}
                  hint="删除书签"
                  className="small"
                  onClick={() => book.removeBookmark(b.id)}
                >
                  <Trash2 size={14} />
                </IconButton>
              </div>
            ))}
          </>
        )}
        {panel === "notes" && (
          <>
            {state.annotations.length ? (
              <div className="notes-heading">
                <span>
                  {state.annotations.length} 处高亮 · {noted} 条笔记
                </span>
                <IconButton
                  label="导出阅读笔记"
                  className="small"
                  onClick={onExportNotes}
                >
                  <Download size={15} />
                </IconButton>
              </div>
            ) : (
              <p className="sidebar-empty">选中正文，可以高亮或写笔记</p>
            )}
            {state.annotations.map((a, i, all) => (
              <div key={a.id}>
                {(i === 0 || all[i - 1].label !== a.label) && (
                  <div className="list-heading">{a.label || "未标明章节"}</div>
                )}
                <div className="note">
                  <button
                    type="button"
                    aria-label={`跳到笔记：${a.quote.slice(0, 20)}`}
                    disabled={!book.placed(a)}
                    onClick={() => open(a.cfi)}
                  >
                    {a.note && <p>{a.note}</p>}
                    <blockquote data-color={a.color}>{a.quote}</blockquote>
                  </button>
                  <div className="note-actions">
                    <small>{book.placed(a) ? day(a.createdAt) : lost}</small>
                    <IconButton
                      label="编辑笔记"
                      className="small"
                      onClick={() => onNote(a)}
                    >
                      <PencilLine size={13} />
                    </IconButton>
                    <IconButton
                      label="删除高亮或笔记"
                      className="small"
                      onClick={() => book.removeAnnotation(a)}
                    >
                      <Trash2 size={13} />
                    </IconButton>
                  </div>
                </div>
              </div>
            ))}
          </>
        )}
      </div>
    </>
  );
}
