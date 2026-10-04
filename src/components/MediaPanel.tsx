import { useRef, useState } from "react";
import { ImagePlus, Trash2 } from "lucide-react";
import type { Chapter, Project, Workspace } from "../core/model";
import type {
  ContentPosition,
  ImageAsset,
  Illustration,
} from "../core/media-schema";
import {
  addImageAsset,
  assetAllowedAt,
  chapterIllustrations,
  attachIllustration,
  imageDimensions,
  illustrationReady,
  moveIllustration,
  resolvePosition,
} from "../core/media";
import { isTauri, pickDesktopFile } from "../platform/files";
import AssetImage from "./AssetImage";

export default function MediaPanel({
  workspace,
  chapter,
  busy,
  getWorkspace,
  onWorkspace,
  onChange,
  onProject,
  run,
}: {
  workspace: Workspace;
  chapter: Chapter;
  busy: boolean;
  getWorkspace: () => Workspace;
  onWorkspace: (workspace: Workspace) => void;
  onChange: (label: string, change: (project: Project) => void) => void;
  onProject: (change: (project: Project) => Project) => void;
  run: (message: string, action: () => Promise<void>) => Promise<void>;
}) {
  const { project } = workspace;
  const input = useRef<HTMLInputElement>(null);
  const role = useRef<"cover" | "illustration">("illustration");
  const [blockId, setBlockId] = useState("");
  const [expanded, setExpanded] = useState<string[]>([]);
  const position: ContentPosition = {
    chapterId: chapter.id,
    blockId:
      blockId && chapter.blocks.some((block) => block.id === blockId)
        ? blockId
        : chapter.blocks[0]?.id,
    edge: "after",
  };
  const cover = project.assets.find(
    (asset) => asset.id === project.coverAssetId,
  );
  const illustrations = chapterIllustrations(project, chapter.id);
  async function importImage(name: string, bytes: Uint8Array) {
    const dimensions = await imageDimensions(bytes);
    let next = await addImageAsset(
      getWorkspace(),
      name,
      bytes,
      dimensions,
      role.current,
    );
    const asset = next.project.assets.at(-1)!;
    if (role.current === "illustration")
      next = {
        ...next,
        project: attachIllustration(next.project, asset.id, position),
      };
    onWorkspace(next);
    setExpanded((items) => [...items, asset.id]);
  }
  async function choose(nextRole: "cover" | "illustration") {
    role.current = nextRole;
    (document.activeElement as HTMLElement | null)?.blur();
    if (isTauri())
      await run("正在选择图片…", async () => {
        const file = await pickDesktopFile(["png", "jpg", "jpeg"]);
        if (file) await importImage(file.name, file.bytes);
      });
    else input.current?.click();
  }
  function assetEditor(asset: ImageAsset, illustration?: Illustration) {
    const allowed = assetAllowedAt(
      project,
      asset,
      illustration?.position || null,
    );
    const location =
      illustration && resolvePosition(project, illustration.position);
    const shown = expanded.includes(asset.id) || allowed;
    return (
      <div className="media-entry" key={illustration?.id || asset.id}>
        <div className="asset-preview">
          {shown ? (
            <AssetImage
              asset={asset}
              bytes={workspace.assetBytes?.[asset.id]}
              alt="待审阅图片"
            />
          ) : (
            <button
              className="quiet-button"
              onClick={() => setExpanded([...expanded, asset.id])}
            >
              审阅原图（可能含后续剧情）
            </button>
          )}
        </div>
        <div className="media-entry-heading">
          <strong>{shown ? asset.name : "待审阅图片"}</strong>
          <span>
            {asset.review === "confirmed" &&
            (!illustration || illustrationReady(project, illustration))
              ? "已确认"
              : "待审阅"}
          </span>
        </div>
        {shown && (
          <>
            <label className="select-label">
              图片剧情范围
              <select
                aria-label={`图片剧情范围 ${asset.id}`}
                value={asset.knowledge}
                onChange={(event) =>
                  onChange("修改图片剧情范围", (draft) => {
                    const current = draft.assets.find(
                      (item) => item.id === asset.id,
                    )!;
                    current.knowledge = event.target
                      .value as ImageAsset["knowledge"];
                    current.revealedAt =
                      current.knowledge === "position"
                        ? structuredClone(illustration?.position || position)
                        : null;
                    current.review = "needs-review";
                  })
                }
              >
                <option value="unreviewed">请选择剧情范围</option>
                <option value="no-spoilers">不包含剧情信息</option>
                <option value="position">截至插入位置</option>
              </select>
            </label>
            {asset.knowledge === "position" && (
              <p className="media-note">
                最早位置：
                {project.chapters.find(
                  (item) =>
                    item.id ===
                    resolvePosition(project, asset.revealedAt!)?.chapterId,
                )?.title || "位置需复查"}
                {asset.revealedAt?.blockId
                  ? ` · 第 ${(project.chapters.find((item) => item.id === resolvePosition(project, asset.revealedAt!)?.chapterId)?.blocks.findIndex((block) => block.id === asset.revealedAt?.blockId) ?? -1) + 1} 段${asset.revealedAt.edge === "after" ? "之后" : "之前"}`
                  : ""}
              </p>
            )}
            <details className="media-provenance">
              <summary>图片来源与使用说明</summary>
              {(
                [
                  ["source", "图片来源"],
                  ["license", "使用说明"],
                ] as const
              ).map(([key, label]) => (
                <label className="field-label" key={key}>
                  {label}
                  <input
                    aria-label={`${label} ${asset.id}`}
                    key={`${asset.id}:${key}:${asset[key]}`}
                    defaultValue={asset[key]}
                    maxLength={1000}
                    onBlur={(event) => {
                      if (event.target.value !== asset[key])
                        onChange("记录图片来源与使用说明", (draft) => {
                          draft.assets.find((item) => item.id === asset.id)![
                            key
                          ] = event.target.value;
                        });
                    }}
                  />
                </label>
              ))}
            </details>
            {illustration && (
              <>
                <label className="select-label">
                  插入位置
                  <select
                    aria-label={`插图位置 ${illustration.id}`}
                    value={location?.block?.id || "chapter-start"}
                    onChange={(event) =>
                      onProject((current) =>
                        moveIllustration(current, illustration.id, {
                          chapterId: chapter.id,
                          blockId:
                            event.target.value === "chapter-start"
                              ? undefined
                              : event.target.value,
                          edge:
                            event.target.value === "chapter-start"
                              ? "before"
                              : illustration.position.edge,
                        }),
                      )
                    }
                  >
                    <option value="chapter-start">章首</option>
                    {chapter.blocks.map((block, index) => (
                      <option key={block.id} value={block.id}>
                        第 {index + 1} 段 · {block.text.trim().slice(0, 16)}
                      </option>
                    ))}
                  </select>
                </label>
                {illustration.position.blockId && (
                  <label className="select-label">
                    段落前后
                    <select
                      aria-label={`插图前后 ${illustration.id}`}
                      value={illustration.position.edge}
                      onChange={(event) =>
                        onProject((current) =>
                          moveIllustration(current, illustration.id, {
                            ...illustration.position,
                            edge: event.target.value as "before" | "after",
                          }),
                        )
                      }
                    >
                      <option value="after">放在段落之后</option>
                      <option value="before">放在段落之前</option>
                    </select>
                  </label>
                )}
                <label className="field-label">
                  图注
                  <input
                    aria-label={`插图图注 ${illustration.id}`}
                    key={`${illustration.id}:${illustration.caption}`}
                    defaultValue={illustration.caption}
                    maxLength={1000}
                    onBlur={(event) => {
                      if (event.target.value !== illustration.caption)
                        onChange("修改图注，待复查", (draft) => {
                          const item = draft.illustrations.find(
                            (item) => item.id === illustration.id,
                          )!;
                          item.caption = event.target.value;
                          item.review = "needs-review";
                        });
                    }}
                  />
                </label>
                <label className="field-label">
                  图片描述
                  <input
                    aria-label={`插图描述 ${illustration.id}`}
                    key={`${illustration.id}:${illustration.alt}`}
                    defaultValue={illustration.alt}
                    placeholder="供无法显示图片时阅读"
                    maxLength={1000}
                    onBlur={(event) => {
                      if (event.target.value !== illustration.alt)
                        onChange("修改图片描述，待复查", (draft) => {
                          const item = draft.illustrations.find(
                            (item) => item.id === illustration.id,
                          )!;
                          item.alt = event.target.value;
                          item.review = "needs-review";
                        });
                    }}
                  />
                </label>
              </>
            )}
            {!allowed && asset.knowledge !== "unreviewed" && (
              <p className="media-warning">
                图片的位置早于其剧情范围，请移动图片或重新确认剧情范围。
              </p>
            )}
            <button
              className="secondary-button"
              disabled={busy || asset.knowledge === "unreviewed" || !allowed}
              onClick={() =>
                onChange("确认图片与剧情范围", (draft) => {
                  draft.assets.find((item) => item.id === asset.id)!.review =
                    "confirmed";
                  if (illustration) {
                    const item = draft.illustrations.find(
                      (item) => item.id === illustration.id,
                    )!;
                    item.review = "confirmed";
                    item.anchorText = resolvePosition(draft, item.position)
                      ?.block?.text;
                  }
                })
              }
            >
              确认使用图片
            </button>
          </>
        )}
        <button
          className="quiet-button remove-media"
          disabled={busy}
          onClick={() =>
            onChange(illustration ? "移除插图位置" : "移除封面", (draft) => {
              if (illustration)
                draft.illustrations = draft.illustrations.filter(
                  (item) => item.id !== illustration.id,
                );
              else draft.coverAssetId = undefined;
            })
          }
        >
          <Trash2 size={13} />
          {illustration ? "移除插图" : "移除封面"}
        </button>
      </div>
    );
  }
  return (
    <fieldset disabled={busy} className="media-panel">
      <input
        ref={input}
        className="file-input"
        type="file"
        accept="image/png,image/jpeg"
        aria-label="选择图片文件"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file)
            void run("正在读取图片…", async () => {
              await importImage(
                file.name,
                new Uint8Array(await file.arrayBuffer()),
              );
            });
        }}
      />
      <div className="inspector-section">
        <h2>封面</h2>
        {cover && assetEditor(cover)}
        <button
          className="secondary-button"
          onClick={() => void choose("cover")}
        >
          <ImagePlus size={14} />
          {cover ? "更换封面" : "导入封面"}
        </button>
      </div>
      <div className="inspector-section">
        <h2>本章插图</h2>
        <label className="select-label">
          放在段落之后
          <select
            aria-label="新插图段落"
            value={position.blockId || ""}
            onChange={(event) => setBlockId(event.target.value)}
          >
            {chapter.blocks.map((block, index) => (
              <option key={block.id} value={block.id}>
                第 {index + 1} 段 · {block.text.trim().slice(0, 18)}
              </option>
            ))}
          </select>
        </label>
        <button
          className="secondary-button"
          disabled={!chapter.blocks.length}
          onClick={() => void choose("illustration")}
        >
          <ImagePlus size={14} />
          导入插图
        </button>
        {!illustrations.length && (
          <p className="inspector-empty">选择段落，再导入图片。</p>
        )}
        {illustrations.map((item) => {
          const asset = project.assets.find(
            (asset) => asset.id === item.assetId,
          );
          return asset ? (
            assetEditor(asset, item)
          ) : (
            <p className="media-warning" key={item.id}>
              插图资源缺失
            </p>
          );
        })}
      </div>
      <div className="inspector-section">
        <label className="checkbox-label">
          <input
            type="checkbox"
            aria-label="完整设定模式（允许后续剧情）"
            checked={project.spoilerMode === "full"}
            onChange={(event) =>
              onChange("切换图片剧情范围模式", (draft) => {
                draft.spoilerMode = event.target.checked ? "full" : "position";
              })
            }
          />
          完整设定模式（允许后续剧情）
        </label>
      </div>
    </fieldset>
  );
}
