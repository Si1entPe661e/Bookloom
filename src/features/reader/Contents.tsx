import { Bookmark, Ellipsis, Search, Trash2 } from "lucide-react";
import {
  type CSSProperties,
  memo,
  startTransition,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Mode } from "../../app/library";
import { useStore } from "../../app/store";
import { ui } from "../../app/ui";
import type { Reader, SearchGroup, TocEntry } from "../../reading/reader";
import { highlightColors } from "../../reading/settings";
import { IconButton, Segmented, Spinner } from "../../ui/controls";
import Panel from "../../ui/Panel";
import type { Sheet } from "../studio/sheet";
import ChapterMenu from "../studio/ChapterMenu";

export default function Contents({
  reader,
  sheet,
  mode,
}: {
  reader: Reader;
  sheet: Sheet;
  mode: Mode;
}) {
  const left = useStore(ui, (state) => state.left);
  const [tab, setTab] = useState(left || "contents");
  // The list of a long novel is built in the background once the page is there,
  // and follows a switch between reading and design without holding it up.
  const [opened, setOpened] = useState(false);
  const settled = useDeferredValue(mode);
  useEffect(() => {
    const timer = setTimeout(
      () => startTransition(() => setOpened(true)),
      1200,
    );
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (!left) return;
    setOpened(true);
    setTab(left);
  }, [left]);
  const reading = (left ? mode : settled) === "read";
  return (
    <Panel open={!!left} side="left" label="目录与笔记">
      <Segmented
        wide
        label="侧栏内容"
        value={!reading && tab === "notes" ? "contents" : tab}
        options={[
          { value: "contents", label: "目录" },
          ...(reading ? [{ value: "notes" as const, label: "笔记" }] : []),
          { value: "search", label: "查找" },
        ]}
        onChange={(next) => ui.set({ left: next })}
      />
      {opened &&
        (tab === "search" ? (
          <Find
            reader={reader}
            sheet={reading ? undefined : sheet}
            open={!!left}
          />
        ) : tab === "notes" && reading ? (
          <Notes reader={reader} />
        ) : reading ? (
          <ReaderToc reader={reader} open={!!left} />
        ) : (
          <SheetToc sheet={sheet} open={!!left} />
        ))}
    </Panel>
  );
}

function ReaderToc({ reader, open }: { reader: Reader; open: boolean }) {
  const toc = useStore(reader.state, (state) => state.toc);
  const current = useStore(reader.state, (state) => state.place?.tocId);
  const index = toc.findIndex((item) => item.id === current);
  return <Toc items={toc} current={index} open={open} onGo={reader.go} />;
}
function SheetToc({ sheet, open }: { sheet: Sheet; open: boolean }) {
  const toc = useStore(sheet.state, (state) => state.toc);
  const page = useStore(sheet.state, (state) => state.page?.id);
  const index = toc.map((item) => item.href).lastIndexOf(page || "");
  return (
    <Toc items={toc} current={index} open={open} chapters onGo={sheet.go} />
  );
}

// A novel can have thousands of chapters, so a row is only drawn again when it
// becomes, or stops being, the current one.
const TocRow = memo(function TocRow({
  item,
  current,
  chapters,
  onGo,
}: {
  item: TocEntry;
  current: boolean;
  chapters: boolean;
  onGo: (href: string) => void;
}) {
  const [over, setOver] = useState(false);
  const show = chapters ? () => setOver(true) : undefined;
  return (
    <div
      className={item.subitems?.length ? "toc-item parent" : "toc-item"}
      aria-current={current ? "location" : undefined}
      style={{ "--depth": item.depth } as CSSProperties}
      onMouseEnter={show}
      onFocus={show}
    >
      <button type="button" onClick={() => onGo(item.href)}>
        {item.label.trim()}
      </button>
      {over && item.href.startsWith("c-") && (
        <ChapterMenu
          chapterId={item.href.slice(2)}
          trigger={
            <IconButton label="整理章节" small>
              <Ellipsis size={15} />
            </IconButton>
          }
        />
      )}
    </div>
  );
});

const Toc = memo(function Toc({
  items,
  current,
  open,
  chapters = false,
  onGo,
}: {
  items: TocEntry[];
  current: number;
  open: boolean;
  chapters?: boolean;
  onGo: (href: string) => void;
}) {
  const list = useRef<HTMLElement>(null);
  useEffect(() => {
    if (open)
      list.current
        ?.querySelector("[aria-current]")
        ?.scrollIntoView({ block: "center" });
  }, [open, items]);
  return (
    <nav ref={list} className="toc scroll" aria-label="目录">
      {items.map((item, i) => (
        <TocRow
          key={`${item.id ?? item.href}-${i}`}
          item={item}
          current={i === current}
          chapters={chapters}
          onGo={onGo}
        />
      ))}
    </nav>
  );
});

function Notes({ reader }: { reader: Reader }) {
  const saved = useStore(reader.state, (state) => state.saved);
  const items = useMemo(
    () =>
      [
        ...saved.bookmarks.map((bookmark) => ({ bookmark, ...bookmark })),
        ...saved.annotations.map((annotation) => ({
          annotation,
          ...annotation,
        })),
      ].sort((a, b) => a.fraction - b.fraction),
    [saved.bookmarks, saved.annotations],
  );
  if (!items.length)
    return <p className="panel-empty">选中文字可以标记、写笔记</p>;
  return (
    <ul className="toc scroll">
      {items.map((item) => (
        <li key={item.id} className="note-item">
          <button
            type="button"
            onClick={() =>
              item.cfi
                ? reader.go(item.cfi)
                : reader.goToPoint({ chapterId: item.chapterId })
            }
          >
            {"annotation" in item && item.annotation ? (
              <>
                <q
                  style={
                    {
                      "--mark": highlightColors[item.annotation.color],
                    } as CSSProperties
                  }
                >
                  {item.quote}
                </q>
                {item.annotation.note && <p>{item.annotation.note}</p>}
              </>
            ) : (
              <span className="bookmark-line">
                <Bookmark size={13} fill="currentColor" />
                <span className="clip">{item.quote || item.label}</span>
              </span>
            )}
            <small>{item.label}</small>
          </button>
          <IconButton
            label="删除"
            small
            onClick={() =>
              "annotation" in item && item.annotation
                ? reader.removeAnnotation(item.annotation)
                : reader.removeBookmark(item.id)
            }
          >
            <Trash2 size={14} />
          </IconButton>
        </li>
      ))}
    </ul>
  );
}

function Find({
  reader,
  sheet,
  open,
}: {
  reader: Reader;
  sheet?: Sheet;
  open: boolean;
}) {
  const [query, setQuery] = useState("");
  const [groups, setGroups] = useState<SearchGroup[]>([]);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const last = useRef("");
  useEffect(() => {
    if (open) input.current?.select();
  }, [open]);
  // The words are marked in the pages for as long as the panel is open.
  useEffect(() => {
    if (!open) return;
    const words = query.trim();
    let stale = false;
    const again = words === last.current;
    last.current = words;
    if (!again) setGroups([]);
    setBusy(!!words && !again);
    if (!words) return;
    const timer = setTimeout(async () => {
      try {
        const found: SearchGroup[] = [];
        for await (const group of (sheet || reader).search(words)) {
          if (stale) return;
          found.push(group);
          if (!again && (found.length < 20 || found.length % 20 === 0))
            setGroups([...found]);
        }
        if (!stale) setGroups(found);
      } catch {
        /* What was found so far stays. */
      }
      if (!stale) setBusy(false);
    }, 250);
    return () => {
      stale = true;
      clearTimeout(timer);
      reader.clearSearch();
    };
  }, [query, reader, sheet, open]);
  return (
    <>
      <label className="search">
        <Search size={15} />
        <input
          ref={input}
          placeholder="查找正文"
          aria-label="查找正文"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {busy && <Spinner />}
      </label>
      <div className="toc scroll">
        {groups.map((group, i) => (
          <section key={i}>
            <h3 className="toc-item parent">{group.label}</h3>
            {group.subitems.map(({ cfi, excerpt }) => (
              <div className="note-item found" key={cfi}>
                <button
                  type="button"
                  onClick={() => (sheet ? sheet.go(cfi) : reader.go(cfi))}
                >
                  {excerpt.pre}
                  <mark>{excerpt.match}</mark>
                  {excerpt.post}
                </button>
              </div>
            ))}
          </section>
        ))}
        {query.trim() && !busy && !groups.length && (
          <p className="panel-empty">没有找到</p>
        )}
      </div>
    </>
  );
}
