import { Ellipsis, Plus, Search, Settings, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { importFile, library, openBook, removeBook } from "../../app/library";
import { notifyError } from "../../app/notify";
import { useStore } from "../../app/store";
import { ui } from "../../app/ui";
import type { ShelfItem } from "../../book/storage";
import { isTauri, pickDesktopFile } from "../../platform/files";
import { listTestBooks, readTestBook } from "../../platform/test-books";
import { readReadingState } from "../../reading/state";
import { Button, IconButton, keys, Spinner } from "../../ui/controls";
import Cover from "../../ui/Cover";
import { Confirm, Menu, MenuItem, MenuLine } from "../../ui/layers";
import "./shelf.css";

const accepted = ["txt", "epub", "bookloom"];
const progressLabel = (progress: number) =>
  progress <= 0
    ? "未读"
    : progress >= 0.995
      ? "已读完"
      : `${Math.max(1, Math.round(progress * 100))}%`;

export default function Shelf() {
  const items = useStore(library, (state) => state.shelf);
  const opening = useStore(library, (state) => state.opening);
  const importing = useStore(library, (state) => state.importing);
  const [query, setQuery] = useState<string | null>(null);
  const [removing, setRemoving] = useState<ShelfItem | null>(null);
  const [dropping, setDropping] = useState(false);
  const [testBooks, setTestBooks] = useState<string[]>([]);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => void listTestBooks().then(setTestBooks), []);

  const books = useMemo(
    () =>
      (items || [])
        .map((item) => {
          const reading = readReadingState(item.id);
          return {
            item,
            progress: reading.progress,
            at: reading.lastRead || item.addedAt,
          };
        })
        .sort((a, b) => b.at.localeCompare(a.at)),
    [items],
  );
  const words = query?.trim().toLowerCase();
  const shown = words
    ? books.filter(({ item }) =>
        `${item.title} ${item.author}`.toLowerCase().includes(words),
      )
    : books;

  async function choose() {
    if (!isTauri()) return input.current?.click();
    try {
      const file = await pickDesktopFile(accepted);
      if (file) await importFile(file.name, file.bytes);
    } catch (error) {
      notifyError(error, "这个文件无法读取。");
    }
  }
  async function take(file: File | undefined) {
    if (file)
      await importFile(file.name, new Uint8Array(await file.arrayBuffer()));
  }
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
      if (event.key === "o") void choose();
      else if (event.key === "f") setQuery((now) => now ?? "");
      else return;
      event.preventDefault();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  return (
    <div
      className="shelf"
      onDragOver={(event) => {
        event.preventDefault();
        setDropping(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node))
          setDropping(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDropping(false);
        void take(event.dataTransfer.files[0]);
      }}
    >
      <header className="bar" data-tauri-drag-region>
        <span className="bar-side" />
        <span className="bar-side end">
          {query === null ? (
            books.length > 8 && (
              <IconButton
                label="查找书籍"
                shortcut={keys("F")}
                onClick={() => setQuery("")}
              >
                <Search size={17} />
              </IconButton>
            )
          ) : (
            <label className="search">
              <Search size={15} />
              <input
                autoFocus
                placeholder="书名或作者"
                aria-label="查找书籍"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => event.key === "Escape" && setQuery(null)}
              />
              <IconButton label="关闭" small onClick={() => setQuery(null)}>
                <X size={14} />
              </IconButton>
            </label>
          )}
          {testBooks.length > 0 && (
            <Menu
              trigger={
                <IconButton label="测试书籍">
                  <Ellipsis size={18} />
                </IconButton>
              }
            >
              {testBooks.map((name) => (
                <MenuItem
                  key={name}
                  onSelect={() =>
                    void readTestBook(name).then((bytes) =>
                      importFile(name, bytes),
                    )
                  }
                >
                  {name}
                </MenuItem>
              ))}
            </Menu>
          )}
          <IconButton
            label="设置"
            onClick={() => ui.set({ dialog: "settings" })}
          >
            <Settings size={17} />
          </IconButton>
          <IconButton
            label="导入小说"
            shortcut={keys("O")}
            onClick={() => void choose()}
          >
            <Plus size={20} />
          </IconButton>
        </span>
      </header>
      <main className="scroll shelf-body">
        {items && !items.length ? (
          <div className="empty">
            <Button tone="primary" onClick={() => void choose()}>
              导入小说
            </Button>
            <p className="dim">TXT 或 EPUB，也可以直接拖进来</p>
          </div>
        ) : (
          <>
            <h1>书架</h1>
            <ul className="books">
              {shown.map(({ item, progress }) => (
                <li
                  key={item.id}
                  data-opening={opening === item.id || undefined}
                >
                  <button
                    type="button"
                    className="book-open"
                    aria-label={`打开《${item.title}》`}
                    onClick={() => void openBook(item.id)}
                  >
                    <Cover
                      title={item.title}
                      author={item.author}
                      cover={item.cover}
                    />
                    <span className="book-title">{item.title}</span>
                  </button>
                  <span className="book-foot">
                    <span>{progressLabel(progress)}</span>
                    <Menu
                      trigger={
                        <IconButton label="更多操作" small>
                          <Ellipsis size={16} />
                        </IconButton>
                      }
                    >
                      <MenuItem onSelect={() => void openBook(item.id)}>
                        阅读
                      </MenuItem>
                      <MenuItem
                        onSelect={() => void openBook(item.id, "design")}
                      >
                        排版
                      </MenuItem>
                      <MenuLine />
                      <MenuItem
                        danger
                        icon={<Trash2 size={15} />}
                        onSelect={() => setRemoving(item)}
                      >
                        删除…
                      </MenuItem>
                    </Menu>
                  </span>
                </li>
              ))}
            </ul>
            {words && !shown.length && <p className="dim">没有找到。</p>}
          </>
        )}
      </main>
      {importing && (
        <div className="importing" role="status">
          <Spinner />
          <span className="clip">正在导入 {importing.name}</span>
        </div>
      )}
      <div className="drop" data-on={dropping || undefined} />
      <input
        ref={input}
        type="file"
        hidden
        accept={accepted.map((extension) => `.${extension}`).join(",")}
        onChange={(event) => {
          void take(event.target.files?.[0]);
          event.target.value = "";
        }}
      />
      <Confirm
        open={!!removing}
        title={`删除《${removing?.title || ""}》？`}
        action="删除"
        onConfirm={() => removing && void removeBook(removing.id)}
        onClose={() => setRemoving(null)}
      >
        <p>书、排版、插图和笔记都会删除，无法恢复。</p>
      </Confirm>
    </div>
  );
}
