import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useRef } from "react";
import { designTask } from "../../app/design";
import { library } from "../../app/library";
import { useStore } from "../../app/store";
import { ui } from "../../app/ui";
import { designFiles } from "../../typeset/compile";
import { IconButton, Segmented } from "../../ui/controls";
import PicturePanel from "../pictures/PicturePanel";
import DesignPanel from "./DesignPanel";
import PickBar from "./PickBar";
import { HEIGHT, WIDTH, type Rect, type Sheet } from "./sheet";
import "./studio.css";

export default function Studio({
  sheet,
  hidden,
}: {
  sheet: Sheet;
  hidden: boolean;
}) {
  const book = useStore(library, (state) => state.book)!;
  const draft = useStore(designTask, (state) => state.task?.files);
  const tab = useStore(ui, (state) => state.studio);
  const room = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const files = draft || designFiles(book.project);
  useEffect(() => {
    if (!hidden) sheet.show(book, files);
  }, [sheet, book, files, hidden]);
  useEffect(() => {
    sheet.mount(room.current!, frame.current!);
    return () => sheet.unmount();
  }, [sheet]);
  const { page, at, total, shown, scale, hover, picked } = useStore(
    sheet.state,
    (state) => state,
  );
  const box = ({ left, top, width, height }: Rect, space = 5) => ({
    left: left * scale - space,
    top: top * scale - space,
    width: width * scale + space * 2,
    height: height * scale + space * 2,
  });
  return (
    <main
      className="studio stage"
      data-hidden={hidden || undefined}
      inert={hidden}
    >
      <div className="desk">
        <div ref={room} className="desk-room">
          <div
            className="sheet"
            data-two={shown === 2 || undefined}
            style={{ width: WIDTH * shown * scale, height: HEIGHT * scale }}
          >
            <iframe
              ref={frame}
              title="书页"
              tabIndex={-1}
              sandbox="allow-same-origin"
            />
            {/* The frame takes no events in WebKit, so the glass over it does. */}
            <div
              className="glass"
              onMouseMove={(event) => sheet.hover(event.clientX, event.clientY)}
              onMouseLeave={() => sheet.leave()}
              onClick={(event) => sheet.pick(event.clientX, event.clientY)}
              onWheel={(event) => sheet.wheel(event.nativeEvent)}
            />
            {hover && <span className="outline" style={box(hover)} />}
            {picked?.rect && (
              <span className="outline picked" style={box(picked.rect)} />
            )}
          </div>
          {picked?.rect && (
            <PickBar sheet={sheet} picked={picked} scale={scale} />
          )}
        </div>
        <nav className="pager" aria-label="翻页">
          <IconButton label="上一页" onClick={sheet.prev}>
            <ChevronLeft size={18} />
          </IconButton>
          <button
            type="button"
            className="pager-title clip"
            onClick={() => ui.set({ left: "contents" })}
          >
            {page?.title}
            <span>
              {shown === 2 && at + 1 < total ? `${at + 1}–${at + 2}` : at + 1} /{" "}
              {total}
            </span>
          </button>
          <IconButton label="下一页" onClick={sheet.next}>
            <ChevronRight size={18} />
          </IconButton>
        </nav>
      </div>
      <aside className="side" aria-label="排版与插图">
        <Segmented
          wide
          label="侧栏内容"
          value={tab}
          options={[
            { value: "design", label: "排版" },
            { value: "pictures", label: "插图" },
          ]}
          onChange={(studio) => ui.set({ studio })}
        />
        {tab === "design" ? (
          <DesignPanel sheet={sheet} />
        ) : (
          <PicturePanel open sheet={sheet} />
        )}
      </aside>
    </main>
  );
}
