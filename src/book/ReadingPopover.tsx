import { ALargeSmall, Minus, Plus } from "lucide-react";
import { readerFonts, readerThemes, type ReaderSettings } from "../core/reader";
import type { PageLook } from "../core/page-look";
import { Popover } from "../ui/Menu";
import { Row, SliderRow, SwitchRow, ToggleGroup } from "../ui/controls";

// How pages look while reading. Until the reader picks otherwise, the book's
// own font, spacing and paper are shown.
export default function ReadingPopover({
  settings,
  look,
  onChange,
}: {
  settings: ReaderSettings;
  look: PageLook;
  onChange: (settings: ReaderSettings) => void;
}) {
  const update = (change: Partial<ReaderSettings>) =>
    onChange({ ...settings, ...change });
  const themes = Object.entries(readerThemes) as [
    keyof typeof readerThemes,
    (typeof readerThemes)[keyof typeof readerThemes],
  ][];
  return (
    <Popover
      label="阅读设置"
      icon={<ALargeSmall size={20} />}
      className="reading-popover"
    >
      <div className="theme-swatches" role="radiogroup" aria-label="阅读主题">
        <button
          type="button"
          role="radio"
          aria-checked={settings.theme === "auto"}
          aria-label="跟随系统"
          title="跟随系统"
          className="theme-auto"
          style={{
            background: `linear-gradient(120deg, ${look.paper} 50%, ${readerThemes.dark.paper} 50%)`,
          }}
          onClick={() => update({ theme: "auto" })}
        />
        {themes.map(([id, theme]) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={settings.theme === id}
            aria-label={theme.name}
            title={theme.name}
            style={{ background: theme.paper, color: theme.ink }}
            onClick={() => update({ theme: id })}
          >
            文
          </button>
        ))}
      </div>
      <Row label="字号">
        <div className="stepper">
          <button
            type="button"
            aria-label="减小字号"
            disabled={settings.fontSize <= 14}
            onClick={() => update({ fontSize: settings.fontSize - 1 })}
          >
            <Minus size={15} />
          </button>
          <output aria-label="当前字号">{settings.fontSize}</output>
          <button
            type="button"
            aria-label="增大字号"
            disabled={settings.fontSize >= 36}
            onClick={() => update({ fontSize: settings.fontSize + 1 })}
          >
            <Plus size={15} />
          </button>
        </div>
      </Row>
      <Row label="字体">
        <select
          aria-label="阅读字体"
          value={settings.overrideFont ? settings.font : "book"}
          onChange={(event) =>
            update(
              event.target.value === "book"
                ? { overrideFont: false }
                : {
                    font: event.target.value as ReaderSettings["font"],
                    overrideFont: true,
                  },
            )
          }
        >
          <option value="book">本书字体</option>
          {Object.entries(readerFonts).map(([id, font]) => (
            <option key={id} value={id}>
              {font.name}
            </option>
          ))}
        </select>
      </Row>
      <Row label="段落">
        <ToggleGroup
          label="段落排版"
          value={settings.overrideLayout ? "own" : "book"}
          options={[
            { value: "book", label: "按本书" },
            { value: "own", label: "自定" },
          ]}
          onChange={(value) => update({ overrideLayout: value === "own" })}
        />
      </Row>
      {settings.overrideLayout && (
        <div className="popover-group">
          <SliderRow
            label="行间距"
            min={1.2}
            max={2.6}
            step={0.1}
            value={settings.lineHeight}
            shown={settings.lineHeight.toFixed(1)}
            onChange={(lineHeight) => update({ lineHeight })}
          />
          <SliderRow
            label="段间距"
            min={0}
            max={2}
            step={0.1}
            value={settings.paragraphGap}
            shown={settings.paragraphGap.toFixed(1)}
            onChange={(paragraphGap) => update({ paragraphGap })}
          />
          <SwitchRow
            label="首行缩进"
            checked={settings.indent}
            onChange={(indent) => update({ indent })}
          />
        </div>
      )}
      <Row label="阅读方式">
        <ToggleGroup
          label="阅读方式"
          value={settings.mode}
          options={[
            { value: "paged", label: "翻页" },
            { value: "scroll", label: "滚动" },
          ]}
          onChange={(mode) => update({ mode })}
        />
      </Row>
      {settings.mode === "paged" && (
        <Row label="分栏">
          <ToggleGroup
            label="分栏"
            value={settings.columns}
            options={[
              { value: "one", label: "单页" },
              { value: "two", label: "双页" },
            ]}
            onChange={(columns) => update({ columns })}
          />
        </Row>
      )}
      <details className="popover-more">
        <summary>更多</summary>
        <SliderRow
          label="字重"
          name="阅读字重"
          min={100}
          max={900}
          step={100}
          value={settings.fontWeight}
          shown={String(settings.fontWeight)}
          onChange={(fontWeight) => update({ fontWeight })}
        />
        <SliderRow
          label="最大列宽"
          min={400}
          max={1200}
          step={20}
          value={settings.columnWidth}
          shown={String(settings.columnWidth)}
          onChange={(columnWidth) => update({ columnWidth })}
        />
        <SliderRow
          label="上下边距"
          min={0}
          max={120}
          step={4}
          value={settings.margin}
          shown={String(settings.margin)}
          onChange={(margin) => update({ margin })}
        />
        <SliderRow
          label="栏间距"
          min={0}
          max={20}
          step={1}
          value={settings.gap}
          shown={`${settings.gap}%`}
          onChange={(gap) => update({ gap })}
        />
        <SwitchRow
          label="两端对齐"
          checked={settings.justify}
          onChange={(justify) => update({ justify })}
        />
        <SwitchRow
          label="翻页动画"
          checked={settings.animated}
          onChange={(animated) => update({ animated })}
        />
        <SwitchRow
          label="文字统一用主题颜色"
          checked={settings.overrideColor}
          onChange={(overrideColor) => update({ overrideColor })}
        />
      </details>
    </Popover>
  );
}
