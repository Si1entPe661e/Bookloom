import type { Project } from "./model";
import type { CreationRecord } from "./creation-schema";

// This is also used by the reader and EPUB exporter. Changed evidence must not
// remain approved simply because its image bytes are still available.
const memo = new WeakMap<Project, Map<string, boolean>>();
const indexes = new WeakMap<
  Project,
  {
    blocks: Map<string, Project["chapters"][number]["blocks"][number]>;
    records: Map<string, CreationRecord>;
  }
>();
export function creationRecordCurrent(
  p: Project,
  record: CreationRecord,
): boolean {
  let cache = memo.get(p);
  if (!cache) {
    cache = new Map();
    memo.set(p, cache);
  }
  const known = cache.get(record.id);
  if (known !== undefined) return known;
  cache.set(record.id, false); // Cycles in an imported dependency graph fail closed.
  let index = indexes.get(p);
  if (!index) {
    index = {
      blocks: new Map(
        p.chapters.flatMap((c) => c.blocks.map((b) => [b.id, b] as const)),
      ),
      records: new Map(p.creation.records.map((r) => [r.id, r])),
    };
    indexes.set(p, index);
  }
  const { blocks, records } = index;
  const boundaryIndex = record.boundary
    ? p.chapters.findIndex((c) => c.id === record.boundary!.chapterId)
    : -1;
  const scopeMatches =
    !record.boundary ||
    !["book", "context", "scene", "paint", "critic"].includes(record.role) ||
    JSON.stringify(p.chapters.slice(0, boundaryIndex + 1).map((c) => c.id)) ===
      JSON.stringify(record.structure.map((s) => s.chapterId));
  const current =
    record.status === "completed" &&
    (record.referenceHashes || []).every((ref) => {
      const asset = p.assets.find((a) => a.id === ref.id);
      return (
        !!asset &&
        asset.sha256 === ref.sha256 &&
        asset.review === "confirmed" &&
        creationAssetCurrent(p, asset.id)
      );
    }) &&
    scopeMatches &&
    record.slices.every(
      (s) =>
        blocks.get(s.blockId)?.text.length === s.blockLength &&
        blocks.get(s.blockId)?.text.slice(s.start, s.start + s.text.length) ===
          s.text,
    ) &&
    record.structure.every((s) => {
      const chapter = p.chapters.find((c) => c.id === s.chapterId);
      if (!chapter) return false;
      const boundaryIndex =
        record.boundary?.chapterId === chapter.id && record.boundary.blockId
          ? chapter.blocks.findIndex((b) => b.id === record.boundary!.blockId)
          : -1;
      const ids = chapter.blocks
        .slice(
          0,
          boundaryIndex >= 0
            ? boundaryIndex + (record.boundary?.edge === "after" ? 1 : 0)
            : undefined,
        )
        .map((b) => b.id);
      return JSON.stringify(ids) === JSON.stringify(s.blockIds);
    }) &&
    record.dependencies.every((id) => {
      const dependency = records.get(id);
      return !!dependency && creationRecordCurrent(p, dependency);
    });
  cache.set(record.id, current);
  return current;
}
export function creationAssetCurrent(p: Project, assetId: string) {
  const asset = p.assets.find((a) => a.id === assetId);
  if (!asset?.creation) return true;
  const paint = p.creation.records.find(
    (r) => r.id === asset.creation!.recordId,
  );
  const critic = p.creation.records.find(
    (r) => r.id === asset.creation!.criticId,
  );
  if (
    !paint ||
    !critic ||
    critic.imageHash !== asset.sha256 ||
    !creationRecordCurrent(p, paint) ||
    !creationRecordCurrent(p, critic)
  )
    return false;
  const result = critic.result;
  return (
    !!result &&
    "plot" in result &&
    result.plot &&
    result.identity &&
    result.state &&
    result.spoilers &&
    result.style &&
    result.quality &&
    !result.issues.length
  );
}
