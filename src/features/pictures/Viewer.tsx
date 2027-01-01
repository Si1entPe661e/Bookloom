import {
  BookImage,
  ImagePlus,
  MapPin,
  PanelRight,
  Pencil,
  Save,
  Trash2,
} from "lucide-react";
import { useMemo, useState } from "react";
import { deletePicture } from "../../app/drawings";
import { changeProject, library } from "../../app/library";
import { notify, notifyError } from "../../app/notify";
import { useStore } from "../../app/store";
import { ui } from "../../app/ui";
import { fileName, type Asset, type Point } from "../../book/model";
import { chartSpecSchema } from "../../pictures/chart/spec";
import { mapSpecSchema } from "../../pictures/map/spec";
import { saveFile } from "../../platform/files";
import { pictureUrl } from "../../reading/live-book";
import { IconButton } from "../../ui/controls";
import { Confirm } from "../../ui/layers";
import { composing } from "./compose";
import Zoom from "./Zoom";

interface Entry {
  name: string;
  note: string;
  quote: string;
  point?: Point;
}
// The names on a map or chart, with the passage each comes from.
function entriesOf(asset: Asset): Entry[] {
  const { project } = library.get().book!;
  const items =
    asset.kind === "map"
      ? mapSpecSchema.safeParse(asset.spec).data?.places
      : asset.kind === "chart"
        ? chartSpecSchema.safeParse(asset.spec).data?.people
        : undefined;
  return (items || []).map(({ name, note, source }) => {
    const id = source?.blockId.replace(/^\[|\]$/g, "");
    const own = (block: { id: string }) =>
      !!id && id.length > 5 && block.id.startsWith(id);
    const chapter = project.chapters.find((c) => c.blocks.some(own));
    return {
      name,
      note,
      quote: source?.quote || "",
      point: chapter
        ? { chapterId: chapter.id, blockId: chapter.blocks.find(own)!.id }
        : undefined,
    };
  });
}

export default function Viewer({
  onInsert,
  onGo,
}: {
  onInsert: (assetId: string) => void;
  onGo: (point: Point) => void;
}) {
  const id = useStore(ui, (state) => state.viewer);
  const book = useStore(library, (state) => state.book);
  const [list, setList] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const asset = book?.project.assets.find((item) => item.id === id);
  const entries = useMemo(() => (asset ? entriesOf(asset) : []), [asset]);
  if (!asset || !book) return null;
  const close = () => ui.set({ viewer: null });
  const save = async () => {
    try {
      const extension = asset.mime.slice(6).replace("jpeg", "jpg");
      if (
        await saveFile(
          `${fileName(asset.name)}.${extension}`,
          book.pictures[asset.id],
          extension,
        )
      )
        notify("已保存。");
    } catch (error) {
      notifyError(error, "没有保存成功，请再试一次。");
    }
  };
  const used = book.project.figures.some((f) => f.assetId === asset.id);
  return (
    <>
      <Zoom
        src={pictureUrl(book.pictures[asset.id], asset.mime)}
        alt={asset.name}
        onClose={close}
      >
        {entries.length > 0 && (
          <aside
            className="places scroll"
            data-open={list || undefined}
            inert={!list}
          >
            {entries.map((entry, i) => (
              <button
                key={i}
                type="button"
                disabled={!entry.point}
                onClick={() => {
                  close();
                  onGo(entry.point!);
                }}
              >
                <strong>{entry.name}</strong>
                {entry.note && <span>{entry.note}</span>}
                {entry.quote && <q>{entry.quote}</q>}
              </button>
            ))}
          </aside>
        )}
        <footer className="zoom-foot">
          <div>
            <h2>{asset.name}</h2>
            {asset.note && <p className="selectable">{asset.note}</p>}
          </div>
          <span className="zoom-tools">
            {entries.length > 0 && (
              <IconButton
                label={asset.kind === "map" ? "地点与原文" : "人物与原文"}
                aria-pressed={list}
                onClick={() => setList(!list)}
              >
                {asset.kind === "map" ? (
                  <MapPin size={18} />
                ) : (
                  <PanelRight size={18} />
                )}
              </IconButton>
            )}
            <IconButton
              label="改一改"
              onClick={() => {
                composing.set({ from: asset.id });
                close();
                if (library.get().mode === "read") ui.set({ draw: true });
                else ui.set({ studio: "pictures" });
              }}
            >
              <Pencil size={17} />
            </IconButton>
            <IconButton label="插入书中" onClick={() => onInsert(asset.id)}>
              <ImagePlus size={18} />
            </IconButton>
            <IconButton
              label={
                book.project.coverId === asset.id ? "取消封面" : "设为封面"
              }
              aria-pressed={book.project.coverId === asset.id}
              onClick={() =>
                changeProject((project) => ({
                  ...project,
                  coverId: project.coverId === asset.id ? undefined : asset.id,
                }))
              }
            >
              <BookImage size={18} />
            </IconButton>
            <IconButton label="存为图片" onClick={() => void save()}>
              <Save size={17} />
            </IconButton>
            <IconButton label="删除" onClick={() => setDeleting(true)}>
              <Trash2 size={17} />
            </IconButton>
          </span>
        </footer>
      </Zoom>
      <Confirm
        open={deleting}
        title={`删除「${asset.name}」？`}
        action="删除"
        onConfirm={() => {
          deletePicture(asset.id);
          close();
        }}
        onClose={() => setDeleting(false)}
      >
        <p>
          {used
            ? "书里用到这张图的地方也会一起移除。"
            : "删除后可以用撤销找回。"}
        </p>
      </Confirm>
    </>
  );
}
