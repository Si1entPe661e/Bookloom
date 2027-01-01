import { Trash2 } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { draw } from "../../app/drawings";
import { notify } from "../../app/notify";
import { useStore } from "../../app/store";
import { ui } from "../../app/ui";
import type { Reader } from "../../reading/reader";
import { highlightColors, type HighlightColor } from "../../reading/settings";
import { Button, IconButton } from "../../ui/controls";

const colorNames: Record<HighlightColor, string> = {
  yellow: "黄色",
  red: "红色",
  green: "绿色",
  blue: "蓝色",
  violet: "紫色",
};
const styles = [
  ["highlight", "高亮"],
  ["underline", "下划线"],
  ["squiggly", "波浪线"],
] as const;

export default function SelectionBar({ reader }: { reader: Reader }) {
  const popup = useStore(reader.state, (state) => state.popup);
  const [writing, setWriting] = useState<string | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const annotation = popup?.kind === "annotation" ? popup.annotation : null;
  const key =
    popup && (popup.kind === "selection" ? popup.cfi : popup.annotation.id);
  useEffect(() => setWriting(annotation?.note ? annotation.note : null), [key]);
  useLayoutEffect(() => {
    if (!popup || !bar.current) return;
    const { offsetWidth: width, offsetHeight: height } = bar.current;
    const { left, right, top, bottom } = popup.box;
    const x = Math.min(
      innerWidth - width - 12,
      Math.max(12, (left + right) / 2 - width / 2),
    );
    const y =
      top - height - 10 > 58
        ? top - height - 10
        : Math.min(innerHeight - height - 12, bottom + 10);
    Object.assign(bar.current.style, { left: `${x}px`, top: `${y}px` });
  });
  if (!popup) return null;
  const quote = annotation
    ? annotation.quote
    : popup.kind === "selection"
      ? popup.quote
      : "";
  const point =
    popup.kind === "selection"
      ? popup.point
      : { chapterId: popup.annotation.chapterId };
  const mark = (color: HighlightColor) => {
    const { pen } = reader.state.get();
    if (popup.kind === "selection") reader.annotate(popup, { ...pen, color });
    else reader.updateAnnotation({ ...popup.annotation, color });
  };
  const finish = () => {
    if (writing === null) return;
    if (popup.kind === "selection")
      reader.annotate(popup, undefined, writing.trim());
    else {
      reader.updateAnnotation({ ...popup.annotation, note: writing.trim() });
      reader.closeLayers();
    }
  };
  return (
    <div
      ref={bar}
      className="selection-bar"
      role="toolbar"
      aria-label="选中的文字"
      onMouseDown={(event) => event.stopPropagation()}
    >
      {writing !== null ? (
        <div className="selection-note">
          <textarea
            autoFocus
            className="field"
            rows={3}
            placeholder="写点什么"
            aria-label="笔记"
            value={writing}
            onChange={(event) => setWriting(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey))
                finish();
              if (event.key === "Escape") reader.closeLayers();
            }}
          />
          <div>
            {annotation && (
              <IconButton
                label="删除笔记"
                small
                onClick={() => reader.removeAnnotation(annotation)}
              >
                <Trash2 size={15} />
              </IconButton>
            )}
            <Button small tone="primary" onClick={finish}>
              完成
            </Button>
          </div>
        </div>
      ) : (
        <>
          {(Object.keys(highlightColors) as HighlightColor[]).map((color) => (
            <button
              key={color}
              type="button"
              className="pen"
              aria-label={`${colorNames[color]}标记`}
              aria-pressed={annotation?.color === color}
              style={{ "--color": highlightColors[color] } as CSSProperties}
              onClick={() => mark(color)}
            />
          ))}
          <hr />
          {annotation ? (
            <>
              {styles.map(([style, label]) => (
                <Button
                  key={style}
                  aria-pressed={annotation.style === style}
                  onClick={() =>
                    reader.updateAnnotation({ ...annotation, style })
                  }
                >
                  {label}
                </Button>
              ))}
              <hr />
            </>
          ) : (
            <Button
              onClick={() => {
                void navigator.clipboard.writeText(quote);
                reader.deselect();
                notify("已复制。");
              }}
            >
              复制
            </Button>
          )}
          <Button onClick={() => setWriting("")}>笔记</Button>
          <Button
            onClick={() => {
              draw({
                request: "把选中的这一段画出来",
                label: quote.slice(0, 40),
                passage: quote,
                upTo: point,
              });
              ui.set({ draw: true });
              reader.deselect();
            }}
          >
            画出来
          </Button>
          {annotation && (
            <IconButton
              label="删除"
              onClick={() => reader.removeAnnotation(annotation)}
            >
              <Trash2 size={16} />
            </IconButton>
          )}
        </>
      )}
    </div>
  );
}
