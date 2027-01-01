import { Tooltip } from "@base-ui/react/tooltip";
import { useEffect } from "react";
import BookView from "../features/book/BookView";
import { InfoDialog, UpdateDialog } from "../features/book/BookDialogs";
import { saving } from "../features/book/save";
import Settings from "../features/settings/Settings";
import Shelf from "../features/shelf/Shelf";
import {
  dragWindow,
  onMenu,
  saveBeforeWindowCloses,
  trackWindowButtons,
  zoomWindow,
} from "../platform/window";
import { checkForUpdate } from "../platform/update";
import { Spinner } from "../ui/controls";
import { Notices } from "../ui/layers";
import { library, loadShelf, saveBook } from "./library";
import { useStore } from "./store";
import { ui } from "./ui";

export default function App() {
  const open = useStore(library, (state) => state.book?.project.id);
  const { label, part } = useStore(saving, (state) => state);
  useEffect(() => {
    void loadShelf();
    const stops = [
      trackWindowButtons(),
      saveBeforeWindowCloses(() => Promise.resolve(saveBook())),
      onMenu((id) => {
        if (id === "about" || id === "check-update")
          ui.set({ dialog: "settings" });
        if (id === "check-update") void checkForUpdate();
      }),
    ];
    return () => stops.forEach((stop) => stop());
  }, []);
  // The empty parts of the bar move the window, as a title bar does.
  const onBar = (event: React.MouseEvent) => {
    const target = event.target as Element;
    return (
      event.button === 0 &&
      !!target.closest(".bar") &&
      !target.closest("button, input, .segmented, .search")
    );
  };
  return (
    <Tooltip.Provider delay={500} closeDelay={0}>
      <div
        className="screen"
        key={open || "shelf"}
        onMouseDown={(event) =>
          onBar(event) && event.detail === 1 && dragWindow()
        }
        onDoubleClick={(event) => onBar(event) && zoomWindow()}
      >
        {open ? <BookView /> : <Shelf />}
      </div>
      <InfoDialog />
      <UpdateDialog />
      <Settings />
      {label && (
        <div className="saving" role="status">
          <Spinner />
          {label}
          {part > 0 && ` ${Math.round(part * 100)}%`}
        </div>
      )}
      <Notices />
    </Tooltip.Provider>
  );
}
