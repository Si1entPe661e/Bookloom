import { useEffect, useState } from "react";
import { LoaderCircle } from "lucide-react";
import type { Project } from "../core/model";
import { layoutPlanSchema, type LayoutChoices } from "../core/layout-schema";
import { activeLayout, moodLabels } from "../core/layout";

const parts: [keyof LayoutChoices, string][] = [
  ["titlePage", "扉页"],
  ["intro", "内容简介"],
  ["volumePages", "卷首页"],
  ["twoLineHeadings", "章节标题分两行"],
  ["endMark", "书末加「完」"],
];

export function LayoutControls({
  project,
  connected,
  running,
  unknown,
  progress,
  onLayout,
  onUse,
  onAccount,
  onPause,
  onRetry,
}: {
  project: Project;
  connected: boolean;
  running: boolean;
  unknown: boolean;
  progress: string;
  onLayout: (choices: LayoutChoices, revise: boolean) => void;
  onUse: (recordId: string | null) => void;
  onAccount: () => void;
  onPause: () => void;
  onRetry: () => void;
}) {
  const [choices, setChoices] = useState(project.layout.choices);
  // Choices follow the open book; edits stay local until a request.
  useEffect(() => setChoices(project.layout.choices), [project.id]);
  const layout = activeLayout(project);
  const versions = project.creation.records.filter(
    (r) =>
      r.role === "layout" &&
      r.status === "completed" &&
      layoutPlanSchema.safeParse(r.result).success,
  );
  return (
    <>
      {layout && (
        <div className="layout-current">
          <p>{layout.plan.summary}</p>
          {layout.notes.map((note) => (
            <small key={note}>{note}</small>
          ))}
        </div>
      )}
      <label>
        风格
        <select
          disabled={running}
          value={choices.mood}
          onChange={(e) =>
            setChoices({
              ...choices,
              mood: e.target.value as LayoutChoices["mood"],
            })
          }
        >
          {Object.entries(moodLabels).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <fieldset className="layout-parts" disabled={running}>
        <legend>版式</legend>
        {parts.map(([key, label]) => (
          <label key={key}>
            {label}
            <input
              className="settings-switch"
              type="checkbox"
              role="switch"
              checked={choices[key] as boolean}
              onChange={(e) =>
                setChoices({ ...choices, [key]: e.target.checked })
              }
            />
          </label>
        ))}
      </fieldset>
      <label>
        其他要求
        <textarea
          disabled={running}
          rows={3}
          maxLength={1000}
          placeholder="例如：卷首页用深色底，章名用深红色"
          value={choices.description}
          onChange={(e) =>
            setChoices({ ...choices, description: e.target.value })
          }
        />
      </label>
      {connected ? (
        <button
          className="primary-button creation-primary"
          disabled={running || unknown}
          onClick={() => onLayout(choices, !!layout)}
        >
          {running ? <LoaderCircle size={16} className="spinner" /> : null}
          {running ? "排版中" : layout ? "修改排版" : "开始排版"}
        </button>
      ) : (
        <button className="primary-button creation-primary" onClick={onAccount}>
          连接 ChatGPT
        </button>
      )}
      {running && (
        <button className="quiet-button creation-pause" onClick={onPause}>
          取消
        </button>
      )}
      {progress && (
        <p className="creation-progress" role="status">
          {progress}
        </p>
      )}
      {unknown && (
        <div className="creation-unknown">
          <p>上次请求中断，可能已计入订阅用量。</p>
          <button className="quiet-button" disabled={running} onClick={onRetry}>
            已确认，可以重试
          </button>
        </div>
      )}
      {layout && (
        <button
          className="quiet-button layout-reset"
          disabled={running}
          onClick={() => onUse(null)}
        >
          恢复默认排版
        </button>
      )}
      {versions.length > 1 && (
        <details className="layout-versions">
          <summary>历史版本 · {versions.length}</summary>
          {versions
            .slice()
            .reverse()
            .map((r) => {
              const plan = layoutPlanSchema.parse(r.result);
              const current = r.id === layout?.record.id;
              return (
                <div key={r.id}>
                  <p>{plan.summary}</p>
                  <small>
                    {new Date(r.createdAt).toLocaleString("zh-CN", {
                      month: "numeric",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </small>
                  <button
                    className="quiet-button"
                    disabled={running || current}
                    onClick={() => onUse(r.id)}
                  >
                    {current ? "使用中" : "使用"}
                  </button>
                </div>
              );
            })}
        </details>
      )}
    </>
  );
}
