import { ImagePlus, Merge, Pencil, Scissors, Trash2 } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { library } from "../../app/library";
import { useStore } from "../../app/store";
import { ui } from "../../app/ui";
import {
  editText,
  mergeWithPrevious,
  removeFigure,
  renameChapter,
  splitChapter,
  updateFigure,
} from "../../book/edit";
import type { FigureSize } from "../../book/model";
import { Button, IconButton, Segmented } from "../../ui/controls";
import { edit } from "./ChapterMenu";
import { HEIGHT, WIDTH, type Picked, type Sheet } from "./sheet";

const sizes: { value: FigureSize; label: string }[] = [
  { value: "small", label: "小" },
  { value: "medium", label: "中" },
  { value: "large", label: "通栏" },
  { value: "page", label: "整页" },
];

// What can be done by hand to the thing picked on the page.
export default function PickBar({
  sheet,
  picked,
  scale,
}: {
  sheet: Sheet;
  picked: Picked;
  scale: number;
}) {
  const project = useStore(library, (state) => state.book!.project);
  const shown = useStore(sheet.state, (state) => state.shown);
  const [draft, setDraft] = useState<string | null>(null);
  const [splitting, setSplitting] = useState<string | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    setDraft(null);
    setSplitting(null);
  }, [picked.path]);
  useLayoutEffect(() => {
    if (!bar.current || !picked.rect) return;
    const {
      offsetWidth: width,
      offsetHeight: height,
      offsetParent,
    } = bar.current;
    const room = offsetParent as HTMLElement;
    const left = (room.clientWidth - WIDTH * shown * scale) / 2;
    const top = (room.clientHeight - HEIGHT * scale) / 2;
    const { rect } = picked;
    const x = left + (rect.left + rect.width / 2) * scale - width / 2;
    const below = top + (rect.top + rect.height) * scale + 12;
    const y =
      below + height < room.clientHeight - 6
        ? below
        : Math.max(6, top + rect.top * scale - height - 12);
    bar.current.style.left = `${Math.min(room.clientWidth - width - 10, Math.max(10, x))}px`;
    bar.current.style.top = `${y}px`;
  });
  const { kind, blockId, chapterId, figureId } = picked;
  const chapter = project.chapters.find((c) => c.id === chapterId);
  const block = chapter?.blocks.find((b) => b.id === blockId);
  const figure = project.figures.find((f) => f.id === figureId);
  const index = chapter ? project.chapters.indexOf(chapter) : -1;
  const pictures = () => ui.set({ studio: "pictures" });

  let content;
  if (draft !== null || splitting !== null) {
    const isSplit = splitting !== null;
    const value = isSplit ? splitting : draft!;
    const set = isSplit ? setSplitting : setDraft;
    const save = () => {
      if (
        !isSplit &&
        value === (kind === "title" ? chapter?.title : block?.text)
      )
        return setDraft(null);
      const done = isSplit
        ? edit((p) => splitChapter(p, blockId!, value))
        : kind === "title"
          ? edit((p) => renameChapter(p, chapterId!, value))
          : edit((p) => editText(p, blockId!, value));
      if (!done) return;
      setDraft(null);
      setSplitting(null);
      if (isSplit) sheet.go({ chapterId: "", blockId: blockId! });
    };
    content = (
      <div className="selection-note wide">
        <textarea
          autoFocus
          className="field scroll"
          rows={kind === "text" && !isSplit ? 5 : 1}
          aria-label={
            isSplit ? "新章节的标题" : kind === "title" ? "章节标题" : "正文"
          }
          placeholder={isSplit ? "新章节的标题" : ""}
          value={value}
          onChange={(event) => set(event.target.value)}
          onKeyDown={(event) => {
            const single = isSplit || kind === "title";
            if (
              event.key === "Enter" &&
              !event.nativeEvent.isComposing &&
              (single || event.metaKey || event.ctrlKey)
            ) {
              event.preventDefault();
              save();
            }
            if (event.key === "Escape") {
              setDraft(null);
              setSplitting(null);
            }
          }}
        />
        <div>
          <Button
            small
            tone="plain"
            onClick={() => {
              setDraft(null);
              setSplitting(null);
            }}
          >
            取消
          </Button>
          <Button small tone="primary" onClick={save}>
            {isSplit ? "分章" : "完成"}
          </Button>
        </div>
      </div>
    );
  } else if (kind === "text" && block)
    content = (
      <>
        <Button onClick={() => setDraft(block.text)}>
          <Pencil size={14} />
          改文字
        </Button>
        <Button onClick={pictures}>
          <ImagePlus size={15} />
          插图
        </Button>
        {chapter!.blocks[0] !== block && (
          <Button
            onClick={() =>
              setSplitting(block.text.length <= 40 ? block.text.trim() : "")
            }
          >
            <Scissors size={14} />
            从这里分章
          </Button>
        )}
      </>
    );
  else if (kind === "title" && chapter)
    content = (
      <>
        <Button onClick={() => setDraft(chapter.title)}>
          <Pencil size={14} />
          改标题
        </Button>
        <Button onClick={pictures}>
          <ImagePlus size={15} />
          插图
        </Button>
        {index > 0 && (
          <Button onClick={() => edit((p) => mergeWithPrevious(p, chapter.id))}>
            <Merge size={14} />
            并入上一章
          </Button>
        )}
      </>
    );
  else if (kind === "figure" && figure)
    content = (
      <div className="figure-tools">
        <div>
          <Segmented
            label="插图大小"
            value={figure.size}
            options={sizes}
            onChange={(size) =>
              edit((p) => updateFigure(p, figure.id, { size }))
            }
          />
          <IconButton
            label="从书中移除"
            onClick={() => {
              edit((p) => removeFigure(p, figure.id));
              sheet.clear();
            }}
          >
            <Trash2 size={16} />
          </IconButton>
        </div>
        <input
          key={figure.id}
          className="field"
          aria-label="图注"
          placeholder="图注"
          defaultValue={figure.caption}
          onBlur={(event) => {
            const caption = event.target.value.trim();
            if (caption !== figure.caption)
              edit((p) => updateFigure(p, figure.id, { caption }));
          }}
          onKeyDown={(event) =>
            event.key === "Enter" &&
            !event.nativeEvent.isComposing &&
            event.currentTarget.blur()
          }
        />
      </div>
    );
  else if (kind === "part")
    content = (
      <Button onClick={() => ui.set({ dialog: "info" })}>
        <Pencil size={14} />
        改书名和作者
      </Button>
    );
  else return null;
  return (
    <div
      ref={bar}
      className="selection-bar pick-bar"
      role="toolbar"
      aria-label={picked.what}
    >
      {content}
    </div>
  );
}
