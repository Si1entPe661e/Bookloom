import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Eraser,
  Merge,
} from "lucide-react";
import type { App } from "../app/useApp";
import ParagraphEditor from "../components/ParagraphEditor";
import { cleaningChanges, mergeNext, moveChapter } from "../core/edit";
import type { Project } from "../core/model";
import { IconButton } from "../ui/controls";

const STEP = 160;
export type TextView = "edit" | "compare";

export default function TextEditor({
  app,
  project,
  view,
}: {
  app: App;
  project: Project;
  view: TextView;
}) {
  const index = Math.max(
    0,
    project.chapters.findIndex((c) => c.id === app.chapterId),
  );
  const chapter = project.chapters[index];
  const last = index >= project.chapters.length - 1;
  const busy = !!app.busy;
  const [visible, setVisible] = useState(STEP);
  const scroll = useRef<HTMLDivElement>(null);
  const spaces = useMemo(() => cleaningChanges(project).length, [project]);
  useEffect(() => {
    scroll.current?.scrollTo?.(0, 0);
    setVisible(STEP);
  }, [chapter.id, view]);
  const changeBlock = (id: string, text: string) => {
    if (chapter.blocks.find((b) => b.id === id)?.text === text) return;
    app.commit("修改正文", (draft) => {
      draft.chapters
        .find((c) => c.id === chapter.id)!
        .blocks.find((b) => b.id === id)!.text = text;
    });
  };
  const changeChapter = (
    label: string,
    key: "title" | "volume",
    value: string,
  ) => {
    if (value !== chapter[key])
      app.commit(label, (draft) => {
        draft.chapters.find((c) => c.id === chapter.id)![key] = value;
      });
  };
  return (
    <div className="text-scroll" ref={scroll}>
      <div className={`text-page ${view}`}>
        {view === "edit" ? (
          <>
            <div className="chapter-fields">
              <input
                key={`${chapter.id}:volume:${chapter.volume}`}
                className="volume-entry"
                defaultValue={chapter.volume}
                placeholder="未分卷"
                aria-label="所属卷"
                maxLength={500}
                disabled={busy}
                onBlur={(event) =>
                  changeChapter("修改所属卷", "volume", event.target.value)
                }
              />
              <input
                key={`${chapter.id}:title:${chapter.title}`}
                className="title-entry"
                defaultValue={chapter.title}
                placeholder="章节标题"
                aria-label="章节标题"
                maxLength={500}
                disabled={busy}
                onBlur={(event) =>
                  changeChapter("修改章节标题", "title", event.target.value)
                }
              />
            </div>
            <div className="chapter-tools" role="toolbar" aria-label="章节操作">
              <IconButton
                label="上一章"
                disabled={!index}
                onClick={() => app.setChapterId(project.chapters[index - 1].id)}
              >
                <ChevronLeft size={17} />
              </IconButton>
              <IconButton
                label="下一章"
                disabled={last}
                onClick={() => app.setChapterId(project.chapters[index + 1].id)}
              >
                <ChevronRight size={17} />
              </IconButton>
              <span />
              <button
                type="button"
                className="quiet-button"
                disabled={busy || !index}
                onClick={() =>
                  app.applyProject((p) => moveChapter(p, chapter.id, -1))
                }
              >
                <ArrowUp size={15} />
                上移
              </button>
              <button
                type="button"
                className="quiet-button"
                disabled={busy || last}
                onClick={() =>
                  app.applyProject((p) => moveChapter(p, chapter.id, 1))
                }
              >
                <ArrowDown size={15} />
                下移
              </button>
              <button
                type="button"
                className="quiet-button"
                disabled={busy || last}
                onClick={() =>
                  app.applyProject((p) => mergeNext(p, chapter.id))
                }
              >
                <Merge size={15} />
                合并下一章
              </button>
              {spaces > 0 && (
                <button
                  type="button"
                  className="quiet-button"
                  disabled={busy}
                  onClick={() => app.setModal("clean")}
                >
                  <Eraser size={15} />
                  清理空格 {spaces}
                </button>
              )}
            </div>
            {!chapter.blocks.length && (
              <p className="sidebar-empty">这一章没有正文，可以合并下一章。</p>
            )}
            {chapter.blocks.slice(0, visible).map((block, i) => (
              <ParagraphEditor
                key={block.id}
                block={block}
                index={i}
                disabled={busy}
                onChange={(text) => changeBlock(block.id, text)}
                onSplit={() => {
                  app.setSplitBlockId(block.id);
                  app.setModal("split");
                }}
              />
            ))}
          </>
        ) : (
          <>
            <div className="compare-row compare-heading">
              <span>原文</span>
              <span>现在</span>
            </div>
            {chapter.blocks.slice(0, visible).map((block) => {
              const changed = block.text !== block.sourceText;
              return (
                <div
                  className="compare-row"
                  data-changed={changed || undefined}
                  key={block.id}
                >
                  <p>{block.sourceText}</p>
                  <div>
                    <p>{block.text}</p>
                    {changed && (
                      <button
                        type="button"
                        className="secondary-button"
                        disabled={busy}
                        onClick={() => changeBlock(block.id, block.sourceText)}
                      >
                        恢复本段原文
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </>
        )}
        {visible < chapter.blocks.length && (
          <button
            type="button"
            className="secondary-button load-more"
            onClick={() => setVisible(visible + STEP)}
          >
            继续显示正文
          </button>
        )}
      </div>
    </div>
  );
}
