import { factsAt, factCurrent } from "./analysis";
import { revise } from "./edit";
import { resolvePosition } from "./media";
import { newId, type Project } from "./model";
import type { ContentPosition } from "./media-schema";
import { artChoiceSchema, type KnowledgeFact } from "./knowledge-schema";
import { generatedAssetCurrent, choicesAt } from "./visuals";

const order = (p: Project, at: ContentPosition) =>
  resolvePosition(p, at)?.ordinal ?? Infinity;
export function entityNameAt(p: Project, id: string, at: ContentPosition) {
  if (
    p.knowledge.identityChanges.some(
      (c) =>
        c.kind === "split" &&
        c.targetId === id &&
        order(p, c.revealedAt) <= order(p, at),
    )
  )
    return p.knowledge.entities.find((e) => e.id === id)?.name || "人物";
  return factsAt(p, at).find((f) => f.entityId === id)?.subject || "人物";
}
function characterAt(p: Project, id: string, at: ContentPosition) {
  const e = p.knowledge.entities.find(
    (e) => e.id === id && e.kind === "character",
  );
  if (!e || !factsAt(p, at).some((f) => f.entityId === id))
    throw new Error("请选择当前阅读范围中已确认的人物。");
  return e;
}
function reviseFact(f: KnowledgeFact) {
  f.history = [
    ...f.history.slice(-99),
    {
      version: f.version,
      value: f.value,
      review: f.review,
      at: new Date().toISOString(),
    },
  ];
  f.version++;
}
function snapshotChoice(c: Project["knowledge"]["artChoices"][number]) {
  const { history, ...previous } = c;
  c.history = [...history.slice(-99), previous];
  c.version++;
}
function snapshotState(s: Project["knowledge"]["visualStates"][number]) {
  const { history, ...previous } = s;
  s.history = [...history.slice(-99), previous];
  s.version++;
}
function flagChangedImages(before: Project, after: Project) {
  for (const a of after.assets)
    if (
      a.review === "confirmed" &&
      generatedAssetCurrent(before, a) &&
      !generatedAssetCurrent(after, a)
    )
      a.review = "needs-review";
}
export function affectedImages(before: Project, after: Project) {
  return before.assets.filter(
    (a) => generatedAssetCurrent(before, a) && !generatedAssetCurrent(after, a),
  );
}
export function mergeCharacters(
  p: Project,
  sourceId: string,
  targetId: string,
  at: ContentPosition,
) {
  if (sourceId === targetId) throw new Error("请选择另一个人物。");
  const source = characterAt(p, sourceId, at);
  const target = characterAt(p, targetId, at);
  const factIds = p.knowledge.facts
    .filter((f) => f.entityId === sourceId)
    .map((f) => f.id);
  const choiceIds = p.knowledge.artChoices
    .filter((c) => c.entityId === sourceId)
    .map((c) => c.id);
  return revise(p, "合并人物身份", (d) => {
    const t = d.knowledge.entities.find((e) => e.id === targetId)!;
    // The identity link itself is first known at the correction boundary. Earlier
    // scenes retain their own source names; future aliases never travel backwards.
    const aliases = [
      ...source.aliases,
      ...p.knowledge.facts
        .filter(
          (f) =>
            f.entityId === sourceId &&
            f.review === "confirmed" &&
            factCurrent(p, f),
        )
        .map((f) => ({ name: f.subject, revealedAt: f.revealedAt })),
    ];
    for (const a of aliases) {
      const revealedAt =
        order(p, a.revealedAt) < order(p, at) ? at : a.revealedAt;
      if (!t.aliases.some((existing) => existing.name === a.name))
        t.aliases.push({ name: a.name, revealedAt });
    }
    if (t.aliases.length > 100)
      throw new Error("人物别名超过 100 个，请先整理别名。");
    t.version++;
    if (order(p, source.firstSeen) < order(p, t.firstSeen))
      t.firstSeen = source.firstSeen;
    d.knowledge.entities = d.knowledge.entities.filter(
      (e) => e.id !== sourceId,
    );
    for (const f of d.knowledge.facts)
      if (f.entityId === sourceId) {
        reviseFact(f);
        f.entityId = targetId;
      }
    for (const c of d.knowledge.artChoices)
      if (c.entityId === sourceId) {
        snapshotChoice(c);
        c.entityId = targetId;
      }
    for (const s of d.knowledge.visualStates)
      if (s.entityId === sourceId) {
        snapshotState(s);
        s.entityId = targetId;
      }
    d.knowledge.identityChanges.push({
      id: newId(),
      kind: "merge",
      sourceId,
      targetId,
      revealedAt: at,
      at: new Date().toISOString(),
      entitiesBefore: structuredClone([source, target]),
      factIds,
      choiceIds,
    });
    flagChangedImages(p, d);
  });
}
export function splitCharacter(
  p: Project,
  sourceId: string,
  name: string,
  factIds: string[],
  choiceIds: string[],
  at: ContentPosition,
) {
  const source = characterAt(p, sourceId, at);
  const facts = factsAt(p, at).filter((f) => f.entityId === sourceId);
  const choices = choicesAt(p, at, sourceId);
  if (
    !name.trim() ||
    name.trim().length > 100 ||
    !factIds.length ||
    new Set(factIds).size !== factIds.length ||
    new Set(choiceIds).size !== choiceIds.length ||
    factIds.some((id) => !facts.some((f) => f.id === id)) ||
    choiceIds.some((id) => !choices.some((c) => c.id === id))
  )
    throw new Error("请填写新人物名称，并选择属于该人物的已确认设定。");
  const targetId = newId();
  const firstSeen = facts
    .filter((f) => factIds.includes(f.id))
    .map((f) => f.revealedAt)
    .reduce((a, b) => (order(p, a) < order(p, b) ? a : b));
  return revise(p, "拆分人物身份", (d) => {
    d.knowledge.entities.find((e) => e.id === sourceId)!.version++;
    d.knowledge.entities.push({
      id: targetId,
      name: name.trim(),
      kind: "character",
      firstSeen,
      version: 1,
      aliases: [],
    });
    for (const f of d.knowledge.facts)
      if (factIds.includes(f.id)) {
        reviseFact(f);
        f.entityId = targetId;
      }
    for (const c of d.knowledge.artChoices)
      if (choiceIds.includes(c.id)) {
        snapshotChoice(c);
        c.entityId = targetId;
      }
    for (const s of d.knowledge.visualStates) {
      if (
        s.entityId !== sourceId ||
        (!s.factIds.some((id) => factIds.includes(id)) &&
          !s.artChoiceIds.some((id) => choiceIds.includes(id)))
      )
        continue;
      snapshotState(s);
      if (
        s.factIds.length &&
        s.factIds.every((id) => factIds.includes(id)) &&
        s.artChoiceIds.every((id) => choiceIds.includes(id))
      )
        s.entityId = targetId;
      else s.confirmed = false;
    }
    d.knowledge.identityChanges.push({
      id: newId(),
      kind: "split",
      sourceId,
      targetId,
      revealedAt: at,
      at: new Date().toISOString(),
      entitiesBefore: structuredClone([source]),
      factIds,
      choiceIds,
    });
    flagChangedImages(p, d);
  });
}
export function updateArtChoice(
  p: Project,
  id: string,
  label: string,
  value: string,
  allowedFrom: ContentPosition,
) {
  const c = p.knowledge.artChoices.find((c) => c.id === id);
  if (!c || !resolvePosition(p, allowedFrom))
    throw new Error("艺术选择或适用位置无效。");
  const updated = artChoiceSchema.safeParse({
    ...c,
    label: label.trim(),
    value: value.trim(),
    allowedFrom,
  });
  if (!updated.success) throw new Error("请填写有效的艺术选择名称与内容。");
  if (
    c.label === label.trim() &&
    c.value === value.trim() &&
    JSON.stringify(c.allowedFrom) === JSON.stringify(allowedFrom)
  )
    return p;
  return revise(p, "修改艺术选择", (d) => {
    const c = d.knowledge.artChoices.find((c) => c.id === id)!;
    snapshotChoice(c);
    Object.assign(c, { label: label.trim(), value: value.trim(), allowedFrom });
    flagChangedImages(p, d);
  });
}
