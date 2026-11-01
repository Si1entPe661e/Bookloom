import { z } from "zod";
import { newId, sha256, type Project } from "./model";
import { illustrationReady, resolvePosition } from "./media";
import type { ContentPosition } from "./media-schema";
import { creationRecordCurrent } from "./creation-validity";
import { assertCanRequest } from "./budget";
import {
  readingOutputSchema,
  summaryOutputSchema,
  sceneOutputSchema,
  critiqueOutputSchema,
  type CreationRecord,
  type SourceSlice,
  type ReadingOutput,
  dressLevels,
} from "./creation-schema";

export const CREATION_VERSION = 4;
export const creationSchemas = {
  read: readingOutputSchema,
  wardrobe: readingOutputSchema,
  section: summaryOutputSchema,
  book: summaryOutputSchema,
  context: summaryOutputSchema,
  scene: sceneOutputSchema,
  critic: critiqueOutputSchema,
};
export type Observation = ReadingOutput["observations"][number] & {
  id: string;
  recordId: string;
};
// Errors that affect every remaining position stop a whole-book run.
export class CreationStop extends Error {}

type PositionIndex = {
  lengths: number[];
  offsets: number[];
  blocks: Map<string, { chapter: number; index: number }>;
};
// Keyed by the chapter array: record and asset updates reuse it, while text
// edits replace it. Block counts are checked once per project object in case
// of in-place changes.
const positionIndexes = new WeakMap<Project["chapters"], PositionIndex>();
const checkedProjects = new WeakMap<Project, PositionIndex>();
function positionIndex(p: Project) {
  const checked = checkedProjects.get(p);
  if (checked && checked === positionIndexes.get(p.chapters)) return checked;
  const cached = positionIndexes.get(p.chapters);
  if (
    cached &&
    cached.lengths.length === p.chapters.length &&
    cached.lengths.every((n, i) => n === p.chapters[i].blocks.length)
  ) {
    checkedProjects.set(p, cached);
    return cached;
  }
  const index: PositionIndex = { lengths: [], offsets: [], blocks: new Map() };
  let offset = 0;
  p.chapters.forEach((chapter, c) => {
    index.lengths.push(chapter.blocks.length);
    index.offsets.push(offset);
    chapter.blocks.forEach((block, i) => {
      if (!index.blocks.has(block.id))
        index.blocks.set(block.id, { chapter: c, index: i });
    });
    offset += chapter.blocks.length * 2 + 2;
  });
  positionIndexes.set(p.chapters, index);
  checkedProjects.set(p, index);
  return index;
}
// Same result as resolvePosition without scanning the book for each block.
export function locatePosition(p: Project, position: ContentPosition) {
  if (!position.blockId) return resolvePosition(p, position);
  const index = positionIndex(p),
    entry = index.blocks.get(position.blockId);
  if (!entry) return undefined;
  const chapter = p.chapters[entry.chapter],
    block = chapter.blocks[entry.index];
  if (block?.id !== position.blockId) return resolvePosition(p, position);
  return {
    chapterId: chapter.id,
    block,
    ordinal:
      index.offsets[entry.chapter] +
      entry.index * 2 +
      (position.edge === "after" ? 1 : 0),
  };
}

export function bookSlices(p: Project): SourceSlice[][] {
  const chunks: SourceSlice[][] = [];
  for (const chapter of p.chapters) {
    let chunk: SourceSlice[] = [],
      length = 0;
    for (const block of chapter.blocks) {
      for (let start = 0; start < block.text.length;) {
        const available = 14000 - length;
        let end = Math.min(block.text.length, start + available);
        if (
          end < block.text.length &&
          /[\uD800-\uDBFF]/.test(block.text[end - 1])
        )
          end--;
        if (end <= start) {
          chunks.push(chunk);
          chunk = [];
          length = 0;
          continue;
        }
        const text = block.text.slice(start, end);
        chunk.push({
          chapterId: chapter.id,
          blockId: block.id,
          start,
          text,
          blockLength: block.text.length,
        });
        length += text.length;
        start = end;
        if (length >= 13999) {
          chunks.push(chunk);
          chunk = [];
          length = 0;
        }
      }
    }
    if (chunk.length) chunks.push(chunk);
  }
  return chunks;
}
// The text the reading agent may search for an illustration: every
// paragraph up to the insertion point, so nothing after it reaches the model.
export function bookBefore(p: Project, boundary: ContentPosition) {
  const end = locatePosition(p, boundary);
  if (!end) return [];
  const last = p.chapters.findIndex((c) => c.id === end.chapterId);
  return p.chapters.slice(0, last + 1).flatMap((c, i) =>
    c.blocks
      .filter(
        (b) =>
          b.text &&
          (i < last ||
            (locatePosition(p, {
              chapterId: c.id,
              blockId: b.id,
              edge: "after",
            })?.ordinal ?? Infinity) <= end.ordinal),
      )
      .map((b) => ({
        chapterId: c.id,
        blockId: b.id,
        chapter: c.title,
        text: b.text,
      })),
  );
}
export function scopeStructure(p: Project, boundary: ContentPosition) {
  const location = locatePosition(p, boundary);
  if (!location) throw new Error("插入位置已不存在。");
  const chapterIndex = p.chapters.findIndex((c) => c.id === location.chapterId);
  return p.chapters.slice(0, chapterIndex + 1).map((c) => ({
    chapterId: c.id,
    blockIds: c.blocks
      .filter(
        (b) =>
          (locatePosition(p, { chapterId: c.id, blockId: b.id, edge: "after" })
            ?.ordinal ?? Infinity) <= location.ordinal,
      )
      .map((b) => b.id),
  }));
}
export function allObservations(p: Project): Observation[] {
  const order = new Map(
    p.chapters.flatMap((c) => c.blocks).map((b, i) => [b.id, i]),
  );
  const observations = p.creation.records
    .filter(
      (r) =>
        (r.role === "read" || r.role === "wardrobe") &&
        creationRecordCurrent(p, r),
    )
    .flatMap((r) => {
      const parsed = readingOutputSchema.safeParse(r.result);
      return parsed.success
        ? parsed.data.observations.map((o, i) => ({
            ...o,
            id: `${r.id}:${i}`,
            recordId: r.id,
          }))
        : [];
    });
  const lastEvidence = (o: Observation) =>
    [...o.evidence].sort(
      (a, b) =>
        (order.get(b.blockId) ?? 0) - (order.get(a.blockId) ?? 0) ||
        b.start - a.start,
    )[0];
  return observations.sort((a, b) => {
    const first = lastEvidence(a),
      second = lastEvidence(b);
    return (
      (order.get(first.blockId) ?? 0) - (order.get(second.blockId) ?? 0) ||
      first.start - second.start
    );
  });
}
export function appearanceAnchors(observations: Observation[]) {
  const anchors = new Map<string, Observation>();
  for (const o of observations)
    if (o.category === "appearance" && !anchors.has(`${o.subject}:${o.key}`))
      anchors.set(`${o.subject}:${o.key}`, o);
  return [...anchors.values()];
}
// The dress memory of a person or group: the groups it belongs to, followed
// through groups that belong to larger ones, with each group's dress rules
// from the era down to the unit, then the person's own look and state. Within
// a level the rules keep story order, so the latest before the boundary is last.
export function dressMemory(observations: Observation[], subject: string) {
  const chain = new Set([subject]),
    queue = [subject];
  while (queue.length) {
    const name = queue.shift()!;
    for (const o of observations)
      if (
        o.category === "membership" &&
        o.subject === name &&
        o.within &&
        !chain.has(o.within)
      ) {
        chain.add(o.within);
        queue.push(o.within);
      }
  }
  const rank = (o: Observation) =>
    o.category === "dress"
      ? dressLevels.indexOf(o.level!)
      : o.category === "membership"
        ? -1
        : o.category === "appearance"
          ? dressLevels.length
          : dressLevels.length + 1;
  return observations
    .filter((o) =>
      o.category === "dress" || o.category === "membership"
        ? chain.has(o.subject)
        : (o.category === "appearance" || o.category === "state") &&
          o.subject === subject,
    )
    .map((o, i) => ({ o, i }))
    .sort((a, b) => rank(a.o) - rank(b.o) || a.i - b.i)
    .map(({ o }) => o);
}
export function observationsAt(
  p: Project,
  boundary: ContentPosition,
): Observation[] {
  const destination = locatePosition(p, boundary);
  if (!destination) return [];
  return allObservations(p).filter((o) =>
    o.evidence.every((e) => {
      const position = locatePosition(p, {
        chapterId: boundary.chapterId,
        blockId: e.blockId,
        edge: "after",
      });
      return (
        !!position?.block &&
        position.ordinal <= destination.ordinal &&
        position.block.text.slice(e.start, e.start + e.quote.length) === e.quote
      );
    }),
  );
}
export function safeNotes(records: CreationRecord[], allowed: Observation[]) {
  const ids = new Set(allowed.map((o) => o.id));
  return records.flatMap((r) => {
    const result = summaryOutputSchema.safeParse(r.result);
    return result.success
      ? result.data.notes.filter((n) => n.sourceIds.every((id) => ids.has(id)))
      : [];
  });
}
export function safeNotesAt(
  p: Project,
  records: CreationRecord[],
  boundary: ContentPosition,
  allowed = observationsAt(p, boundary),
) {
  const destination = locatePosition(p, boundary);
  if (!destination) return [];
  const checked = new Map<string, boolean>(),
    byId = new Map(p.creation.records.map((r) => [r.id, r]));
  const safe = (record: CreationRecord): boolean => {
    const cached = checked.get(record.id);
    if (cached !== undefined) return cached;
    checked.set(record.id, false);
    const valid =
      creationRecordCurrent(p, record) &&
      record.slices.every((s) => {
        const at = locatePosition(p, {
          chapterId: s.chapterId,
          blockId: s.blockId,
          edge: "after",
        });
        return !!at && at.ordinal <= destination.ordinal;
      }) &&
      record.dependencies.every((id) => {
        const dependency = byId.get(id);
        return !!dependency && safe(dependency);
      });
    checked.set(record.id, valid);
    return valid;
  };
  return safeNotes(records.filter(safe), allowed);
}
export function validateCreationOutput(
  role: Exclude<CreationRecord["role"], "paint" | "layout" | "structure">,
  value: unknown,
  slices: SourceSlice[],
  allowed: Observation[],
) {
  const parsed = creationSchemas[role].safeParse(value);
  if (!parsed.success) throw new Error("分析结果格式不完整，未采用本次结果。");
  const result = parsed.data;
  if (role === "read" || role === "wardrobe") {
    const output = readingOutputSchema.parse(result);
    // Models quote reliably but count offsets poorly, so each quote is found
    // in the supplied text: the claimed paragraph first, nearest the claimed
    // offset. A quote absent from the text drops only its observation.
    const locate = (e: { blockId: string; start: number; quote: string }) => {
      let best: { blockId: string; start: number } | undefined,
        distance = Infinity;
      for (const sameBlock of [true, false]) {
        for (const s of slices) {
          if ((s.blockId === e.blockId) !== sameBlock) continue;
          for (
            let at = s.text.indexOf(e.quote);
            at >= 0;
            at = s.text.indexOf(e.quote, at + 1)
          ) {
            const d = Math.abs(s.start + at - e.start);
            if (d < distance) {
              best = { blockId: s.blockId, start: s.start + at };
              distance = d;
            }
          }
        }
        if (best) return { ...best, quote: e.quote };
      }
      return undefined;
    };
    const observations = output.observations.flatMap((o) => {
      const evidence = o.evidence.flatMap((e) => locate(e) || []);
      // A membership without its group cannot take its place in the dress
      // memory. Dress without a level is what the subject itself wears here.
      if (!evidence.length || (o.category === "membership" && !o.within))
        return [];
      const category =
        o.category === "dress" && !o.level ? "state" : o.category;
      return [
        {
          ...o,
          category,
          level: category === "dress" ? o.level : null,
          within: o.category === "membership" ? o.within : null,
          evidence,
        },
      ];
    });
    // Kept as a result, an empty reading would be reused for this position
    // and it could never be read again. A dress lookup may find nothing.
    if (role === "read" && !observations.length)
      throw new Error("没有读到可用于插图的描写，未采用本次结果。");
    return { observations };
  }
  const ids = new Map(allowed.map((o) => [o.id, o]));
  // Models sometimes cite paragraph IDs or the wrong kind of observation.
  // Only permitted observations of the right kind are kept as citations; the
  // model saw nothing outside the permitted material, so its text stays safe.
  const known = (refs: string[], fits = (_: Observation) => true) => [
    ...new Set(refs.filter((id) => ids.has(id) && fits(ids.get(id)!))),
  ];
  if ("notes" in result)
    return {
      notes: result.notes.flatMap((n) => {
        const sourceIds = known(n.sourceIds);
        return sourceIds.length ? [{ ...n, sourceIds }] : [];
      }),
    };
  if ("composition" in result)
    return {
      ...result,
      sourceIds: known(result.sourceIds),
      characters: result.characters.map((c) => {
        const of = (category: string) => (o: Observation) =>
          o.category === category && o.subject === c.subject;
        // States the passage itself states for this person are always cited,
        // so the image check compares against them.
        const local = allowed.filter(
          (o) =>
            of("state")(o) &&
            o.evidence.some((e) =>
              slices.some(
                (s) =>
                  s.blockId === e.blockId &&
                  e.start >= s.start &&
                  e.start + e.quote.length <= s.start + s.text.length,
              ),
            ),
        );
        return {
          ...c,
          appearanceSourceIds: known(c.appearanceSourceIds, of("appearance")),
          dressSourceIds: known(
            c.dressSourceIds ?? [],
            (o) => o.category === "dress" || o.category === "membership",
          ),
          stateSourceIds: [
            ...new Set([
              ...known(c.stateSourceIds, of("state")),
              ...local.map((o) => o.id),
            ]),
          ],
        };
      }),
    };
  return result;
}
export async function creationKey(
  role: CreationRecord["role"],
  model: string,
  data: unknown,
) {
  return sha256(
    new TextEncoder().encode(
      JSON.stringify({ version: CREATION_VERSION, role, model, data }),
    ),
  );
}
export function reserveCreation(
  p: Project,
  input: Omit<
    CreationRecord,
    | "id"
    | "requestId"
    | "status"
    | "createdAt"
    | "result"
    | "message"
    | "threadId"
    | "turnId"
    | "usage"
  >,
): CreationRecord {
  const previous = p.creation.records.filter((r) => r.key === input.key);
  if (previous.some((r) => r.status === "running" || r.status === "unknown"))
    throw new CreationStop("有请求的结果尚未确认，请先核对记录后重试。");
  if (previous.length >= 3)
    throw new Error("此任务已尝试三次，请调整后再制作。");
  assertCanRequest(p);
  return {
    ...input,
    id: newId(),
    requestId: newId(),
    status: "running",
    createdAt: new Date().toISOString(),
    result: null,
    message: "",
    threadId: null,
    turnId: null,
    usage: null,
  };
}
export function recoverCreation(p: Project): Project {
  if (!p.creation.records.some((r) => r.status === "running")) return p;
  return {
    ...p,
    creation: {
      records: p.creation.records.map((r) =>
        r.status === "running"
          ? {
              ...r,
              status: "unknown",
              message: "上次请求的结果未确认，请核对后重试。",
            }
          : r,
      ),
    },
  };
}
export function retainCreationOnUndo(
  previous: Project,
  current: Project,
): Project {
  const restored: Project = {
    ...previous,
    creation: current.creation,
    assets: [
      ...previous.assets.map((a) =>
        a.creation ? current.assets.find((item) => item.id === a.id) || a : a,
      ),
      ...current.assets.filter(
        (a) => a.creation && !previous.assets.some((old) => old.id === a.id),
      ),
    ],
    illustrations: [...previous.illustrations],
  };
  for (const item of current.illustrations) {
    const asset = current.assets.find((a) => a.id === item.assetId);
    if (
      !asset?.creation ||
      restored.illustrations.some((old) => old.id === item.id) ||
      !illustrationReady(restored, item)
    )
      continue;
    // A map and a scene illustration can share a position.
    restored.illustrations = restored.illustrations.filter((old) => {
      const oldAsset = restored.assets.find((a) => a.id === old.assetId);
      return (
        !oldAsset?.creation ||
        oldAsset.role !== asset.role ||
        JSON.stringify(old.position) !== JSON.stringify(item.position)
      );
    });
    restored.illustrations.push(item);
  }
  return restored;
}
export function defaultReadingModel(
  models: { id: string; isDefault: boolean }[],
) {
  // The account's advertised model list is authoritative; never invent a model
  // or an unverified currency price for a subscription request.
  return (
    models.find((m) => /(?:luna|mini|nano)/i.test(m.id))?.id ||
    models.find((m) => m.isDefault)?.id ||
    models[0]?.id ||
    ""
  );
}
// Reading extracts quoted facts, so it asks for low effort instead of the
// account's Codex default, when the model offers it.
export function readingEffort(
  models: { id: string; efforts: string[] }[],
  model: string,
) {
  return models.find((m) => m.id === model)?.efforts.includes("low")
    ? "low"
    : undefined;
}
export function outputJsonSchema(
  role: Exclude<CreationRecord["role"], "paint" | "layout" | "structure">,
) {
  // Optional fields only let older saved results load; structured output
  // asks the model for every field.
  return z.toJSONSchema(creationSchemas[role], {
    override: ({ jsonSchema }) => {
      if (jsonSchema.type === "object" && jsonSchema.properties)
        jsonSchema.required = Object.keys(jsonSchema.properties);
    },
  });
}
