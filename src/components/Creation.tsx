import { useMemo, useState } from "react";
import {
  BookOpen,
  ChevronLeft,
  Download,
  LoaderCircle,
  MoreHorizontal,
} from "lucide-react";
import type { Workspace } from "../core/model";
import type { CodexConnection } from "../platform/codex";
import type { CreationOptions } from "../platform/creation";
import {
  defaultReadingModel,
  observationsAt,
  readingEffort,
  safeNotesAt,
} from "../core/creation";
import { creationRecordCurrent } from "../core/creation-validity";
import { assetAllowedAt, illustrationReady } from "../core/media";
import { critiqueOutputSchema } from "../core/creation-schema";
import {
  DEFAULT_REQUEST_LIMIT,
  remainingRequests,
  requestCount,
  reservedRequests,
} from "../core/budget";
import AssetImage from "./AssetImage";
import BookPreview from "./BookPreview";
import BookCover from "./reader/BookCover";
import { LayoutControls } from "./LayoutPanel";
import type { LayoutChoices } from "../core/layout-schema";
import "../creation.css";

export default function Creation({
  workspace,
  chapterId,
  onChapter,
  connection,
  running,
  progress,
  stoppedRun,
  onRun,
  onRequestLimit,
  onLayout,
  onLayoutUse,
  onPause,
  onAccount,
  onLibrary,
  onRead,
  onEdit,
  onSave,
  onExport,
  onRetry,
}: {
  workspace: Workspace;
  chapterId: string;
  onChapter: (id: string) => void;
  connection?: CodexConnection;
  running: boolean;
  progress: string;
  // The run the book's request limit stopped, continued after raising it.
  stoppedRun?: CreationOptions;
  onRun: (options: CreationOptions) => void;
  onRequestLimit: (limit: number) => void;
  onLayout: (choices: LayoutChoices, revise: boolean, model: string) => void;
  onLayoutUse: (recordId: string | null) => void;
  onPause: () => void;
  onAccount: () => void;
  onLibrary: () => void;
  onRead: () => void;
  onEdit: () => void;
  onSave: () => void;
  onExport: () => void;
  onRetry: () => void;
}) {
  const p = workspace.project,
    chapter = p.chapters.find((c) => c.id === chapterId) || p.chapters[0];
  const [scope, setScope] = useState("chapter"),
    [kind, setKind] = useState<"scene" | "map">("scene");
  const [readingModel, setReadingModel] = useState(""),
    [imageModel, setImageModel] = useState(""),
    [reviewModel, setReviewModel] = useState("");
  const [blockId, setBlockId] = useState(""),
    [raisedLimit, setRaisedLimit] = useState<number>();
  const [search, setSearch] = useState(""),
    [visible, setVisible] = useState(160);
  const [tab, setTabState] = useState<"layout" | "illustrations">(() => {
    try {
      return localStorage.getItem("bookloom-creation-tab") === "illustrations"
        ? "illustrations"
        : "layout";
    } catch {
      return "layout";
    }
  });
  const setTab = (next: typeof tab) => {
    setTabState(next);
    try {
      localStorage.setItem("bookloom-creation-tab", next);
    } catch {
      /* The tab still switches without persistence. */
    }
  };
  const models = connection?.models || [];
  const mainModel = models.find((m) => m.isDefault)?.id || models[0]?.id || "";
  const selectedBlock =
    chapter.blocks.find((b) => b.id === blockId) || chapter.blocks.at(-1);
  const boundary = useMemo(
    () => ({
      chapterId: chapter.id,
      blockId: selectedBlock?.id,
      edge: "after" as const,
    }),
    [chapter.id, selectedBlock?.id],
  );
  const records = p.creation.records;
  const unknown = records.some((r) => r.status === "unknown");
  const limit = p.production.requestLimit,
    used = requestCount(p),
    reserved = reservedRequests(p),
    exhausted = remainingRequests(p) === 0;
  // Recomputed only when the book or insertion point changes, not on every
  // progress update or keystroke.
  const notes = useMemo(
    () =>
      safeNotesAt(
        p,
        p.creation.records.filter(
          (r) =>
            ["book", "section"].includes(r.role) && creationRecordCurrent(p, r),
        ),
        boundary,
        observationsAt(p, boundary),
      ),
    [p, boundary],
  );
  const cover = useMemo(() => {
    const asset = p.assets.find(
      (a) =>
        a.id === p.coverAssetId &&
        a.review === "confirmed" &&
        assetAllowedAt(p, a, null),
    );
    const bytes = asset && workspace.assetBytes?.[asset.id];
    return asset && bytes ? { mime: asset.mime, bytes } : undefined;
  }, [p, workspace.assetBytes]);
  const ready = useMemo(
    () => p.illustrations.filter((i) => illustrationReady(p, i)).length,
    [p],
  );
  const candidates = p.assets.filter(
    (a) => a.creation && a.review !== "confirmed",
  );
  const filtered = p.chapters.filter((c) => c.title.includes(search));
  const reader = readingModel || defaultReadingModel(models);
  const makeOptions = (): CreationOptions => ({
    readingModel: reader,
    readingEffort: readingEffort(models, reader),
    imageModel: imageModel || mainModel,
    reviewModel: reviewModel || mainModel,
    kind,
    boundaries:
      scope === "book"
        ? p.chapters
            .filter((c) => c.blocks.length)
            .map((c) => ({
              chapterId: c.id,
              blockId: c.blocks.at(-1)!.id,
              edge: "after",
            }))
        : [boundary],
  });
  const nextLimit =
    raisedLimit ??
    Math.min(10000, Math.max(limit, used + reserved) + DEFAULT_REQUEST_LIMIT);
  const limitReached = exhausted && !running && (
    <div className="creation-limit">
      <p>
        本书已用 {used} 次请求
        {reserved ? `，${reserved} 次留给计划` : ""}，达到上限 {limit} 次。
      </p>
      <label>
        新的上限
        <input
          type="number"
          min="1"
          max="10000"
          value={nextLimit}
          onChange={(e) => setRaisedLimit(Number(e.target.value))}
        />
      </label>
      <button
        className="quiet-button"
        disabled={
          !Number.isInteger(nextLimit) ||
          nextLimit <= used + reserved ||
          nextLimit > 10000
        }
        onClick={() => {
          onRequestLimit(nextLimit);
          setRaisedLimit(undefined);
          if (stoppedRun && tab === "illustrations") onRun(stoppedRun);
        }}
      >
        {stoppedRun && tab === "illustrations" ? "提高上限并继续" : "提高上限"}
      </button>
    </div>
  );
  return (
    <div className="creation-app">
      <header className="creation-header">
        <button className="quiet-button" onClick={onLibrary}>
          <ChevronLeft size={17} />
          书架
        </button>
        <span className="creation-book-title">{p.title}</span>
        <button className="quiet-button" onClick={onRead}>
          <BookOpen size={16} />
          阅读
        </button>
        <button className="quiet-button" onClick={onExport} disabled={running}>
          <Download size={16} />
          导出
        </button>
        <details className="creation-menu">
          <summary aria-label="更多操作">
            <MoreHorizontal size={20} />
          </summary>
          <div>
            <button onClick={onEdit}>编辑</button>
            <button onClick={onSave} disabled={running}>
              保存项目
            </button>
            <button onClick={onAccount} disabled={running}>
              账户与模型
            </button>
          </div>
        </details>
      </header>
      <aside className="creation-sidebar">
        <div className="creation-book">
          <BookCover title={p.title} author={p.author} cover={cover} small />
          <div>
            <h2 title={p.title}>{p.title}</h2>
            <p>{p.author || "作者未知"}</p>
          </div>
        </div>
        <nav className="creation-chapters" aria-label="创作章节">
          {p.chapters.length > 30 && (
            <input
              aria-label="搜索创作章节"
              placeholder="搜索章节"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setVisible(160);
              }}
            />
          )}
          {filtered.slice(0, visible).map((c) => (
            <button
              key={c.id}
              aria-current={c.id === chapter.id ? "page" : undefined}
              onClick={() => {
                onChapter(c.id);
                setBlockId("");
              }}
            >
              {c.title}
            </button>
          ))}
          {filtered.length > visible && (
            <button onClick={() => setVisible((v) => v + 160)}>
              显示更多章节
            </button>
          )}
        </nav>
      </aside>
      <main className="creation-preview">
        <select
          className="creation-mobile-chapter"
          aria-label="选择创作章节"
          value={chapter.id}
          onChange={(e) => {
            onChapter(e.target.value);
            setBlockId("");
          }}
        >
          {p.chapters.map((c) => (
            <option key={c.id} value={c.id}>
              {c.title}
            </option>
          ))}
        </select>
        <BookPreview workspace={workspace} chapterId={chapter.id} />
      </main>
      <aside className="creation-controls">
        <h1>创作</h1>
        <div className="creation-tabs" role="tablist" aria-label="创作内容">
          {(
            [
              ["layout", "排版"],
              ["illustrations", "插图"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              role="tab"
              aria-selected={tab === value}
              onClick={() => setTab(value)}
            >
              {label}
            </button>
          ))}
        </div>
        {tab === "layout" ? (
          <>
            <LayoutControls
              project={p}
              connected={connection?.accountType === "chatgpt"}
              running={running}
              unknown={unknown}
              progress={progress}
              onLayout={(choices, revise) =>
                onLayout(choices, revise, mainModel)
              }
              onUse={onLayoutUse}
              onAccount={onAccount}
              onPause={onPause}
              onRetry={onRetry}
            />
            {limitReached}
          </>
        ) : (
          <>
            <label>
              插图范围
              <select
                disabled={running}
                value={scope}
                onChange={(e) => setScope(e.target.value)}
              >
                <option value="chapter">当前章节</option>
                <option value="book">全书 · 每章一张</option>
              </select>
            </label>
            {connection?.accountType === "chatgpt" ? (
              <button
                className="primary-button creation-primary"
                disabled={running || unknown || !selectedBlock}
                onClick={() => onRun(makeOptions())}
              >
                {running ? (
                  <LoaderCircle size={16} className="spinner" />
                ) : null}
                {running ? "生成中" : "生成插图"}
              </button>
            ) : (
              <button
                className="primary-button creation-primary"
                onClick={onAccount}
              >
                连接 ChatGPT
              </button>
            )}
            {running && (
              <button className="quiet-button creation-pause" onClick={onPause}>
                暂停
              </button>
            )}
            {progress && (
              <p className="creation-progress" role="status">
                {progress}
              </p>
            )}
            <p className="creation-count">
              {ready} 张插图
              {!exhausted && (
                <span className="creation-budget">
                  已用 {used} / {limit} 次请求
                </span>
              )}
            </p>
            {limitReached}
            {unknown && (
              <div className="creation-unknown">
                <p>上次请求中断，可能已计入订阅用量。</p>
                <button
                  className="quiet-button"
                  disabled={running}
                  onClick={onRetry}
                >
                  已确认，可以重试
                </button>
              </div>
            )}
            <details className="creation-settings">
              <summary>设置</summary>
              <div>
                <label>
                  图片类型
                  <select
                    disabled={running}
                    value={kind}
                    onChange={(e) => setKind(e.target.value as "scene" | "map")}
                  >
                    <option value="scene">剧情插图</option>
                    <option value="map">地图</option>
                  </select>
                </label>
                {scope === "chapter" && (
                  <label>
                    插入位置
                    <select
                      disabled={running}
                      value={selectedBlock?.id || ""}
                      onChange={(e) => setBlockId(e.target.value)}
                    >
                      {chapter.blocks.map((b, i) => (
                        <option key={b.id} value={b.id}>
                          {i + 1} · {b.text.slice(0, 22)}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <label>
                  分析模型
                  <select
                    disabled={running}
                    value={readingModel || defaultReadingModel(models)}
                    onChange={(e) => setReadingModel(e.target.value)}
                  >
                    {models.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  图片模型
                  <select
                    disabled={running}
                    value={imageModel || mainModel}
                    onChange={(e) => setImageModel(e.target.value)}
                  >
                    {models.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  检查模型
                  <select
                    disabled={running}
                    value={reviewModel || mainModel}
                    onChange={(e) => setReviewModel(e.target.value)}
                  >
                    {models.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  本书请求上限
                  <input
                    disabled={running}
                    type="number"
                    min="1"
                    max="10000"
                    value={limit}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      if (Number.isInteger(n) && n >= 1 && n <= 10000)
                        onRequestLimit(n);
                    }}
                  />
                </label>
              </div>
            </details>
            {!!notes.length && (
              <details className="creation-notes">
                <summary>画面设定</summary>
                {[
                  ...new Map(
                    notes.map((n) => [`${n.subject}:${n.detail}`, n]),
                  ).values(),
                ]
                  .slice(0, 40)
                  .map((n, i) => (
                    <p key={i}>
                      <strong>{n.subject}</strong>
                      {n.detail}
                    </p>
                  ))}
              </details>
            )}
            {!!candidates.length && (
              <details className="creation-results">
                <summary>待处理图片 · {candidates.length}</summary>
                {candidates.map((a) => {
                  const critic = records.find(
                      (r) => r.id === a.creation?.criticId,
                    ),
                    review = critiqueOutputSchema.safeParse(critic?.result);
                  return (
                    <div key={a.id}>
                      <AssetImage
                        asset={a}
                        bytes={workspace.assetBytes?.[a.id]}
                        alt="待处理插图"
                      />
                      <p>
                        {review.success
                          ? review.data.issues.join("；") || "图片检查未通过。"
                          : "图片检查尚未完成。"}
                      </p>
                      <button
                        className="quiet-button"
                        disabled={
                          running ||
                          unknown ||
                          connection?.accountType !== "chatgpt"
                        }
                        onClick={() => {
                          const paint = records.find(
                            (r) => r.id === a.creation?.recordId,
                          );
                          // An image whose check never ran is checked again
                          // instead of requesting another image.
                          const unchecked =
                            !a.creation?.criticId &&
                            a.byteLength <= 6 * 1024 * 1024;
                          if (paint?.boundary)
                            onRun({
                              ...makeOptions(),
                              boundaries: [paint.boundary],
                              kind: a.role === "map" ? "map" : "scene",
                              ...(unchecked
                                ? { imageModel: paint.model }
                                : { redoAssetId: a.id }),
                            });
                        }}
                      >
                        重新生成
                      </button>
                    </div>
                  );
                })}
              </details>
            )}
            {!!records.length && (
              <details className="creation-records">
                <summary>记录</summary>
                {records
                  .slice(-30)
                  .reverse()
                  .map((r) => (
                    <p key={r.id}>
                      <span>{r.label}</span>
                      <small>
                        {r.status === "completed"
                          ? "已完成"
                          : r.status === "running"
                            ? "进行中"
                            : r.message || "未完成"}
                      </small>
                    </p>
                  ))}
              </details>
            )}
          </>
        )}
      </aside>
    </div>
  );
}
