import type { Project } from "../../book/model";
import { createStore } from "../../app/store";
import { designOf } from "../../typeset/design";
import { looks } from "../../typeset/looks";
import { snapshotPage } from "../../typeset/snapshot";

// The looks, tried on the book that is open.
export const thumbs = createStore<{ images: Record<string, string> }>({
  images: {},
});
let made: unknown;
export async function makeThumbs(project: Project) {
  const key = project.id + project.title + project.chapters.length;
  if (made === key) return;
  made = key;
  thumbs.set({ images: {} });
  // A chapter near the start stands for the book, so that little text travels.
  const start = project.chapters.findIndex(
    (chapter) => chapter.blocks.length > 6 && /第|\s/.test(chapter.title),
  );
  const chapter = project.chapters[Math.max(0, start)];
  const small: Project = {
    ...project,
    chapters: [{ ...chapter, blocks: chapter.blocks.slice(0, 16) }],
    figures: [],
    assets: [],
  };
  for (const look of looks) {
    await new Promise((resolve) => setTimeout(resolve, 60));
    if (made !== key) return;
    const shot = await snapshotPage(
      small,
      {},
      designOf(look.files),
      "chapter",
    ).catch(() => undefined);
    if (shot && made === key)
      thumbs.set(({ images }) => ({
        images: { ...images, [look.id]: shot.image },
      }));
  }
}
