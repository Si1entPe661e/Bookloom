import { useMemo, useRef, useState } from "react";
import { LoaderCircle } from "lucide-react";
import Dialog from "../ui/Dialog";
import {
  applySourceComparison,
  compareSource,
  type SourceChange,
  type SourceComparison,
  type SourceMode,
} from "../core/source-update";
import type { CodexConnection } from "../platform/codex";

const labels: Record<SourceChange["kind"], string> = {
  paragraph: "修改段落",
  add: "新增段落",
  remove: "删除段落",
  title: "修改章名",
  "add-chapter": "新增章节",
  "remove-chapter": "删除章节",
};
export default function SourceUpdateDialog({
  initial,
  connection,
  onClose,
  onApply,
}: {
  initial: SourceComparison;
  connection?: CodexConnection;
  onClose: () => void;
  onApply: (
    comparison: SourceComparison,
    ids: string[],
    placement: string,
    model?: string,
  ) => Promise<void>;
}) {
  const [comparison, setComparison] = useState(initial);
  const [selected, setSelected] = useState(() =>
    initial.changes.filter((c) => c.selected).map((c) => c.id),
  );
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [chapterId, setChapterId] = useState(
    initial.changes[0]?.chapterId || initial.entries[0]?.canonical.id || "",
  );
  const [placement, setPlacement] = useState("auto");
  const [visible, setVisible] = useState(80);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [makePlan, setMakePlan] = useState(false);
  const [model, setModel] = useState(
    connection?.models.find((m) => m.isDefault)?.id ||
      connection?.models[0]?.id ||
      "",
  );
  const sequence = useRef(0);
  const ambiguous = comparison.entries.filter((e) => e.ambiguous);
  const entry = comparison.entries.find((e) => e.canonical.id === chapterId);
  const missing = comparison.missing.find((c) => c.id === chapterId);
  const rows = comparison.changes.filter((c) => c.chapterId === chapterId);
  const head =
    initial.initial.project.sourceHistory.find(
      (r) => r.id === initial.initial.project.sourceHeadId,
    )?.source || initial.initial.project.source;
  const hasUpdate =
    !!comparison.changes.length ||
    comparison.reordered ||
    comparison.incoming.project.source.sha256 !== head.sha256;
  const preview = useMemo(() => {
    if (ambiguous.length || !hasUpdate) return;
    try {
      return { result: applySourceComparison(comparison, selected, placement) };
    } catch (e) {
      return { error: e instanceof Error ? e.message : "无法应用更新。" };
    }
  }, [comparison, selected, placement, ambiguous.length, hasUpdate]);
  const needsPlan =
    !!preview?.result &&
    !!(
      preview.result.chapterIds.length ||
      preview.result.impact.analysisTaskIds.length
    );
  async function recompare(mode: SourceMode, next = overrides) {
    const current = ++sequence.current;
    setBusy(true);
    setError("");
    try {
      const result = await compareSource(
        initial.initial,
        initial.incoming,
        mode,
        next,
        initial.baseline,
      );
      if (sequence.current !== current) return;
      setComparison(result);
      setOverrides(next);
      setSelected(result.changes.filter((c) => c.selected).map((c) => c.id));
      const matched =
        entry &&
        result.entries.find((e) => e.incoming.id === entry.incoming.id);
      setChapterId(
        matched?.canonical.id ||
          result.changes[0]?.chapterId ||
          result.entries[0]?.canonical.id ||
          "",
      );
      setVisible(80);
    } catch (e) {
      setError(e instanceof Error ? e.message : "无法比较原文。");
    } finally {
      if (sequence.current === current) setBusy(false);
    }
  }
  async function apply() {
    setBusy(true);
    setError("");
    try {
      await onApply(
        comparison,
        selected,
        placement,
        makePlan && needsPlan ? model : undefined,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "更新未完成。");
      setBusy(false);
    }
  }
  function paragraphNumber(step: SourceChange) {
    const blocks = step.before
      ? entry?.baseline?.blocks
      : entry?.canonical.blocks;
    const id = step.before?.id || step.after?.id;
    const index = blocks?.findIndex((b) => b.id === id) ?? -1;
    return index < 0 ? "" : ` · 第 ${index + 1} 段`;
  }
  function text(step: SourceChange, which: "before" | "current" | "after") {
    if (step.kind === "title") {
      const c =
        which === "after"
          ? step.afterChapter
          : which === "current"
            ? initial.initial.project.chapters.find(
                (c) => c.id === step.chapterId,
              )
            : step.beforeChapter;
      return c
        ? [c.volume, c.title].filter(Boolean).join(" · ")
        : "章节位置已调整";
    }
    if (step.kind === "add-chapter" || step.kind === "remove-chapter") {
      const c =
        which === "after"
          ? step.afterChapter
          : which === "current"
            ? initial.initial.project.chapters.find(
                (c) => c.id === step.chapterId,
              )
            : step.beforeChapter;
      return c
        ? `${c.blocks.length} 段\n${c.blocks
            .slice(0, 3)
            .map((b) => b.text)
            .join("\n")}`
        : "—";
    }
    return (
      step[which]?.text ||
      (which === "current" && step.before ? "该段落已删除" : "—")
    );
  }
  return (
    <Dialog
      title="更新小说原文"
      wide
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <div className="dialog-body source-update-body">
        <p className="source-update-name">
          {initial.incoming.project.source.name} ·{" "}
          {initial.incoming.project.chapters.length} 章
        </p>
        <fieldset disabled={busy} className="source-update-controls">
          <label className="field-label">
            文件内容
            <select
              aria-label="新版文件内容"
              value={comparison.mode}
              onChange={(e) => void recompare(e.target.value as SourceMode)}
            >
              <option value="full">全书新版</option>
              <option value="append">追加或局部章节</option>
            </select>
          </label>
          <label className="field-label">
            新章节位置
            <select
              aria-label="新章节位置"
              value={placement}
              onChange={(e) => setPlacement(e.target.value)}
            >
              <option value="auto">按新版顺序插入</option>
              <option value="end">全书末尾</option>
              {initial.initial.project.chapters.map((c) => (
                <option key={c.id} value={c.id}>
                  在 {c.title} 之后
                </option>
              ))}
            </select>
          </label>
        </fieldset>
        {comparison.reordered && (
          <p className="muted">
            新版章节顺序有变化，现有章节顺序保留。可在章节列表调整。
          </p>
        )}
        {!!ambiguous.length && (
          <p role="status" className="import-warning">
            {ambiguous.length} 个章节需要确认匹配。请从章节列表选择并核对。
          </p>
        )}
        <fieldset disabled={busy} className="source-update-chapter">
          <label className="field-label">
            比较章节
            <select
              aria-label="比较章节"
              value={chapterId}
              onChange={(e) => {
                setChapterId(e.target.value);
                setVisible(80);
              }}
            >
              {comparison.entries.map((e, i) => (
                <option key={e.incoming.id} value={e.canonical.id}>
                  {i + 1}. {e.incoming.title}
                  {e.ambiguous ? " · 待匹配" : ""}
                  {comparison.changes.some(
                    (c) => c.chapterId === e.canonical.id,
                  )
                    ? " · 有变更"
                    : ""}
                </option>
              ))}
              {comparison.missing.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title} · 新版缺少
                </option>
              ))}
            </select>
          </label>
          {entry && (
            <label className="field-label">
              对应的原章节
              <select
                aria-label="对应的原章节"
                value={overrides[entry.incoming.id] ?? "auto"}
                onChange={(e) => {
                  const next = { ...overrides };
                  if (e.target.value === "auto") delete next[entry.incoming.id];
                  else next[entry.incoming.id] = e.target.value;
                  void recompare(comparison.mode, next);
                }}
              >
                <option value="auto">
                  {entry.ambiguous
                    ? "请选择对应章节"
                    : entry.baseline
                      ? `自动对应：${entry.baseline.title}`
                      : "自动识别为新章节"}
                </option>
                <option value="">作为新章节</option>
                {comparison.baseline.map((c, i) => (
                  <option key={c.id} value={c.id}>
                    {i + 1}. {c.volume && `${c.volume} · `}
                    {c.title}
                  </option>
                ))}
              </select>
            </label>
          )}
        </fieldset>
        {entry?.message && <p className="import-warning">{entry.message}</p>}
        {missing && (
          <p className="muted">新版文件缺少此章。勾选删除才会移除当前章节。</p>
        )}
        {!rows.length ? (
          <p className="muted">
            {entry?.ambiguous
              ? "确认章节匹配后显示变更。"
              : "此章没有原文变更。"}
          </p>
        ) : (
          <>
            <div className="source-update-columns" aria-hidden="true">
              <span>旧原文</span>
              <span>当前正文</span>
              <span>新版原文</span>
            </div>
            <div className="source-update-rows">
              {rows.slice(0, visible).map((step) => (
                <section key={step.id} className="source-update-row">
                  <label className="check-label">
                    <input
                      type="checkbox"
                      disabled={busy}
                      aria-label={`${labels[step.kind]}：${step.label}${paragraphNumber(step)}`}
                      checked={selected.includes(step.id)}
                      onChange={(e) =>
                        setSelected((ids) =>
                          e.target.checked
                            ? [...ids, step.id]
                            : ids.filter((id) => id !== step.id),
                        )
                      }
                    />
                    {labels[step.kind]}
                    {paragraphNumber(step)}
                    {step.conflict && (
                      <span className="source-conflict">
                        当前正文已调整，默认保留
                      </span>
                    )}
                  </label>
                  <div className="source-update-texts">
                    {(["before", "current", "after"] as const).map((which) => (
                      <pre key={which}>{text(step, which)}</pre>
                    ))}
                  </div>
                </section>
              ))}
            </div>
            {rows.length > visible && (
              <button
                className="quiet-button"
                onClick={() => setVisible((n) => n + 80)}
              >
                显示更多变更（剩余 {rows.length - visible} 项）
              </button>
            )}
          </>
        )}
        <div className="source-update-summary" role="status">
          全书 {selected.length} / {comparison.changes.length} 项变更已选
          {preview?.result && (
            <span>
              {" "}
              · {preview.result.impact.analysisTaskIds.length} 个分析、
              {preview.result.impact.imageTaskIds.length} 张图片需要复查
            </span>
          )}
        </div>
        {!!connection?.models.length && needsPlan && (
          <fieldset disabled={busy} className="source-plan-choice">
            <label className="check-label">
              <input
                type="checkbox"
                aria-label="为改动的章节新建分析计划"
                checked={makePlan}
                onChange={(e) => setMakePlan(e.target.checked)}
              />
              为改动的章节新建分析计划
            </label>
            {makePlan && (
              <label className="field-label">
                分析模型
                <select
                  aria-label="增量分析模型"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                >
                  {connection.models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </fieldset>
        )}
        {(error || preview?.error) && (
          <p className="dialog-error" role="alert">
            {error || preview?.error}
          </p>
        )}
      </div>
      <footer className="dialog-actions">
        <button className="quiet-button" disabled={busy} onClick={onClose}>
          取消
        </button>
        <button
          className="primary-button"
          disabled={
            busy ||
            !!ambiguous.length ||
            !hasUpdate ||
            !!preview?.error ||
            (makePlan && needsPlan && !model)
          }
          onClick={() => void apply()}
        >
          {busy && <LoaderCircle size={15} className="spinner" />}
          {busy ? "正在处理…" : "应用原文更新"}
        </button>
      </footer>
    </Dialog>
  );
}
