import { useMemo, useState } from "react";
import Dialog from "../ui/Dialog";
import type { Project } from "../core/model";
import {
  MAX_STRUCTURE_CANDIDATES,
  pendingCandidates,
  structureRoleLabels,
  structureSuggestions,
  type StructureDecision,
} from "../core/structure-review";

const key = (d: { target: string; id: string }) => `${d.target}:${d.id}`;

export default function StructureDialog({
  project,
  connected,
  running,
  message,
  onCheck,
  onCancel,
  onRetry,
  onConnect,
  onApply,
  onClose,
}: {
  project: Project;
  connected: boolean;
  running: boolean;
  message: string;
  onCheck: () => void;
  onCancel: () => void;
  onRetry: () => void;
  onConnect: () => void;
  onApply: (decisions: StructureDecision[]) => void;
  onClose: () => void;
}) {
  const suggestions = useMemo(() => structureSuggestions(project), [project]);
  const pending = useMemo(() => pendingCandidates(project).length, [project]);
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const records = project.creation.records.filter(
    (r) => r.role === "structure",
  );
  const reviewed = records.some((r) => r.status === "completed");
  const unknown = records.some((r) => r.status === "unknown");
  const selected = suggestions.filter((s) => !skipped.has(key(s)));
  const summary = running
    ? message
    : pending
      ? `有 ${pending} 处可能的标题待检查${pending > MAX_STRUCTURE_CANDIDATES ? `，每次检查 ${MAX_STRUCTURE_CANDIDATES} 处` : ""}。`
      : suggestions.length
        ? `检查完成，有 ${suggestions.length} 处建议调整。`
        : reviewed
          ? "检查完成，章节结构无需调整。"
          : "没有需要检查的行。";
  return (
    <Dialog title="检查章节结构" wide onClose={onClose}>
      <div className="dialog-body structure-dialog-body">
        <p role="status">{summary}</p>
        {!running && message && <p className="import-warning">{message}</p>}
        {unknown && !running && (
          <div className="structure-unknown">
            <p>上次检查中断，可能已计入订阅用量。</p>
            <button className="quiet-button" onClick={onRetry}>
              已确认，可以重试
            </button>
          </div>
        )}
        {suggestions.length > 0 && (
          <ul className="structure-suggestions" aria-label="结构建议">
            {suggestions.map((s) => (
              <li key={key(s)}>
                <label className="checkbox-label">
                  <input
                    type="checkbox"
                    checked={!skipped.has(key(s))}
                    disabled={running}
                    onChange={(event) =>
                      setSkipped((previous) => {
                        const next = new Set(previous);
                        if (event.target.checked) next.delete(key(s));
                        else next.add(key(s));
                        return next;
                      })
                    }
                  />
                  <span>
                    <strong>{s.text}</strong>
                    <span className="structure-change">
                      {structureRoleLabels[s.current]} →{" "}
                      {structureRoleLabels[s.role]}
                    </span>
                    <small>
                      {s.chapterTitle}
                      {s.reason && ` · ${s.reason}`}
                    </small>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </div>
      <footer className="dialog-actions">
        {running ? (
          <button className="quiet-button" onClick={onCancel}>
            取消检查
          </button>
        ) : pending > 0 && !connected ? (
          <button className="primary-button" onClick={onConnect}>
            连接 ChatGPT
          </button>
        ) : (
          pending > 0 && (
            <button
              className={
                suggestions.length ? "secondary-button" : "primary-button"
              }
              disabled={unknown}
              onClick={onCheck}
            >
              {reviewed ? "继续检查" : "开始检查"}
            </button>
          )
        )}
        {suggestions.length > 0 ? (
          <button
            className="primary-button"
            disabled={running || !selected.length}
            onClick={() => onApply(selected)}
          >
            应用 {selected.length} 处调整
          </button>
        ) : (
          !running && (
            <button className="quiet-button" onClick={onClose}>
              关闭
            </button>
          )
        )}
      </footer>
    </Dialog>
  );
}
