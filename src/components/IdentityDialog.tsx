import { useState } from "react";
import { factsAt } from "../core/analysis";
import {
  affectedImages,
  entityNameAt,
  mergeCharacters,
  splitCharacter,
} from "../core/identities";
import type { Project } from "../core/model";
import type { ContentPosition } from "../core/media-schema";
import { choicesAt } from "../core/visuals";
import Dialog from "./Dialog";

export default function IdentityDialog({
  project,
  entityId,
  boundary,
  onChange,
  onClose,
}: {
  project: Project;
  entityId: string;
  boundary: ContentPosition;
  onChange: (fn: (p: Project) => Project) => void;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<"merge" | "split">("merge");
  const [target, setTarget] = useState("");
  const [name, setName] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [choices, setChoices] = useState<string[]>([]);
  const [error, setError] = useState("");
  const visible = factsAt(project, boundary);
  const facts = visible.filter((f) => f.entityId === entityId);
  const art = choicesAt(project, boundary, entityId);
  const entities = project.knowledge.entities.filter(
    (e) =>
      e.id !== entityId &&
      e.kind === "character" &&
      visible.some((f) => f.entityId === e.id),
  );
  const toggle = (ids: string[], id: string) =>
    ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
  const update = (p: Project) =>
    mode === "merge"
      ? mergeCharacters(p, entityId, target, boundary)
      : splitCharacter(p, entityId, name, selected, choices, boundary);
  let impact: ReturnType<typeof affectedImages> = [];
  try {
    impact = affectedImages(project, update(project));
  } catch {
    /* Incomplete form. */
  }
  return (
    <Dialog title="校正人物身份" onClose={onClose}>
      <div className="dialog-body">
        <p>{entityNameAt(project, entityId, boundary)}</p>
        <label className="field-label">
          校正方式
          <select
            aria-label="人物校正方式"
            value={mode}
            onChange={(e) => {
              setMode(e.target.value as typeof mode);
              setError("");
            }}
          >
            <option value="merge">与另一人物合并</option>
            <option value="split">将部分设定拆为另一人物</option>
          </select>
        </label>
        {mode === "merge" ? (
          <label className="field-label">
            保留的人物
            <select
              aria-label="合并到人物"
              value={target}
              onChange={(e) => setTarget(e.target.value)}
            >
              <option value="">选择人物</option>
              {entities.map((e) => (
                <option key={e.id} value={e.id}>
                  {entityNameAt(project, e.id, boundary)} ·{" "}
                  {visible.find((f) => f.entityId === e.id)?.value.slice(0, 30)}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <>
            <label className="field-label">
              新人物名称
              <input
                aria-label="拆分后人物名称"
                value={name}
                maxLength={100}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <fieldset className="state-evidence">
              <legend>移给新人物的原文设定</legend>
              {facts.map((f) => (
                <label key={f.id} className="check-label">
                  <input
                    type="checkbox"
                    checked={selected.includes(f.id)}
                    onChange={() => setSelected(toggle(selected, f.id))}
                  />
                  {f.value}
                </label>
              ))}
            </fieldset>
            {art.length > 0 && (
              <fieldset className="state-evidence">
                <legend>移给新人物的艺术选择</legend>
                {art.map((c) => (
                  <label key={c.id} className="check-label">
                    <input
                      type="checkbox"
                      checked={choices.includes(c.id)}
                      onChange={() => setChoices(toggle(choices, c.id))}
                    />
                    {c.label}：{c.value}
                  </label>
                ))}
              </fieldset>
            )}
            <p className="muted">
              所选设定全部属于新人物的状态一并转移。混合了两位人物设定的状态需要重新确认。
            </p>
          </>
        )}
        <p className="muted">校正从当前阅读位置确认，旧素材与制作记录保留。</p>
        {impact.length > 0 && (
          <details open>
            <summary>{impact.length} 张图片需要复查</summary>
            <ul>
              {impact.map((a) => (
                <li key={a.id}>{a.name}</li>
              ))}
            </ul>
          </details>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
      <footer className="dialog-actions">
        <button className="secondary-button" onClick={onClose}>
          返回
        </button>
        <button
          className="primary-button"
          disabled={
            mode === "merge" ? !target : !name.trim() || !selected.length
          }
          onClick={() => {
            try {
              onChange(update);
              onClose();
            } catch (e) {
              setError(e instanceof Error ? e.message : "人物校正失败。");
            }
          }}
        >
          确认人物校正
        </button>
      </footer>
    </Dialog>
  );
}
