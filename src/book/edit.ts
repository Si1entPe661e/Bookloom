import {
  newId,
  type Block,
  type Chapter,
  type Figure,
  type Project,
} from "./model";

function revise(p: Project, change: Partial<Project>): Project {
  return { ...p, ...change, updatedAt: new Date().toISOString() };
}
// A chapter put together or placed here no longer stands for files of the
// imported EPUB, and the book is not the published one any more.
function ownChapter({ files: _, ...chapter }: Chapter): Chapter {
  return chapter;
}
function changeText(block: Block, text: string) {
  if (text === block.text) return block;
  const { original = block.text, ...rest } = block;
  return text === original ? { ...rest, text } : { ...rest, text, original };
}
function findBlock(p: Project, id: string) {
  for (const [i, c] of p.chapters.entries()) {
    const j = c.blocks.findIndex((b) => b.id === id);
    if (j >= 0) return [i, j];
  }
  throw new Error("段落已不存在，请重新选择。");
}
export function editText(p: Project, blockId: string, text: string) {
  const [i, j] = findBlock(p, blockId);
  const chapters = p.chapters.slice();
  const blocks = chapters[i].blocks.slice();
  blocks[j] = changeText(blocks[j], text);
  chapters[i] = { ...chapters[i], blocks };
  return revise(p, { chapters });
}

export function renameChapter(p: Project, chapterId: string, title: string) {
  title = title.trim();
  if (!title) throw new Error("请填写章节标题。");
  return revise(p, {
    chapters: p.chapters.map((c) => {
      if (c.id !== chapterId || c.title === title) return c;
      const { originalTitle = c.title, ...rest } = c;
      return title === originalTitle
        ? { ...rest, title }
        : { ...rest, title, originalTitle };
    }),
  });
}
export function splitChapter(p: Project, blockId: string, title: string) {
  const [i, j] = findBlock(p, blockId);
  if (j === 0) throw new Error("请选择第二段或之后的段落分章。");
  if (!title.trim()) throw new Error("请填写新章节标题。");
  const chapters = p.chapters.slice();
  const c = chapters[i];
  const id = newId();
  const blocks = c.blocks.slice(j);
  chapters.splice(
    i,
    1,
    { ...c, blocks: c.blocks.slice(0, j) },
    {
      id,
      title: title.trim(),
      volume: c.volume,
      blocks,
    },
  );
  const moved = new Set(blocks.map((b) => b.id));
  const figures = p.figures.map((f) =>
    f.blockId && moved.has(f.blockId) ? { ...f, chapterId: id } : f,
  );
  return revise(p, { chapters, figures });
}
export function mergeWithPrevious(p: Project, chapterId: string) {
  const chapters = p.chapters.slice();
  const i = chapters.findIndex((c) => c.id === chapterId);
  if (i <= 0) throw new Error("请选择第二章或之后的章节。");
  const prev = chapters[i - 1],
    c = chapters[i];
  const heading: Block = {
    id: newId(),
    kind: "heading",
    text: c.title,
    ...(c.originalTitle !== undefined ? { original: c.originalTitle } : {}),
  };
  chapters.splice(i - 1, 2, {
    ...ownChapter(prev),
    blocks: [...prev.blocks, heading, ...c.blocks],
  });
  const figures = p.figures.map((f) =>
    f.chapterId !== chapterId
      ? f
      : {
          ...f,
          chapterId: prev.id,
          slot: "text" as const,
          blockId: f.blockId ?? heading.id,
        },
  );
  return revise(p, { chapters, figures });
}
export function moveChapter(p: Project, chapterId: string, toIndex: number) {
  const chapters = p.chapters.slice();
  const i = chapters.findIndex((c) => c.id === chapterId);
  if (i < 0 || toIndex < 0 || toIndex >= chapters.length) return p;
  chapters.splice(toIndex, 0, ownChapter(chapters.splice(i, 1)[0]));
  return revise(p, { chapters });
}
export function setVolume(
  p: Project,
  chapterIds: Iterable<string>,
  volume: string,
) {
  const ids = new Set(chapterIds);
  return revise(p, {
    chapters: p.chapters.map((c) =>
      ids.has(c.id) && c.volume !== volume ? { ...ownChapter(c), volume } : c,
    ),
  });
}
export function removeFigure(p: Project, id: string) {
  return revise(p, { figures: p.figures.filter((f) => f.id !== id) });
}
export function addFigure(p: Project, figure: Figure) {
  return revise(p, { figures: [...p.figures, figure] });
}
export function updateFigure(
  p: Project,
  id: string,
  change: Partial<Omit<Figure, "id">>,
) {
  return revise(p, {
    figures: p.figures.map((f) => (f.id === id ? { ...f, ...change } : f)),
  });
}

export const cleanSpaces = (text: string) =>
  text.replace(/^[\t \u3000]+|[\t \u3000]+$/g, "").replace(/[\t ]{2,}/g, " ");
export function tidySpaces(p: Project) {
  return revise(p, {
    chapters: p.chapters.map((c) => {
      const blocks = c.blocks.map((b) => changeText(b, cleanSpaces(b.text)));
      return blocks.some((b, i) => b !== c.blocks[i]) ? { ...c, blocks } : c;
    }),
  });
}
