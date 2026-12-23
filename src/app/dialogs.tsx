import { useMemo, useState } from "react";
import { LoaderCircle } from "lucide-react";
import { dateLabel } from "../book/BookInfoDialog";
import { applyCleaning, cleaningChanges, splitChapter } from "../core/edit";
import { checkExport } from "../core/export";
import type { Project } from "../core/model";
import { currentPreset } from "../core/presets";
import { templateFor } from "../core/templates";
import Dialog from "../ui/Dialog";
import { Row, Section, ToggleGroup } from "../ui/controls";
import type { App } from "./useApp";

type Props = { app: App; project: Project };
// A failed action keeps its dialog open and says why inside it.
const Problem = ({ app }: { app: App }) =>
  app.feedback?.error ? (
    <p className="dialog-error" role="alert">
      {app.feedback.message}
    </p>
  ) : null;

export function ExportDialog({ app, project }: Props) {
  const [range, setRange] = useState<"all" | "range">("all");
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState(project.chapters.length - 1);
  const [accepted, setAccepted] = useState(false);
  const busy = !!app.busy;
  const chapterIds = useMemo(
    () =>
      range === "range"
        ? project.chapters.slice(start, end + 1).map((c) => c.id)
        : undefined,
    [project.chapters, range, start, end],
  );
  const issues = useMemo(
    () => checkExport(project, { chapterIds }),
    [project, chapterIds],
  );
  const errors = issues.filter((issue) => issue.level === "error");
  const warnings = issues.filter((issue) => issue.level === "warning");
  const change = (action: () => void) => {
    action();
    setAccepted(false);
  };
  const style = project.layout.active
    ? "智能排版"
    : currentPreset(project)?.name || project.stylePack?.name || "自定样式";
  return (
    <Dialog
      title="导出 EPUB"
      onClose={() => {
        if (!busy) app.setModal(null);
      }}
    >
      <div className="dialog-body">
        <Problem app={app} />
        <fieldset disabled={busy}>
          <Row label="书名">
            <span className="dim">{project.title || "未命名书籍"}</span>
          </Row>
          <Row label="排版">
            <span className="dim">{style}</span>
          </Row>
          <Row label="范围">
            <ToggleGroup
              label="导出范围"
              value={range}
              options={[
                { value: "all", label: `全书 ${project.chapters.length} 章` },
                { value: "range", label: "指定章节" },
              ]}
              onChange={(value) => change(() => setRange(value))}
            />
          </Row>
          {range === "range" && (
            <div className="export-range">
              <select
                aria-label="起始章节"
                value={start}
                onChange={(event) =>
                  change(() => {
                    const next = Number(event.target.value);
                    setStart(next);
                    if (end < next) setEnd(next);
                  })
                }
              >
                {project.chapters.map((item, index) => (
                  <option key={item.id} value={index}>
                    {item.title}
                  </option>
                ))}
              </select>
              <span>至</span>
              <select
                aria-label="结束章节"
                value={end}
                onChange={(event) =>
                  change(() => setEnd(Number(event.target.value)))
                }
              >
                {project.chapters.slice(start).map((item, index) => (
                  <option key={item.id} value={start + index}>
                    {item.title}
                  </option>
                ))}
              </select>
            </div>
          )}
        </fieldset>
        {issues.length > 0 && (
          <div className="export-issues">
            {errors.map((issue, index) => (
              <p className="dialog-error" key={index}>
                {issue.message}
              </p>
            ))}
            {warnings.map((issue, index) => (
              <p key={index}>{issue.message}</p>
            ))}
            {warnings.length > 0 && (
              <label className="check-label">
                <input
                  type="checkbox"
                  checked={accepted}
                  disabled={busy}
                  onChange={(event) => setAccepted(event.target.checked)}
                />
                仍然导出
              </label>
            )}
          </div>
        )}
      </div>
      <footer className="dialog-actions">
        <button
          type="button"
          className="secondary-button"
          disabled={busy}
          onClick={() => app.setModal(null)}
        >
          取消
        </button>
        <button
          type="button"
          className="primary-button"
          disabled={busy || !!errors.length || (!!warnings.length && !accepted)}
          onClick={() => void app.exportBook(chapterIds)}
        >
          {busy && <LoaderCircle size={16} className="spinner" />}
          {busy ? "正在导出…" : "导出 EPUB"}
        </button>
      </footer>
    </Dialog>
  );
}

export function SplitDialog({ app, project }: Props) {
  const [title, setTitle] = useState("新章节");
  return (
    <Dialog title="从此分章" onClose={() => app.setModal(null)}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          try {
            const next = splitChapter(
              app.workspaceRef.current!.project,
              app.chapterId,
              app.splitBlockId,
              title,
            );
            app.applyProject(() => next);
            const index = next.chapters.findIndex(
              (item) => item.id === app.chapterId,
            );
            app.setChapterId(next.chapters[index + 1].id);
            app.setModal(null);
          } catch (error) {
            app.showError((error as Error).message);
          }
        }}
      >
        <div className="dialog-body">
          <Problem app={app} />
          <p>
            这一段和后面的正文会移到新章节，仍在《{project.title}》的原位置。
          </p>
          <label className="field-label">
            新章节标题
            <input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              autoFocus
              maxLength={500}
              required
            />
          </label>
        </div>
        <footer className="dialog-actions">
          <button
            type="button"
            className="secondary-button"
            onClick={() => app.setModal(null)}
          >
            取消
          </button>
          <button className="primary-button" type="submit">
            拆分章节
          </button>
        </footer>
      </form>
    </Dialog>
  );
}

export function CleanDialog({ app, project }: Props) {
  const changes = useMemo(() => cleaningChanges(project), [project]);
  return (
    <Dialog title="清理空格" wide onClose={() => app.setModal(null)}>
      <div className="dialog-body">
        <Problem app={app} />
        <p>
          {changes.length
            ? `共 ${changes.length} 段有首尾空格或重复空格。`
            : "没有需要清理的空格。"}
        </p>
        {changes.slice(0, 60).map((change) => (
          <div className="clean-change" key={change.blockId}>
            <small>{change.chapterTitle}</small>
            <del>{change.before.replace(/ /g, "·").replace(/　/g, "□")}</del>
            <ins>{change.after}</ins>
          </div>
        ))}
        {changes.length > 60 && (
          <p className="muted">
            还有 {changes.length - 60} 段，按同样方式清理。
          </p>
        )}
      </div>
      <footer className="dialog-actions">
        <button
          type="button"
          className="secondary-button"
          onClick={() => app.setModal(null)}
        >
          取消
        </button>
        <button
          type="button"
          className="primary-button"
          disabled={!changes.length || !!app.busy}
          onClick={() => {
            app.applyProject(applyCleaning);
            app.setModal(null);
            app.notify("空格已清理，可以撤销");
          }}
        >
          清理 {changes.length} 段
        </button>
      </footer>
    </Dialog>
  );
}

export function HistoryDialog({ app, project }: Props) {
  return (
    <Dialog title="编辑历史" onClose={() => app.setModal(null)}>
      <div className="dialog-body">
        <Section title="导出">
          {!project.exports.length && <p className="muted">还没有导出过</p>}
          {project.exports
            .slice()
            .reverse()
            .map((item) => (
              <div className="row" key={item.id}>
                <span>
                  {item.fileName}
                  <small>
                    {item.chapterIds.length} 章 ·{" "}
                    {item.stylePack?.name || templateFor(item.templateId).name}
                  </small>
                </span>
                <small>{dateLabel(item.at)}</small>
              </div>
            ))}
        </Section>
        <Section title="编辑">
          {!project.revisions.length && <p className="muted">还没有修改过</p>}
          {project.revisions
            .slice(-80)
            .reverse()
            .map((item) => (
              <div className="row" key={item.id}>
                <span>{item.label}</span>
                <small>{dateLabel(item.at)}</small>
              </div>
            ))}
        </Section>
      </div>
    </Dialog>
  );
}
