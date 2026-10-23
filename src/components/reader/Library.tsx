import { useEffect, useMemo, useState } from "react";
import {
  CircleX,
  Ellipsis,
  LibraryBig,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import {
  listLibrary,
  removeLibraryBook,
  type LibraryBook,
} from "../../core/library";
import {
  readReadingState,
  readSettings,
  readerThemes,
} from "../../core/reader";
import Dialog from "../Dialog";
import { Menu, MenuDivider, MenuItem, MenuSection } from "../Menu";
import BookCover from "./BookCover";
import { themeVariables } from "./theme";

export default function Library({
  currentId,
  revision,
  busy,
  loaded,
  encoding,
  onEncoding,
  onImport,
  onOpenProject,
  onOpen,
  testBooks,
  onTestBook,
  onError,
  onRemove,
}: {
  currentId?: string;
  revision: number;
  busy: string;
  loaded: boolean;
  encoding: string;
  onEncoding: (value: string) => void;
  onImport: () => void;
  onOpenProject: () => void;
  onOpen: (id: string) => void;
  testBooks: string[];
  onTestBook: (name: string) => void;
  onError: (message: string) => void;
  onRemove: (id: string) => Promise<void>;
}) {
  const [books, setBooks] = useState<LibraryBook[]>([]);
  const [pending, setPending] = useState(true);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [sort, setSort] = useState("recent");
  const [layout, setLayout] = useState("grid");
  const [removing, setRemoving] = useState<LibraryBook>();
  const [removalBusy, setRemovalBusy] = useState(false);
  const [removalError, setRemovalError] = useState("");
  useEffect(() => {
    let active = true;
    void listLibrary()
      .then((items) => {
        if (active) {
          setBooks(items);
          setPending(false);
        }
      })
      .catch(() => {
        if (active) {
          setPending(false);
          onError("书架无法读取，请重新打开应用。");
        }
      });
    return () => {
      active = false;
    };
  }, [revision, onError]);
  const states = useMemo(
    () => new Map(books.map((b) => [b.id, readReadingState(b.id)])),
    [books],
  );
  const filtered = useMemo(
    () =>
      books
        .filter((b) => {
          const state = states.get(b.id)!;
          return (
            `${b.title} ${b.author}`
              .toLowerCase()
              .includes(query.toLowerCase()) &&
            (filter === "all" ||
              (filter === "reading" && !!state.lastRead && !state.finished) ||
              (filter === "finished" && state.finished) ||
              (filter === "notes" &&
                (state.annotations.length > 0 || state.bookmarks.length > 0)))
          );
        })
        .sort((a, b) =>
          sort === "title"
            ? a.title.localeCompare(b.title, "zh-CN")
            : sort === "added"
              ? b.addedAt.localeCompare(a.addedAt)
              : (states.get(b.id)!.lastRead || b.addedAt).localeCompare(
                  states.get(a.id)!.lastRead || a.addedAt,
                ),
        ),
    [books, states, query, filter, sort],
  );
  const sections = [
    { id: "all", title: "全部书籍", count: books.length },
    {
      id: "reading",
      title: "正在阅读",
      count: books.filter(
        (b) => states.get(b.id)!.lastRead && !states.get(b.id)!.finished,
      ).length,
    },
    {
      id: "finished",
      title: "已读完",
      count: books.filter((b) => states.get(b.id)!.finished).length,
    },
    {
      id: "notes",
      title: "书签与笔记",
      count: books.filter(
        (b) =>
          states.get(b.id)!.annotations.length ||
          states.get(b.id)!.bookmarks.length,
      ).length,
    },
  ];
  const style = themeVariables(readerThemes[readSettings().theme]);
  const disabled = !!busy || !loaded;
  return (
    <div className="reader-library" style={style}>
      <header className="library-toolbar">
        <div className="library-search">
          <Search size={14} />
          <input
            aria-label="搜索书架"
            placeholder={
              books.length > 1 ? `在 ${books.length} 本书中搜索…` : "搜索书籍…"
            }
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            spellCheck={false}
          />
          {query && (
            <button
              className="library-search-clear"
              aria-label="清除书架搜索"
              onClick={() => setQuery("")}
            >
              <CircleX size={15} />
            </button>
          )}
          <span className="library-search-rule" />
          <Menu
            label="添加书籍"
            icon={<Plus size={18} />}
            className="library-search-button"
            disabled={disabled}
          >
            <MenuItem onSelect={onImport}>导入 TXT / EPUB…</MenuItem>
            <MenuItem onSelect={onOpenProject}>打开 Bookloom 项目…</MenuItem>
            {testBooks.length > 0 && (
              <>
                <MenuDivider />
                <MenuSection>测试书籍</MenuSection>
                {testBooks.map((name) => (
                  <MenuItem key={name} onSelect={() => onTestBook(name)}>
                    {name}
                  </MenuItem>
                ))}
              </>
            )}
            <MenuDivider />
            <MenuSection>TXT 编码</MenuSection>
            {(
              [
                ["auto", "自动识别"],
                ["utf-8", "UTF-8"],
                ["gb18030", "GB18030 / GBK"],
                ["utf-16le", "UTF-16 LE"],
                ["utf-16be", "UTF-16 BE"],
              ] as const
            ).map(([value, label]) => (
              <MenuItem
                key={value}
                checked={encoding === value}
                onSelect={() => onEncoding(value)}
              >
                {label}
              </MenuItem>
            ))}
          </Menu>
        </div>
        <Menu label="视图选项" icon={<Ellipsis size={18} />}>
          <MenuItem
            checked={layout === "grid"}
            onSelect={() => setLayout("grid")}
          >
            封面视图
          </MenuItem>
          <MenuItem
            checked={layout === "list"}
            onSelect={() => setLayout("list")}
          >
            列表视图
          </MenuItem>
          <MenuDivider />
          <MenuSection>排序</MenuSection>
          {(
            [
              ["recent", "最近阅读"],
              ["added", "导入时间"],
              ["title", "书名"],
            ] as const
          ).map(([value, label]) => (
            <MenuItem
              key={value}
              checked={sort === value}
              onSelect={() => setSort(value)}
            >
              {label}
            </MenuItem>
          ))}
        </Menu>
      </header>
      {books.length > 0 && (
        <nav className="library-filters" aria-label="书架筛选">
          {sections.map(({ id, title, count }) => (
            <button
              key={id}
              aria-pressed={filter === id}
              onClick={() => setFilter(id)}
            >
              {title}
              <small>{count}</small>
            </button>
          ))}
        </nav>
      )}
      <main className="library-content" aria-label="书架">
        {pending ? (
          <p className="reader-empty">正在打开书架…</p>
        ) : filtered.length ? (
          <div className={`shelf-books shelf-${layout}`}>
            {filtered.map((book) => {
              const state = states.get(book.id)!;
              return (
                <div className="shelf-book" key={book.id}>
                  <button
                    className="shelf-open"
                    onClick={() => onOpen(book.id)}
                    disabled={!!busy}
                    aria-label={`阅读《${book.title}》`}
                  >
                    <BookCover
                      title={book.title}
                      author={book.author}
                      cover={book.cover}
                    />
                    <div className="shelf-book-info">
                      <h2 title={book.title}>{book.title}</h2>
                      <p>{book.author || "作者未填写"}</p>
                      <div className="shelf-progress">
                        <span>
                          {state.finished
                            ? "已读完"
                            : state.lastRead
                              ? `${Math.round(state.progress * 100)}%`
                              : `${book.format.toUpperCase()} · ${book.chapters} 章`}
                        </span>
                        {currentId === book.id && (
                          <span className="shelf-current">已打开</span>
                        )}
                      </div>
                    </div>
                  </button>
                  <button
                    className="shelf-remove"
                    aria-label={`移除《${book.title}》`}
                    title="从书架移除"
                    onClick={() => {
                      setRemovalError("");
                      setRemoving(book);
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="library-empty">
            <LibraryBig size={64} strokeWidth={1.2} aria-hidden="true" />
            <h1>
              {query
                ? "没有找到这本书"
                : filter === "all"
                  ? "书架为空"
                  : filter === "reading"
                    ? "还没有正在读的书"
                    : filter === "finished"
                      ? "还没有已读的书"
                      : "还没有笔记"}
            </h1>
            <p>
              {query
                ? "试试其他书名或作者。"
                : filter === "all"
                  ? "把 TXT 或 EPUB 拖到窗口中，或从电脑中选择。"
                  : filter === "notes"
                    ? "阅读时添加书签、高亮或笔记。"
                    : "从书架选择书籍。"}
            </p>
            {filter === "all" && !query && (
              <div className="library-empty-actions">
                <button
                  className="primary-button library-import"
                  onClick={onImport}
                  disabled={disabled}
                >
                  <Plus size={17} />
                  导入小说
                </button>
              </div>
            )}
          </div>
        )}
      </main>
      {removing && (
        <Dialog
          title="从书架移除"
          onClose={() => {
            if (!removalBusy) setRemoving(undefined);
          }}
        >
          <div className="dialog-body">
            <p>
              移除《{removing.title}》及其本地书签和笔记。原始文件不受影响。
            </p>
            {removalError && (
              <p className="dialog-error" role="alert">
                {removalError}
              </p>
            )}
          </div>
          <footer className="dialog-footer">
            <button
              className="secondary-button"
              disabled={removalBusy}
              onClick={() => setRemoving(undefined)}
            >
              取消
            </button>
            <button
              className="primary-button"
              disabled={removalBusy}
              onClick={async () => {
                setRemovalBusy(true);
                try {
                  await onRemove(removing.id);
                  await removeLibraryBook(removing.id);
                  setBooks((b) => b.filter((item) => item.id !== removing.id));
                  setRemoving(undefined);
                  try {
                    localStorage.removeItem(`bookloom-reading:${removing.id}`);
                  } catch {
                    // The book is already removed; a stale reading record is harmless.
                  }
                } catch (error) {
                  setRemovalError(
                    error instanceof Error
                      ? error.message
                      : "移除失败，请重试。",
                  );
                } finally {
                  setRemovalBusy(false);
                }
              }}
            >
              移除书籍
            </button>
          </footer>
        </Dialog>
      )}
    </div>
  );
}
