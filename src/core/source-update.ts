import { diffArrays } from "diff";
import { importNovel } from "./import";
import { revise } from "./edit";
import {
  newId,
  type Block,
  type Chapter,
  type Project,
  type Workspace,
} from "./model";
import {
  refreshPlans,
  analysisTaskCurrent,
  createPlan,
  addAnalysisToPlan,
} from "./plans";
import { knowledgeContext } from "./analysis";
import { imageTaskCurrent } from "./visuals";
import { assertResourceSize } from "./media";

export type SourceMode = "full" | "append";
export type SourceChange = {
  id: string;
  kind:
    "paragraph" | "add" | "remove" | "title" | "add-chapter" | "remove-chapter";
  chapterId: string;
  incomingChapterId?: string;
  label: string;
  before?: Block;
  after?: Block;
  current?: Block;
  beforeChapter?: Chapter;
  afterChapter?: Chapter;
  conflict: boolean;
  selected: boolean;
};
export type SourceEntry = {
  incoming: Chapter;
  baseline?: Chapter;
  canonical: Chapter;
  ambiguous: boolean;
  message?: string;
  match: "heading" | "content" | "manual" | "existing" | "new";
};
export type SourceComparison = {
  initial: Workspace;
  incoming: Workspace;
  baseline: Chapter[];
  mode: SourceMode;
  entries: SourceEntry[];
  changes: SourceChange[];
  missing: Chapter[];
  reordered: boolean;
};
const key = (c: Chapter) => `${c.volume}\u0000${c.title}`;
const blockKey = (b: Block) => `${b.kind}\u0000${b.sourceText}`;
const contentKey = (c: Chapter) =>
  c.blocks.length ? JSON.stringify(c.blocks.map(blockKey)) : "";
function uniqueBy<T>(values: T[], get: (value: T) => string) {
  const result = new Map<string, T | null>();
  for (const value of values) {
    const k = get(value);
    if (k) result.set(k, result.has(k) ? null : value);
  }
  return result;
}
export async function sourceBaseline(w: Workspace): Promise<Chapter[]> {
  if (w.project.sourceBaseline) return w.project.sourceBaseline;
  const original = await importNovel(
    w.project.source.name,
    w.sourceBytes,
    w.project.source.encoding,
  );
  const location = (b: Block) =>
    `${b.source.path}\u0000${b.source.start}\u0000${b.source.end}\u0000${b.sourceText}`;
  const existing = uniqueBy(
    w.project.chapters
      .flatMap((c) => c.blocks)
      .filter(
        (b) =>
          !b.source.fileHash || b.source.fileHash === w.project.source.sha256,
      ),
    location,
  );
  const owners = new Map(
    w.project.chapters.flatMap((c) => c.blocks.map((b) => [b.id, c] as const)),
  );
  const used = new Set<string>();
  return original.project.chapters.map((c) => {
    const blocks = c.blocks.map((b) => ({
      ...b,
      id: existing.get(location(b))?.id || b.id,
    }));
    const owner = blocks
      .map((b) => owners.get(b.id))
      .find((c) => c && !used.has(c.id));
    const id = owner?.id || c.id;
    used.add(id);
    return { ...c, id, blocks };
  });
}
export async function compareSource(
  w: Workspace,
  incoming: Workspace,
  mode: SourceMode = "full",
  overrides: Record<string, string> = {},
  baseline?: Chapter[],
): Promise<SourceComparison> {
  const base = baseline || (await sourceBaseline(w));
  const matches = new Map<
    string,
    { chapter: Chapter; kind: SourceEntry["match"] }
  >();
  const used = new Set<string>();
  for (const c of incoming.project.chapters) {
    if (!(c.id in overrides) || !overrides[c.id]) continue;
    const old = base.find((old) => old.id === overrides[c.id]);
    if (!old || used.has(old.id))
      throw new Error("同一个来源章节只能匹配一次，请核对章节选择。");
    used.add(old.id);
    matches.set(c.id, { chapter: old, kind: "manual" });
  }
  for (const [get, kind] of [
    [key, "heading"],
    [contentKey, "content"],
  ] as const) {
    const old = uniqueBy(
      base.filter((c) => !used.has(c.id)),
      get,
    );
    const newer = uniqueBy(
      incoming.project.chapters.filter(
        (c) => !(c.id in overrides) && !matches.has(c.id),
      ),
      get,
    );
    for (const c of incoming.project.chapters) {
      if (c.id in overrides || matches.has(c.id)) continue;
      const k = get(c),
        prior = old.get(k);
      if (k && prior && newer.get(k) === c) {
        used.add(prior.id);
        matches.set(c.id, { chapter: prior, kind });
      }
    }
  }
  // A previously retained chapter may return in a later source version. Reuse
  // its positions only on an unambiguous exact source-body match.
  const retained = uniqueBy(
    w.project.chapters.filter((c) => !base.some((old) => old.id === c.id)),
    (c) => `${key(c)}\u0000${contentKey(c)}`,
  );
  const entries: SourceEntry[] = [],
    changes: SourceChange[] = [];
  const current = new Map(
    w.project.chapters.flatMap((c) => c.blocks.map((b) => [b.id, b] as const)),
  );
  const currentOwners = new Map(
    w.project.chapters.flatMap((c) =>
      c.blocks.map((b) => [b.id, c.id] as const),
    ),
  );
  function change(data: Omit<SourceChange, "id">) {
    changes.push({ id: newId(), ...data });
  }
  for (const c of incoming.project.chapters) {
    let match = matches.get(c.id);
    if (!match && !(c.id in overrides)) {
      const kept = retained.get(`${key(c)}\u0000${contentKey(c)}`);
      if (kept && !used.has(kept.id)) {
        match = {
          chapter: {
            ...kept,
            blocks: kept.blocks.map((b) => ({ ...b, text: b.sourceText })),
          },
          kind: "existing",
        };
        used.add(kept.id);
      }
    }
    const old = match?.chapter;
    const canonical: Chapter = {
      ...c,
      id: old?.id || c.id,
      blocks: c.blocks.map((b) => ({
        ...b,
        source: { ...b.source, fileHash: incoming.project.source.sha256 },
      })),
    };
    const ambiguous =
      !old &&
      !(c.id in overrides) &&
      base.some(
        (prior) =>
          key(prior) === key(c) ||
          (contentKey(c) && contentKey(prior) === contentKey(c)),
      );
    const entry: SourceEntry = {
      incoming: c,
      baseline: old,
      canonical,
      ambiguous,
      match: match?.kind || "new",
    };
    entries.push(entry);
    if (!old) {
      if (!ambiguous)
        change({
          kind: "add-chapter",
          chapterId: canonical.id,
          incomingChapterId: c.id,
          label: c.title,
          afterChapter: canonical,
          conflict: false,
          selected: true,
        });
      continue;
    }
    const owner = w.project.chapters.find((ch) => ch.id === old.id);
    if (old.title !== c.title || old.volume !== c.volume) {
      const conflict =
        !owner || owner.title !== old.title || owner.volume !== old.volume;
      change({
        kind: "title",
        chapterId: old.id,
        incomingChapterId: c.id,
        label: c.title,
        beforeChapter: old,
        afterChapter: canonical,
        conflict,
        selected: !conflict,
      });
    }
    const diff = diffArrays(old.blocks, canonical.blocks, {
      comparator: (a, b) => blockKey(a) === blockKey(b),
      maxEditLength: 4000,
      timeout: 1000,
    });
    if (!diff) {
      entry.ambiguous = true;
      entry.message = "本章变更较多，请作为新章节导入，或先拆分来源章节。";
      continue;
    }
    let oldAt = 0,
      newAt = 0;
    for (let i = 0; i < diff.length; i++) {
      const part = diff[i];
      if (!part.added && !part.removed) {
        for (let n = 0; n < part.count; n++)
          canonical.blocks[newAt + n].id = old.blocks[oldAt + n].id;
        oldAt += part.count;
        newAt += part.count;
        continue;
      }
      const removed = part.removed ? part.count : 0;
      const next =
        part.removed && diff[i + 1]?.added
          ? diff[++i]
          : part.added
            ? part
            : undefined;
      const added = next?.count || 0;
      for (let n = 0; n < Math.max(removed, added); n++) {
        const before = n < removed ? old.blocks[oldAt + n] : undefined;
        const after = n < added ? canonical.blocks[newAt + n] : undefined;
        if (before && after) after.id = before.id;
        const existing = before && current.get(before.id);
        // Removing a paragraph the user moved to another chapter needs review;
        // the moved chapter may itself match a chapter of the new source.
        const conflict =
          !!before &&
          (!existing ||
            existing.text !== before.text ||
            existing.kind !== before.kind ||
            (!after && currentOwners.get(before.id) !== old.id));
        const unlocated =
          !before && !owner && !old.blocks.some((b) => currentOwners.has(b.id));
        change({
          kind: before && after ? "paragraph" : before ? "remove" : "add",
          chapterId: old.id,
          incomingChapterId: c.id,
          label: c.title,
          before,
          after,
          current: existing,
          conflict: conflict || unlocated,
          selected: !conflict && !unlocated,
        });
      }
      oldAt += removed;
      newAt += added;
    }
  }
  const missing = mode === "full" ? base.filter((c) => !used.has(c.id)) : [];
  for (const old of missing) {
    const owner = w.project.chapters.find((c) => c.id === old.id);
    const conflict =
      !owner ||
      owner.title !== old.title ||
      JSON.stringify(owner.blocks.map((b) => [b.id, b.text])) !==
        JSON.stringify(old.blocks.map((b) => [b.id, b.text]));
    change({
      kind: "remove-chapter",
      chapterId: old.id,
      label: old.title,
      beforeChapter: old,
      conflict,
      selected: false,
    });
  }
  const matchedIds = entries.flatMap((e) =>
    e.baseline && base.some((b) => b.id === e.baseline!.id)
      ? [e.baseline.id]
      : [],
  );
  const ordered = base
    .filter((c) => matchedIds.includes(c.id))
    .map((c) => c.id);
  return {
    initial: w,
    incoming,
    baseline: base,
    mode,
    entries,
    changes,
    missing,
    reordered: JSON.stringify(ordered) !== JSON.stringify(matchedIds),
  };
}
function findBlock(p: Project, id: string) {
  for (const chapter of p.chapters) {
    const index = chapter.blocks.findIndex((b) => b.id === id);
    if (index >= 0) return { chapter, index };
  }
}
function anchorFor(p: Project, entry: SourceEntry, blockId: string) {
  const at = entry.canonical.blocks.findIndex((b) => b.id === blockId);
  for (let i = at - 1; i >= 0; i--) {
    const previous = findBlock(p, entry.canonical.blocks[i].id);
    if (previous) return { ...previous, index: previous.index + 1 };
  }
  for (let i = at + 1; i < entry.canonical.blocks.length; i++) {
    const next = findBlock(p, entry.canonical.blocks[i].id);
    if (next) return next;
  }
  const chapter = p.chapters.find((c) => c.id === entry.baseline?.id);
  return chapter ? { chapter, index: chapter.blocks.length } : undefined;
}
export function sourceImpact(before: Project, after: Project) {
  const beforeContext = knowledgeContext(before),
    afterContext = knowledgeContext(after);
  return {
    analysisTaskIds: before.production.tasks
      .filter(
        (t) =>
          t.status === "completed" &&
          analysisTaskCurrent(before, t, beforeContext) &&
          !analysisTaskCurrent(after, t, afterContext),
      )
      .map((t) => t.id),
    imageTaskIds: before.production.imageTasks
      .filter(
        (t) =>
          t.status === "completed" &&
          imageTaskCurrent(before, t, new Set(), beforeContext) &&
          !imageTaskCurrent(after, t, new Set(), afterContext),
      )
      .map((t) => t.id),
  };
}
export function applySourceComparison(
  comparison: SourceComparison,
  selectedIds: string[],
  placement = "auto",
) {
  const { initial, incoming, entries } = comparison,
    p = initial.project;
  if (
    [...p.production.tasks, ...p.production.imageTasks].some(
      (t) => t.status === "running",
    ) ||
    p.production.plans.some((plan) => plan.status === "running")
  )
    throw new Error("请等待或暂停制作后再更新正文。");
  if (entries.some((e) => e.ambiguous))
    throw new Error("请先确认需要核对的章节匹配。");
  const selected = new Set(selectedIds);
  if (
    selected.size !== selectedIds.length ||
    selectedIds.some((id) => !comparison.changes.some((c) => c.id === id))
  )
    throw new Error("更新选择已变化，请重新核对。");
  if (p.sourceHistory.length >= 100)
    throw new Error("本项目已保存 100 次来源更新，请先保存项目备份。");
  const affected = new Set<string>(),
    added: string[] = [];
  const summary = { added: 0, changed: 0, removed: 0, kept: 0 };
  let updated = revise(p, "应用小说来源更新", (d) => {
    let customAfter = placement;
    for (const step of comparison.changes) {
      if (!selected.has(step.id)) {
        summary.kept++;
        continue;
      }
      if (step.kind === "add-chapter") {
        const entry = entries.find((e) => e.canonical.id === step.chapterId)!;
        let index = d.chapters.length;
        if (customAfter !== "auto" && customAfter !== "end") {
          index = d.chapters.findIndex((c) => c.id === customAfter) + 1;
          if (index === 0) throw new Error("新增章节的插入位置已不存在。");
          customAfter = step.chapterId;
        } else if (customAfter === "auto") {
          const own = entries.indexOf(entry);
          const previous = entries
            .slice(0, own)
            .reverse()
            .map(
              (e) =>
                d.chapters.find((c) => c.id === e.canonical.id) ||
                [...e.canonical.blocks]
                  .reverse()
                  .map((b) => findBlock(d, b.id)?.chapter)
                  .find(Boolean),
            )
            .find(Boolean);
          const next = entries
            .slice(own + 1)
            .map(
              (e) =>
                d.chapters.find((c) => c.id === e.canonical.id) ||
                e.canonical.blocks
                  .map((b) => findBlock(d, b.id)?.chapter)
                  .find(Boolean),
            )
            .find(Boolean);
          if (previous)
            index = d.chapters.findIndex((c) => c.id === previous.id) + 1;
          else if (next) index = d.chapters.findIndex((c) => c.id === next.id);
        }
        d.chapters.splice(index, 0, structuredClone(step.afterChapter!));
        added.push(step.chapterId);
        affected.add(step.chapterId);
        summary.added += step.afterChapter!.blocks.length;
      } else if (step.kind === "remove-chapter") {
        const owner = d.chapters.find((c) => c.id === step.chapterId);
        if (!owner)
          throw new Error("来源章节经过拆分或合并，请在章节列表核对后删除。");
        affected.add(owner.id);
        summary.removed += owner.blocks.length;
        d.chapters = d.chapters.filter((c) => c.id !== owner.id);
      } else if (step.kind === "title") {
        const owner = d.chapters.find((c) => c.id === step.chapterId);
        if (!owner) throw new Error("章名的来源位置已变化，请在章节列表修改。");
        affected.add(owner.id);
        owner.title = step.afterChapter!.title;
        owner.volume = step.afterChapter!.volume;
        summary.changed++;
      } else {
        const entry = entries.find(
          (e) => e.incoming.id === step.incomingChapterId,
        )!;
        const location = step.before
          ? findBlock(d, step.before.id)
          : step.after
            ? anchorFor(d, entry, step.after.id)
            : undefined;
        if (!location)
          throw new Error(
            "段落位置已被手工调整，请重新匹配章节或在正文中核对。",
          );
        affected.add(location.chapter.id);
        if (step.before && step.after) {
          location.chapter.blocks[location.index] = {
            ...structuredClone(step.after),
            id: step.before.id,
          };
          summary.changed++;
        } else if (step.before) {
          location.chapter.blocks.splice(location.index, 1);
          summary.removed++;
        } else if (step.after) {
          location.chapter.blocks.splice(
            location.index,
            0,
            structuredClone(step.after),
          );
          summary.added++;
        }
      }
    }
    if (
      !d.chapters.length ||
      !d.chapters.some((c) => c.blocks.some((b) => b.text.trim()))
    )
      throw new Error("更新后没有可用正文，请保留至少一个章节。");
    const current = new Map(
      d.chapters.flatMap((c) => c.blocks.map((b) => [b.id, b] as const)),
    );
    for (const entry of entries)
      for (const block of entry.canonical.blocks) {
        const existing = current.get(block.id);
        if (existing) {
          existing.sourceText = block.sourceText;
          existing.source = { ...block.source };
        }
      }
    const canonical = entries.map((e) => structuredClone(e.canonical));
    if (comparison.mode === "full") d.sourceBaseline = canonical;
    else {
      const replacements = new Map(canonical.map((c) => [c.id, c]));
      d.sourceBaseline = comparison.baseline.map(
        (c) => replacements.get(c.id) || structuredClone(c),
      );
      for (const c of canonical)
        if (!d.sourceBaseline.some((old) => old.id === c.id))
          d.sourceBaseline.push(c);
    }
    const record = {
      id: newId(),
      at: new Date().toISOString(),
      source: incoming.project.source,
      mode: comparison.mode,
      before: structuredClone(p.chapters.filter((c) => affected.has(c.id))),
      addedChapterIds: added,
      affectedChapterIds: [...affected],
      summary,
    };
    const historyChars = [...d.sourceHistory, record].reduce(
      (n, r) =>
        n +
        r.before.reduce(
          (n, c) =>
            n +
            c.blocks.reduce(
              (n, b) => n + b.text.length + b.sourceText.length,
              0,
            ),
          0,
        ),
      0,
    );
    if (historyChars > 20_000_000)
      throw new Error("来源更新的正文历史已超过保存上限，请先备份项目。");
    d.sourceHistory.push(record);
    d.sourceHeadId = record.id;
  });
  assertResourceSize(updated);
  updated = refreshPlans(updated);
  const workspace = {
    ...initial,
    project: updated,
    sourceFiles:
      incoming.project.source.sha256 === p.source.sha256
        ? initial.sourceFiles
        : {
            ...initial.sourceFiles,
            [incoming.project.source.sha256]: incoming.sourceBytes,
          },
  };
  const existingIds = new Set(p.chapters.map((c) => c.id));
  const beforeBlocks = new Map(
    p.chapters.flatMap((c) => c.blocks.map((b) => [b.id, b] as const)),
  );
  const chapterIds = updated.chapters
    .filter(
      (c) =>
        !existingIds.has(c.id) ||
        c.blocks.some(
          (b) =>
            beforeBlocks.get(b.id)?.text !== b.text ||
            beforeBlocks.get(b.id)?.kind !== b.kind,
        ) ||
        affected.has(c.id),
    )
    .map((c) => c.id);
  return {
    workspace,
    chapterIds,
    impact: sourceImpact(p, updated),
    record: updated.sourceHistory.at(-1)!,
  };
}

export async function sourceAnalysisPlan(
  applied: ReturnType<typeof applySourceComparison>,
  model: string,
) {
  const p = applied.workspace.project;
  const selected = new Set(applied.chapterIds);
  const owners = new Map(
    p.chapters.flatMap((c) => c.blocks.map((b) => [b.id, c.id] as const)),
  );
  for (const task of p.production.tasks) {
    if (!applied.impact.analysisTaskIds.includes(task.id)) continue;
    for (const block of task.inputBlocks) {
      const owner = owners.get(block.id);
      if (owner) selected.add(owner);
    }
  }
  const chapterIds = p.chapters
    .filter((c) => selected.has(c.id))
    .map((c) => c.id);
  if (!chapterIds.length) throw new Error("没有需要重新分析的章节。");
  const created = createPlan(
    p,
    `原文更新 · ${applied.record.source.name}`.slice(0, 100),
  );
  const project = await addAnalysisToPlan(
    created.project,
    created.plan.id,
    chapterIds,
    model,
  );
  return { ...applied.workspace, project };
}
