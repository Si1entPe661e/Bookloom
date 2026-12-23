import { useEffect, useMemo, useState } from "react";
import {
  Bookmark,
  BookOpen,
  CircleCheck,
  Ellipsis,
  FileUp,
  LibraryBig,
  Menu as MenuIcon,
  PanelLeft,
  Plus,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { appearances, type useAppearance } from "../app/appearance";
import { readPreference, writePreference } from "../app/preferences";
import type { App } from "../app/useApp";
import type { Update } from "../app/useUpdate";
import {
  loadShelf,
  removeLibraryBook,
  type LibraryBook,
} from "../core/library";
import { readReadingState } from "../core/reader";
import BookCover from "../ui/BookCover";
import Dialog from "../ui/Dialog";
import HeaderBar from "../ui/HeaderBar";
import { Menu, MenuDivider, MenuItem, MenuSection } from "../ui/Menu";
import { IconButton, StatusPage } from "../ui/controls";
import { useNarrow } from "../ui/useNarrow";

type Filter = "all" | "reading" | "finished" | "notes";
const filters = [
  { id: "all", title: "全部书籍", icon: LibraryBig },
  { id: "reading", title: "正在阅读", icon: BookOpen },
  { id: "finished", title: "已读完", icon: CircleCheck },
  { id: "notes", title: "书签与笔记", icon: Bookmark },
] as const;
const sorts = [
  ["recent", "最近阅读"],
  ["added", "导入时间"],
  ["title", "书名"],
] as const;
const encodings = [
  ["auto", "自动识别"],
  ["utf-8", "UTF-8"],
  ["gb18030", "GB18030 / GBK"],
  ["utf-16le", "UTF-16 LE"],
  ["utf-16be", "UTF-16 BE"],
] as const;
const empty: Record<Filter, [string, string]> = {
  all: ["书架为空", "把 TXT 或 EPUB 拖进来，或从电脑里选择。"],
  reading: ["没有正在读的书", "打开一本书，它会出现在这里。"],
  finished: ["还没有读完的书", "读到最后一页，它会出现在这里。"],
  notes: ["还没有书签和笔记", "阅读时加书签，或选中文字写笔记。"],
};

export default function Shelf({
  app,
  update,
  look,
  onAbout,
}: {
  app: App;
  update: Update;
  look: ReturnType<typeof useAppearance>;
  onAbout: () => void;
}) {
  const { showError } = app;
  const [books, setBooks] = useState<LibraryBook[]>([]);
  const [pending, setPending] = useState(true);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState(
    () => readPreference("bookloom-shelf-sort") || "recent",
  );
  const [layout, setLayout] = useState(
    () => readPreference("bookloom-shelf-layout") || "grid",
  );
  const narrow = useNarrow(760);
  const [sidebar, setSidebar] = useState(!narrow);
  const [removing, setRemoving] = useState<LibraryBook>();
  useEffect(() => setSidebar(!narrow), [narrow]);
  useEffect(() => {
    let active = true;
    void loadShelf()
      .then((items) => {
        if (active) setBooks(items);
      })
      .catch(() => {
        if (active) showError("书架无法读取，请重新打开应用。");
      })
      .finally(() => {
        if (active) setPending(false);
      });
    return () => {
      active = false;
    };
  }, [app.shelfRevision, showError]);
  const states = useMemo(
    () => new Map(books.map((b) => [b.id, readReadingState(b.id)])),
    [books],
  );
  const belongs = (book: LibraryBook, to: Filter) => {
    const state = states.get(book.id)!;
    return (
      to === "all" ||
      (to === "reading" && !!state.lastRead && !state.finished) ||
      (to === "finished" && state.finished) ||
      (to === "notes" &&
        (state.annotations.length > 0 || state.bookmarks.length > 0))
    );
  };
  const wanted = query.trim().toLowerCase();
  const recent = (b: LibraryBook) => states.get(b.id)!.lastRead || b.addedAt;
  const shown = books
    .filter(
      (b) =>
        belongs(b, filter) &&
        `${b.title} ${b.author}`.toLowerCase().includes(wanted),
    )
    .sort((a, b) =>
      sort === "title"
        ? a.title.localeCompare(b.title, "zh-CN")
        : sort === "added"
          ? b.addedAt.localeCompare(a.addedAt)
          : recent(b).localeCompare(recent(a)),
    );
  const disabled = !!app.busy || !app.loaded;
  const heading = filters.find((f) => f.id === filter)!.title;
  const { state: updating } = update;
  return (
    <div className="window shelf">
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
          <aside className="pane sidebar" aria-label="书架侧栏">
            <HeaderBar
              title="Bookloom"
              end={
                <Menu label="主菜单" icon={<MenuIcon size={18} />}>
                  <MenuItem onSelect={() => app.setModal("account")}>
                    账户与模型
                  </MenuItem>
                  <MenuDivider />
                  <MenuSection>外观</MenuSection>
                  {appearances.map(({ value, label }) => (
                    <MenuItem
                      key={value}
                      checked={look.appearance === value}
                      onSelect={() => look.setAppearance(value)}
                    >
                      {label}
                    </MenuItem>
                  ))}
                  <MenuDivider />
                  {update.available && (
                    <MenuItem
                      onSelect={() => {
                        onAbout();
                        if (updating.status !== "ready") void update.check();
                      }}
                    >
                      检查更新
                    </MenuItem>
                  )}
                  <MenuItem onSelect={onAbout}>关于 Bookloom</MenuItem>
                </Menu>
              }
            />
            <nav className="nav-list" aria-label="书架筛选">
              {filters.map(({ id, title, icon: Icon }) => {
                const count = books.filter((b) => belongs(b, id)).length;
                return (
                  <button
                    key={id}
                    type="button"
                    className="nav-row"
                    aria-pressed={filter === id}
                    onClick={() => {
                      setFilter(id);
                      if (narrow) setSidebar(false);
                    }}
                  >
                    <Icon size={17} />
                    <span>{title}</span>
                    {count > 0 && <small>{count}</small>}
                  </button>
                );
              })}
            </nav>
            <div className="sidebar-foot">
              {updating.status === "ready" ? (
                <button
                  type="button"
                  className="update-button"
                  onClick={() => void update.install()}
                >
                  <Sparkles size={16} />
                  <span>更新到 {updating.version}</span>
                </button>
              ) : updating.status === "manual" ? (
                <button
                  type="button"
                  className="update-button"
                  onClick={() => void update.download()}
                >
                  <Sparkles size={16} />
                  <span>下载 {updating.version}</span>
                </button>
              ) : null}
            </div>
          </aside>
        </>
      )}
      <div className="pane content">
        <HeaderBar
          start={
            (narrow || !sidebar) && (
              <IconButton
                label="展开侧栏"
                aria-expanded={sidebar}
                onClick={() => setSidebar(!sidebar)}
              >
                <PanelLeft size={18} />
              </IconButton>
            )
          }
          title={
            <div className="search-entry shelf-search">
              <Search size={15} />
              <input
                aria-label="搜索书架"
                placeholder="搜索书名或作者"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                spellCheck={false}
              />
              {query && (
                <IconButton
                  label="清除书架搜索"
                  className="small"
                  onClick={() => setQuery("")}
                >
                  <X size={13} />
                </IconButton>
              )}
            </div>
          }
          end={
            <>
              <Menu label="视图选项" icon={<Ellipsis size={18} />}>
                {(
                  [
                    ["grid", "封面"],
                    ["list", "列表"],
                  ] as const
                ).map(([value, label]) => (
                  <MenuItem
                    key={value}
                    checked={layout === value}
                    onSelect={() => {
                      setLayout(value);
                      writePreference("bookloom-shelf-layout", value);
                    }}
                  >
                    {label}
                  </MenuItem>
                ))}
                <MenuDivider />
                <MenuSection>排序</MenuSection>
                {sorts.map(([value, label]) => (
                  <MenuItem
                    key={value}
                    checked={sort === value}
                    onSelect={() => {
                      setSort(value);
                      writePreference("bookloom-shelf-sort", value);
                    }}
                  >
                    {label}
                  </MenuItem>
                ))}
              </Menu>
              <Menu
                label="添加书籍"
                icon={<Plus size={19} />}
                disabled={disabled}
              >
                <MenuItem onSelect={() => void app.chooseFile("novel")}>
                  导入 TXT / EPUB…
                </MenuItem>
                <MenuItem onSelect={() => void app.chooseFile("project")}>
                  打开 Bookloom 项目…
                </MenuItem>
                {app.testBooks.length > 0 && (
                  <>
                    <MenuDivider />
                    <MenuSection>测试书籍</MenuSection>
                    {app.testBooks.map((name) => (
                      <MenuItem
                        key={name}
                        onSelect={() => void app.openTestBook(name)}
                      >
                        {name}
                      </MenuItem>
                    ))}
                  </>
                )}
                <MenuDivider />
                <MenuSection>TXT 编码</MenuSection>
                {encodings.map(([value, label]) => (
                  <MenuItem
                    key={value}
                    checked={app.encoding === value}
                    onSelect={() => app.setEncoding(value)}
                  >
                    {label}
                  </MenuItem>
                ))}
              </Menu>
            </>
          }
        />
        <main className="shelf-main" aria-label="书架">
          {pending ? (
            <p className="page-message">正在打开书架…</p>
          ) : shown.length ? (
            <>
              <h1>{wanted ? `“${query.trim()}”` : heading}</h1>
              <div className={`shelf-books shelf-${layout}`}>
                {shown.map((book) => {
                  const state = states.get(book.id)!;
                  const percent = Math.round(state.progress * 100);
                  return (
                    <div className="shelf-book" key={book.id}>
                      <button
                        type="button"
                        className="shelf-open"
                        onClick={() => void app.openBook(book.id)}
                        disabled={!!app.busy}
                        aria-label={`阅读《${book.title}》`}
                      >
                        <BookCover
                          title={book.title}
                          author={book.author}
                          cover={book.cover}
                        />
                        <span className="shelf-facts">
                          <strong title={book.title}>{book.title}</strong>
                          <small>{book.author || "作者未知"}</small>
                          {state.lastRead && !state.finished ? (
                            <span
                              className="shelf-progress"
                              role="img"
                              aria-label={`已读 ${percent}%`}
                              title={`已读 ${percent}%`}
                            >
                              <i
                                style={{ width: `${Math.max(2, percent)}%` }}
                              />
                            </span>
                          ) : (
                            <small>
                              {state.finished
                                ? "已读完"
                                : `${book.chapters} 章`}
                            </small>
                          )}
                        </span>
                      </button>
                      <Menu
                        label={`《${book.title}》的操作`}
                        icon={<Ellipsis size={16} />}
                        className="icon-button small shelf-more"
                      >
                        <MenuItem onSelect={() => void app.openBook(book.id)}>
                          阅读
                        </MenuItem>
                        <MenuItem
                          onSelect={() => void app.openBook(book.id, "design")}
                        >
                          排版
                        </MenuItem>
                        <MenuDivider />
                        <MenuItem onSelect={() => setRemoving(book)}>
                          从书架移除…
                        </MenuItem>
                      </Menu>
                    </div>
                  );
                })}
              </div>
            </>
          ) : (
            <StatusPage
              icon={<LibraryBig size={96} strokeWidth={1.1} />}
              title={wanted ? "没有找到这本书" : empty[filter][0]}
            >
              <p>{wanted ? "试试其他书名或作者。" : empty[filter][1]}</p>
              {filter === "all" && !wanted && (
                <button
                  type="button"
                  className="primary-button pill"
                  onClick={() => void app.chooseFile("novel")}
                  disabled={disabled}
                >
                  <FileUp size={17} />
                  导入小说
                </button>
              )}
            </StatusPage>
          )}
        </main>
      </div>
      {removing && (
        <RemoveDialog
          book={removing}
          onClose={() => setRemoving(undefined)}
          onRemove={async () => {
            await app.releaseBook(removing.id);
            await removeLibraryBook(removing.id);
            setBooks((all) => all.filter((b) => b.id !== removing.id));
            writePreference(`bookloom-reading:${removing.id}`, null);
          }}
        />
      )}
    </div>
  );
}

function RemoveDialog({
  book,
  onRemove,
  onClose,
}: {
  book: LibraryBook;
  onRemove: () => Promise<void>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <Dialog
      title="从书架移除"
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <div className="dialog-body">
        <p>
          《{book.title}
          》和它的排版、插图、书签、笔记都会删除，无法撤销。原来的小说文件还在。
        </p>
        {error && (
          <p className="dialog-error" role="alert">
            {error}
          </p>
        )}
      </div>
      <footer className="dialog-actions">
        <button
          type="button"
          className="secondary-button"
          disabled={busy}
          onClick={onClose}
        >
          取消
        </button>
        <button
          type="button"
          className="secondary-button destructive-button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await onRemove();
              onClose();
            } catch (error) {
              setError(
                error instanceof Error ? error.message : "移除失败，请重试。",
              );
              setBusy(false);
            }
          }}
        >
          移除
        </button>
      </footer>
    </Dialog>
  );
}
