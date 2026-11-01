import JSZip from "jszip";
import { readZipEntry } from "./zip-entry";
import { factsAt, factCurrent } from "./analysis";
import { resolvePosition, imageMime } from "./media";
import { newId, sha256, type Project, type Workspace } from "./model";
import {
  styleBundleSchema,
  type StyleAnchor,
  type StyleBundle,
  type StyleBundleManifest,
} from "./style-bundle-schema";
import { stylePackSchema, type StylePack } from "./style-schema";
import type { ContentPosition } from "./media-schema";
import { generatedAssetCurrent, generatedAssetReviewed } from "./visuals";
import { entityNameAt } from "./identities";

const encoder = new TextEncoder();
const LIMIT = 80 * 1024 * 1024;
export async function portableStyleAnchor(
  p: Project,
  at: ContentPosition,
  quote?: { start: number; end: number; quote: string },
) {
  let resolved = resolvePosition(p, at);
  if (!resolved) throw new Error("风格包的位置已不存在。");
  if (!resolved.block) {
    const chapter = p.chapters.find((c) => c.id === resolved!.chapterId)!;
    const block =
      at.edge === "before" ? chapter.blocks[0] : chapter.blocks.at(-1);
    if (!block) throw new Error("空章节没有可分享的位置线索。");
    resolved = resolvePosition(p, { ...at, blockId: block.id });
  }
  const b = resolved!.block!;
  if (!b.text) throw new Error("空段落没有可分享的位置线索。");
  if (
    quote &&
    (quote.start < 0 ||
      quote.end <= quote.start ||
      b.text.slice(quote.start, quote.end) !== quote.quote)
  )
    throw new Error("引用的正文已修改，请复查设定。");
  const ch = p.chapters.find((c) => c.id === resolved!.chapterId)!;
  return {
    fileHash: b.source.fileHash || p.source.sha256,
    span: { path: b.source.path, start: b.source.start, end: b.source.end },
    chapter: ch.title,
    volume: ch.volume,
    blockHash: await sha256(encoder.encode(b.text)),
    edge: at.edge,
    quote: quote
      ? {
          text: quote.quote,
          hash: await sha256(encoder.encode(quote.quote)),
          start: quote.start,
          end: quote.end,
        }
      : {
          text: b.text.slice(-Math.min(200, b.text.length)),
          start: Math.max(0, b.text.length - 200),
          end: b.text.length,
          hash: await sha256(
            encoder.encode(b.text.slice(-Math.min(200, b.text.length))),
          ),
        },
  } satisfies StyleAnchor;
}
export function emptyStyleBundle(style: StylePack): StyleBundle {
  return {
    manifest: {
      formatVersion: 2,
      id: newId(),
      requires: { projectFormat: 9 },
      style: stylePackSchema.parse(style),
      novel: null,
      visualScope: null,
      materials: [],
      settings: [],
    },
    bytes: {},
  };
}
export async function createStyleBundle(
  w: Workspace,
  style: StylePack,
  selected: {
    assetIds: string[];
    factIds: string[];
    artIds?: string[];
    stateIds?: string[];
    visualScope?: ContentPosition | "generic";
    declarations?: Record<
      string,
      { source: string; license: string; attribution: string; usage: string }
    >;
  },
): Promise<StyleBundle> {
  const p = w.project,
    out = emptyStyleBundle(style);
  const lists = [
    selected.assetIds,
    selected.factIds,
    selected.artIds || [],
    selected.stateIds || [],
  ];
  if (lists.some((ids) => new Set(ids).size !== ids.length))
    throw new Error("分享内容中有重复选择。");
  const entities = new Map<string, string>();
  const entityKey = (id: string | null) => {
    if (!id) return null;
    if (!entities.has(id)) entities.set(id, newId());
    return entities.get(id)!;
  };
  const factMap = new Map<string, string>(),
    artMap = new Map<string, string>();
  for (const id of selected.factIds) {
    const f = p.knowledge.facts.find((f) => f.id === id);
    if (!f || f.review !== "confirmed" || !factCurrent(p, f))
      throw new Error("只可分享有当前原文依据的已确认设定。");
    const portableId = newId();
    factMap.set(f.id, portableId);
    const evidence = await Promise.all(
      f.evidence.map((e) =>
        portableStyleAnchor(
          p,
          {
            chapterId: f.revealedAt.chapterId,
            blockId: e.blockId,
            edge: "after",
          },
          e,
        ),
      ),
    );
    out.manifest.settings.push({
      id: portableId,
      type: "fact",
      entityKey: entityKey(f.entityId),
      at: await portableStyleAnchor(p, f.revealedAt),
      until: null,
      subject: f.subject,
      entityKind: f.entityKind,
      kind: f.kind,
      value: f.value,
      certainty: f.certainty,
      storyTime: f.storyTime,
      evidence,
    });
  }
  for (const id of selected.artIds || []) {
    const c = p.knowledge.artChoices.find((c) => c.id === id && c.confirmed);
    if (!c) throw new Error("只可分享已确认的美术设定。");
    const pid = newId();
    artMap.set(id, pid);
    const subject = c.entityId
      ? entityNameAt(p, c.entityId, c.allowedFrom)
      : null;
    if (
      c.entityId &&
      !factsAt(p, c.allowedFrom).some((f) => f.entityId === c.entityId)
    )
      throw new Error("美术设定的人物尚未在适用范围确认。");
    out.manifest.settings.push({
      id: pid,
      type: "art",
      entityKey: entityKey(c.entityId),
      subject,
      label: c.label,
      value: c.value,
      at: await portableStyleAnchor(p, c.allowedFrom),
      until: null,
    });
  }
  for (const id of selected.stateIds || []) {
    const s = p.knowledge.visualStates.find((s) => s.id === id && s.confirmed);
    if (
      !s ||
      s.factIds.some((id) => !factMap.has(id)) ||
      s.artChoiceIds.some((id) => !artMap.has(id))
    )
      throw new Error("分享人物阶段时，请同时选择它的原文设定和美术设定。");
    out.manifest.settings.push({
      id: newId(),
      type: "state",
      entityKey: entityKey(s.entityId)!,
      subject: entityNameAt(p, s.entityId, s.allowedFrom),
      label: s.label,
      storyTime: s.storyTime,
      factIds: s.factIds.map((id) => factMap.get(id)!),
      artIds: s.artChoiceIds.map((id) => artMap.get(id)!),
      at: await portableStyleAnchor(p, s.allowedFrom),
      until: s.allowedUntil
        ? await portableStyleAnchor(p, s.allowedUntil)
        : null,
    });
  }
  for (const id of selected.assetIds) {
    const a = p.assets.find((a) => a.id === id);
    const bytes = w.assetBytes?.[id];
    if (
      !a ||
      !bytes ||
      a.review !== "confirmed" ||
      a.knowledge === "unreviewed" ||
      !generatedAssetCurrent(p, a) ||
      !generatedAssetReviewed(p, a)
    )
      throw new Error("只可分享已确认、范围明确且依据有效的素材。");
    if (
      (await sha256(bytes)) !== a.sha256 ||
      bytes.length !== a.byteLength ||
      imageMime(bytes) !== a.mime
    )
      throw new Error("分享素材的字节或指纹不一致。");
    const pid = newId(),
      declaration = selected.declarations?.[id];
    out.manifest.materials.push({
      id: pid,
      name: a.name,
      mime: a.mime,
      sha256: a.sha256,
      byteLength: a.byteLength,
      width: a.width,
      height: a.height,
      role: a.role,
      source: declaration?.source ?? a.source,
      license: declaration?.license ?? a.license,
      attribution: declaration?.attribution || "",
      usage: declaration?.usage || "",
      scope:
        a.knowledge === "position" && a.revealedAt
          ? await portableStyleAnchor(p, a.revealedAt)
          : null,
      until: null,
      subject:
        a.reference && a.revealedAt
          ? entityNameAt(p, a.reference.entityId, a.revealedAt)
          : null,
    });
    out.bytes[pid] = new Uint8Array(bytes);
  }
  if (
    out.manifest.settings.length ||
    out.manifest.materials.some((m) => m.scope || m.subject)
  ) {
    out.manifest.novel = {
      title: p.title,
      author: p.author,
      language: p.language,
      sha256: p.source.sha256,
    };
    // An unstated visual range is bounded to the end of the book, rather than declared generic.
    const last = p.chapters.at(-1)!;
    out.manifest.visualScope =
      selected.visualScope === "generic"
        ? null
        : await portableStyleAnchor(
            p,
            selected.visualScope || { chapterId: last.id, edge: "after" },
          );
  }
  out.manifest = styleBundleSchema.parse(out.manifest);
  await validateStyleBundle(out);
  return out;
}
export async function validateStyleBundle(bundle: StyleBundle) {
  const m = styleBundleSchema.parse(bundle.manifest);
  const ids = [...m.materials.map((a) => a.id), ...m.settings.map((s) => s.id)];
  if (new Set(ids).size !== ids.length)
    throw new Error("风格包包含重复的素材或设定身份。");
  if (
    !m.novel &&
    (m.visualScope ||
      m.settings.length ||
      m.materials.some((a) => a.scope || a.until || a.subject))
  )
    throw new Error("小说专属内容缺少适用书籍。");
  const setting = new Map(m.settings.map((s) => [s.id, s]));
  for (const s of m.settings)
    if (
      s.type === "state" &&
      (s.factIds.some((id) => setting.get(id)?.type !== "fact") ||
        s.artIds.some((id) => setting.get(id)?.type !== "art"))
    )
      throw new Error("人物阶段的来源设定缺失。");
  if (m.materials.reduce((n, a) => n + a.byteLength, 0) > LIMIT)
    throw new Error("风格包素材超过 80 MB。");
  for (const anchor of allStyleAnchors(m)) {
    if (
      anchor.span.end < anchor.span.start ||
      (anchor.quote &&
        (anchor.quote.end - anchor.quote.start !== anchor.quote.text.length ||
          (await sha256(encoder.encode(anchor.quote.text))) !==
            anchor.quote.hash))
    )
      throw new Error("风格包的原文引用或位置指纹无效。");
  }
  for (const a of m.materials) {
    const b = bundle.bytes[a.id];
    if (
      !b ||
      b.length !== a.byteLength ||
      (await sha256(b)) !== a.sha256 ||
      imageMime(b) !== a.mime
    )
      throw new Error("风格包素材缺失或指纹不一致。");
  }
  return m;
}
export async function serializeStyleBundle(bundle: StyleBundle) {
  const m = await validateStyleBundle(bundle),
    zip = new JSZip();
  // Keep configuration-only packs compatible with the existing format.
  const data =
    !m.novel && !m.materials.length && !m.settings.length ? m.style : m;
  const json = JSON.stringify(data, null, 2);
  if (encoder.encode(json).length > 5 * 1024 * 1024)
    throw new Error("风格包清单超过 5 MB。");
  zip.file("style.json", json);
  for (const a of m.materials)
    zip.file(`materials/${a.id}`, bundle.bytes[a.id]);
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}
export async function openStyleBundle(bytes: Uint8Array): Promise<StyleBundle> {
  if (bytes.length > LIMIT) throw new Error("风格包超过 80 MB。");
  try {
    const zip = await JSZip.loadAsync(bytes),
      file = zip.file("style.json");
    if (!file) throw new Error("风格包缺少清单。");
    const text = new TextDecoder("utf-8", { fatal: true }).decode(
      await readZipEntry(file, 5 * 1024 * 1024),
    );
    if (encoder.encode(text).length > 5 * 1024 * 1024)
      throw new Error("风格包清单过大。");
    const raw: unknown = JSON.parse(text),
      legacy = stylePackSchema.safeParse(raw);
    if (
      Object.values(zip.files).some(
        (f) => f.unsafeOriginalName && f.unsafeOriginalName !== f.name,
      )
    )
      throw new Error("风格包文件路径无效。");
    if (legacy.success) {
      if (
        Object.values(zip.files).some((f) => !f.dir && f.name !== "style.json")
      )
        throw new Error("风格包包含未列入清单的文件。");
      return emptyStyleBundle(legacy.data);
    }
    const parsed = styleBundleSchema.safeParse(raw);
    if (!parsed.success) throw new Error("风格包版本或设置暂不支持。");
    const m = parsed.data;
    if (m.materials.reduce((n, a) => n + a.byteLength, 0) > LIMIT)
      throw new Error("风格包素材超过 80 MB。");
    const allowed = new Set([
      "style.json",
      ...m.materials.map((a) => `materials/${a.id}`),
    ]);
    if (Object.values(zip.files).some((f) => !f.dir && !allowed.has(f.name)))
      throw new Error("风格包包含未列入清单的文件。");
    const out: StyleBundle = { manifest: m, bytes: {} };
    for (const a of m.materials) {
      const f = zip.file(`materials/${a.id}`);
      if (!f) throw new Error("风格包素材缺失。");
      out.bytes[a.id] = await readZipEntry(f, a.byteLength);
    }
    await validateStyleBundle(out);
    return out;
  } catch (e) {
    if (e instanceof Error && e.message.startsWith("风格包")) throw e;
    throw new Error("无法读取风格包，请检查文件。");
  }
}
export interface StyleMatch {
  anchor: StyleAnchor;
  positions: ContentPosition[];
  candidates: { at: ContentPosition; quote: StyleAnchor["quote"] }[];
}
export async function matchStyleAnchors(
  p: Project,
  anchors: StyleAnchor[],
): Promise<StyleMatch[]> {
  const blocks = p.chapters.flatMap((c) => c.blocks.map((b) => ({ c, b })));
  const coordinate = (hash: string, span: StyleAnchor["span"]) =>
    JSON.stringify([hash, span.path, span.start, span.end]);
  const bySource = new Map<string, typeof blocks>();
  for (const row of blocks) {
    const key = coordinate(
      row.b.source.fileHash || p.source.sha256,
      row.b.source,
    );
    const values = bySource.get(key) || [];
    values.push(row);
    bySource.set(key, values);
  }
  const hashed = new Map<string, Promise<string>>();
  const digest = (text: string) => {
    let h = hashed.get(text);
    if (!h) {
      h = sha256(encoder.encode(text));
      hashed.set(text, h);
    }
    return h;
  };
  const matched = new Map<string, StyleMatch["candidates"]>();
  const out: StyleMatch[] = [];
  for (const anchor of anchors) {
    const key = JSON.stringify(anchor);
    let candidates = matched.get(key);
    const q = anchor.quote;
    if (
      q &&
      (q.end - q.start !== q.text.length || (await digest(q.text)) !== q.hash)
    ) {
      out.push({ anchor, positions: [], candidates: [] });
      continue;
    }
    if (!candidates) {
      const exact = async (rows: typeof blocks) => {
        const result: StyleMatch["candidates"] = [];
        for (const { c, b } of rows) {
          if (q && b.text.slice(q.start, q.end) !== q.text) continue;
          if ((await digest(b.text)) === anchor.blockHash)
            result.push({
              at: { chapterId: c.id, blockId: b.id, edge: anchor.edge },
              quote: q,
            });
        }
        return result;
      };
      candidates = await exact(
        bySource.get(coordinate(anchor.fileHash, anchor.span)) || [],
      );
      if (!candidates.length) candidates = await exact(blocks);
      // A unique cited excerpt can survive paragraph splits and minor changes elsewhere.
      if (!candidates.length && q)
        for (const { c, b } of blocks) {
          let start = b.text.indexOf(q.text);
          while (start >= 0) {
            candidates.push({
              at: { chapterId: c.id, blockId: b.id, edge: anchor.edge },
              quote: { ...q, start, end: start + q.text.length },
            });
            start = b.text.indexOf(q.text, start + 1);
          }
        }
      matched.set(key, candidates);
    }
    out.push({ anchor, candidates, positions: candidates.map((c) => c.at) });
  }
  return out;
}
export function allStyleAnchors(m: StyleBundleManifest) {
  return [
    m.visualScope,
    ...m.materials.flatMap((a) => [a.scope, a.until]),
    ...m.settings.flatMap((s) => [
      s.at,
      s.until,
      ...(s.type === "fact" ? s.evidence : []),
    ]),
  ].filter((a): a is StyleAnchor => !!a);
}
