import { factsAt, knowledgeContext, type KnowledgeContext } from "./analysis";
import { resolvePosition } from "./media";
import type { Project } from "./model";
import type { Diagram } from "./diagram-schema";
import type { ContentPosition, ImageAsset } from "./media-schema";
import { designFor } from "./templates";

export function diagramTheme(p: Project) {
  const d = designFor(p);
  return JSON.stringify([d.paper, d.ink, d.accent, d.fontFamily]);
}

export function diagramCurrent(
  p: Project,
  d: Diagram,
  at = d.boundary,
  context: KnowledgeContext = knowledgeContext(p),
) {
  const end = resolvePosition(p, d.boundary)?.ordinal;
  const viewer = resolvePosition(p, at)?.ordinal;
  if (end === undefined || viewer === undefined || end > viewer) return false;
  const facts = new Map(
    factsAt(p, d.boundary, true, false, p.knowledge.facts, context)
      .filter((f) => f.certainty === "explicit")
      .map((f) => [f.id, f]),
  );
  const ids = new Set(d.nodes.map((n) => n.id));
  if (
    ids.size !== d.nodes.length ||
    new Set(d.edges.map((e) => e.id)).size !== d.edges.length
  )
    return false;
  const kind = d.kind === "map" ? "place" : "character";
  if (
    !d.nodes.every((n) => {
      const f = facts.get(n.basis.factId);
      return (
        !!f &&
        f.version === n.basis.version &&
        f.entityKind === kind &&
        f.evidence.some((e) => e.quote.includes(n.name)) &&
        (!n.entityId ||
          (f.entityId === n.entityId &&
            f.subject === n.name &&
            p.knowledge.entities.some(
              (e) =>
                e.id === n.entityId &&
                e.kind === kind &&
                e.version === n.entityVersion,
            )))
      );
    })
  )
    return false;
  return d.edges.every((e) => {
    if (e.source === e.target || !ids.has(e.source) || !ids.has(e.target))
      return false;
    const start = resolvePosition(p, e.allowedFrom)?.ordinal;
    if (start === undefined || start > end) return false;
    if (!e.basis) return true;
    const f = facts.get(e.basis.factId);
    const source = d.nodes.find((n) => n.id === e.source)!;
    const target = d.nodes.find((n) => n.id === e.target)!;
    return (
      !!f &&
      f.version === e.basis.version &&
      f.kind === (d.kind === "map" ? "location" : "relationship") &&
      f.evidence.some(
        (q) => q.quote.includes(source.name) && q.quote.includes(target.name),
      )
    );
  });
}
export function diagramAssetCurrent(
  p: Project,
  a: ImageAsset,
  context?: KnowledgeContext,
) {
  if (!a.diagram) return true;
  const d = p.diagrams.find((d) => d.id === a.diagram!.id);
  // Layout, labels, relation edits and source changes all require a fresh reviewed rendering.
  if (
    !d ||
    a.role !== d.kind ||
    a.diagram.theme !== diagramTheme(p) ||
    d.version !== a.diagram.version ||
    !diagramCurrent(p, d, d.boundary, context)
  )
    return false;
  const start = a.revealedAt && resolvePosition(p, a.revealedAt)?.ordinal;
  const end = resolvePosition(p, d.boundary)?.ordinal;
  return (
    a.knowledge === "position" &&
    start !== null &&
    start !== undefined &&
    end !== undefined &&
    start >= end
  );
}
