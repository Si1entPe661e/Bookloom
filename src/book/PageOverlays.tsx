import {
  Check,
  Copy,
  Highlighter,
  NotebookPen,
  Search,
  Trash2,
  X,
} from "lucide-react";
import {
  highlightColors,
  type HighlightColor,
  type HighlightStyle,
  type ReaderAnnotation,
} from "../core/reader";
import { IconButton } from "../ui/controls";
import type { Book } from "./useBook";

export type NoteTarget =
  { annotation: ReaderAnnotation } | { cfi: string; quote: string };
const colorNames: Record<HighlightColor, string> = {
  yellow: "黄色",
  red: "红色",
  green: "绿色",
  blue: "蓝色",
  violet: "紫色",
};
const styleNames: Record<HighlightStyle, string> = {
  highlight: "底色",
  underline: "下划线",
  squiggly: "波浪线",
};

// What opens on top of a page: the toolbar for selected text, a footnote and
// an enlarged picture.
export default function PageOverlays({
  book,
  onNote,
  onSearch,
  onError,
}: {
  book: Book;
  onNote: (target: NoteTarget) => void;
  onSearch: (text: string) => void;
  onError: (message: string) => void;
}) {
  const { popup, footnote, image } = book;
  return (
    <>
      {popup && (
        <div
          className="selection-toolbar"
          role="toolbar"
          aria-label={popup.kind === "selection" ? "选中文字操作" : "高亮操作"}
          style={{ left: popup.x, top: popup.y }}
          onMouseDown={(e) => e.preventDefault()}
        >
          <div>
            {popup.kind === "selection" ? (
              <>
                <button
                  type="button"
                  className="quiet-button"
                  onClick={() => book.addAnnotation(popup.cfi, popup.quote)}
                >
                  <Highlighter size={16} />
                  高亮
                </button>
                <button
                  type="button"
                  className="quiet-button"
                  onClick={() => {
                    onNote({ cfi: popup.cfi, quote: popup.quote });
                    book.clearSelection();
                  }}
                >
                  <NotebookPen size={16} />
                  笔记
                </button>
                <IconButton
                  label="在全书中搜索选中文字"
                  onClick={() => {
                    onSearch(popup.quote.slice(0, 60));
                    book.clearSelection();
                  }}
                >
                  <Search size={16} />
                </IconButton>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="quiet-button"
                  onClick={() => {
                    onNote({ annotation: popup.annotation });
                    book.setPopup(undefined);
                  }}
                >
                  <NotebookPen size={16} />
                  {popup.annotation.note ? "编辑笔记" : "笔记"}
                </button>
                <IconButton
                  label="删除高亮"
                  onClick={() => book.removeAnnotation(popup.annotation)}
                >
                  <Trash2 size={16} />
                </IconButton>
              </>
            )}
            <IconButton
              label="复制文字"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(
                    popup.kind === "selection"
                      ? popup.quote
                      : popup.annotation.quote,
                  );
                  book.clearSelection();
                  book.setStatus("已复制");
                } catch {
                  onError("无法复制，请使用系统复制快捷键。");
                }
              }}
            >
              <Copy size={16} />
            </IconButton>
            <IconButton label="关闭文字操作" onClick={book.clearSelection}>
              <X size={15} />
            </IconButton>
          </div>
          <div className="highlight-choices">
            {(Object.keys(highlightColors) as HighlightColor[]).map((c) => {
              const active =
                popup.kind === "selection"
                  ? book.color === c
                  : popup.annotation.color === c;
              return (
                <button
                  key={c}
                  type="button"
                  aria-label={`${colorNames[c]}高亮`}
                  aria-pressed={active}
                  style={{ background: highlightColors[c] }}
                  onClick={() => {
                    book.setColor(c);
                    if (popup.kind === "annotation") {
                      const next = { ...popup.annotation, color: c };
                      book.updateAnnotation(next);
                      book.setPopup({ ...popup, annotation: next });
                    }
                  }}
                >
                  {active && <Check size={12} strokeWidth={3} />}
                </button>
              );
            })}
            <span aria-hidden="true" />
            {(Object.keys(styleNames) as HighlightStyle[]).map((s) => {
              const active =
                popup.kind === "selection"
                  ? book.highlightStyle === s
                  : popup.annotation.style === s;
              return (
                <button
                  key={s}
                  type="button"
                  className="highlight-style"
                  data-style={s}
                  aria-label={styleNames[s]}
                  title={styleNames[s]}
                  aria-pressed={active}
                  onClick={() => {
                    book.setHighlightStyle(s);
                    if (popup.kind === "annotation") {
                      const next = { ...popup.annotation, style: s };
                      book.updateAnnotation(next);
                      book.setPopup({ ...popup, annotation: next });
                    }
                  }}
                >
                  <span>文</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
      <div
        className="footnote"
        role="dialog"
        aria-label="注释"
        hidden={!footnote}
        style={footnote ? { left: footnote.x, top: footnote.y } : undefined}
      >
        <div ref={book.footnoteBox} />
        <IconButton
          label="关闭注释"
          className="small"
          onClick={() => book.setFootnote(undefined)}
        >
          <X size={14} />
        </IconButton>
      </div>
      {footnote && (
        <button
          type="button"
          className="footnote-scrim"
          aria-label="关闭注释"
          tabIndex={-1}
          onClick={() => book.setFootnote(undefined)}
        />
      )}
      {image && (
        <div
          className="image-viewer"
          role="dialog"
          aria-label="查看图片"
          onClick={() => book.setImage(undefined)}
        >
          <img src={image} alt="书中图片" />
          <IconButton
            label="关闭图片"
            className="circular"
            onClick={() => book.setImage(undefined)}
          >
            <X size={16} />
          </IconButton>
        </div>
      )}
    </>
  );
}
