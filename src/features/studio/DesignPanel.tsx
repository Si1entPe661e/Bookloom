import { useEffect, useRef, useState, type CSSProperties } from "react";
import { askDesign, designTask, setDesign, stopDesign } from "../../app/design";
import { library } from "../../app/library";
import { useStore } from "../../app/store";
import type { DesignFiles } from "../../book/model";
import type { DesignStep } from "../../typeset/agent/turn";
import { designFiles } from "../../typeset/compile";
import { designOf } from "../../typeset/design";
import { lookOf, looks } from "../../typeset/looks";
import { wordsOf } from "../../platform/words";
import { fontValue } from "../../typeset/theme";
import Composer from "../../ui/Composer";
import { Button, Spinner } from "../../ui/controls";
import type { Sheet } from "./sheet";
import { makeThumbs, thumbs } from "./thumbs";

const stepText = (step: DesignStep | undefined) => {
  if (!step) return "正在看这本书";
  if (step.kind === "searching") return `正在查找${wordsOf(step.words)}`;
  if (step.kind === "writing") return "正在修改排版";
  if (step.kind === "looking") return `正在看「${step.page}」的效果`;
  return "正在读正文";
};
const ideas = [
  "帮我把整本书排好",
  "章节标题更醒目，编号和标题分开",
  "加一个和故事相称的扉页",
  "把书里的信件、告示排出来",
];

export default function DesignPanel({ sheet }: { sheet: Sheet }) {
  const project = useStore(library, (state) => state.book!.project);
  const task = useStore(designTask, (state) => state.task);
  const picked = useStore(sheet.state, (state) => state.picked);
  const page = useStore(sheet.state, (state) => state.page);
  const [text, setText] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const { designLog: log } = project;
  const design = designFiles(project);
  const busy = task?.status === "running";
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [log.length, task?.status]);
  useEffect(() => {
    const timer = setTimeout(() => void makeThumbs(project), 300);
    return () => clearTimeout(timer);
  }, [project]);

  const send = (request: string) => {
    setText("");
    const {
      kind: _,
      figureId: __,
      path: ___,
      rect: ____,
      ...selection
    } = picked || ({} as NonNullable<typeof picked>);
    void askDesign(request, picked ? selection : undefined, page?.chapterId);
  };
  return (
    <>
      <Looks current={design} busy={busy} />
      <div className="log scroll">
        {log.map((entry) => {
          const now = !busy && !!entry.files && entry.files === design;
          return (
            <article key={entry.id} aria-current={now || undefined}>
              <h3>{entry.request}</h3>
              <p className="selectable">{entry.reply}</p>
              {entry.files && !now && !same(entry.files, design) && (
                <Button
                  small
                  tone="plain"
                  disabled={busy}
                  onClick={() => setDesign(entry.files)}
                >
                  用这一版
                </Button>
              )}
            </article>
          );
        })}
        {task && (
          <article>
            <h3>{task.request}</h3>
            {busy ? (
              <p className="live" role="status">
                <Spinner />
                {stepText(task.step)}
              </p>
            ) : (
              <>
                <p>{task.message}</p>
                <Button
                  small
                  onClick={() =>
                    void askDesign(task.request, task.selection, task.chapterId)
                  }
                >
                  再试一次
                </Button>
              </>
            )}
          </article>
        )}
        {!log.length && !task && (
          <div className="ideas">
            {ideas.map((idea) => (
              <button key={idea} type="button" onClick={() => send(idea)}>
                {idea}
              </button>
            ))}
          </div>
        )}
        <div ref={end} />
      </div>
      <Composer
        ref={field}
        label="想怎么排"
        placeholder={picked ? "想怎么改这里？" : "想排成什么样？"}
        value={text}
        busy={busy}
        chip={
          picked
            ? {
                text: (
                  <>
                    <b>{picked.what}</b> {picked.text}
                  </>
                ),
                onClear: () => sheet.clear(),
              }
            : undefined
        }
        onChange={setText}
        onSend={send}
        onStop={() => setText(stopDesign())}
      />
    </>
  );
}
const same = (a: DesignFiles, b: DesignFiles) =>
  JSON.stringify(a) === JSON.stringify(b);

function Looks({ current, busy }: { current: DesignFiles; busy: boolean }) {
  const images = useStore(thumbs, (state) => state.images);
  const chosen = lookOf(current)?.id;
  const list = useRef<HTMLDivElement>(null);
  return (
    <div
      ref={list}
      className="looks"
      role="radiogroup"
      aria-label="风格"
      onWheel={(event) => {
        if (Math.abs(event.deltaY) > Math.abs(event.deltaX))
          list.current!.scrollLeft += event.deltaY;
      }}
    >
      {looks.map((look) => {
        const { theme } = designOf(look.files);
        return (
          <button
            key={look.id}
            type="button"
            role="radio"
            aria-checked={chosen === look.id}
            disabled={busy}
            onClick={() => setDesign(look.files)}
          >
            <span
              className="look"
              style={
                {
                  background: theme.paper,
                  color: theme.accent,
                  fontFamily: fontValue(theme.titleFont),
                } as CSSProperties
              }
            >
              {images[look.id] ? <img src={images[look.id]} alt="" /> : "文"}
            </span>
            {look.name}
          </button>
        );
      })}
    </div>
  );
}
