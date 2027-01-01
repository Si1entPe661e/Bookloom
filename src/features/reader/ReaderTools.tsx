import { ALargeSmall, Bookmark, Map } from "lucide-react";
import { theme } from "../../app/preferences";
import { useStore } from "../../app/store";
import { ui } from "../../app/ui";
import type { Reader } from "../../reading/reader";
import { readerFonts, readerThemes } from "../../reading/settings";
import {
  IconButton,
  keys,
  Row,
  Segmented,
  SelectRow,
  SliderRow,
  SwitchRow,
} from "../../ui/controls";
import { Popover } from "../../ui/layers";
import type { CSSProperties } from "react";
import { drawings } from "../../app/drawings";

export function ReaderTools({ reader }: { reader: Reader }) {
  const draw = useStore(ui, (state) => state.draw);
  const busy = useStore(drawings, (state) =>
    state.list.some((item) => item.status === "running"),
  );
  useStore(reader.state, (state) => state.place);
  useStore(reader.state, (state) => state.saved);
  const marked = !!reader.bookmarkHere();
  return (
    <>
      <IconButton
        label="画图"
        shortcut="M"
        aria-pressed={draw}
        data-busy={busy || undefined}
        onClick={() => ui.set({ draw: !draw })}
      >
        <Map size={18} />
      </IconButton>
      <Popover
        title="阅读设置"
        align="end"
        trigger={
          <IconButton label="阅读设置">
            <ALargeSmall size={21} />
          </IconButton>
        }
      >
        <Appearance reader={reader} />
      </Popover>
      <IconButton
        label={marked ? "移除书签" : "添加书签"}
        shortcut={keys("D")}
        aria-pressed={marked}
        onClick={reader.toggleBookmark}
      >
        <Bookmark size={18} fill={marked ? "currentColor" : "none"} />
      </IconButton>
    </>
  );
}

const names = {
  auto: "跟随书籍",
  ...Object.fromEntries(
    Object.entries(readerThemes).map(([id, { name }]) => [id, name]),
  ),
} as Record<"auto" | keyof typeof readerThemes, string>;

function Appearance({ reader }: { reader: Reader }) {
  const settings = useStore(reader.state, (state) => state.settings);
  const dark = useStore(theme, (state) => state.dark);
  const change = reader.change.bind(reader);
  return (
    <>
      <div className="themes" role="radiogroup" aria-label="背景">
        {(Object.keys(names) as (keyof typeof names)[]).map((id) => {
          const { paper, ink } =
            id === "auto"
              ? dark
                ? { paper: "#1c1d20", ink: "#d3d4d6" }
                : { paper: "#ffffff", ink: "#24262a" }
              : readerThemes[id];
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={settings.theme === id}
              aria-label={names[id]}
              title={names[id]}
              style={{ "--paper": paper, "--ink": ink } as CSSProperties}
              onClick={() => change({ theme: id })}
            >
              {id === "auto" ? "书" : "文"}
            </button>
          );
        })}
      </div>
      <SliderRow
        label="字号"
        min={14}
        max={36}
        step={1}
        value={settings.fontSize}
        onChange={(fontSize) => change({ fontSize })}
      />
      <SelectRow
        label="字体"
        value={settings.overrideFont ? settings.font : ""}
        options={[
          { value: "", label: "跟随书籍" },
          ...Object.entries(readerFonts).map(([value, { name }]) => ({
            value,
            label: name,
          })),
        ]}
        onChange={(value) =>
          change(
            value
              ? { overrideFont: true, font: value as typeof settings.font }
              : { overrideFont: false },
          )
        }
      />
      <hr />
      <Row label="翻页">
        <Segmented
          label="翻页"
          value={settings.mode}
          options={[
            { value: "paged", label: "左右" },
            { value: "scroll", label: "滚动" },
          ]}
          onChange={(mode) => change({ mode })}
        />
      </Row>
      {settings.mode === "paged" && (
        <SwitchRow
          label="双页"
          checked={settings.columns === "two"}
          onChange={(two) => change({ columns: two ? "two" : "one" })}
        />
      )}
      <SliderRow
        label="版心宽度"
        min={400}
        max={1200}
        step={20}
        value={settings.columnWidth}
        onChange={(columnWidth) => change({ columnWidth })}
      />
      <SwitchRow
        label="自定行距与段距"
        checked={settings.overrideLayout}
        onChange={(overrideLayout) => change({ overrideLayout })}
      />
      {settings.overrideLayout && (
        <>
          <SliderRow
            label="行距"
            min={1.2}
            max={2.6}
            step={0.1}
            show={(value) => value.toFixed(1)}
            value={settings.lineHeight}
            onChange={(lineHeight) => change({ lineHeight })}
          />
          <SliderRow
            label="段距"
            min={0}
            max={2}
            step={0.1}
            show={(value) => value.toFixed(1)}
            value={settings.paragraphGap}
            onChange={(paragraphGap) => change({ paragraphGap })}
          />
        </>
      )}
    </>
  );
}
