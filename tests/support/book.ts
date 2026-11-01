import { importNovel } from "../../src/core/import";
import { resolvePosition } from "../../src/core/media";
import type { Project } from "../../src/core/model";
import type { ContentPosition } from "../../src/core/media-schema";

export const importText = (text: string, name = "测试.txt") =>
  importNovel(name, new TextEncoder().encode(text));

// Positions by chapter and paragraph index; negative indexes count from the end.
export function after(
  p: Project,
  chapter: number,
  block = -1,
): ContentPosition {
  const c = p.chapters.at(chapter)!;
  return { chapterId: c.id, blockId: c.blocks.at(block)!.id, edge: "after" };
}
export function before(
  p: Project,
  chapter: number,
  block = 0,
): ContentPosition {
  const c = p.chapters.at(chapter)!;
  return { chapterId: c.id, blockId: c.blocks.at(block)!.id, edge: "before" };
}
export const chapterEnds = (p: Project) =>
  p.chapters.map((_, i) => after(p, i));

// Paragraph texts on each side of a reading boundary, in book order.
export function split(p: Project, boundary: ContentPosition) {
  const limit = resolvePosition(p, boundary)!.ordinal;
  const earlier: string[] = [],
    later: string[] = [];
  for (const chapter of p.chapters)
    for (const block of chapter.blocks) {
      if (!block.text) continue;
      const at = resolvePosition(p, {
        chapterId: chapter.id,
        blockId: block.id,
        edge: "after",
      })!.ordinal;
      (at <= limit ? earlier : later).push(block.text);
    }
  return { earlier, later };
}

// Clauses that only appear after the boundary. Any of them in a request or an
// export means later text leaked past the boundary.
export function laterClauses(p: Project, boundary: ContentPosition) {
  const { earlier, later } = split(p, boundary);
  const seen = earlier.join("\n");
  return [
    ...new Set(
      later.flatMap((text) =>
        text
          .split(/[，。！？；：、“”「」\s]+/)
          .filter((clause) => clause.length >= 3 && !seen.includes(clause)),
      ),
    ),
  ];
}
export const leaks = (text: string, clauses: string[]) =>
  clauses.filter((clause) => text.includes(clause));

// Later clauses plus the settings revealed after the boundary: fact subjects,
// values and story times, aliases and art choices the earlier text lacks.
export function laterKnowledge(p: Project, boundary: ContentPosition) {
  const limit = resolvePosition(p, boundary)!.ordinal;
  const late = (at: ContentPosition) => resolvePosition(p, at)!.ordinal > limit;
  const seen = split(p, boundary).earlier.join("\n");
  const settings = [
    ...p.knowledge.facts
      .filter((f) => late(f.revealedAt))
      .flatMap((f) => [f.subject, f.value, f.storyTime ?? ""]),
    ...p.knowledge.entities.flatMap((e) =>
      e.aliases.filter((a) => late(a.revealedAt)).map((a) => a.name),
    ),
    ...p.knowledge.artChoices
      .filter((c) => late(c.allowedFrom))
      .map((c) => c.value),
  ].filter((text) => text && !seen.includes(text));
  return [...laterClauses(p, boundary), ...settings];
}
