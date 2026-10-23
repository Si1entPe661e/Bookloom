import { useState, type ReactNode } from "react";
import {
  AlignJustify,
  BookOpen,
  Columns2,
  LayoutTemplate,
  Minus,
  Palette,
  Plus,
  Type,
} from "lucide-react";
import {
  defaultReaderSettings,
  readerFonts,
  readerThemes,
  type ReaderSettings as Settings,
} from "../../core/reader";
import Dialog from "../Dialog";

type Tab = "font" | "layout" | "color";
const tabs: { id: Tab; label: string; icon: typeof Type }[] = [
  { id: "font", label: "字体", icon: Type },
  { id: "layout", label: "布局", icon: LayoutTemplate },
  { id: "color", label: "颜色", icon: Palette },
];

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="settings-row">
      <span className="settings-row-label">{label}</span>
      {children}
    </div>
  );
}

function Switch({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="settings-row">
      <span className="settings-row-label">{label}</span>
      <input
        className="settings-switch"
        aria-label={label}
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
    </label>
  );
}

function Slider({
  label,
  min,
  max,
  step,
  value,
  format = (v) => String(v),
  onChange,
}: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  format?: (value: number) => string;
  onChange: (value: number) => void;
}) {
  return (
    <Row label={label}>
      <div className="settings-range">
        <input
          type="range"
          aria-label={label}
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
        />
        <output>{format(value)}</output>
      </div>
    </Row>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="settings-group">
      <h3>{title}</h3>
      <div className="settings-card">{children}</div>
    </section>
  );
}

export default function ReaderSettings({
  settings,
  onChange,
  onClose,
}: {
  settings: Settings;
  onChange: (settings: Settings) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<Tab>("font");
  const update = (patch: Partial<Settings>) =>
    onChange({ ...settings, ...patch });
  return (
    <Dialog
      title="阅读设置"
      onClose={onClose}
      className="reader-settings-dialog"
    >
      <div className="settings-tabs" role="tablist" aria-label="设置分类">
        {tabs.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? "selected" : ""}
            title={label}
            onClick={() => setTab(id)}
          >
            <Icon size={16} />
            <span>{label}</span>
          </button>
        ))}
      </div>
      <div className="reader-settings" role="tabpanel">
        {tab === "font" && (
          <Group title="正文字体">
            <Row label="字体">
              <select
                className="settings-select"
                aria-label="阅读字体"
                value={settings.font}
                onChange={(event) =>
                  update({ font: event.target.value as Settings["font"] })
                }
              >
                {Object.entries(readerFonts).map(([id, font]) => (
                  <option key={id} value={id}>
                    {font.name}
                  </option>
                ))}
              </select>
            </Row>
            <Row label="字号">
              <div className="settings-stepper">
                <button
                  aria-label="减小字号"
                  disabled={settings.fontSize <= 14}
                  onClick={() => update({ fontSize: settings.fontSize - 1 })}
                >
                  <Minus size={15} />
                </button>
                <output aria-label="当前字号">{settings.fontSize}</output>
                <button
                  aria-label="增大字号"
                  disabled={settings.fontSize >= 36}
                  onClick={() => update({ fontSize: settings.fontSize + 1 })}
                >
                  <Plus size={15} />
                </button>
              </div>
            </Row>
            <Row label="字重">
              <div className="settings-range">
                <input
                  type="range"
                  aria-label="阅读字重"
                  min="100"
                  max="900"
                  step="100"
                  value={settings.fontWeight}
                  onChange={(event) =>
                    update({ fontWeight: Number(event.target.value) })
                  }
                />
                <output aria-label="当前字重">{settings.fontWeight}</output>
              </div>
            </Row>
            <Switch
              label="覆盖书籍字体"
              checked={settings.overrideFont}
              onChange={(overrideFont) => update({ overrideFont })}
            />
          </Group>
        )}
        {tab === "layout" && (
          <>
            <Group title="段落">
              <Slider
                label="行间距"
                min={1.2}
                max={2.6}
                step={0.1}
                value={settings.lineHeight}
                format={(v) => v.toFixed(1)}
                onChange={(lineHeight) => update({ lineHeight })}
              />
              <Slider
                label="段间距"
                min={0}
                max={2}
                step={0.1}
                value={settings.paragraphGap}
                format={(v) => v.toFixed(1)}
                onChange={(paragraphGap) => update({ paragraphGap })}
              />
              <Switch
                label="首行缩进"
                checked={settings.indent}
                onChange={(indent) => update({ indent })}
              />
              <Switch
                label="两端对齐"
                checked={settings.justify}
                onChange={(justify) => update({ justify })}
              />
              <Switch
                label="覆盖版面布局"
                checked={settings.overrideLayout}
                onChange={(overrideLayout) => update({ overrideLayout })}
              />
            </Group>
            <Group title="页面">
              <Row label="阅读方式">
                <div className="settings-segments">
                  <button
                    className={settings.mode === "paged" ? "selected" : ""}
                    aria-pressed={settings.mode === "paged"}
                    onClick={() => update({ mode: "paged" })}
                  >
                    <BookOpen size={15} />
                    翻页
                  </button>
                  <button
                    className={settings.mode === "scroll" ? "selected" : ""}
                    aria-pressed={settings.mode === "scroll"}
                    onClick={() => update({ mode: "scroll" })}
                  >
                    <AlignJustify size={15} />
                    滚动
                  </button>
                </div>
              </Row>
              {settings.mode === "paged" && (
                <Row label="分栏数">
                  <div className="settings-segments">
                    <button
                      className={settings.columns === "one" ? "selected" : ""}
                      aria-pressed={settings.columns === "one"}
                      onClick={() => update({ columns: "one" })}
                    >
                      <BookOpen size={15} />
                      单页
                    </button>
                    <button
                      className={settings.columns === "two" ? "selected" : ""}
                      aria-pressed={settings.columns === "two"}
                      onClick={() => update({ columns: "two" })}
                    >
                      <Columns2 size={15} />
                      双页
                    </button>
                  </div>
                </Row>
              )}
              {settings.mode === "paged" && (
                <Switch
                  label="翻页动画"
                  checked={settings.animated}
                  onChange={(animated) => update({ animated })}
                />
              )}
              <Slider
                label="最大列宽"
                min={400}
                max={1200}
                step={20}
                value={settings.columnWidth}
                onChange={(columnWidth) => update({ columnWidth })}
              />
              <Slider
                label="上下边距"
                min={0}
                max={120}
                step={4}
                value={settings.margin}
                onChange={(margin) => update({ margin })}
              />
              <Slider
                label="栏间距"
                min={0}
                max={20}
                step={1}
                value={settings.gap}
                format={(v) => `${v}%`}
                onChange={(gap) => update({ gap })}
              />
            </Group>
          </>
        )}
        {tab === "color" && (
          <>
            <Group title="主题">
              <div className="settings-themes">
                {(
                  Object.entries(readerThemes) as [
                    Settings["theme"],
                    (typeof readerThemes)[Settings["theme"]],
                  ][]
                ).map(([id, theme]) => (
                  <button
                    key={id}
                    className={settings.theme === id ? "selected" : ""}
                    aria-label={theme.name}
                    aria-pressed={settings.theme === id}
                    style={{ background: theme.paper, color: theme.ink }}
                    onClick={() => update({ theme: id })}
                  >
                    <strong>Aa</strong>
                    <span>{theme.name}</span>
                  </button>
                ))}
              </div>
            </Group>
            <Group title="书籍颜色">
              <Switch
                label="覆盖书籍颜色"
                checked={settings.overrideColor}
                onChange={(overrideColor) => update({ overrideColor })}
              />
            </Group>
          </>
        )}
        <button
          className="reader-text-button settings-reset"
          onClick={() => onChange({ ...defaultReaderSettings })}
        >
          恢复默认设置
        </button>
      </div>
    </Dialog>
  );
}
