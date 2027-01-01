import { Plus, RotateCw, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  draw,
  drawings,
  galleryOf,
  importPicture,
  retryDrawing,
  stopDrawing,
  type Drawing,
} from "../../app/drawings";
import { library } from "../../app/library";
import { useStore } from "../../app/store";
import { ui } from "../../app/ui";
import type { DrawStep } from "../../pictures/agent";
import { wordsOf } from "../../platform/words";
import { pictureUrl } from "../../reading/live-book";
import type { Reader } from "../../reading/reader";
import Composer from "../../ui/Composer";
import { IconButton, Spinner } from "../../ui/controls";
import Panel from "../../ui/Panel";
import type { Sheet } from "../studio/sheet";
import { composing } from "./compose";
import "./pictures.css";

const reading = [
  ["形势地图", "画一张地图，看清主角现在的地盘有多大，周围是谁，正在往哪里去"],
  ["人物关系", "画一张人物关系图，只画到现在为止出场的重要人物"],
  ["眼前这一幕", "把正在读的这一幕画出来"],
  ["主角现在的样子", "画主角现在的样子"],
];
const making = [
  ["封面", "给这本书画一张封面，留出放书名的空处"],
  ["本章插图", "挑这一章最有画面的一刻画成插图"],
  ["地图", "画一张全书主要地点的地图"],
  ["人物关系", "画一张全书主要人物的关系图"],
];
const stepText = (step?: DrawStep) => {
  if (step?.kind === "searching") return `正在查找${wordsOf(step.words)}`;
  if (step?.kind === "drawing") return "正在画";
  if (step?.kind === "checking") return "正在看画得对不对";
  return "正在读正文";
};

export default function PicturePanel({
  open,
  floating = false,
  reader,
  sheet,
}: {
  open: boolean;
  floating?: boolean;
  reader?: Reader;
  sheet?: Sheet;
}) {
  const book = useStore(library, (state) => state.book)!;
  const list = useStore(drawings, (state) => state.list);
  const { text, from } = useStore(composing, (state) => state);
  const source = book.project.assets.find((asset) => asset.id === from);
  const top = useRef<HTMLDivElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const [opened, setOpened] = useState(open);
  useEffect(() => {
    if (open) setOpened(true);
  }, [open]);
  useEffect(() => {
    top.current?.scrollTo({ top: 0, behavior: "smooth" });
  }, [list.length]);
  const send = (request: string, label?: string) => {
    const chapterId = sheet?.state.get().page?.chapterId;
    const chapter = book.project.chapters.find((c) => c.id === chapterId);
    draw({
      request:
        sheet && chapter
          ? `${request}\n（正在排的是「${chapter.title}」）`
          : request,
      label: label ?? request,
      upTo: reader?.state.get().place?.point,
      from: source?.id,
    });
    composing.set({ text: "", from: null });
  };
  const pictures = galleryOf(book.project);
  const wishes = sheet ? making : reading;
  const empty = !pictures.length && !list.length;
  const importButton = sheet && (
    <button type="button" onClick={() => file.current?.click()}>
      <Plus size={13} />
      导入图片
    </button>
  );
  const body = opened && (
    <>
      <div ref={top} className="gallery scroll">
        {list.map((drawing) => (
          <Pending key={drawing.id} drawing={drawing} />
        ))}
        {pictures.map((asset) => (
          <button
            key={asset.id}
            type="button"
            className="picture"
            onClick={() => ui.set({ viewer: asset.id })}
          >
            <img
              src={pictureUrl(book.pictures[asset.id], asset.mime)}
              alt=""
              loading="lazy"
              decoding="async"
              width={asset.width}
              height={asset.height}
            />
            <span>{asset.name}</span>
          </button>
        ))}
        {empty && (
          <div className="ideas">
            {wishes.map(([label, request]) => (
              <button
                key={label}
                type="button"
                onClick={() => send(request, label)}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="wishes">
        {!empty &&
          wishes.map(([label, request]) => (
            <button
              key={label}
              type="button"
              onClick={() => send(request, label)}
            >
              {label}
            </button>
          ))}
        {importButton}
      </div>
      <Composer
        label="想看什么"
        placeholder={source ? "想怎么改？" : "想看什么，都可以画"}
        value={text}
        chip={
          source
            ? {
                text: (
                  <>
                    <b>改</b> {source.name}
                  </>
                ),
                onClear: () => composing.set({ from: null }),
              }
            : undefined
        }
        onChange={(value) => composing.set({ text: value })}
        onSend={(value) => send(value)}
      />
      <input
        ref={file}
        type="file"
        hidden
        accept="image/png,image/jpeg,image/webp,image/gif"
        onChange={async (event) => {
          const picked = event.target.files?.[0];
          event.target.value = "";
          if (picked)
            await importPicture(
              picked.name,
              new Uint8Array(await picked.arrayBuffer()),
            );
        }}
      />
    </>
  );
  if (!floating) return body;
  return (
    <Panel open={open} side="right" label="画图">
      <header className="panel-head">
        <h2>画图</h2>
        <IconButton label="关闭" small onClick={() => ui.set({ draw: false })}>
          <X size={16} />
        </IconButton>
      </header>
      {body}
    </Panel>
  );
}

function Pending({ drawing }: { drawing: Drawing }) {
  const failed = drawing.status === "failed";
  return (
    <div className="picture pending" data-failed={failed || undefined}>
      <div>
        {failed ? (
          <p>{drawing.message}</p>
        ) : (
          <>
            <Spinner />
            <p role="status">
              {drawing.status === "waiting"
                ? "等前面的画完"
                : stepText(drawing.step)}
            </p>
          </>
        )}
      </div>
      <span>
        <span className="clip">
          {drawing.label || drawing.request.split("\n")[0]}
        </span>
        {failed && (
          <IconButton
            label="再试一次"
            small
            onClick={() => retryDrawing(drawing.id)}
          >
            <RotateCw size={14} />
          </IconButton>
        )}
        <IconButton
          label={failed ? "移除" : "停止"}
          small
          onClick={() => stopDrawing(drawing.id)}
        >
          <X size={15} />
        </IconButton>
      </span>
    </div>
  );
}
