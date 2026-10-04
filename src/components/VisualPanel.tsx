import { useEffect, useRef, useState } from "react";
import { LoaderCircle, Pencil } from "lucide-react";
import type { Chapter, Project, Workspace } from "../core/model";
import type { ContentPosition } from "../core/media-schema";
import type { VisualState } from "../core/visual-schema";
import { addArtChoice, factsAt } from "../core/analysis";
import { assetAllowedAt, resolvePosition } from "../core/media";
import {
  addAlias,
  choicesAt,
  generatedAssetCurrent,
  imageInput,
  imageReviewChecks,
  imageTaskCurrent,
  reviewGeneratedImage,
  reviewImportedReference,
  saveVisualState,
  statesAt,
  type ImageRequest,
} from "../core/visuals";
import { saveFile, isTauri, pickDesktopFile } from "../platform/files";
import type { CodexConnection } from "../platform/codex";
import AssetImage from "./AssetImage";
import Dialog from "./Dialog";

export default function VisualPanel({
  workspace,
  chapter,
  boundary,
  model,
  connection,
  running,
  onImage,
  onImportReference,
  onChange,
}: {
  workspace: Workspace;
  chapter: Chapter;
  boundary: ContentPosition;
  model: string;
  connection?: CodexConnection;
  running: boolean;
  onImage: (request: ImageRequest) => void;
  onImportReference: (
    name: string,
    bytes: Uint8Array,
    entityId: string,
    stateId: string,
    boundary: ContentPosition,
  ) => Promise<void>;
  onChange: (fn: (p: Project) => Project) => void;
}) {
  const project = workspace.project;
  const input = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const [entityId, setEntityId] = useState("");
  const [stateId, setStateId] = useState("");
  const [kind, setKind] = useState<ImageRequest["kind"]>("reference");
  const [edge, setEdge] = useState<"before" | "after">("after");
  const [composition, setComposition] = useState("");
  const [refs, setRefs] = useState<string[]>([]);
  const [repeat, setRepeat] = useState(false);
  const [editing, setEditing] = useState<VisualState | null | undefined>(
    undefined,
  );
  const [label, setLabel] = useState("");
  const [storyTime, setStoryTime] = useState("");
  const [selectedFacts, setSelectedFacts] = useState<string[]>([]);
  const [selectedChoices, setSelectedChoices] = useState<string[]>([]);
  const [alias, setAlias] = useState("");
  const [artLabel, setArtLabel] = useState("");
  const [artValue, setArtValue] = useState("");
  const [reviewId, setReviewId] = useState("");
  const [checks, setChecks] = useState<string[]>([]);
  const [caption, setCaption] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState("");
  const at: ContentPosition =
    kind === "cover"
      ? {
          chapterId: project.chapters[0].id,
          blockId: project.chapters[0].blocks[0]?.id,
          edge: "before",
        }
      : { ...boundary, edge };
  const facts = factsAt(project, at).filter((f) => f.certainty === "explicit");
  const entities = project.knowledge.entities.filter(
    (e) => e.kind === "character" && facts.some((f) => f.entityId === e.id),
  );
  const states = statesAt(project, at, entityId);
  const entityFacts = facts.filter((f) => f.entityId === entityId);
  const art = choicesAt(project, at, entityId || undefined).filter(
    (c) => c.entityId === entityId,
  );
  useEffect(() => {
    const next = entities.some((e) => e.id === entityId)
      ? entityId
      : entities[0]?.id || "";
    if (next !== entityId) {
      setEntityId(next);
      setStateId("");
      setRefs([]);
    }
  }, [entities, entityId]);
  useEffect(() => {
    const next = states.some((s) => s.id === stateId)
      ? stateId
      : states[0]?.id || "";
    if (next !== stateId) {
      setStateId(next);
      setRefs([]);
    }
  }, [states, stateId]);
  useEffect(() => {
    setRefs([]);
    setRepeat(false);
  }, [chapter.id, boundary.blockId, edge, entityId, stateId, kind]);
  const request: ImageRequest = {
    kind,
    boundary: at,
    model,
    entityId: kind === "cover" ? undefined : entityId || undefined,
    stateId: kind === "cover" ? undefined : stateId || undefined,
    referenceIds: kind === "cover" ? [] : refs,
    composition,
    repeatApproved: repeat,
  };
  const availableRefs = project.assets.filter(
    (a) =>
      a.review === "confirmed" &&
      (a.role === "reference" ||
        (kind === "revision" && a.role === "illustration")) &&
      assetAllowedAt(project, a, at) &&
      generatedAssetCurrent(project, a) &&
      ((a.reference?.entityId === entityId &&
        a.reference.stateId === stateId) ||
        project.production.imageTasks.some(
          (t) =>
            t.resultAssetId === a.id &&
            t.entityId === entityId &&
            t.stateId === stateId,
        )),
  );
  const tasks = project.production.imageTasks
    .filter(
      (t) =>
        (resolvePosition(project, t.boundary)?.ordinal ?? Infinity) <=
        (resolvePosition(project, at)?.ordinal ?? -1),
    )
    .slice(-20)
    .reverse();
  const reviewTask = project.production.imageTasks.find(
    (t) => t.id === reviewId,
  );
  const reviewAsset = project.assets.find(
    (a) => a.id === reviewTask?.resultAssetId || `asset:${a.id}` === reviewId,
  );
  const reviewBoundary = reviewTask?.boundary || reviewAsset?.revealedAt;
  const importedRefs = project.assets.filter(
    (a) =>
      a.role === "reference" &&
      a.reference?.entityId === entityId &&
      a.reference.stateId === stateId &&
      a.revealedAt &&
      (resolvePosition(project, a.revealedAt)?.ordinal ?? Infinity) <=
        (resolvePosition(project, at)?.ordinal ?? -1),
  );
  const status = {
    running: "正在制作",
    completed: "等待审阅",
    failed: "未完成",
    cancelled: "已取消",
    unknown: "结果未知",
  };
  function change(fn: (p: Project) => Project) {
    try {
      onChange(fn);
      setError("");
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存失败。");
      return false;
    }
  }
  async function exportPrompt() {
    try {
      const input = await imageInput(workspace, request);
      await saveFile(
        "图片制作提示词.txt",
        new TextEncoder().encode(input.prompt),
        "txt",
      );
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "无法导出提示词。");
    }
  }
  async function importFile(name: string, bytes: Uint8Array) {
    setImporting(true);
    try {
      await onImportReference(name, bytes, entityId, stateId, at);
    } catch (e) {
      setError(e instanceof Error ? e.message : "参考图导入失败。");
    } finally {
      setImporting(false);
    }
  }
  async function chooseReference() {
    if (!isTauri()) {
      input.current?.click();
      return;
    }
    setImporting(true);
    try {
      const file = await pickDesktopFile(["png", "jpg", "jpeg"]);
      if (file) await importFile(file.name, file.bytes);
    } catch (e) {
      setError(e instanceof Error ? e.message : "无法选择参考图。");
    } finally {
      setImporting(false);
    }
  }
  function edit(state?: VisualState) {
    setEditing(state || null);
    setLabel(state?.label || "");
    setStoryTime(state?.storyTime || "");
    setSelectedFacts(
      state?.factIds ||
        entityFacts
          .filter((f) => f.kind === "identity" || f.kind === "state")
          .map((f) => f.id),
    );
    setSelectedChoices(state?.artChoiceIds || art.map((c) => c.id));
    setError("");
  }
  const toggle = (current: string[], id: string) =>
    current.includes(id) ? current.filter((x) => x !== id) : [...current, id];
  return (
    <div className="visual-panel">
      <input
        ref={input}
        type="file"
        className="file-input"
        accept=".png,.jpg,.jpeg"
        aria-label="选择人物参考图片"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file)
            void file
              .arrayBuffer()
              .then((b) => importFile(file.name, new Uint8Array(b)))
              .catch(() => setError("无法读取参考图片。"));
        }}
      />
      {kind !== "cover" && (
        <>
          <div className="visual-controls">
            <label className="field-label">
              人物
              <select
                aria-label="制作人物"
                value={entityId}
                disabled={running}
                onChange={(e) => {
                  setEntityId(e.target.value);
                  setStateId("");
                }}
              >
                {!entities.length && (
                  <option value="">先确认人物原文设定</option>
                )}
                {entities.map((e) => (
                  <option key={e.id} value={e.id}>
                    {entityFacts.find((f) => f.entityId === e.id)?.subject ||
                      facts.find((f) => f.entityId === e.id)?.subject ||
                      "人物"}
                  </option>
                ))}
              </select>
            </label>
            <label className="field-label">
              剧情状态
              <select
                aria-label="人物剧情状态"
                value={stateId}
                disabled={running}
                onChange={(e) => setStateId(e.target.value)}
              >
                {!states.length && <option value="">尚未确认状态</option>}
                {states.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label} · v{s.version}
                  </option>
                ))}
              </select>
            </label>
            <button
              className="secondary-button"
              disabled={!entityId || running}
              onClick={() => edit()}
            >
              确认人物状态
            </button>
            <button
              className="quiet-button"
              disabled={!stateId || running}
              aria-label="修改人物状态"
              onClick={() => edit(states.find((s) => s.id === stateId))}
            >
              <Pencil size={14} />
            </button>
          </div>
          <button
            className="quiet-button reference-import"
            disabled={!stateId || running || importing}
            onClick={() => void chooseReference()}
          >
            {importing ? "正在导入…" : "导入人物参考"}
          </button>
          <details className="visual-details">
            <summary>人物艺术选择与别名</summary>
            {entityFacts.map((f) => (
              <p key={f.id} className="muted">
                原文 · {f.value}
              </p>
            ))}
            {art.map((c) => (
              <p key={c.id}>
                艺术选择 · {c.label}：{c.value}
              </p>
            ))}
            <div className="visual-inline-fields">
              <input
                aria-label="人物艺术选择名称"
                value={artLabel}
                onChange={(e) => setArtLabel(e.target.value)}
                maxLength={100}
                placeholder="例如：脸型"
              />
              <input
                aria-label="人物艺术选择内容"
                value={artValue}
                onChange={(e) => setArtValue(e.target.value)}
                maxLength={1000}
                placeholder="已确认的外观"
              />
              <button
                className="secondary-button"
                disabled={!entityId || !artLabel.trim() || !artValue.trim()}
                onClick={() => {
                  if (
                    change((p) =>
                      addArtChoice(p, artLabel, artValue, at, entityId),
                    )
                  ) {
                    setArtLabel("");
                    setArtValue("");
                  }
                }}
              >
                保存艺术选择
              </button>
            </div>
            <div className="visual-inline-fields">
              <input
                aria-label="人物别名"
                value={alias}
                onChange={(e) => setAlias(e.target.value)}
                maxLength={100}
                placeholder="当前范围已揭示的别名"
              />
              <button
                className="secondary-button"
                disabled={!entityId || !alias.trim()}
                onClick={() => {
                  if (change((p) => addAlias(p, entityId, alias, at)))
                    setAlias("");
                }}
              >
                确认别名
              </button>
            </div>
          </details>
        </>
      )}
      <div className="visual-controls">
        <label className="field-label">
          制作内容
          <select
            aria-label="图片制作内容"
            value={kind}
            disabled={running}
            onChange={(e) => setKind(e.target.value as ImageRequest["kind"])}
          >
            <option value="reference">人物主参考</option>
            <option value="illustration">场景插图</option>
            <option value="cover">封面画面</option>
            <option value="revision">插图修订</option>
          </select>
        </label>
        <label className="field-label">
          允许的信息
          <select
            aria-label="图片阅读边界"
            value={kind === "cover" ? "before" : edge}
            disabled={running || kind === "cover"}
            onChange={(e) => setEdge(e.target.value as typeof edge)}
          >
            <option value="after">截至所选段落之后</option>
            <option value="before">
              {kind === "cover" ? "开始阅读之前" : "截至所选段落之前"}
            </option>
          </select>
        </label>
      </div>
      {kind !== "cover" && availableRefs.length > 0 && (
        <fieldset className="visual-reference-list">
          <legend>已确认的本状态参考 · 最多 3 张</legend>
          {availableRefs.map((a) => (
            <label key={a.id} className="reference-option">
              <input
                type="checkbox"
                checked={refs.includes(a.id)}
                disabled={running || (!refs.includes(a.id) && refs.length >= 3)}
                onChange={() => setRefs(toggle(refs, a.id))}
              />
              <AssetImage
                asset={a}
                bytes={workspace.assetBytes?.[a.id]}
                alt="人物参考"
              />
              <span>{a.name}</span>
            </label>
          ))}
        </fieldset>
      )}
      <label className="field-label">
        本图构图
        <textarea
          aria-label="图片构图"
          maxLength={2000}
          rows={3}
          value={composition}
          disabled={running}
          onChange={(e) => setComposition(e.target.value)}
          placeholder={
            kind === "reference"
              ? "例如：半身正面，背景留白"
              : "例如：侧面中景，人物位于画面左侧"
          }
        />
      </label>
      <div className="visual-actions">
        <button
          className="primary-button"
          disabled={
            running ||
            !model ||
            connection?.accountType !== "chatgpt" ||
            (kind === "reference" && !stateId)
          }
          onClick={() => onImage(request)}
        >
          {running ? <LoaderCircle size={15} className="spin" /> : null}
          生成一张候选
        </button>
        <button
          className="secondary-button"
          disabled={running || !model || (kind === "reference" && !stateId)}
          onClick={() => void exportPrompt()}
        >
          导出提示词
        </button>
      </div>
      <details className="visual-details">
        <summary>制作限制</summary>
        <p className="muted">
          每次制作一张候选。同样输入最多尝试 3
          次，分析、参考与插图共用本书请求上限。图片质量与尺寸由订阅工具决定；取消仍可能占用额度。
        </p>
        <label className="check-label">
          <input
            type="checkbox"
            checked={repeat}
            onChange={(e) => setRepeat(e.target.checked)}
            disabled={running}
          />
          已核对记录，允许同样输入制作新候选
        </label>
      </details>
      {error && (
        <p role="alert" className="dialog-error">
          {error}
        </p>
      )}
      <div className="analysis-list-heading">
        <h3>图片候选与记录</h3>
      </div>
      {!tasks.length && kind !== "cover" && (
        <p className="muted">确认人物状态后，可制作主参考，再用于场景插图。</p>
      )}
      {importedRefs.map((a) => (
        <article className="visual-result" key={a.id}>
          <div className="visual-result-image">
            <AssetImage
              asset={a}
              bytes={workspace.assetBytes?.[a.id]}
              alt="导入人物参考候选"
            />
          </div>
          <div className="visual-result-info">
            <strong>{a.name}</strong>
            <span>
              {!generatedAssetCurrent(project, a)
                ? "设定变更，待复查"
                : a.review === "confirmed"
                  ? "已确认"
                  : "等待审阅"}
            </span>
            <p className="muted">用户导入</p>
            <button
              className="secondary-button"
              disabled={!generatedAssetCurrent(project, a)}
              onClick={() => {
                setReviewId(`asset:${a.id}`);
                setChecks([]);
                setCaption("");
                setNotes("");
              }}
            >
              审阅参考图
            </button>
          </div>
        </article>
      ))}
      {tasks.map((t) => {
        const a = project.assets.find((a) => a.id === t.resultAssetId);
        const current = imageTaskCurrent(project, t);
        return (
          <article className="visual-result" key={t.id}>
            {a && (
              <div className="visual-result-image">
                <AssetImage
                  asset={a}
                  bytes={workspace.assetBytes?.[a.id]}
                  alt="待审阅候选"
                />
              </div>
            )}
            <div className="visual-result-info">
              <strong>
                {t.kind === "reference"
                  ? "人物参考"
                  : t.kind === "cover"
                    ? "封面"
                    : t.kind === "revision"
                      ? "修订"
                      : "场景插图"}
              </strong>
              <span>
                {!current
                  ? "设定变更，待复查"
                  : t.review && a?.review === "confirmed"
                    ? "已确认"
                    : status[t.status]}
              </span>
              <p className="muted">
                {t.model} ·{" "}
                {t.imageCalls === null
                  ? "图片用量未知"
                  : `${t.imageCalls} 次图片调用`}
              </p>
              {t.message && <p>{t.message}</p>}
              {a && (
                <button
                  className="secondary-button"
                  disabled={!current}
                  onClick={() => {
                    setReviewId(t.id);
                    setChecks([]);
                    setCaption("");
                    setNotes("");
                  }}
                >
                  审阅图片
                </button>
              )}
            </div>
          </article>
        );
      })}
      {editing !== undefined && (
        <Dialog
          title={editing ? "修改人物状态" : "确认人物状态"}
          onClose={() => setEditing(undefined)}
        >
          <div className="dialog-body">
            <label className="field-label">
              状态名称
              <input
                aria-label="人物状态名称"
                maxLength={100}
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="例如：初见时的灰色外套"
              />
            </label>
            <label className="field-label">
              故事时间
              <input
                aria-label="人物状态故事时间"
                maxLength={300}
                value={storyTime}
                onChange={(e) => setStoryTime(e.target.value)}
                placeholder="未知"
              />
            </label>
            <p className="muted">
              从当前所选阅读位置开始使用。选择本状态适用的设定。
            </p>
            <fieldset className="state-evidence">
              <legend>已确认原文事实</legend>
              {entityFacts.map((f) => (
                <label className="check-label" key={f.id}>
                  <input
                    type="checkbox"
                    checked={selectedFacts.includes(f.id)}
                    onChange={() =>
                      setSelectedFacts(toggle(selectedFacts, f.id))
                    }
                  />
                  {f.value}
                </label>
              ))}
            </fieldset>
            <fieldset className="state-evidence">
              <legend>已确认艺术选择</legend>
              {art.length ? (
                art.map((c) => (
                  <label className="check-label" key={c.id}>
                    <input
                      type="checkbox"
                      checked={selectedChoices.includes(c.id)}
                      onChange={() =>
                        setSelectedChoices(toggle(selectedChoices, c.id))
                      }
                    />
                    {c.label}：{c.value}
                  </label>
                ))
              ) : (
                <p className="muted">可先保存人物的脸型、发色等艺术选择。</p>
              )}
            </fieldset>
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
              disabled={!label.trim()}
              onClick={() => {
                if (
                  change((p) =>
                    saveVisualState(
                      p,
                      {
                        entityId,
                        label,
                        storyTime: storyTime.trim() || null,
                        allowedFrom: at,
                        allowedUntil: editing?.allowedUntil || null,
                        factIds: selectedFacts,
                        artChoiceIds: selectedChoices,
                      },
                      editing?.id,
                    ),
                  )
                )
                  setEditing(undefined);
              }}
            >
              保存人物状态
            </button>
          </footer>
        </Dialog>
      )}
      {reviewAsset && reviewBoundary && (
        <Dialog title="审阅图片" onClose={() => setReviewId("")}>
          <div className="dialog-body image-review-body">
            <div className="review-image">
              <AssetImage
                asset={reviewAsset}
                bytes={workspace.assetBytes?.[reviewAsset.id]}
                alt="待确认图片"
              />
            </div>
            <fieldset className="state-evidence">
              <legend>逐项确认</legend>
              {imageReviewChecks.map((c) => (
                <label key={c} className="check-label">
                  <input
                    type="checkbox"
                    checked={checks.includes(c)}
                    onChange={() => setChecks(toggle(checks, c))}
                  />
                  {c}
                </label>
              ))}
            </fieldset>
            {reviewTask && (
              <label className="field-label">
                图注
                <input
                  aria-label="候选图注"
                  maxLength={1000}
                  value={caption}
                  onChange={(e) => setCaption(e.target.value)}
                  placeholder="可留空"
                />
              </label>
            )}
            {reviewTask && (
              <label className="field-label">
                审阅记录
                <textarea
                  aria-label="图片审阅记录"
                  maxLength={1000}
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </label>
            )}
            <p className="muted">
              最早使用位置：
              {
                project.chapters.find((c) => c.id === reviewBoundary.chapterId)
                  ?.title
              }
              ，所选段落{reviewBoundary.edge === "after" ? "之后" : "之前"}。
            </p>
            {error && <p role="alert">{error}</p>}
          </div>
          <footer className="dialog-actions">
            <button
              className="secondary-button"
              onClick={() => setReviewId("")}
            >
              返回
            </button>
            <button
              className="primary-button"
              disabled={checks.length !== 6}
              onClick={() => {
                if (
                  change((p) =>
                    reviewTask
                      ? reviewGeneratedImage(
                          p,
                          reviewTask.id,
                          checks,
                          reviewTask.boundary,
                          notes,
                          caption,
                        )
                      : reviewImportedReference(p, reviewAsset.id, checks),
                  )
                )
                  setReviewId("");
              }}
            >
              确认图片
            </button>
          </footer>
        </Dialog>
      )}
    </div>
  );
}
