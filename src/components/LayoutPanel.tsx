import { useEffect, useState } from "react";
import { LoaderCircle } from "lucide-react";
import type { Project } from "../core/model";
import { layoutPlanSchema, type LayoutChoices } from "../core/layout-schema";
import { activeLayout, moodLabels } from "../core/layout";
import { Row, Section, SwitchRow } from "../ui/controls";

const parts = [
  ["titlePage", "扉页"],
  ["intro", "内容简介"],
  ["volumePages", "卷首页"],
  ["twoLineHeadings", "章节标题分两行"],
  ["endMark", "书末加「完」"],
] as const;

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
        <Section title="当前排版">
          <p className="layout-summary">{layout.plan.summary}</p>
          {layout.notes.map((note) => (
            <p className="section-note" key={note}>
              {note}
            </p>
          ))}
          <button
            type="button"
            className="quiet-button"
            disabled={running}
            onClick={() => onUse(null)}
          >
            恢复默认排版
          </button>
        </Section>
      )}
      <Section title={layout ? "修改" : undefined}>
        <fieldset disabled={running}>
          <Row label="风格">
            <select
              aria-label="风格"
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
          </Row>
          {parts.map(([key, label]) => (
            <SwitchRow
              key={key}
              label={label}
              checked={choices[key]}
              onChange={(checked) => setChoices({ ...choices, [key]: checked })}
            />
          ))}
          <label className="field-label">
            其他要求
            <textarea
              rows={3}
              maxLength={1000}
              placeholder="例如：卷首页用深色底，章名用深红色"
              value={choices.description}
              onChange={(e) =>
                setChoices({ ...choices, description: e.target.value })
              }
            />
          </label>
        </fieldset>
        <div className="inspector-action">
          {!connected ? (
            <button
              type="button"
              className="primary-button"
              onClick={onAccount}
            >
              连接 ChatGPT
            </button>
          ) : running ? (
            <button
              type="button"
              className="secondary-button"
              onClick={onPause}
            >
              <LoaderCircle size={16} className="spinner" />
              取消
            </button>
          ) : (
            <button
              type="button"
              className="primary-button"
              disabled={unknown}
              onClick={() => onLayout(choices, !!layout)}
            >
              {layout ? "修改排版" : "开始排版"}
            </button>
          )}
        </div>
        {progress && (
          <p className="section-note" role="status">
            {progress}
          </p>
        )}
        {unknown && (
          <div className="request-limit">
            <p>上次请求中断，可能已计入订阅用量。</p>
            <button
              type="button"
              className="secondary-button"
              disabled={running}
              onClick={onRetry}
            >
              已确认，可以重试
            </button>
          </div>
        )}
      </Section>
      {versions.length > 1 && (
        <section className="section">
          <details className="expander layout-versions">
            <summary>以前的排版 {versions.length}</summary>
            {versions
              .slice()
              .reverse()
              .map((r) => {
                const current = r.id === layout?.record.id;
                return (
                  <div className="row" key={r.id}>
                    <span>
                      {layoutPlanSchema.parse(r.result).summary}
                      <small>
                        {new Date(r.createdAt).toLocaleString("zh-CN", {
                          month: "numeric",
                          day: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </small>
                    </span>
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={running || current}
                      onClick={() => onUse(r.id)}
                    >
                      {current ? "使用中" : "使用"}
                    </button>
                  </div>
                );
              })}
          </details>
        </section>
      )}
    </>
  );
}
