import { useEffect, useRef } from "react";
import { useStore } from "../../app/store";
import { ui } from "../../app/ui";
import type { Reader } from "../../reading/reader";
import { Spinner } from "../../ui/controls";
import PicturePanel from "../pictures/PicturePanel";
import Zoom from "../pictures/Zoom";
import Progress from "./Progress";
import SelectionBar from "./SelectionBar";

export default function ReaderStage({
  reader,
  hidden,
}: {
  reader: Reader;
  hidden: boolean;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const noteBox = useRef<HTMLDivElement>(null);
  const status = useStore(reader.state, (state) => state.status);
  const message = useStore(reader.state, (state) => state.message);
  const place = useStore(reader.state, (state) => state.place);
  const note = useStore(reader.state, (state) => state.note);
  const image = useStore(reader.state, (state) => state.image);
  const paged = useStore(
    reader.state,
    (state) => state.settings.mode === "paged",
  );
  const drawing = useStore(ui, (state) => state.draw);
  useEffect(() => {
    reader.mount(stage.current!, noteBox.current!);
  }, [reader]);
  const noteLeft = note
    ? Math.min(
        innerWidth - 376,
        Math.max(16, (note.left + note.right) / 2 - 180),
      )
    : 0;
  // As tall as its words, with the 14px above and below them.
  const noteHeight = Math.min(240, Math.ceil(note?.height || 0) + 28);
  const noteTop = note
    ? note.bottom + noteHeight + 20 < innerHeight
      ? note.bottom + 10
      : note.top - noteHeight - 10
    : 0;
  return (
    <main
      className="stage"
      data-hidden={hidden || undefined}
      inert={hidden}
      onMouseDown={() => reader.closeLayers()}
    >
      <div
        ref={stage}
        className="stage"
        onWheel={(event) => reader.wheel(event.nativeEvent)}
      />
      {status === "opening" && <Late />}
      {status === "failed" && <div className="stage-message">{message}</div>}
      {place && (
        <>
          <p className="running-title clip">{place.title}</p>
          <Progress reader={reader} place={place} paged={paged} />
        </>
      )}
      <SelectionBar reader={reader} />
      <div
        ref={noteBox}
        className="footnote"
        data-open={note ? true : undefined}
        style={{
          left: noteLeft,
          top: noteTop,
          height: note ? noteHeight : undefined,
        }}
        onMouseDown={(event) => event.stopPropagation()}
      />
      <PicturePanel floating open={drawing && !hidden} reader={reader} />
      {image && (
        <Zoom
          src={image}
          onClose={() => reader.state.set({ image: undefined })}
        />
      )}
    </main>
  );
}
// Opening usually takes a blink; only a longer wait is worth showing.
const Late = () => (
  <div className="stage-message late">
    <Spinner />
  </div>
);
