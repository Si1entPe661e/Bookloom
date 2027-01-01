import { ArrowDown, ArrowUp, FolderInput, Merge, Pencil } from "lucide-react";
import { useState, type ReactElement } from "react";
import { changeProject, library } from "../../app/library";
import { notifyError } from "../../app/notify";
import {
  mergeWithPrevious,
  moveChapter,
  renameChapter,
  setVolume,
} from "../../book/edit";
import type { Project } from "../../book/model";
import { Menu, MenuItem, MenuLine } from "../../ui/layers";
import TextDialog from "../../ui/TextDialog";

export const edit = (change: (project: Project) => Project) => {
  try {
    changeProject(change);
    return true;
  } catch (error) {
    notifyError(error, "没有修改成功。");
    return false;
  }
};

export default function ChapterMenu({
  chapterId,
  trigger,
}: {
  chapterId: string;
  trigger: ReactElement;
}) {
  const [asking, setAsking] = useState<"title" | "volume" | null>(null);
  const project = library.get().book?.project;
  const index = project?.chapters.findIndex((c) => c.id === chapterId) ?? -1;
  if (!project || index < 0) return null;
  const chapter = project.chapters[index];
  return (
    <>
      <Menu trigger={trigger}>
        <MenuItem
          icon={<Pencil size={15} />}
          onSelect={() => setAsking("title")}
        >
          改标题…
        </MenuItem>
        <MenuItem
          icon={<FolderInput size={15} />}
          onSelect={() => setAsking("volume")}
        >
          归入卷…
        </MenuItem>
        <MenuLine />
        <MenuItem
          icon={<ArrowUp size={15} />}
          disabled={!index}
          onSelect={() => edit((p) => moveChapter(p, chapterId, index - 1))}
        >
          上移
        </MenuItem>
        <MenuItem
          icon={<ArrowDown size={15} />}
          disabled={index === project.chapters.length - 1}
          onSelect={() => edit((p) => moveChapter(p, chapterId, index + 1))}
        >
          下移
        </MenuItem>
        <MenuItem
          icon={<Merge size={15} />}
          disabled={!index}
          onSelect={() => edit((p) => mergeWithPrevious(p, chapterId))}
        >
          并入上一章
        </MenuItem>
      </Menu>
      <TextDialog
        open={asking === "title"}
        title="改标题"
        label="章节标题"
        value={chapter.title}
        onDone={(title) => edit((p) => renameChapter(p, chapterId, title))}
        onClose={() => setAsking(null)}
      />
      <TextDialog
        open={asking === "volume"}
        title="归入卷"
        label="卷名，留空就不归入任何卷"
        empty
        value={chapter.volume}
        suggestions={[
          ...new Set(project.chapters.map((c) => c.volume).filter(Boolean)),
        ]}
        onDone={(volume) => edit((p) => setVolume(p, [chapterId], volume))}
        onClose={() => setAsking(null)}
      />
    </>
  );
}
