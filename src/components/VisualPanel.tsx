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
  mergedFactsHidden,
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
import PositionSelect from "./PositionSelect";
import IdentityDialog from "./IdentityDialog";
import {
  affectedImages,
  entityNameAt,
  updateArtChoice,
} from "../core/identities";

export default function VisualPanel({
  workspace,
  chapter,
  boundary,
  model,
  connection,
  running,
  onImage,
  onPlanImage,
  onImportReference,
  onRebindReference,
  onChange,
}: {
  workspace: Workspace;
  chapter: Chapter;
  boundary: ContentPosition;
  model: string;
  connection?: CodexConnection;
  running: boolean;
  onImage: (request: ImageRequest) => void;
  onPlanImage: (request: ImageRequest) => Promise<void>;
  onImportReference: (
    name: string,
    bytes: Uint8Array,
    entityId: string,
    stateId: string,
    boundary: ContentPosition,
  ) => Promise<void>;
  onRebindReference: (
    assetId: string,
    entityId: string,
    stateId: string,
    earliest: ContentPosition,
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
  const [identityOpen, setIdentityOpen] = useState(false);
  const [stateFrom, setStateFrom] = useState<ContentPosition>(boundary);
  const [stateUntil, setStateUntil] = useState<ContentPosition | null>(null);
  const [artEditing, setArtEditing] =
    useState<Project["knowledge"]["artChoices"][number]>();
  const [artFrom, setArtFrom] = useState<ContentPosition>(boundary);
  const [editArtLabel, setEditArtLabel] = useState("");
  const [editArtValue, setEditArtValue] = useState("");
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
  const hiddenAt = mergedFactsHidden(project, entityId, at);
  const entityFacts = facts.filter(
    (f) => f.entityId === entityId && !hiddenAt.has(f.id),
  );
  const hiddenFrom = mergedFactsHidden(project, entityId, stateFrom);
  const stateFacts = factsAt(project, stateFrom).filter(
    (f) =>
      f.entityId === entityId &&
      f.certainty === "explicit" &&
      !hiddenFrom.has(f.id),
  );
  const stateChoices = choicesAt(project, stateFrom, entityId).filter(
    (c) => c.entityId === entityId,
  );
  const art = choicesAt(project, at, entityId || undefined).filter(
    (c) => c.entityId === entityId,
  );
  const editedFacts = project.knowledge.facts.filter(
    (f) =>
      stateFacts.some((v) => v.id === f.id) || selectedFacts.includes(f.id),
  );
  const editedChoices = project.knowledge.artChoices.filter(
    (c) =>
      stateChoices.some((v) => v.id === c.id) || selectedChoices.includes(c.id),
  );
  function stateUpdate(p: Project) {
    return saveVisualState(
      p,
      {
        entityId,
        label,
        storyTime: storyTime.trim() || null,
        allowedFrom: stateFrom,
        allowedUntil: stateUntil,
        factIds: selectedFacts,
        artChoiceIds: selectedChoices,
      },
      editing?.id,
    );
  }
  let stateImpact: ReturnType<typeof affectedImages> = [];
  if (editing !== undefined && label.trim()) {
    try {
      stateImpact = affectedImages(project, stateUpdate(project));
    } catch {
      /* Show validation when saving. */
    }
  }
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
      !!a.reference &&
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
  async function rebind(assetId: string) {
    setImporting(true);
    try {
      await onRebindReference(assetId, entityId, stateId, at);
    } catch (e) {
      setError(e instanceof Error ? e.message : "参考复查未完成。");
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
    setStateFrom(state?.allowedFrom || at);
    setStateUntil(state?.allowedUntil || null);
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
                    {entityNameAt(project, e.id, at)}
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
            <button
              className="quiet-button"
              disabled={!entityId || running}
              onClick={() => setIdentityOpen(true)}
            >
              校正人物身份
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
            <summary>人物状态与版本</summary>
            {project.knowledge.visualStates
              .filter(
                (s) =>
                  s.entityId === entityId &&
                  (resolvePosition(project, s.allowedFrom)?.ordinal ??
                    Infinity) <= (resolvePosition(project, at)?.ordinal ?? -1),
              )
              .map((s) => (
                <div key={s.id} className="state-version-row">
                  <span>
                    {s.label} · v{s.version}
                    {!s.confirmed
                      ? " · 待确认"
                      : !states.some((v) => v.id === s.id)
                        ? " · 超出适用范围"
                        : ""}
                  </span>
                  <button
                    className="quiet-button"
                    disabled={running}
                    aria-label={`编辑状态 ${s.label}`}
                    onClick={() => edit(s)}
                  >
                    修改
                  </button>
                </div>
              ))}
          </details>
          <details className="visual-details">
            <summary>人物艺术选择与别名</summary>
            {entityFacts.map((f) => (
              <p key={f.id} className="muted">
                原文 · {f.value}
              </p>
            ))}
            {art.map((c) => (
              <p key={c.id} className="art-choice-line">
                艺术选择 · {c.label}：{c.value}
                <button
                  className="quiet-button"
                  disabled={running}
                  aria-label={`修改艺术选择 ${c.label}`}
                  onClick={() => {
                    setArtEditing(c);
                    setArtFrom(c.allowedFrom);
                    setEditArtLabel(c.label);
                    setEditArtValue(c.value);
                    setError("");
                  }}
                >
                  <Pencil size={14} />
                </button>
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
            importing ||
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
          disabled={
            running || importing || !model || (kind === "reference" && !stateId)
          }
          onClick={async () => {
            setImporting(true);
            setError("");
            try {
              await onPlanImage(request);
            } catch (e) {
              setError(e instanceof Error ? e.message : "无法加入计划。");
            } finally {
              setImporting(false);
            }
          }}
        >
          加入制作计划
        </button>
        <button
          className="secondary-button"
          disabled={
            running || importing || !model || (kind === "reference" && !stateId)
          }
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
            <p className="muted">
              {a.reference?.reboundFrom ? "旧图复查" : "用户导入"}
              {(a.reference?.entityId !== entityId ||
                a.reference?.stateId !== stateId) &&
                " · 属于其他人物状态"}
            </p>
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
            {(!generatedAssetCurrent(project, a) ||
              a.reference?.entityId !== entityId ||
              a.reference?.stateId !== stateId) && (
              <button
                className="quiet-button"
                disabled={!stateId || running || importing}
                onClick={() => void rebind(a.id)}
              >
                绑定当前状态复查
              </button>
            )}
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
              {a && kind !== "cover" && (
                <button
                  className="quiet-button"
                  disabled={
                    !stateId || running || importing || a.role === "cover"
                  }
                  aria-label={`作为新参考复查 ${a.name}`}
                  onClick={() => void rebind(a.id)}
                >
                  作为新参考复查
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
          wide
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
            <label className="check-label">
              <input
                type="checkbox"
                aria-label="限制状态最晚位置"
                checked={stateUntil !== null}
                onChange={(e) => setStateUntil(e.target.checked ? at : null)}
              />
              限定最晚使用位置
            </label>
            <div className={stateUntil ? "state-ranges" : ""}>
              <PositionSelect
                project={project}
                label="最早使用位置"
                value={stateFrom}
                onChange={setStateFrom}
              />
              {stateUntil && (
                <PositionSelect
                  project={project}
                  label="最晚使用位置"
                  value={stateUntil}
                  onChange={setStateUntil}
                />
              )}
            </div>
            <fieldset className="state-evidence">
              <legend>已确认原文事实</legend>
              {editedFacts.map((f) => (
                <label className="check-label" key={f.id}>
                  <input
                    type="checkbox"
                    checked={selectedFacts.includes(f.id)}
                    onChange={() =>
                      setSelectedFacts(toggle(selectedFacts, f.id))
                    }
                  />
                  {f.value}
                  {!stateFacts.some((v) => v.id === f.id) && (
                    <span className="muted"> · 此位置或人物不可用</span>
                  )}
                </label>
              ))}
            </fieldset>
            <fieldset className="state-evidence">
              <legend>已确认艺术选择</legend>
              {editedChoices.length ? (
                editedChoices.map((c) => (
                  <label className="check-label" key={c.id}>
                    <input
                      type="checkbox"
                      checked={selectedChoices.includes(c.id)}
                      onChange={() =>
                        setSelectedChoices(toggle(selectedChoices, c.id))
                      }
                    />
                    {c.label}：{c.value}
                    {!stateChoices.some((v) => v.id === c.id) && (
                      <span className="muted"> · 此位置或人物不可用</span>
                    )}
                  </label>
                ))
              ) : (
                <p className="muted">可先保存人物的脸型、发色等艺术选择。</p>
              )}
            </fieldset>
            {stateImpact.length > 0 && (
              <details open>
                <summary>{stateImpact.length} 张图片需要复查</summary>
                <ul>
                  {stateImpact.map((a) => (
                    <li key={a.id}>{a.name}</li>
                  ))}
                </ul>
              </details>
            )}
            {editing && editing.history.length > 0 && (
              <details>
                <summary>已保存 {editing.history.length} 个旧版本</summary>
                <ul>
                  {editing.history
                    .slice()
                    .reverse()
                    .map((s) => (
                      <li key={s.version}>
                        v{s.version} · {s.label} ·{" "}
                        {s.storyTime || "故事时间未知"}
                      </li>
                    ))}
                </ul>
              </details>
            )}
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
                if (change(stateUpdate)) setEditing(undefined);
              }}
            >
              保存人物状态
            </button>
          </footer>
        </Dialog>
      )}
      {identityOpen && (
        <IdentityDialog
          project={project}
          entityId={entityId}
          boundary={at}
          onChange={onChange}
          onClose={() => setIdentityOpen(false)}
        />
      )}
      {artEditing && (
        <Dialog title="修改艺术选择" onClose={() => setArtEditing(undefined)}>
          <div className="dialog-body">
            <label className="field-label">
              名称
              <input
                aria-label="修改艺术选择名称"
                value={editArtLabel}
                maxLength={100}
                onChange={(e) => setEditArtLabel(e.target.value)}
              />
            </label>
            <label className="field-label">
              内容
              <input
                aria-label="修改艺术选择内容"
                value={editArtValue}
                maxLength={1000}
                onChange={(e) => setEditArtValue(e.target.value)}
              />
            </label>
            <PositionSelect
              project={project}
              label="艺术选择最早位置"
              value={artFrom}
              onChange={setArtFrom}
            />
            <p className="muted">
              旧版本与图片保留，依赖这一选择的素材需要复查。
            </p>
            {error && <p role="alert">{error}</p>}
          </div>
          <footer className="dialog-actions">
            <button
              className="secondary-button"
              onClick={() => setArtEditing(undefined)}
            >
              返回
            </button>
            <button
              className="primary-button"
              disabled={!editArtLabel.trim() || !editArtValue.trim()}
              onClick={() => {
                if (
                  change((p) =>
                    updateArtChoice(
                      p,
                      artEditing.id,
                      editArtLabel,
                      editArtValue,
                      artFrom,
                    ),
                  )
                )
                  setArtEditing(undefined);
              }}
            >
              保存艺术选择修改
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
