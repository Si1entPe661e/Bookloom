import type { CSSProperties } from "react";
import { RotateCcw } from "lucide-react";
import type { App } from "../app/useApp";
import { LayoutControls } from "../components/LayoutPanel";
import RequestLimit from "../components/RequestLimit";
import StylePanel from "../components/StylePanel";
import type { Project } from "../core/model";
import {
  applyPreset,
  changeDesign,
  changeTypography,
  currentPreset,
  resetStyle,
  styleChanged,
  stylePresets,
} from "../core/presets";
import type { BookDesign } from "../core/style-schema";
import { applyStylePack } from "../core/styles";
import { bookFonts, designFor, fontFor } from "../core/templates";
import {
  Row,
  Section,
  SliderRow,
  SwitchRow,
  ToggleGroup,
} from "../ui/controls";

const ornaments = ["", "✦", "❖", "◆", "※", "❀"];
export type LayoutTab = "style" | "smart";

// Everything that decides how the book's pages look. Each change shows on the
// page beside it at once.
export default function LayoutInspector({
  app,
  project,
  tab,
}: {
  app: App;
  project: Project;
  tab: LayoutTab;
}) {
  const unknown = project.creation.records.some((r) => r.status === "unknown");
  const models = app.connection?.models || [];
  const model = models.find((m) => m.isDefault)?.id || models[0]?.id || "";
  if (tab === "smart")
    return (
      <div className="smart-layout">
        <LayoutControls
          project={project}
          connected={app.connection?.accountType === "chatgpt"}
          running={app.running}
          unknown={unknown}
          progress={app.progress}
          onLayout={(choices, revise) =>
            void app.designLayout(choices, revise, model)
          }
          onUse={(recordId) =>
            app.applyProject((p) => ({
              ...p,
              layout: {
                ...p.layout,
                active: recordId
                  ? { recordId, lastChapterId: p.chapters.at(-1)!.id }
                  : null,
              },
            }))
          }
          onAccount={() => app.setModal("account")}
          onPause={() => void app.cancelAnalysis()}
          onRetry={() => app.allowRetry()}
        />
        <RequestLimit app={app} project={project} />
      </div>
    );

  const design = designFor(project);
  const text = project.typography;
  const smart = !!project.layout.active;
  const selected = currentPreset(project);
  const setDesign = (change: Partial<BookDesign>) =>
    app.adjust(Object.keys(change)[0], (p) => changeDesign(p, change));
  const setText = (change: Partial<Project["typography"]>) =>
    app.adjust(Object.keys(change)[0], (p) => changeTypography(p, change));
  return (
    <fieldset disabled={!!app.busy}>
      <Section title="样式">
        <div className="preset-grid" role="group" aria-label="阅读模板">
          {stylePresets.map((preset) => {
            const d = preset.design;
            return (
              <button
                key={preset.id}
                type="button"
                className="preset"
                aria-pressed={preset === selected}
                onClick={() => {
                  if (preset !== selected)
                    app.applyProject((p) => applyPreset(p, preset));
                }}
              >
                <span
                  className="preset-page"
                  aria-hidden="true"
                  style={
                    {
                      background: d.paper,
                      color: d.ink,
                      "--heading": d.accent,
                      textAlign: d.headingAlign,
                      fontFamily: fontFor(d.fontFamily),
                    } as CSSProperties
                  }
                >
                  <b>第一章</b>
                  {d.ornament && <em>{d.ornament}</em>}
                  <i />
                  <i />
                  <i />
                  <i />
                </span>
                <span>{preset.name}</span>
              </button>
            );
          })}
        </div>
        {smart && (
          <p className="section-note">
            正在使用智能排版，选一种样式可以换掉它。
          </p>
        )}
      </Section>
      {!smart && (
        <>
          <Section title="正文">
            <Row label="字体">
              <select
                aria-label="正文字体"
                value={design.fontFamily}
                onChange={(event) =>
                  setDesign({
                    fontFamily: event.target.value as BookDesign["fontFamily"],
                  })
                }
              >
                {Object.entries(bookFonts).map(([id, font]) => (
                  <option key={id} value={id}>
                    {font.name}
                  </option>
                ))}
              </select>
            </Row>
            <SliderRow
              label="字号"
              name="正文字号"
              min={14}
              max={26}
              step={1}
              value={text.fontSize}
              shown={String(text.fontSize)}
              onChange={(fontSize) => setText({ fontSize })}
            />
            <SliderRow
              label="行距"
              name="正文行距"
              min={1.4}
              max={2.4}
              step={0.1}
              value={text.lineHeight}
              shown={text.lineHeight.toFixed(1)}
              onChange={(lineHeight) => setText({ lineHeight })}
            />
            <SliderRow
              label="段距"
              name="正文段距"
              min={0}
              max={1.5}
              step={0.1}
              value={text.paragraphGap}
              shown={text.paragraphGap.toFixed(1)}
              onChange={(paragraphGap) => setText({ paragraphGap })}
            />
            <SwitchRow
              label="首行缩进"
              checked={text.indent}
              onChange={(indent) => setText({ indent })}
            />
          </Section>
          <Section title="章节标题">
            <SliderRow
              label="大小"
              name="章名大小"
              min={1.1}
              max={2.4}
              step={0.1}
              value={design.headingSize}
              shown={`${design.headingSize.toFixed(1)} 倍`}
              onChange={(headingSize) => setDesign({ headingSize })}
            />
            <SliderRow
              label="上下留白"
              name="章名留白"
              min={0.5}
              max={4}
              step={0.5}
              value={design.headingSpace}
              shown={design.headingSpace.toFixed(1)}
              onChange={(headingSpace) => setDesign({ headingSpace })}
            />
            <Row label="对齐">
              <ToggleGroup
                label="章名对齐"
                value={design.headingAlign}
                options={[
                  { value: "center", label: "居中" },
                  { value: "start", label: "靠左" },
                ]}
                onChange={(headingAlign) => setDesign({ headingAlign })}
              />
            </Row>
            <div className="ornaments">
              <span>装饰</span>
              <div role="group" aria-label="章首装饰">
                {ornaments.map((ornament) => (
                  <button
                    key={ornament || "none"}
                    type="button"
                    aria-pressed={design.ornament === ornament}
                    onClick={() => setDesign({ ornament })}
                  >
                    {ornament || "无"}
                  </button>
                ))}
              </div>
            </div>
          </Section>
          <Section title="颜色">
            {(
              [
                ["paper", "纸张"],
                ["ink", "正文"],
                ["accent", "标题"],
              ] as const
            ).map(([key, label]) => (
              <Row key={key} label={label}>
                <input
                  type="color"
                  aria-label={`${label}颜色`}
                  value={design[key]}
                  onChange={(event) => setDesign({ [key]: event.target.value })}
                />
              </Row>
            ))}
          </Section>
          <Section title="插图">
            <SliderRow
              label="宽度"
              name="插图宽度"
              min={40}
              max={100}
              step={5}
              value={design.imageWidth}
              shown={`${design.imageWidth}%`}
              onChange={(imageWidth) => setDesign({ imageWidth })}
            />
          </Section>
          <StylePanel
            project={project}
            busy={!!app.busy}
            run={app.run}
            onApply={(pack) =>
              app.applyProject((p) => {
                const next = applyStylePack(p, pack);
                return { ...next, layout: { ...next.layout, active: null } };
              })
            }
          />
          {styleChanged(project) && (
            <button
              type="button"
              className="quiet-button reset-style"
              onClick={() => app.applyProject(resetStyle)}
            >
              <RotateCcw size={15} />
              {project.source.format === "epub"
                ? "恢复原书排版"
                : "恢复默认排版"}
            </button>
          )}
        </>
      )}
    </fieldset>
  );
}
