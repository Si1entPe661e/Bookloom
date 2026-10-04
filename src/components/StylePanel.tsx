import { useRef, useState, type CSSProperties } from "react";
import { Download, Upload, SlidersHorizontal } from "lucide-react";
import Dialog from "./Dialog";
import type { Project } from "../core/model";
import { fileName } from "../core/model";
import {
  createStylePack,
  openStylePack,
  serializeStylePack,
} from "../core/styles";
import { fontFor, hasSourceIndent } from "../core/templates";
import type { StylePack } from "../core/style-schema";
import { isTauri, pickDesktopFile, saveFile } from "../platform/files";

export default function StylePanel({
  project,
  busy,
  onApply,
  run,
}: {
  project: Project;
  busy: boolean;
  onApply: (pack: StylePack) => void;
  run: (message: string, action: () => Promise<void>) => Promise<void>;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [pack, setPack] = useState<StylePack>();
  const [mode, setMode] = useState<"import" | "edit" | "save">("edit");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const openEditor = (nextMode: "edit" | "save") => {
    setError("");
    setMode(nextMode);
    const current = createStylePack(
      project,
      project.stylePack?.name || `${project.title.slice(0, 90)}排版`,
    );
    if (nextMode === "edit" && project.stylePack) {
      const [major, minor, patch] = current.version.split(".").map(Number);
      current.version = `${major}.${minor}.${patch + 1}`;
    }
    setPack(current);
  };
  async function read(bytes: Uint8Array) {
    setPack(await openStylePack(bytes));
    setMode("import");
    setError("");
  }
  async function selectFile() {
    if (isTauri())
      await run("正在选择风格包…", async () => {
        const file = await pickDesktopFile(["bookloom-style"]);
        if (file) {
          setPack(await openStylePack(file.bytes));
          setMode("import");
          setError("");
        }
      });
    else input.current?.click();
  }
  async function accept() {
    if (!pack || saving) return;
    setSaving(true);
    setError("");
    try {
      if (mode === "save") {
        const saved = await saveFile(
          `${fileName(pack.name)}.bookloom-style`,
          await serializeStylePack(pack),
          "bookloom-style",
        );
        if (!saved) return;
      }
      onApply(pack);
      setPack(undefined);
    } catch (error) {
      setError(error instanceof Error ? error.message : "风格包设置无效。");
    } finally {
      setSaving(false);
    }
  }
  const patch = <K extends keyof StylePack>(key: K, value: StylePack[K]) =>
    setPack(pack ? { ...pack, [key]: value } : undefined);
  return (
    <div className="inspector-section style-tools">
      <h2>风格包</h2>
      {project.stylePack && (
        <p className="current-style">
          {project.stylePack.name} <span>{project.stylePack.version}</span>
        </p>
      )}
      <div className="inline-actions">
        <button
          className="quiet-button"
          disabled={busy}
          onClick={() => void selectFile()}
        >
          <Upload size={14} />
          导入风格包
        </button>
        <button
          className="quiet-button"
          disabled={busy}
          onClick={() => openEditor("save")}
        >
          <Download size={14} />
          保存风格包
        </button>
      </div>
      <button
        className="quiet-button"
        disabled={busy}
        onClick={() => openEditor("edit")}
      >
        <SlidersHorizontal size={14} />
        调整书页
      </button>
      <input
        ref={input}
        className="file-input"
        type="file"
        accept=".bookloom-style"
        aria-label="选择风格包文件"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file)
            void run("正在读取风格包…", async () => {
              await read(new Uint8Array(await file.arrayBuffer()));
            });
        }}
      />
      {pack && (
        <Dialog
          title={
            mode === "import"
              ? "预览风格包"
              : mode === "save"
                ? "保存风格包"
                : "调整书页"
          }
          wide
          onClose={() => setPack(undefined)}
        >
          <div className="dialog-body style-dialog-layout">
            <div className="style-controls">
              {error && (
                <p role="alert" className="dialog-error">
                  {error}
                </p>
              )}
              <label className="field-label">
                名称
                <input
                  aria-label="风格包名称"
                  value={pack.name}
                  maxLength={100}
                  onChange={(e) => patch("name", e.target.value)}
                />
              </label>
              <div className="two-fields">
                <label className="field-label">
                  作者
                  <input
                    aria-label="风格包作者"
                    value={pack.author}
                    maxLength={100}
                    onChange={(e) => patch("author", e.target.value)}
                  />
                </label>
                <label className="field-label">
                  版本
                  <input
                    aria-label="风格包版本"
                    value={pack.version}
                    onChange={(e) => patch("version", e.target.value)}
                  />
                </label>
              </div>
              <label className="select-label">
                正文字体
                <select
                  aria-label="风格包字体"
                  value={pack.design.fontFamily}
                  onChange={(e) =>
                    patch("design", {
                      ...pack.design,
                      fontFamily: e.target.value as "serif" | "sans",
                    })
                  }
                >
                  <option value="serif">宋体</option>
                  <option value="sans">黑体</option>
                </select>
              </label>
              <div className="color-fields">
                {[
                  ["paper", "纸色"],
                  ["ink", "文字"],
                  ["accent", "标题"],
                ].map(([key, label]) => (
                  <label key={key}>
                    {label}
                    <input
                      type="color"
                      aria-label={`风格包${label}颜色`}
                      value={pack.design[key as "paper" | "ink" | "accent"]}
                      onChange={(e) =>
                        patch("design", {
                          ...pack.design,
                          [key]: e.target.value,
                        })
                      }
                    />
                  </label>
                ))}
              </div>
              <label className="range-label">
                章名大小<span>{pack.design.headingSize.toFixed(1)} 倍</span>
                <input
                  aria-label="风格包章名大小"
                  type="range"
                  min="1.1"
                  max="2.4"
                  step="0.1"
                  value={pack.design.headingSize}
                  onChange={(e) =>
                    patch("design", {
                      ...pack.design,
                      headingSize: Number(e.target.value),
                    })
                  }
                />
              </label>
              <label className="select-label">
                章名对齐
                <select
                  aria-label="风格包章名对齐"
                  value={pack.design.headingAlign}
                  onChange={(e) =>
                    patch("design", {
                      ...pack.design,
                      headingAlign: e.target.value as "center" | "start",
                    })
                  }
                >
                  <option value="center">居中</option>
                  <option value="start">靠左</option>
                </select>
              </label>
              <label className="range-label">
                章名前后留白
                <span>{pack.design.headingSpace.toFixed(1)} 倍</span>
                <input
                  aria-label="风格包章名留白"
                  type="range"
                  min="0.5"
                  max="4"
                  step="0.5"
                  value={pack.design.headingSpace}
                  onChange={(e) =>
                    patch("design", {
                      ...pack.design,
                      headingSpace: Number(e.target.value),
                    })
                  }
                />
              </label>
              <label className="field-label">
                章首装饰
                <input
                  aria-label="风格包章首装饰"
                  value={pack.design.ornament}
                  maxLength={12}
                  onChange={(e) =>
                    patch("design", {
                      ...pack.design,
                      ornament: e.target.value,
                    })
                  }
                />
              </label>
              <label className="range-label">
                插图宽度<span>{pack.design.imageWidth}%</span>
                <input
                  aria-label="风格包插图宽度"
                  type="range"
                  min="40"
                  max="100"
                  step="5"
                  value={pack.design.imageWidth}
                  onChange={(e) =>
                    patch("design", {
                      ...pack.design,
                      imageWidth: Number(e.target.value),
                    })
                  }
                />
              </label>
              <details>
                <summary>说明、来源与视觉提示词</summary>
                <label className="field-label">
                  风格说明
                  <textarea
                    value={pack.description}
                    maxLength={1000}
                    onChange={(e) => patch("description", e.target.value)}
                  />
                </label>
                <label className="field-label">
                  许可证／使用说明
                  <input
                    aria-label="风格包使用说明"
                    value={pack.license}
                    maxLength={500}
                    onChange={(e) => patch("license", e.target.value)}
                  />
                </label>
                <label className="field-label">
                  视觉方向
                  <textarea
                    aria-label="风格包视觉方向"
                    value={pack.visualDirection}
                    maxLength={8000}
                    onChange={(e) => patch("visualDirection", e.target.value)}
                  />
                </label>
                {(
                  [
                    ["cover", "封面提示词"],
                    ["character", "人物提示词"],
                    ["scene", "场景提示词"],
                    ["revision", "修订提示词"],
                  ] as const
                ).map(([key, label]) => (
                  <label className="field-label" key={key}>
                    {label}
                    <textarea
                      aria-label={label}
                      value={pack.prompts[key]}
                      maxLength={8000}
                      onChange={(e) =>
                        patch("prompts", {
                          ...pack.prompts,
                          [key]: e.target.value,
                        })
                      }
                    />
                  </label>
                ))}
              </details>
            </div>
            <article
              className="style-preview"
              style={
                {
                  background: pack.design.paper,
                  color: pack.design.ink,
                  fontFamily: fontFor(pack.design.fontFamily),
                  fontSize: `${pack.typography.fontSize}px`,
                  lineHeight: pack.typography.lineHeight,
                } as CSSProperties
              }
            >
              <h3
                style={{
                  color: pack.design.accent,
                  fontSize: `${pack.design.headingSize}em`,
                  textAlign: pack.design.headingAlign,
                  margin: `${pack.design.headingSpace}em 0`,
                }}
              >
                {project.chapters[0].title}
              </h3>
              <div
                className="style-ornament"
                style={{ color: pack.design.accent }}
              >
                {pack.design.ornament}
              </div>
              {project.chapters[0].blocks.slice(0, 3).map((block) => (
                <p
                  key={block.id}
                  style={{
                    marginBottom: `${pack.typography.paragraphGap}em`,
                    textIndent:
                      block.kind === "paragraph" &&
                      pack.typography.indent &&
                      !hasSourceIndent(block.text)
                        ? "2em"
                        : "0",
                  }}
                >
                  {block.text.slice(0, 250)}
                </p>
              ))}
            </article>
          </div>
          <footer className="dialog-actions">
            <button
              className="quiet-button"
              disabled={saving}
              onClick={() => setPack(undefined)}
            >
              取消
            </button>
            <button
              className="primary-button"
              disabled={busy || saving}
              onClick={() => void accept()}
            >
              {mode === "save" ? "保存风格包" : "套用风格"}
            </button>
          </footer>
        </Dialog>
      )}
    </div>
  );
}
