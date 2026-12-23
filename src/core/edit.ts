import { newId, type Project } from "./model";

export function revise(
  project: Project,
  label: string,
  change: (draft: Project) => void,
): Project {
  const draft = structuredClone(project);
  change(draft);
  draft.updatedAt = new Date().toISOString();
  draft.revisions.push({ id: newId(), at: draft.updatedAt, label });
  return draft;
}
// Changes how the book looks without copying its text, so dragging a slider
// stays immediate in long novels and the open book keeps its pages.
export function reviseStyle(
  project: Project,
  label: string,
  change: Partial<
    Pick<Project, "templateId" | "typography" | "stylePack" | "layout">
  >,
): Project {
  const at = new Date().toISOString();
  return {
    ...project,
    ...change,
    updatedAt: at,
    revisions: [...project.revisions, { id: newId(), at, label }],
  };
}
export const cleanSpaces = (text: string) =>
  text.replace(/^[\t \u3000]+|[\t \u3000]+$/g, "").replace(/[\t ]{2,}/g, " ");
export const cleaningChanges = (project: Project) =>
  project.chapters.flatMap((chapter) =>
    chapter.blocks
      .filter((block) => cleanSpaces(block.text) !== block.text)
      .map((block) => ({
        chapterId: chapter.id,
        chapterTitle: chapter.title,
        blockId: block.id,
        before: block.text,
        after: cleanSpaces(block.text),
      })),
  );
export function applyCleaning(project: Project) {
  return revise(project, "清理首尾空格与重复空格", (draft) => {
    draft.chapters.forEach((chapter) =>
      chapter.blocks.forEach((block) => {
        block.text = cleanSpaces(block.text);
      }),
    );
  });
}
export function splitChapter(
  project: Project,
  chapterId: string,
  blockId: string,
  title: string,
) {
  const chapterIndex = project.chapters.findIndex(
    (chapter) => chapter.id === chapterId,
  );
  const blockIndex =
    project.chapters[chapterIndex]?.blocks.findIndex(
      (block) => block.id === blockId,
    ) ?? -1;
  if (chapterIndex < 0 || blockIndex <= 0)
    throw new Error("请选择第二段或之后的段落分章。");
  if (!title.trim()) throw new Error("请填写新章节标题。");
  return revise(project, "拆分章节", (draft) => {
    const chapter = draft.chapters[chapterIndex];
    const blocks = chapter.blocks.splice(blockIndex);
    draft.chapters.splice(chapterIndex + 1, 0, {
      id: newId(),
      title: title.trim(),
      originalTitle: "",
      volume: chapter.volume,
      blocks,
    });
  });
}
export function mergeNext(project: Project, chapterId: string) {
  const index = project.chapters.findIndex(
    (chapter) => chapter.id === chapterId,
  );
  if (index < 0 || index >= project.chapters.length - 1)
    throw new Error("没有可合并的下一章。");
  return revise(project, "合并下一章", (draft) => {
    const next = draft.chapters[index + 1];
    // A chapter title is content too. Preserve it as an editable heading when merging.
    draft.chapters[index].blocks.push(
      {
        id: newId(),
        kind: "heading",
        text: next.title,
        sourceText: next.originalTitle || next.title,
        source: { path: "chapter-title", start: 0, end: next.title.length },
      },
      ...next.blocks,
    );
    draft.chapters.splice(index + 1, 1);
  });
}
export function moveChapter(
  project: Project,
  chapterId: string,
  delta: -1 | 1,
) {
  const index = project.chapters.findIndex(
    (chapter) => chapter.id === chapterId,
  );
  const target = index + delta;
  if (index < 0 || target < 0 || target >= project.chapters.length)
    return project;
  return revise(project, "调整章节顺序", (draft) => {
    [draft.chapters[index], draft.chapters[target]] = [
      draft.chapters[target],
      draft.chapters[index],
    ];
  });
}
