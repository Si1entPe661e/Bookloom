import { Download, Upload } from "lucide-react";
import type { App } from "../app/useApp";
import { bookWords, type Project, type Workspace } from "../core/model";
import { saveFile } from "../platform/files";
import BookCover from "../ui/BookCover";
import Dialog from "../ui/Dialog";
import { IconButton, Row, Section, SwitchRow } from "../ui/controls";
import { wordsLabel } from "./ChapterList";
import type { Book } from "./useBook";

export const dateLabel = (date: string) =>
  new Date(date).toLocaleString("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
const size = (bytes: number) =>
  bytes >= 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(1)} MB`
    : `${(bytes / 1024).toFixed(1)} KB`;

export default function BookInfoDialog({
  app,
  workspace,
  book,
}: {
  app: App;
  workspace: Workspace;
  book: Pick<Book, "meta" | "cover" | "state" | "setState">;
}) {
  const p = workspace.project;
  const busy = !!app.busy;
  const languages: Record<string, string> = {
    "zh-CN": "简体中文",
    "zh-TW": "繁体中文",
    en: "English",
  };
  const change = (label: string, key: "title" | "author", value: string) => {
    if (value !== p[key])
      app.commit(label, (draft) => {
        draft[key] = value;
      });
  };
  const exportSource = (name: string, format: string, bytes?: Uint8Array) =>
    void app.run("正在导出原始文件…", async () => {
      if (!bytes) throw new Error("这一版的原始文件缺失，请重新打开项目。");
      await saveFile(name, bytes, format as "txt");
    });
  return (
    <Dialog title="书籍信息" onClose={() => app.setModal(null)}>
      <div className="dialog-body book-info">
        <div className="book-info-head">
          <BookCover
            title={book.meta.title}
            author={book.meta.author}
            cover={book.cover}
          />
          <fieldset disabled={busy}>
            <label className="field-label">
              书名
              <input
                key={`title:${p.title}`}
                aria-label="书名"
                defaultValue={p.title}
                maxLength={500}
                onBlur={(e) => change("修改书名", "title", e.target.value)}
              />
            </label>
            <label className="field-label">
              作者
              <input
                key={`author:${p.author}`}
                aria-label="作者"
                defaultValue={p.author}
                placeholder="待填写"
                maxLength={500}
                onBlur={(e) => change("修改作者", "author", e.target.value)}
              />
            </label>
          </fieldset>
        </div>
        <Section>
          <Row label="语言">
            <select
              aria-label="语言"
              disabled={busy}
              value={p.language}
              onChange={(event) =>
                app.commit("修改书籍语言", (draft) => {
                  draft.language = event.target.value as Project["language"];
                })
              }
            >
              {!languages[p.language] && (
                <option value={p.language}>
                  {p.language === "und" ? "未确定" : p.language}
                </option>
              )}
              {Object.entries(languages).map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </Row>
          <Row label="篇幅">
            <span className="dim">
              {p.chapters.length} 章 · {wordsLabel(bookWords(p))}
            </span>
          </Row>
          <Row label="已读">
            <span className="dim">
              {Math.round(book.state.progress * 100)}%
            </span>
          </Row>
          <SwitchRow
            label="标记为读完"
            checked={book.state.finished}
            onChange={(finished) => book.setState((s) => ({ ...s, finished }))}
          />
        </Section>
        <Section title="原文">
          <Row label={p.source.name}>
            <span className="dim">
              {size(p.source.byteLength)} · {p.source.encoding}
            </span>
            <IconButton
              label="导出原始文件"
              disabled={busy}
              onClick={() =>
                exportSource(
                  p.source.name,
                  p.source.format,
                  workspace.sourceBytes,
                )
              }
            >
              <Download size={16} />
            </IconButton>
          </Row>
          {p.importWarnings.map((warning) => (
            <p className="import-warning" key={warning}>
              {warning}
            </p>
          ))}
          <button
            type="button"
            className="secondary-button"
            disabled={busy || app.running}
            onClick={() => {
              app.setModal(null);
              void app.chooseSourceUpdate();
            }}
          >
            <Upload size={15} />
            更新或追加章节
          </button>
          {p.sourceHistory
            .slice()
            .reverse()
            .map((record) => (
              <div className="row source-version" key={record.id}>
                <span>
                  {record.source.name}
                  <small>
                    {dateLabel(record.at)} · 新增 {record.summary.added} · 修改{" "}
                    {record.summary.changed} · 删除 {record.summary.removed}
                  </small>
                </span>
                <IconButton
                  label={`导出来源版本 ${record.source.name}`}
                  hint="导出这一版原文"
                  disabled={busy}
                  onClick={() =>
                    exportSource(
                      record.source.name,
                      record.source.format,
                      record.source.sha256 === p.source.sha256
                        ? workspace.sourceBytes
                        : workspace.sourceFiles?.[record.source.sha256],
                    )
                  }
                >
                  <Download size={16} />
                </IconButton>
              </div>
            ))}
        </Section>
      </div>
    </Dialog>
  );
}
