import { ALargeSmall, Redo2, Share, Undo2 } from "lucide-react";
import { designTask, setDesign } from "../../app/design";
import { library, redo, undo } from "../../app/library";
import { useStore } from "../../app/store";
import { bookFonts, themeSchema, type Theme } from "../../typeset/theme";
import { designFiles } from "../../typeset/compile";
import { designOf } from "../../typeset/design";
import {
  IconButton,
  keys,
  Row,
  Segmented,
  SelectRow,
  SliderRow,
  Swatch,
  SwitchRow,
} from "../../ui/controls";
import { Popover } from "../../ui/layers";
import { saveEpub } from "../book/save";

export function StudioTools() {
  const canUndo = useStore(library, (state) => state.undo.length > 0);
  const canRedo = useStore(library, (state) => state.redo.length > 0);
  const busy = useStore(
    designTask,
    (state) => state.task?.status === "running",
  );
  return (
    <>
      <IconButton
        label="撤销"
        shortcut={keys("Z")}
        disabled={!canUndo || busy}
        onClick={undo}
      >
        <Undo2 size={18} />
      </IconButton>
      <IconButton
        label="重做"
        shortcut={keys("⇧Z")}
        disabled={!canRedo || busy}
        onClick={redo}
      >
        <Redo2 size={18} />
      </IconButton>
      <Popover
        title="文字与颜色"
        align="end"
        trigger={
          <IconButton label="文字与颜色" disabled={busy}>
            <ALargeSmall size={21} />
          </IconButton>
        }
      >
        <Type />
      </Popover>
      <IconButton label="导出 EPUB" onClick={() => void saveEpub()}>
        <Share size={17} />
      </IconButton>
    </>
  );
}

const colors = [
  ["paper", "纸"],
  ["ink", "正文"],
  ["accent", "标题"],
  ["muted", "辅助文字"],
] as const;

function Type() {
  const files = useStore(library, (state) => designFiles(state.book!.project));
  const { theme } = designOf(files);
  const change = (part: Partial<Theme>) =>
    setDesign(
      {
        ...files,
        "theme.json": JSON.stringify(
          themeSchema.parse({ ...theme, ...part }),
          null,
          2,
        ),
      },
      `theme:${Object.keys(part)[0]}`,
    );
  const font = (label: string, key: "bodyFont" | "titleFont") => (
    <SelectRow
      label={label}
      value={theme[key] in bookFonts ? theme[key] : ""}
      options={[
        ...(theme[key] in bookFonts ? [] : [{ value: "", label: "自定" }]),
        ...Object.entries(bookFonts).map(([value, { name }]) => ({
          value,
          label: name,
        })),
      ]}
      onChange={(value) => change({ [key]: value })}
    />
  );
  return (
    <>
      {font("正文字体", "bodyFont")}
      {font("标题字体", "titleFont")}
      <SliderRow
        label="字号"
        min={0.8}
        max={1.3}
        step={0.05}
        show={(value) => `${Math.round(value * 100)}%`}
        value={theme.size}
        onChange={(size) => change({ size })}
      />
      <SliderRow
        label="行距"
        min={1.3}
        max={2.6}
        step={0.05}
        show={(value) => value.toFixed(2)}
        value={theme.lineHeight}
        onChange={(lineHeight) => change({ lineHeight })}
      />
      <SliderRow
        label="段距"
        min={0}
        max={1.5}
        step={0.05}
        show={(value) => value.toFixed(2)}
        value={theme.paragraphGap}
        onChange={(paragraphGap) => change({ paragraphGap })}
      />
      <SwitchRow
        label="首行缩进"
        checked={theme.indent > 0}
        onChange={(on) => change({ indent: on ? 2 : 0 })}
      />
      <Row label="对齐">
        <Segmented
          label="对齐"
          value={theme.align}
          options={[
            { value: "justify", label: "两端" },
            { value: "left", label: "靠左" },
          ]}
          onChange={(align) => change({ align })}
        />
      </Row>
      <hr />
      <Row label="颜色">
        <span className="swatches">
          {colors.map(([key, label]) => (
            <Swatch
              key={key}
              label={label}
              value={theme[key]}
              onChange={(value) => change({ [key]: value })}
            />
          ))}
        </span>
      </Row>
    </>
  );
}
