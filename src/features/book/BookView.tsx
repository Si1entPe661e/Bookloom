import {
  BookOpenText,
  ChevronLeft,
  Ellipsis,
  FileDown,
  Info,
  List,
  RefreshCw,
  Settings,
  Share,
} from "lucide-react";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { connect } from "../../app/codex";
import { placePicture } from "../../app/drawings";
import {
  closeBook,
  library,
  redo,
  setMode,
  undo,
  type Mode,
} from "../../app/library";
import { theme } from "../../app/preferences";
import { useStore } from "../../app/store";
import { closeLayers, ui } from "../../app/ui";
import { Reader } from "../../reading/reader";
import { IconButton, keys, Segmented } from "../../ui/controls";
import { Menu, MenuItem, MenuLine } from "../../ui/layers";
import Viewer from "../pictures/Viewer";
import Contents from "../reader/Contents";
import ReaderStage from "../reader/ReaderStage";
import { ReaderTools } from "../reader/ReaderTools";
import { Sheet } from "../studio/sheet";
import { StudioTools } from "../studio/StudioTools";
import { saveEpub, saveProject } from "./save";
import { pageChrome } from "./chrome";
import "./book.css";

const toggleContents = () =>
  ui.set(({ left }) => ({ left: left ? null : "contents" }));
const loadStudio = () => import("../studio/Studio");
const Studio = lazy(loadStudio);

export default function BookView() {
  const book = useStore(library, (state) => state.book)!;
  const mode = useStore(library, (state) => state.mode);
  const dark = useStore(theme, (state) => state.dark);
  const left = useStore(ui, (state) => state.left);
  const drawing = useStore(ui, (state) => state.draw);
  const id = book.project.id;
  const reader = useMemo(() => new Reader(id), [id]);
  const sheet = useMemo(() => new Sheet(), [id]);
  const colors = useStore(reader.state, (state) => state.colors);
  const [studio, setStudio] = useState(mode === "design");
  const [near, setNear] = useState(true);
  const from = useRef<string>(undefined);
  const quiet = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    void connect();
    const ahead = setTimeout(loadStudio, 1500);
    return () => {
      clearTimeout(ahead);
      reader.dispose();
      closeLayers();
    };
  }, [reader]);
  // The reader follows the book while it is the one on screen; what is done in
  // the studio reaches it on the way back.
  useEffect(() => {
    if (mode === "read") reader.show(book, dark);
    else setStudio(true);
  }, [reader, book, dark, mode]);
  useEffect(() => pageChrome(mode === "read" ? colors : null), [mode, colors]);
  useEffect(() => () => pageChrome(null), []);

  const change = useCallback(
    (next: Mode) => {
      if (next === library.get().mode) return;
      closeLayers();
      if (next === "design") {
        const { place } = reader.state.get();
        if (place && place.point.chapterId !== sheet.point?.chapterId)
          sheet.go(place.point);
        from.current = place?.point.chapterId;
      } else {
        // Back to the page left for the studio, or to where the work went.
        const { point } = sheet;
        if (point && point.chapterId !== from.current) reader.goToPoint(point);
      }
      setMode(next);
    },
    [reader, sheet],
  );

  // The controls leave the page to the reader after a moment.
  const stay = useCallback((time = 2600) => {
    setNear(true);
    clearTimeout(quiet.current);
    quiet.current = setTimeout(() => setNear(false), time);
  }, []);
  useEffect(() => {
    stay();
    return () => clearTimeout(quiet.current);
  }, [stay, mode]);
  useEffect(() => {
    reader.onPress = () =>
      setNear((shown) => {
        clearTimeout(quiet.current);
        return !shown;
      });
  }, [reader]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = !!target?.closest?.(
        "input:not([type=range]), textarea, select, [contenteditable=true]",
      );
      const command = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();
      if (event.defaultPrevented || document.querySelector(".dialog")) return;
      // The first press leaves the field, the next closes what it is in.
      if (event.key === "Escape" && typing && !event.isComposing)
        return target!.blur();
      if (event.key === "Escape" && !typing) {
        if (reader.state.get().image) reader.state.set({ image: undefined });
        else if (ui.get().viewer) ui.set({ viewer: null });
        else {
          reader.deselect();
          sheet.clear();
          closeLayers();
        }
        return;
      }
      if (command && !event.altKey) {
        const act: Record<string, () => void> = {
          e: () => change(library.get().mode === "read" ? "design" : "read"),
          f: () => ui.set({ left: "search" }),
          ...(!typing &&
            library.get().mode === "design" && {
              z: () => (event.shiftKey ? redo() : undo()),
            }),
          ...(library.get().mode === "read" && {
            d: reader.toggleBookmark,
            "=": () => resize(1),
            "+": () => resize(1),
            "-": () => resize(-1),
          }),
        };
        if (!act[key]) return;
        event.preventDefault();
        return act[key]();
      }
      if (typing || event.altKey) return;
      if (target?.closest?.('[role="menu"]')) return;
      // A control that was clicked, rather than reached with the keyboard,
      // leaves the keys to the page.
      const control = target?.closest?.<HTMLElement>("button, input");
      const focused = !!control?.matches(":focus-visible");
      if (!focused) control?.blur();
      if (library.get().mode === "design") {
        if (focused) return;
        if (["arrowright", "arrowdown", "pagedown", " "].includes(key))
          sheet.next();
        else if (["arrowleft", "arrowup", "pageup"].includes(key)) sheet.prev();
        else if (key === "t") toggleContents();
        else return;
        return event.preventDefault();
      }
      if (focused && (key === " " || control!.matches("input, [role=radio]")))
        return;
      const act: Record<string, () => void> = {
        arrowright: reader.right,
        arrowleft: reader.left,
        arrowdown: reader.next,
        arrowup: reader.prev,
        pagedown: reader.next,
        pageup: reader.prev,
        " ": event.shiftKey ? reader.prev : reader.next,
        t: toggleContents,
        m: () => ui.set(({ draw }) => ({ draw: !draw })),
      };
      if (!act[key]) return;
      event.preventDefault();
      act[key]();
    };
    const resize = (step: number) => {
      const { fontSize } = reader.state.get().settings;
      reader.change({ fontSize: Math.min(36, Math.max(14, fontSize + step)) });
    };
    reader.onKey = onKey;
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [reader, sheet, change]);
  // Pictures go into the book where the work or the reading is.
  const insert = useCallback(
    (assetId: string) => {
      const reading = library.get().mode === "read";
      const { picked } = sheet.state.get();
      const point = reading
        ? reader.state.get().place?.point
        : picked?.chapterId
          ? { chapterId: picked.chapterId, blockId: picked.blockId }
          : sheet.point;
      if (!point) return;
      placePicture(assetId, point);
      ui.set({ viewer: null });
      if (!reading) sheet.go(point);
    },
    [reader, sheet],
  );

  const shown = mode === "design" || near || !!left || drawing;
  return (
    <div
      className="book"
      data-mode={mode}
      data-chrome={shown ? "shown" : "hidden"}
      onMouseMove={(event) => {
        if (event.clientY < 84 || event.clientY > innerHeight - 70) stay();
      }}
      onFocusCapture={(event) => {
        if ((event.target as Element).matches(":focus-visible")) stay(8000);
      }}
    >
      <header className="bar" data-tauri-drag-region>
        <div className="bar-side">
          <IconButton label="书架" onClick={() => void closeBook()}>
            <ChevronLeft size={21} />
          </IconButton>
          <IconButton
            label="目录"
            aria-pressed={!!left}
            onClick={toggleContents}
          >
            <List size={19} />
          </IconButton>
        </div>
        <Segmented
          label="阅读或排版"
          value={mode}
          options={[
            { value: "read", label: "阅读" },
            { value: "design", label: "排版" },
          ]}
          onChange={change}
        />
        <div className="bar-side end">
          {mode === "read" ? <ReaderTools reader={reader} /> : <StudioTools />}
          <Menu
            trigger={
              <IconButton label="更多">
                <Ellipsis size={19} />
              </IconButton>
            }
          >
            <MenuItem
              icon={<Share size={15} />}
              onSelect={() => void saveEpub()}
            >
              导出 EPUB…
            </MenuItem>
            <MenuItem
              icon={<FileDown size={15} />}
              onSelect={() => void saveProject()}
            >
              保存制作文件…
            </MenuItem>
            <MenuLine />
            <MenuItem
              icon={<Info size={15} />}
              onSelect={() => ui.set({ dialog: "info" })}
            >
              书籍信息…
            </MenuItem>
            <MenuItem
              icon={<RefreshCw size={15} />}
              onSelect={() => ui.set({ dialog: "update" })}
            >
              更新正文…
            </MenuItem>
            <MenuLine />
            {mode === "read" && (
              <MenuItem
                icon={<BookOpenText size={15} />}
                shortcut={keys("E")}
                onSelect={() => change("design")}
              >
                排版这一页
              </MenuItem>
            )}
            <MenuItem
              icon={<Settings size={15} />}
              onSelect={() => ui.set({ dialog: "settings" })}
            >
              设置…
            </MenuItem>
          </Menu>
        </div>
      </header>
      <ReaderStage reader={reader} hidden={mode !== "read"} />
      {studio && (
        <Suspense>
          <Studio sheet={sheet} hidden={mode !== "design"} />
        </Suspense>
      )}
      <Viewer
        onInsert={insert}
        onGo={(point) =>
          mode === "read" ? reader.goToPoint(point) : sheet.go(point)
        }
      />
      <Contents reader={reader} sheet={sheet} mode={mode} />
    </div>
  );
}
