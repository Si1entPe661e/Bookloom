import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { Check, LoaderCircle, Pencil, X } from "lucide-react";
import Dialog from "./Dialog";
import {
  addArtChoice,
  factCurrent,
  knowledgeContext,
  factsAt,
  reviewFact,
} from "../core/analysis";
import { resolvePosition } from "../core/media";
import VisualPanel from "./VisualPanel";
import PlanPanel from "./PlanPanel";
import type { PlanItem } from "../core/plan-schema";
import type { ImageRequest } from "../core/visuals";
import type { Project, Chapter, Workspace } from "../core/model";
import type { KnowledgeFact } from "../core/knowledge-schema";
import { usageLabel, type CodexConnection } from "../platform/codex";

const DiagramPanel = lazy(() => import("./DiagramPanel"));

const kindLabel = {
  identity: "身份",
  state: "状态",
  relationship: "关系",
  location: "地点",
  scene: "场景",
};
const statusLabel = {
  running: "正在分析",
  completed: "等待审阅",
  failed: "未完成",
  cancelled: "已取消",
  unknown: "结果未知",
};
export default function AnalysisPanel({
  workspace,
  onSaveDiagram,
  onImage,
  onPlanImage,
  onRunPlan,
  onPausePlan,
  onPlanEvidence,
  onImportReference,
  onRebindReference,
  project,
  chapter,
  connection,
  running,
  onAccount,
  onRun,
  onCancel,
  onChange,
  onEvidence,
}: {
  onImportReference: (
    name: string,
    bytes: Uint8Array,
    entityId: string,
    stateId: string,
    boundary: import("../core/media-schema").ContentPosition,
  ) => Promise<void>;
  onRebindReference: (
    assetId: string,
    entityId: string,
    stateId: string,
    earliest: import("../core/media-schema").ContentPosition,
  ) => Promise<void>;
  workspace: Workspace;
  onSaveDiagram: (
    id: string,
    version: number,
    png: { bytes: Uint8Array; width: number; height: number },
  ) => Promise<void>;
  onImage: (request: ImageRequest) => void;
  onPlanImage: (request: ImageRequest) => Promise<void>;
  onRunPlan: (id: string) => void;
  onPausePlan: (id: string) => void;
  onPlanEvidence: (chapterId: string) => void;
  project: Project;
  chapter: Chapter;
  connection?: CodexConnection;
  running: boolean;
  onAccount: () => void;
  onRun: (model: string, blockId: string, repeat: boolean) => void;
  onCancel: () => void;
  onChange: (change: (project: Project) => Project) => void;
  onEvidence: (blockId: string) => void;
}) {
  const [section, setSection] = useState<
    "facts" | "visuals" | "plans" | "diagrams"
  >("facts");
  const [reviewPosition, setReviewPosition] = useState<{
    chapterId: string;
    blockId?: string;
  }>();
  const [model, setModel] = useState("");
  const [blockId, setBlockId] = useState("");
  const [repeat, setRepeat] = useState(false);
  const [editing, setEditing] = useState<KnowledgeFact>();
  const [value, setValue] = useState("");
  const [storyTime, setStoryTime] = useState("");
  const [artDialog, setArtDialog] = useState(false);
  const [artLabel, setArtLabel] = useState("");
  const [artValue, setArtValue] = useState("");
  const [error, setError] = useState("");
  const [factScope, setFactScope] = useState<"chapter" | "known" | "task">(
    "chapter",
  );
  const [reviewTaskId, setReviewTaskId] = useState("");
  const [visibleFacts, setVisibleFacts] = useState(100);
  useEffect(() => {
    let size = 0;
    const end = chapter.blocks.findIndex(
      (b) => (size += b.text.length) > 12_000,
    );
    setBlockId(
      chapter.blocks[end < 0 ? chapter.blocks.length - 1 : Math.max(0, end - 1)]
        ?.id || "",
    );
    setRepeat(false);
  }, [chapter.id]);
  useEffect(() => {
    if (reviewPosition?.chapterId === chapter.id) {
      setBlockId(reviewPosition.blockId || chapter.blocks.at(-1)?.id || "");
      setReviewPosition(undefined);
    }
  }, [chapter.id, chapter.blocks, reviewPosition]);
  useEffect(() => {
    const task = project.production.tasks.find((t) => t.id === reviewTaskId);
    if (
      reviewTaskId &&
      (!task ||
        resolvePosition(project, task.boundary)?.chapterId !== chapter.id)
    ) {
      setReviewTaskId("");
      setFactScope("chapter");
    }
    setVisibleFacts(100);
  }, [chapter.id, reviewTaskId, factScope]);
  useEffect(() => {
    if (!connection?.models.some((m) => m.id === model))
      setModel(
        connection?.models.find((m) => m.isDefault)?.id ||
          connection?.models[0]?.id ||
          "",
      );
  }, [connection, model]);
  const context = useMemo(() => knowledgeContext(project), [project]);
  const boundary = {
    chapterId: chapter.id,
    blockId: blockId || undefined,
    edge: "after" as const,
  };
  const chapterBlocks = new Set(chapter.blocks.map((b) => b.id));
  const scopedFacts = project.knowledge.facts.filter(
    (f) =>
      factScope === "known" ||
      (factScope === "task"
        ? f.taskId === reviewTaskId
        : f.evidence.some((e) => chapterBlocks.has(e.blockId))),
  );
  const facts = factsAt(project, boundary, false, true, scopedFacts, context);
  const tasks = project.production.tasks.slice(-20).reverse();
  const choices = project.knowledge.artChoices.filter(
    (c) =>
      c.confirmed &&
      (resolvePosition(project, c.allowedFrom)?.ordinal ?? Infinity) <=
        (resolvePosition(project, boundary)?.ordinal ?? -1),
  );
  const confirmed = facts.filter(
    (f) => f.review === "confirmed" && factCurrent(project, f, context),
  ).length;
  function change(fn: (p: Project) => Project) {
    try {
      onChange(fn);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "无法修改设定。");
    }
  }
  function reviewItem(item: PlanItem) {
    const at =
      item.kind === "analysis"
        ? resolvePosition(project, {
            chapterId: item.chapterId,
            blockId: item.toBlockId,
            edge: "after",
          })
        : resolvePosition(project, item.boundary);
    if (!at) return;
    const pos = {
      chapterId: at.chapterId,
      blockId:
        item.kind === "analysis"
          ? item.toBlockId
          : at && "block" in at
            ? at.block?.id
            : undefined,
    };
    onPlanEvidence(pos.chapterId);
    setReviewPosition(pos);
    if (item.kind === "analysis") {
      setReviewTaskId(item.taskId || "");
      setFactScope(item.taskId ? "task" : "chapter");
    }
    setSection(item.kind === "analysis" ? "facts" : "visuals");
  }
  return (
    <section
      className={`analysis-panel ${section === "diagrams" ? "analysis-diagrams" : ""}`}
    >
      <div className="analysis-heading">
        <div>
          <p className="eyebrow">小说设定</p>
          <h2>{section === "plans" ? project.title : chapter.title}</h2>
        </div>
      </div>
      <div
        className="analysis-section-tabs"
        role="tablist"
        aria-label="小说设定工作区"
      >
        <button
          role="tab"
          aria-selected={section === "facts"}
          onClick={() => setSection("facts")}
        >
          原文设定
        </button>
        <button
          role="tab"
          aria-selected={section === "visuals"}
          onClick={() => setSection("visuals")}
        >
          人物与插图
        </button>
        <button
          role="tab"
          aria-selected={section === "diagrams"}
          onClick={() => setSection("diagrams")}
        >
          地图与关系图
        </button>
        <button
          role="tab"
          aria-selected={section === "plans"}
          onClick={() => setSection("plans")}
        >
          制作计划
        </button>
      </div>
      {section !== "plans" && (
        <>
          <div className="analysis-controls">
            <label className="field-label">
              截止位置
              <select
                aria-label="分析截止位置"
                value={blockId}
                disabled={running}
                onChange={(e) => {
                  setBlockId(e.target.value);
                  setRepeat(false);
                  setReviewTaskId("");
                  setFactScope("chapter");
                }}
              >
                {chapter.blocks.slice(0, 1000).map((b, i) => (
                  <option key={b.id} value={b.id}>
                    第 {i + 1} 段 · {b.text.slice(0, 24)}
                  </option>
                ))}
              </select>
            </label>
            {section !== "diagrams" && (
              <label className="field-label">
                {section === "facts" ? "分析模型" : "图片模型"}
                <select
                  aria-label={section === "facts" ? "分析模型" : "图片模型"}
                  value={model}
                  disabled={running || !connection}
                  onChange={(e) => setModel(e.target.value)}
                >
                  {!connection && <option value="">连接账户后选择</option>}
                  {connection?.models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {section === "facts" && (
              <button
                className="primary-button"
                disabled={
                  running ||
                  !model ||
                  connection?.accountType !== "chatgpt" ||
                  !blockId
                }
                onClick={() => onRun(model, blockId, repeat)}
              >
                {running && <LoaderCircle size={15} className="spin" />}
                {running ? "正在分析…" : "分析当前范围"}
              </button>
            )}
            {running && (
              <button className="secondary-button" onClick={onCancel}>
                取消制作
              </button>
            )}
          </div>
          {section !== "diagrams" && (
            <>
              <div className="analysis-meta">
                <span>
                  {project.production.tasks.length +
                    project.production.imageTasks.length}{" "}
                  / {project.production.requestLimit} 次制作尝试
                </span>
                <span>{usageLabel(connection)}</span>
                <span>{confirmed} 条已确认</span>
              </div>
              <details className="analysis-settings">
                <summary>制作设置与记录</summary>
                <div className="analysis-settings-fields">
                  <label className="field-label">
                    本书制作尝试上限
                    <input
                      aria-label="本书制作尝试上限"
                      type="number"
                      min="1"
                      max="10000"
                      value={project.production.requestLimit}
                      disabled={running}
                      onChange={(e) => {
                        const limit = Number(e.target.value);
                        if (
                          Number.isInteger(limit) &&
                          limit >= 1 &&
                          limit <= 10000
                        )
                          onChange((p) => ({
                            ...p,
                            production: {
                              ...p.production,
                              requestLimit: limit,
                            },
                          }));
                      }}
                    />
                  </label>
                  {section === "facts" && (
                    <label className="check-label">
                      <input
                        type="checkbox"
                        checked={repeat}
                        disabled={running}
                        onChange={(e) => setRepeat(e.target.checked)}
                      />
                      已核对记录，允许重复分析此范围
                    </label>
                  )}
                </div>
                <p className="muted">
                  每次操作最多提交一个请求。同一范围最多尝试 3
                  次；取消或结果未知的请求仍可能计入订阅用量。
                </p>
                {tasks.length ? (
                  <ol className="analysis-task-list">
                    {tasks.map((t) => (
                      <li key={t.id}>
                        <span>{statusLabel[t.status]}</span>
                        <span>
                          {project.chapters.find((c) => c.id === t.chapterId)
                            ?.title || "章节已调整"}
                        </span>
                        <span>
                          {t.usage?.totalTokens === null || !t.usage
                            ? "用量未知"
                            : `${t.usage.totalTokens.toLocaleString()} tokens`}
                        </span>
                        {t.message && <p>{t.message}</p>}
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="muted">尚无分析记录。</p>
                )}
              </details>
            </>
          )}
        </>
      )}
      {error && (
        <p className="panel-error" role="alert">
          {error}
        </p>
      )}
      {section === "facts" && (
        <div className="analysis-list-heading">
          <h3>原文设定</h3>
          <select
            className="fact-scope-select"
            aria-label="设定显示范围"
            value={factScope}
            onChange={(e) => setFactScope(e.target.value as typeof factScope)}
          >
            <option value="chapter">本章设定</option>
            <option value="known">已读设定</option>
            {reviewTaskId && <option value="task">本次分析候选</option>}
          </select>
          <span>{facts.length ? `${facts.length} 条` : ""}</span>
        </div>
      )}
      {section === "plans" ? (
        <PlanPanel
          workspace={workspace}
          connection={connection}
          running={running}
          onChange={onChange}
          onRun={onRunPlan}
          onPause={onPausePlan}
          onCancel={onCancel}
          onReview={reviewItem}
        />
      ) : section === "diagrams" ? (
        <Suspense fallback={<p className="muted">正在打开图编辑器…</p>}>
          <DiagramPanel
            project={project}
            boundary={boundary}
            onChange={onChange}
            onEvidence={onEvidence}
            onSaveImage={onSaveDiagram}
          />
        </Suspense>
      ) : section === "visuals" ? (
        <VisualPanel
          workspace={workspace}
          chapter={chapter}
          boundary={boundary}
          model={model}
          connection={connection}
          running={running}
          onImportReference={onImportReference}
          onRebindReference={onRebindReference}
          onImage={onImage}
          onPlanImage={async (request) => {
            await onPlanImage(request);
            setSection("plans");
          }}
          onChange={onChange}
        />
      ) : (
        <>
          {!facts.length && (
            <div className="analysis-empty">
              <p>
                {factScope === "task"
                  ? "本次分析没有可展示的候选。"
                  : "分析后，人物、地点与场景候选会显示在这里。"}
              </p>
              <p className="muted">
                核对正文依据后确认，或修正模型提出的内容。
              </p>
              {connection?.accountType !== "chatgpt" && (
                <button className="secondary-button" onClick={onAccount}>
                  连接 ChatGPT / Codex
                </button>
              )}
            </div>
          )}
          <div className="fact-list">
            {facts.slice(0, visibleFacts).map((f) => (
              <article className="fact-row" key={f.id}>
                <div className="fact-title">
                  <strong>{f.subject}</strong>
                  <span>{kindLabel[f.kind]}</span>
                  <span className="fact-status">
                    {!factCurrent(project, f, context)
                      ? "依据已变化"
                      : f.review === "confirmed"
                        ? "已确认"
                        : f.certainty === "uncertain"
                          ? "待核对推断"
                          : "候选"}
                  </span>
                </div>
                <p>{f.value}</p>
                {f.storyTime && (
                  <p className="muted">故事时间：{f.storyTime}</p>
                )}
                {f.evidence.map((e, i) => (
                  <button
                    className="evidence-quote"
                    key={i}
                    onClick={() => onEvidence(e.blockId)}
                  >
                    <span>“{e.quote}”</span>
                    <small>查看正文依据</small>
                  </button>
                ))}
                <div className="fact-actions">
                  <button
                    className="quiet-button"
                    disabled={
                      !factCurrent(project, f, context) ||
                      f.review === "confirmed"
                    }
                    onClick={() =>
                      change((p) => reviewFact(p, f.id, "confirmed"))
                    }
                  >
                    <Check size={14} />
                    确认
                  </button>
                  <button
                    className="quiet-button"
                    onClick={() => {
                      setEditing(f);
                      setValue(f.value);
                      setStoryTime(f.storyTime || "");
                      setError("");
                    }}
                  >
                    <Pencil size={13} />
                    修正
                  </button>
                  <button
                    className="quiet-button"
                    onClick={() =>
                      change((p) => reviewFact(p, f.id, "rejected"))
                    }
                  >
                    <X size={14} />
                    忽略
                  </button>
                </div>
              </article>
            ))}
          </div>
          {facts.length > visibleFacts && (
            <button
              className="quiet-button"
              onClick={() => setVisibleFacts((n) => n + 100)}
            >
              显示更多设定
            </button>
          )}
          <div className="analysis-list-heading">
            <h3>艺术选择</h3>
            <button
              className="quiet-button"
              onClick={() => {
                setArtDialog(true);
                setArtLabel("");
                setArtValue("");
                setError("");
              }}
            >
              添加艺术选择
            </button>
          </div>
          {choices.length ? (
            choices.map((c) => (
              <div key={c.id} className="art-choice-row">
                <strong>{c.label}</strong>
                <p>{c.value}</p>
                <span className="muted">用户确认 · 版本 {c.version}</span>
              </div>
            ))
          ) : (
            <p className="muted analysis-art-empty">
              原文没有写明的外貌与配色，可以在这里确认。
            </p>
          )}
        </>
      )}
      {editing && (
        <Dialog title="修正原文设定" onClose={() => setEditing(undefined)}>
          <div className="dialog-body">
            <label className="field-label">
              设定
              <textarea
                aria-label="设定内容"
                maxLength={1000}
                rows={4}
                value={value}
                onChange={(e) => setValue(e.target.value)}
              />
            </label>
            <label className="field-label">
              故事时间
              <input
                aria-label="故事时间"
                value={storyTime}
                maxLength={300}
                placeholder="未知"
                onChange={(e) => setStoryTime(e.target.value)}
              />
            </label>
            <p className="muted">
              请依据引用修正。原文未写明的外观，请保存为艺术选择。
            </p>
            {error && <p role="alert">{error}</p>}
          </div>
          <footer className="dialog-actions">
            <button
              className="secondary-button"
              onClick={() => setEditing(undefined)}
            >
              返回
            </button>
            <button
              className="primary-button"
              disabled={
                !value.trim() || !factCurrent(project, editing, context)
              }
              onClick={() => {
                try {
                  onChange((p) =>
                    reviewFact(p, editing.id, "confirmed", value, storyTime),
                  );
                  setEditing(undefined);
                } catch (e) {
                  setError(e instanceof Error ? e.message : "保存失败。");
                }
              }}
            >
              保存并确认
            </button>
          </footer>
        </Dialog>
      )}
      {artDialog && (
        <Dialog title="添加艺术选择" onClose={() => setArtDialog(false)}>
          <div className="dialog-body">
            <label className="field-label">
              名称
              <input
                aria-label="艺术选择名称"
                maxLength={100}
                value={artLabel}
                onChange={(e) => setArtLabel(e.target.value)}
                placeholder="例如：林舟的发色"
              />
            </label>
            <label className="field-label">
              内容
              <textarea
                aria-label="艺术选择内容"
                rows={4}
                maxLength={1000}
                value={artValue}
                onChange={(e) => setArtValue(e.target.value)}
              />
            </label>
            <p className="muted">
              作为用户确认的设计选择保存，适用位置从当前截止段落开始。
            </p>
            {error && <p role="alert">{error}</p>}
          </div>
          <footer className="dialog-actions">
            <button
              className="secondary-button"
              onClick={() => setArtDialog(false)}
            >
              返回
            </button>
            <button
              className="primary-button"
              disabled={!artLabel.trim() || !artValue.trim()}
              onClick={() => {
                try {
                  onChange((p) =>
                    addArtChoice(p, artLabel, artValue, boundary),
                  );
                  setArtDialog(false);
                } catch (e) {
                  setError(e instanceof Error ? e.message : "保存失败。");
                }
              }}
            >
              确认艺术选择
            </button>
          </footer>
        </Dialog>
      )}
    </section>
  );
}
