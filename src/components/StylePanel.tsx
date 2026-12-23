import { useRef, useState, type CSSProperties } from "react";
import Dialog from "../ui/Dialog";
import { fileName, type Project } from "../core/model";
import {
  createStylePack,
  openStylePack,
  serializeStylePack,
} from "../core/styles";
import { fontFor, hasSourceIndent } from "../core/templates";
import type { StylePack } from "../core/style-schema";
import { isTauri, pickDesktopFile, saveFile } from "../platform/files";
import { Section } from "../ui/controls";

const titles = {
  import: "导入风格包",
  save: "保存风格包",
  prompts: "插图提示词",
};

// A style pack carries the page style and the directions for pictures from one
// book to another.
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
  const [mode, setMode] = useState<keyof typeof titles>("import");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const edit = (next: "save" | "prompts") => {
    setError("");
    setMode(next);
    setPack(
      createStylePack(
        project,
        project.stylePack?.name || `${project.title.slice(0, 90)}排版`,
      ),
    );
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
        if (file) await read(file.bytes);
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
  const text = (
    label: string,
    key: "name" | "author" | "version" | "license",
    maxLength = 100,
  ) => (
    <label className="field-label">
      {label}
      <input
        aria-label={`风格包${label}`}
        value={pack![key]}
        maxLength={maxLength}
        onChange={(e) => patch(key, e.target.value)}
      />
    </label>
  );
  const chapter = project.chapters[0];
  return (
    <Section title="风格包">
      {project.stylePack && (
        <p className="section-note">
          {project.stylePack.name} {project.stylePack.version}
        </p>
      )}
      <div className="button-pair">
        <button
          type="button"
          className="secondary-button"
          disabled={busy}
          onClick={() => void selectFile()}
        >
          导入…
        </button>
        <button
          type="button"
          className="secondary-button"
          disabled={busy}
          onClick={() => edit("save")}
        >
          保存…
        </button>
      </div>
      <button
        type="button"
        className="quiet-button"
        disabled={busy}
        onClick={() => edit("prompts")}
      >
        插图提示词…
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
          title={titles[mode]}
          wide={mode === "import"}
          onClose={() => setPack(undefined)}
        >
          <div
            className={`dialog-body ${mode === "import" ? "pack-body" : ""}`}
          >
            {error && (
              <p role="alert" className="dialog-error">
                {error}
              </p>
            )}
            {mode === "import" && (
              <>
                <div className="pack-facts">
                  <h3>{pack.name}</h3>
                  <p className="muted">
                    {[pack.author, pack.version, pack.license]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  {pack.description && <p>{pack.description}</p>}
                </div>
                <article
                  className="style-preview"
                  aria-label="风格预览"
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
                    {chapter.title}
                  </h3>
                  <div
                    className="style-ornament"
                    style={{ color: pack.design.accent }}
                  >
                    {pack.design.ornament}
                  </div>
                  {chapter.blocks.slice(0, 3).map((block) => (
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
              </>
            )}
            {mode === "save" && (
              <>
                {text("名称", "name")}
                <div className="two-fields">
                  {text("作者", "author")}
                  {text("版本", "version")}
                </div>
                {text("授权", "license", 500)}
                <label className="field-label">
                  说明
                  <textarea
                    aria-label="风格包说明"
                    rows={3}
                    value={pack.description}
                    maxLength={1000}
                    onChange={(e) => patch("description", e.target.value)}
                  />
                </label>
              </>
            )}
            {mode === "prompts" && (
              <>
                <label className="field-label">
                  画风
                  <textarea
                    aria-label="风格包画风"
                    rows={3}
                    value={pack.visualDirection}
                    maxLength={8000}
                    onChange={(e) => patch("visualDirection", e.target.value)}
                  />
                </label>
                {(
                  [
                    ["cover", "封面"],
                    ["character", "人物"],
                    ["scene", "场景"],
                    ["revision", "修改"],
                  ] as const
                ).map(([key, label]) => (
                  <label className="field-label" key={key}>
                    {label}
                    <textarea
                      aria-label={`${label}提示词`}
                      rows={2}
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
              </>
            )}
          </div>
          <footer className="dialog-actions">
            <button
              type="button"
              className="secondary-button"
              disabled={saving}
              onClick={() => setPack(undefined)}
            >
              取消
            </button>
            <button
              type="button"
              className="primary-button"
              disabled={busy || saving}
              onClick={() => void accept()}
            >
              {mode === "import" ? "使用这个风格" : "保存"}
            </button>
          </footer>
        </Dialog>
      )}
    </Section>
  );
}
