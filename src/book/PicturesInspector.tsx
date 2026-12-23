import { useMemo, useState } from "react";
import { ChevronRight, LoaderCircle } from "lucide-react";
import type { App } from "../app/useApp";
import AssetImage from "../components/AssetImage";
import MediaPanel from "../components/MediaPanel";
import RequestLimit from "../components/RequestLimit";
import { requestCount } from "../core/budget";
import {
  defaultReadingModel,
  observationsAt,
  readingEffort,
  safeNotesAt,
} from "../core/creation";
import { critiqueOutputSchema } from "../core/creation-schema";
import { creationRecordCurrent } from "../core/creation-validity";
import { illustrationReady } from "../core/media";
import type { Workspace } from "../core/model";
import type { CreationOptions } from "../platform/creation";
import { Row, Section, ToggleGroup } from "../ui/controls";

export type PicturesTab = "create" | "files";

// Pictures made for the book, and pictures brought in from files.
export default function PicturesInspector({
  app,
  workspace,
  tab,
  picked,
  onFacts,
}: {
  app: App;
  workspace: Workspace;
  tab: PicturesTab;
  // The paragraph chosen on the page.
  picked: string;
  onFacts: () => void;
}) {
  const p = workspace.project;
  const chapter =
    p.chapters.find((c) => c.id === app.chapterId) || p.chapters[0];
  return (
    <>
      {tab === "create" ? (
        <CreatePictures
          app={app}
          workspace={workspace}
          chapterId={chapter.id}
          picked={picked}
        />
      ) : (
        <MediaPanel
          workspace={workspace}
          chapter={chapter}
          picked={picked}
          busy={!!app.busy}
          run={app.run}
          getWorkspace={() => app.workspaceRef.current!}
          onChange={app.commit}
          onProject={app.applyProject}
          onWorkspace={app.replaceWorkspace}
        />
      )}
      <Section>
        <button type="button" className="nav-row" onClick={onFacts}>
          <span>小说设定</span>
          <ChevronRight size={16} />
        </button>
      </Section>
    </>
  );
}

export function CreatePictures({
  app,
  workspace,
  chapterId,
  picked,
}: {
  app: Pick<
    App,
    | "connection"
    | "running"
    | "progress"
    | "stoppedRun"
    | "applyProject"
    | "createIllustrations"
    | "pauseCreation"
    | "allowRetry"
    | "setModal"
  >;
  workspace: Workspace;
  chapterId: string;
  picked: string;
}) {
  const p = workspace.project;
  const chapter = p.chapters.find((c) => c.id === chapterId) || p.chapters[0];
  const { connection, running, progress } = app;
  const [scope, setScope] = useState<"chapter" | "book">("chapter");
  const [kind, setKind] = useState<"scene" | "map">("scene");
  const [readingModel, setReadingModel] = useState("");
  const [imageModel, setImageModel] = useState("");
  const [reviewModel, setReviewModel] = useState("");
  const [chosen, setChosen] = useState("");
  const [seen, setSeen] = useState("");
  // A paragraph clicked on the page replaces one chosen from the list.
  if (picked !== seen) {
    setSeen(picked);
    if (picked) setChosen(picked);
  }
  const models = connection?.models || [];
  const connected = connection?.accountType === "chatgpt";
  const mainModel = models.find((m) => m.isDefault)?.id || models[0]?.id || "";
  const block =
    chapter.blocks.find((b) => b.id === chosen) || chapter.blocks.at(-1);
  const boundary = useMemo(
    () => ({
      chapterId: chapter.id,
      blockId: block?.id,
      edge: "after" as const,
    }),
    [chapter.id, block?.id],
  );
  const records = p.creation.records;
  const unknown = records.some((r) => r.status === "unknown");
  const limit = p.production.requestLimit,
    used = requestCount(p);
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
  const ready = useMemo(
    () => p.illustrations.filter((i) => illustrationReady(p, i)).length,
    [p],
  );
  const candidates = p.assets.filter(
    (a) => a.creation && a.review !== "confirmed",
  );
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
  const run = (options: CreationOptions) =>
    void app.createIllustrations(options);
  const modelRow = (
    label: string,
    value: string,
    onChange: (id: string) => void,
  ) => (
    <Row label={label}>
      <select
        aria-label={label}
        disabled={running}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {models.map((m) => (
          <option key={m.id} value={m.id}>
            {m.name}
          </option>
        ))}
      </select>
    </Row>
  );
  return (
    <>
      <Section title="生成插图">
        <Row label="范围">
          <ToggleGroup
            label="插图范围"
            disabled={running}
            value={scope}
            options={[
              { value: "chapter", label: "本章" },
              { value: "book", label: "全书每章" },
            ]}
            onChange={setScope}
          />
        </Row>
        <Row label="类型">
          <ToggleGroup
            label="图片类型"
            disabled={running}
            value={kind}
            options={[
              { value: "scene", label: "剧情" },
              { value: "map", label: "地图" },
            ]}
            onChange={setKind}
          />
        </Row>
        {scope === "chapter" && (
          <label className="field-label">
            放在段落之后
            <select
              aria-label="插入位置"
              disabled={running}
              value={block?.id || ""}
              onChange={(e) => setChosen(e.target.value)}
            >
              {chapter.blocks.map((b, i) => (
                <option key={b.id} value={b.id}>
                  {i + 1} · {b.text.trim().slice(0, 22)}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="inspector-action">
          {!connected ? (
            <button
              type="button"
              className="primary-button"
              onClick={() => app.setModal("account")}
            >
              连接 ChatGPT
            </button>
          ) : running ? (
            <button
              type="button"
              className="secondary-button"
              onClick={app.pauseCreation}
            >
              <LoaderCircle size={16} className="spinner" />
              暂停
            </button>
          ) : (
            <button
              type="button"
              className="primary-button"
              disabled={unknown || !block}
              onClick={() => run(makeOptions())}
            >
              生成插图
            </button>
          )}
        </div>
        {progress && (
          <p className="section-note" role="status">
            {progress}
          </p>
        )}
        <RequestLimit app={app} project={p} stoppedRun={app.stoppedRun} />
        {unknown && (
          <div className="request-limit">
            <p>上次请求中断，可能已计入订阅用量。</p>
            <button
              type="button"
              className="secondary-button"
              disabled={running}
              onClick={() => app.allowRetry()}
            >
              已确认，可以重试
            </button>
          </div>
        )}
        <p className="picture-count">
          <span>{ready} 张插图</span>
          <span>
            已用 {used} / {limit} 次请求
          </span>
        </p>
      </Section>
      {!!candidates.length && (
        <Section title={`待处理图片 ${candidates.length}`}>
          {candidates.map((a) => {
            const critic = records.find((r) => r.id === a.creation?.criticId),
              review = critiqueOutputSchema.safeParse(critic?.result);
            return (
              <div className="candidate" key={a.id}>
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
                  type="button"
                  className="secondary-button"
                  disabled={running || unknown || !connected}
                  onClick={() => {
                    const paint = records.find(
                      (r) => r.id === a.creation?.recordId,
                    );
                    // An image whose check never ran is checked again instead
                    // of requesting another image.
                    const unchecked =
                      !a.creation?.criticId && a.byteLength <= 6 * 1024 * 1024;
                    if (paint?.boundary)
                      run({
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
        </Section>
      )}
      <section className="section">
        <details className="expander">
          <summary>模型与请求上限</summary>
          {modelRow("分析模型", reader, setReadingModel)}
          {modelRow("图片模型", imageModel || mainModel, setImageModel)}
          {modelRow("检查模型", reviewModel || mainModel, setReviewModel)}
          <Row label="本书请求上限">
            <input
              aria-label="本书请求上限"
              disabled={running}
              type="number"
              min="1"
              max="10000"
              value={limit}
              onChange={(e) => {
                const n = Number(e.target.value);
                if (Number.isInteger(n) && n >= 1 && n <= 10000)
                  app.applyProject((p) => ({
                    ...p,
                    production: { ...p.production, requestLimit: n },
                  }));
              }}
            />
          </Row>
        </details>
        {!!notes.length && (
          <details className="expander picture-notes">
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
        {!!records.length && (
          <details className="expander">
            <summary>最近任务</summary>
            {records
              .slice(-30)
              .reverse()
              .map((r) => (
                <p className="record" key={r.id}>
                  <span>{r.label}</span>
                  <small>
                    {r.status === "completed"
                      ? "已完成"
                      : r.status === "running"
                        ? "生成中"
                        : r.message || "未完成"}
                  </small>
                </p>
              ))}
          </details>
        )}
      </section>
    </>
  );
}
