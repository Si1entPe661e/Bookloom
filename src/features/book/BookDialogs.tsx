import { useEffect, useRef, useState } from "react";
import { changeBook, changeProject, library } from "../../app/library";
import { notify, notifyError } from "../../app/notify";
import { useStore } from "../../app/store";
import { ui } from "../../app/ui";
import { importBook } from "../../book/import";
import { bookWords, type Book } from "../../book/model";
import {
  applySource,
  compareSource,
  type SourceChanges,
} from "../../book/update";
import { isTauri, pickDesktopFile } from "../../platform/files";
import { Button, SwitchRow } from "../../ui/controls";
import Cover from "../../ui/Cover";
import { Dialog } from "../../ui/layers";

const close = () => ui.set({ dialog: null });

export function InfoDialog() {
  const open = useStore(ui, (state) => state.dialog === "info");
  const book = useStore(library, (state) => state.book);
  const [title, setTitle] = useState("");
  const [author, setAuthor] = useState("");
  useEffect(() => {
    if (!open || !book) return;
    setTitle(book.project.title);
    setAuthor(book.project.author);
  }, [open]);
  if (!book) return null;
  const { project, pictures } = book;
  const cover = project.assets.find((asset) => asset.id === project.coverId);
  const save = () => {
    if (!title.trim()) return;
    changeProject((p) =>
      p.title === title.trim() && p.author === author.trim()
        ? p
        : {
            ...p,
            title: title.trim(),
            author: author.trim(),
            updatedAt: new Date().toISOString(),
          },
    );
    close();
  };
  return (
    <Dialog
      open={open}
      title="书籍信息"
      width={480}
      onClose={close}
      actions={
        <>
          <Button onClick={close}>取消</Button>
          <Button tone="primary" disabled={!title.trim()} onClick={save}>
            完成
          </Button>
        </>
      }
    >
      <div className="info">
        <Cover
          title={title}
          author={author}
          cover={
            cover && pictures[cover.id]
              ? { mime: cover.mime, bytes: pictures[cover.id] }
              : undefined
          }
        />
        <div>
          <label>
            书名
            <input
              className="field"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>
          <label>
            作者
            <input
              className="field"
              value={author}
              onChange={(event) => setAuthor(event.target.value)}
            />
          </label>
          <p className="dim">
            {project.chapters.length} 章，{words(bookWords(project))}
            <br />
            <span className="selectable">{project.source.name}</span>
          </p>
        </div>
      </div>
    </Dialog>
  );
}
const words = (count: number) =>
  count >= 10_000 ? `${Math.round(count / 1000) / 10} 万字` : `${count} 字`;

export function UpdateDialog() {
  const open = useStore(ui, (state) => state.dialog === "update");
  const [found, setFound] = useState<{
    incoming: Book;
    changes: SourceChanges;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [remove, setRemove] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open) {
      setFound(null);
      setRemove(false);
    }
  }, [open]);
  async function compare(name: string, bytes: Uint8Array) {
    setBusy(true);
    try {
      const { book } = library.get();
      const { book: incoming } = await importBook(name, bytes);
      setFound({
        incoming,
        changes: compareSource(book!.project, incoming.project),
      });
    } catch (error) {
      notifyError(error, "这个文件无法读取。");
    } finally {
      setBusy(false);
    }
  }
  async function choose() {
    if (!isTauri()) return input.current?.click();
    const file = await pickDesktopFile(["txt", "epub"]).catch(() => null);
    if (file) await compare(file.name, file.bytes);
  }
  const changes = found?.changes;
  const nothing =
    changes &&
    !changes.added &&
    !changes.changed &&
    !(remove && changes.missing);
  return (
    <Dialog
      open={open}
      title="更新正文"
      width={420}
      onClose={close}
      actions={
        found && !nothing ? (
          <>
            <Button onClick={close}>取消</Button>
            <Button
              tone="primary"
              onClick={() => {
                try {
                  changeBook((book) =>
                    applySource(book, found.incoming, {
                      ...found.changes,
                      removeMissing: remove,
                    }),
                  );
                  notify("正文已更新。");
                  close();
                } catch (error) {
                  notifyError(error, "没有更新成功，请重新选择文件。");
                }
              }}
            >
              更新
            </Button>
          </>
        ) : (
          <Button tone="primary" disabled={busy} onClick={() => void choose()}>
            {busy ? "正在比较" : "选择新文件"}
          </Button>
        )
      }
    >
      {changes ? (
        nothing && !changes.missing ? (
          <p>和现在的正文一样。</p>
        ) : (
          <>
            <p>
              {[
                changes.added && `新增 ${changes.added} 章`,
                changes.changed && `改动 ${changes.changed} 章`,
                changes.missing && `新文件里少了 ${changes.missing} 章`,
              ]
                .filter(Boolean)
                .join("，")}
              。
            </p>
            {changes.missing > 0 && (
              <SwitchRow
                label="删掉新文件里没有的章节"
                checked={remove}
                onChange={setRemove}
              />
            )}
          </>
        )
      ) : (
        <p>选择这本书的新版本。排版、插图和改过的文字都会保留。</p>
      )}
      <input
        ref={input}
        type="file"
        hidden
        accept=".txt,.epub"
        onChange={async (event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file)
            await compare(file.name, new Uint8Array(await file.arrayBuffer()));
        }}
      />
    </Dialog>
  );
}
