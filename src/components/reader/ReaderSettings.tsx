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
          </Group>
        )}
        {tab === "layout" && (
          <>
            <Group title="段落">
              <Row label="行距">
                <div className="settings-range">
                  <input
                    type="range"
                    aria-label="阅读行距"
                    min="1.4"
                    max="2.6"
                    step="0.1"
                    value={settings.lineHeight}
                    onChange={(e) =>
                      update({ lineHeight: Number(e.target.value) })
                    }
                  />
                  <output>{settings.lineHeight.toFixed(1)}</output>
                </div>
              </Row>
              <Row label="段落间距">
                <div className="settings-range">
                  <input
                    type="range"
                    aria-label="阅读段落间距"
                    min="0"
                    max="2"
                    step="0.1"
                    value={settings.paragraphGap}
                    onChange={(e) =>
                      update({ paragraphGap: Number(e.target.value) })
                    }
                  />
                  <output>{settings.paragraphGap.toFixed(1)}</output>
                </div>
              </Row>
              <label className="settings-row">
                <span className="settings-row-label">首行缩进</span>
                <input
                  className="settings-switch"
                  aria-label="首行缩进"
                  type="checkbox"
                  role="switch"
                  checked={settings.indent}
                  onChange={(e) => update({ indent: e.target.checked })}
                />
              </label>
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
                <Row label="分页">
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
              <Row label="正文宽度">
                <div className="settings-range">
                  <input
                    type="range"
                    aria-label="正文宽度"
                    min="520"
                    max="1400"
                    step="40"
                    value={settings.width}
                    onChange={(e) => update({ width: Number(e.target.value) })}
                  />
                  <output>{settings.width}</output>
                </div>
              </Row>
            </Group>
          </>
        )}
        {tab === "color" && (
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
