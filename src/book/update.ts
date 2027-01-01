import { diffArrays } from "diff";
import type { Block, Book, Chapter, Project } from "./model";
import { checkResources } from "./pictures";

export interface SourceChanges {
  added: number;
  changed: number;
  missing: number;
  // Local paragraph edits carried forward from matched chapters.
  edited: number;
  plan: {
    base: Chapter[];
    incoming: Chapter[];
    chapters: Chapter[];
    missingIds: Set<string>;
    chapterIds: Map<string, string>;
    blockIds: Map<string, string>;
  };
  removeMissing?: boolean;
}

const original = (b: Block) => b.original ?? b.text;
const content = (c: Chapter) =>
  c.blocks.length ? JSON.stringify(c.blocks.map(original)) : "";
function matchChapters(old: Chapter[], fresh: Chapter[]) {
  const matches = new Map<number, number>();
  const used = new Set<number>();
  const before = old.map(content),
    after = fresh.map(content);
  // Prefer a matching title when several chapters have the same body.
  for (const withTitle of [true, false]) {
    const index = new Map<string, number[]>();
    const key = (body: string, c: Chapter) =>
      withTitle ? body + "\0" + (c.originalTitle ?? c.title) : body;
    for (let i = old.length - 1; i >= 0; i--) {
      if (used.has(i) || !before[i]) continue;
      const k = key(before[i], old[i]);
      const list = index.get(k) ?? [];
      list.push(i);
      index.set(k, list);
    }
    fresh.forEach((c, i) => {
      if (matches.has(i)) return;
      const j = index.get(key(after[i], c))?.pop();
      if (j !== undefined) {
        matches.set(i, j);
        used.add(j);
      }
    });
  }

  // Bound title matches by the next known chapter so repeated titles across
  // volumes cannot consume a later chapter when a new one is inserted.
  const titles = new Map<string, number[]>();
  for (let i = old.length - 1; i >= 0; i--) {
    if (used.has(i)) continue;
    for (const name of new Set([old[i].title, old[i].originalTitle])) {
      if (!name) continue;
      const list = titles.get(name) ?? [];
      list.push(i);
      titles.set(name, list);
    }
  }
  const upper: number[] = [];
  let end = old.length;
  for (let i = fresh.length - 1; i >= 0; i--) {
    upper[i] = end;
    end = matches.get(i) ?? end;
  }
  let start = 0;
  fresh.forEach((c, i) => {
    const exact = matches.get(i);
    if (exact !== undefined) {
      start = exact + 1;
      return;
    }
    for (const name of [c.originalTitle, c.title]) {
      const list = name && titles.get(name);
      if (!list) continue;
      while (list.length && (list.at(-1)! < start || used.has(list.at(-1)!)))
        list.pop();
      const j = list.at(-1);
      if (j !== undefined && j < upper[i]) {
        matches.set(i, j);
        used.add(j);
        start = j + 1;
        break;
      }
    }
  });
  return { matches, used, before, after };
}

function align(old: Block[], fresh: Block[]) {
  const parts = diffArrays(old.map(original), fresh.map(original), {
    maxEditLength: 4000,
    timeout: 1000,
  });
  if (!parts) throw new Error("单章改动过多，请分批更新。");
  const result = fresh.slice();
  let i = 0,
    j = 0;
  for (const part of parts) {
    if (part.added) j += part.count;
    else if (part.removed) i += part.count;
    else for (let k = 0; k < part.count; k++) result[j++] = old[i++];
  }
  return result;
}

export function compareSource(
  project: Project,
  incoming: Project,
): SourceChanges {
  const old = project.chapters,
    fresh = incoming.chapters;
  const { matches, used, before, after } = matchChapters(old, fresh);
  const missingIds = new Set(
    old.filter((_, i) => !used.has(i)).map((c) => c.id),
  );
  const chapterIds = new Map<string, string>(),
    blockIds = new Map<string, string>();
  const chapters: Chapter[] = [];
  let changed = 0,
    edited = 0,
    cursor = 0;
  function keepMissing(until: number) {
    for (; cursor < until; cursor++)
      if (!used.has(cursor)) chapters.push(old[cursor]);
  }
  let lastMatch = fresh.length - 1;
  while (lastMatch >= 0 && !matches.has(lastMatch)) lastMatch--;
  fresh.forEach((c, i) => {
    // An installment containing only new chapters follows the retained text.
    if (i === lastMatch + 1) keepMissing(old.length);
    const j = matches.get(i);
    if (j === undefined) {
      chapters.push(c);
      return;
    }
    keepMissing(j);
    const prev = old[j];
    const same = before[j] === after[i];
    const blocks = same ? prev.blocks : align(prev.blocks, c.blocks);
    const title = prev.originalTitle !== undefined ? prev.title : c.title;
    if (!same || title !== prev.title) changed++;
    chapterIds.set(c.id, prev.id);
    blocks.forEach((b, k) => {
      if (b.original !== undefined) edited++;
      if (b.id !== c.blocks[k].id) blockIds.set(c.blocks[k].id, b.id);
    });
    if (
      same &&
      title === prev.title &&
      JSON.stringify(prev.files) === JSON.stringify(c.files)
    )
      chapters.push(prev);
    else chapters.push({ ...prev, title, blocks, files: c.files });
  });
  keepMissing(old.length);
  return {
    added: fresh.length - matches.size,
    changed,
    missing: missingIds.size,
    edited,
    plan: {
      base: old,
      incoming: fresh,
      chapters,
      missingIds,
      chapterIds,
      blockIds,
    },
  };
}

export function applySource(
  book: Book,
  incoming: Book,
  changes: SourceChanges,
): Book {
  const p = book.project;
  const { plan } = changes;
  if (p.chapters !== plan.base || incoming.project.chapters !== plan.incoming)
    throw new Error("章节已修改，请重新比较后再更新。");
  const chapters = changes.removeMissing
    ? plan.chapters.filter((c) => !plan.missingIds.has(c.id))
    : plan.chapters;
  const valid = new Set(chapters.map((c) => c.id));
  const blocks = new Set<string>();
  for (const c of chapters) for (const b of c.blocks) blocks.add(b.id);
  const assets = p.assets.slice(),
    pictures = { ...book.pictures };
  const byHash = new Map(assets.map((a) => [a.sha256, a.id]));
  const ids = new Map<string, string>();
  for (const a of incoming.project.assets) {
    const id = byHash.get(a.sha256);
    ids.set(a.id, id ?? a.id);
    if (!id) {
      byHash.set(a.sha256, a.id);
      assets.push(a);
      pictures[a.id] = incoming.pictures[a.id];
    }
  }
  const figures = p.figures.filter(
    (f) => valid.has(f.chapterId) && (!f.blockId || blocks.has(f.blockId)),
  );
  const key = (f: Project["figures"][number]) =>
    [f.assetId, f.chapterId, f.blockId, f.slot, f.edge].join(":");
  const existing = new Set(figures.map(key));
  for (const f of incoming.project.figures) {
    const mapped = {
      ...f,
      assetId: ids.get(f.assetId)!,
      chapterId: plan.chapterIds.get(f.chapterId) ?? f.chapterId,
      blockId: f.blockId
        ? (plan.blockIds.get(f.blockId) ?? f.blockId)
        : undefined,
    };
    if (!existing.has(key(mapped))) figures.push(mapped);
  }
  const coverId =
    p.coverId ??
    (incoming.project.coverId && ids.get(incoming.project.coverId));
  const project = {
    ...p,
    assets,
    figures,
    chapters,
    coverId,
    updatedAt: new Date().toISOString(),
    source: incoming.project.source,
  };
  checkResources(project);
  return { project, source: incoming.source, pictures };
}
