import { Graph, layout } from "@dagrejs/dagre";
import { getBezierPath, Position } from "@xyflow/react";
import { factsAt } from "./analysis";
import { revise } from "./edit";
import { diagramCurrent, diagramTheme } from "./diagram-current";
import {
  diagramSchema,
  type Diagram,
  type DiagramEdge,
} from "./diagram-schema";
import { addImageAsset, attachIllustration, resolvePosition } from "./media";
import type { ContentPosition } from "./media-schema";
import { newId, type Project, type Workspace } from "./model";
import { designFor, fontFor } from "./templates";

export const diagramKinds = { map: "地图", relationship: "人物关系图" };
export function diagramFacts(
  p: Project,
  at: ContentPosition,
  kind: Diagram["kind"],
) {
  return factsAt(p, at).filter(
    (f) =>
      f.certainty === "explicit" &&
      f.entityKind === (kind === "map" ? "place" : "character"),
  );
}
export function createDiagram(
  p: Project,
  kind: Diagram["kind"],
  at: ContentPosition,
) {
  if (!resolvePosition(p, at)) throw new Error("请选择有效的截止位置。");
  if (p.diagrams.length >= 200) throw new Error("本书已保存 200 张图。");
  const d = diagramSchema.parse({
    id: newId(),
    name: diagramKinds[kind],
    kind,
    boundary: at,
    version: 1,
    nodes: [],
    edges: [],
  });
  return {
    project: revise(p, `新建${diagramKinds[kind]}`, (p) => {
      p.diagrams.push(d);
    }),
    diagram: d,
  };
}
export function changeDiagram(
  p: Project,
  id: string,
  change: (d: Diagram) => void,
) {
  return revise(p, "调整地图与关系图", (p) => {
    const d = p.diagrams.find((d) => d.id === id);
    if (!d) throw new Error("这张图已不存在。");
    const { history, ...before } = structuredClone(d);
    change(d);
    d.history = [...history.slice(-19), before];
    d.version++;
    Object.assign(d, diagramSchema.parse(d));
    // Reject corrupted graphs atomically, while permitting stale source nodes to be removed or rebound.
    const ids = new Set(d.nodes.map((n) => n.id));
    if (
      ids.size !== d.nodes.length ||
      new Set(d.edges.map((e) => e.id)).size !== d.edges.length ||
      d.edges.some(
        (e) =>
          e.source === e.target || !ids.has(e.source) || !ids.has(e.target),
      )
    )
      throw new Error("连线或节点无效。");
    for (const a of p.assets)
      if (a.diagram?.id === id) a.review = "needs-review";
  });
}
export function addDiagramNode(
  p: Project,
  id: string,
  factId: string,
  name: string,
) {
  const d = p.diagrams.find((d) => d.id === id);
  name = name.trim();
  const f =
    d && diagramFacts(p, d.boundary, d.kind).find((f) => f.id === factId);
  if (
    !d ||
    !f ||
    !name ||
    name.length > 100 ||
    !f.evidence.some((e) => e.quote.includes(name))
  )
    throw new Error("名称需要出现在当前范围内已确认的原文引用中。");
  if (d.nodes.some((n) => n.name === name))
    throw new Error("图中已有这个名称。");
  const entity =
    name === f.subject
      ? p.knowledge.entities.find((e) => e.id === f.entityId)
      : undefined;
  return changeDiagram(p, id, (d) => {
    d.nodes.push({
      id: newId(),
      name,
      basis: { factId: f.id, version: f.version },
      entityId: entity?.id ?? null,
      entityVersion: entity?.version ?? null,
      x: 30 + (d.nodes.length % 3) * 220,
      y: 30 + Math.floor(d.nodes.length / 3) * 180,
    });
  });
}
export function addDiagramEdge(
  p: Project,
  id: string,
  input: Pick<DiagramEdge, "source" | "target" | "label" | "direction"> & {
    factId: string | null;
  },
) {
  const d = p.diagrams.find((d) => d.id === id);
  if (!d || !diagramCurrent(p, d))
    throw new Error("请先重新核对图中名称的原文依据。");
  const source = d.nodes.find((n) => n.id === input.source),
    target = d.nodes.find((n) => n.id === input.target);
  if (!source || !target || source.id === target.id)
    throw new Error("请选择两个不同的节点。");
  const label = input.label.trim();
  if (!label || label.length > 160)
    throw new Error("连线名称需要 1–160 个字符。");
  const f = input.factId
    ? diagramFacts(p, d.boundary, d.kind).find((f) => f.id === input.factId)
    : undefined;
  if (
    input.factId &&
    (!f ||
      f.kind !== (d.kind === "map" ? "location" : "relationship") ||
      !f.evidence.some(
        (e) => e.quote.includes(source.name) && e.quote.includes(target.name),
      ))
  )
    throw new Error("连线依据需要逐字引用两个名称的明确关系。");
  return changeDiagram(p, id, (d) => {
    d.edges.push({
      id: newId(),
      source: source.id,
      target: target.id,
      label,
      direction: input.direction,
      basis: f ? { factId: f.id, version: f.version } : null,
      allowedFrom: f?.revealedAt ?? d.boundary,
    });
  });
}
export const wrapDiagramText = (text: string, limit: number) => {
  const lines: string[] = [];
  let line = "",
    width = 0;
  for (const c of text) {
    const w = /[^\x00-\x7f]/.test(c) ? 1 : 0.6;
    if (c === "\n" || (line && width + w > limit)) {
      lines.push(line);
      line = "";
      width = 0;
    }
    if (c !== "\n") {
      line += c;
      width += w;
    }
  }
  if (line || !lines.length) lines.push(line);
  return lines;
};
export const nodeMetrics = (name: string) => ({
  width: 180,
  height: wrapDiagramText(name, 9).length * 25 + 28,
});
export function autoLayoutDiagram(p: Project, id: string) {
  return changeDiagram(p, id, (d) => {
    const g = new Graph({ multigraph: true })
      .setGraph({
        rankdir: "LR",
        nodesep: 80,
        ranksep: 250,
        marginx: 35,
        marginy: 35,
      })
      .setDefaultEdgeLabel(() => ({}));
    d.nodes.forEach((n) => g.setNode(n.id, nodeMetrics(n.name)));
    d.edges.forEach((e) =>
      g.setEdge(
        e.source,
        e.target,
        { width: 210, height: wrapDiagramText(e.label, 14).length * 22 + 16 },
        e.id,
      ),
    );
    layout(g);
    d.nodes.forEach((n) => {
      const v = g.node(n.id);
      n.x = v.x - v.width / 2;
      n.y = v.y - v.height / 2;
    });
  });
}
export function diagramGeometry(d: Diagram) {
  const nodes = d.nodes.map((n) => ({ ...n, ...nodeMetrics(n.name) }));
  const edges = d.edges.flatMap((e) => {
    const source = nodes.find((n) => n.id === e.source),
      target = nodes.find((n) => n.id === e.target);
    if (!source || !target) return [];
    const right = target.x >= source.x;
    const pair = d.edges.filter(
      (a) =>
        (a.source === e.source && a.target === e.target) ||
        (a.source === e.target && a.target === e.source),
    );
    const lane = pair.findIndex((a) => a.id === e.id);
    const sx = source.x + (right ? source.width : 0),
      sy = source.y + source.height / 2;
    const tx = target.x + (right ? 0 : target.width),
      ty = target.y + target.height / 2;
    let [path, x, y] = getBezierPath({
      sourceX: source.x + (right ? source.width : 0),
      sourceY: source.y + source.height / 2,
      targetX: target.x + (right ? 0 : target.width),
      targetY: target.y + target.height / 2,
      sourcePosition: right ? Position.Right : Position.Left,
      targetPosition: right ? Position.Left : Position.Right,
      curvature: 0.4,
    });
    if (pair.length > 1) {
      const gap =
        Math.max(
          ...pair.map((e) => wrapDiagramText(e.label, 14).length * 22 + 16),
        ) + 32;
      const lift = ((lane - (pair.length - 1) / 2) * gap) / 0.75;
      const dx = Math.max(80, Math.abs(tx - sx) / 2) * (right ? 1 : -1);
      path = `M ${sx} ${sy} C ${sx + dx} ${sy + lift}, ${tx - dx} ${ty + lift}, ${tx} ${ty}`;
      x = (sx + tx) / 2;
      y = (sy + ty) / 2 + lift * 0.75;
    }
    return [
      {
        ...e,
        path,
        x,
        y,
        lines: wrapDiagramText(e.label, 14),
        width: 210,
        height: wrapDiagramText(e.label, 14).length * 22 + 16,
      },
    ];
  });
  const minX =
    Math.min(
      0,
      ...nodes.map((n) => n.x),
      ...edges.map((e) => e.x - e.width / 2),
    ) - 100;
  const minY =
    Math.min(
      0,
      ...nodes.map((n) => n.y),
      ...edges.map((e) => e.y - e.height / 2),
    ) - 120;
  const maxX =
    Math.max(
      500,
      ...nodes.map((n) => n.x + n.width),
      ...edges.map((e) => e.x + e.width / 2),
    ) + 100;
  const maxY =
    Math.max(
      180,
      ...nodes.map((n) => n.y + n.height),
      ...edges.map((e) => e.y + e.height / 2),
    ) + 100;
  return {
    nodes,
    edges,
    minX,
    minY,
    width: maxX - minX,
    height: maxY - minY + 100,
  };
}
const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&apos;",
      })[c]!,
  );
export function diagramSvg(p: Project, d: Diagram) {
  if (!d.nodes.length || !diagramCurrent(p, d))
    throw new Error("图中引用的正文已修改，请重新核对后出图。");
  const g = diagramGeometry(d),
    style = designFor(p);
  const text = (lines: string[], x: number, y: number, size: number) =>
    `<text x="${x}" y="${y}" text-anchor="middle" font-size="${size}" fill="${style.ink}">${lines.map((l, i) => `<tspan x="${x}" dy="${i ? size + 3 : 0}">${esc(l)}</tspan>`).join("")}</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${g.width}" height="${g.height}" viewBox="${g.minX} ${g.minY} ${g.width} ${g.height}"><rect x="${g.minX}" y="${g.minY}" width="${g.width}" height="${g.height}" fill="${style.paper}"/><defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="${style.accent}"/></marker></defs><g font-family="${esc(fontFor(style.fontFamily))}">${text(wrapDiagramText(d.name, 28), g.minX + g.width / 2, g.minY + 38, 22)}${g.edges.map((e) => `<path d="${e.path}" fill="none" stroke="${style.accent}" stroke-width="2"${!e.basis ? ' stroke-dasharray="7 5"' : ""}${e.direction !== "none" ? ' marker-end="url(#arrow)"' : ""}${e.direction === "both" ? ' marker-start="url(#arrow)"' : ""}/><rect x="${e.x - e.width / 2}" y="${e.y - e.height / 2}" width="${e.width}" height="${e.height}" fill="${style.paper}"/>${text(e.lines, e.x, e.y - (e.lines.length - 1) * 11 + 6, 19)}`).join("")}${g.nodes.map((n) => `<rect x="${n.x}" y="${n.y}" width="${n.width}" height="${n.height}" rx="3" fill="${style.paper}" stroke="${style.accent}" stroke-width="1.5"/>${text(wrapDiagramText(n.name, 9), n.x + n.width / 2, n.y + 31, 21)}`).join("")}${text([d.kind === "map" ? "示意图，方位仅供参考；虚线为原文未写明的关系" : "虚线为原文未写明的关系"], g.minX + g.width / 2, g.minY + g.height - 26, 15)}</g></svg>`;
}
export async function diagramPng(p: Project, d: Diagram) {
  const svg = diagramSvg(p, d),
    g = diagramGeometry(d);
  // Bound both raster dimensions and memory; retain readable source SVG for larger diagrams.
  const scale = Math.min(
    2,
    6000 / g.width,
    6000 / g.height,
    Math.sqrt(24_000_000 / (g.width * g.height)),
  );
  if (scale < 0.6) throw new Error("图的范围过大，请拆成多张图后出图。");
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(g.width * scale);
    canvas.height = Math.ceil(g.height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("无法创建图片画布。");
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error("图片保存失败。"))),
        "image/png",
      ),
    );
    return {
      bytes: new Uint8Array(await blob.arrayBuffer()),
      width: canvas.width,
      height: canvas.height,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}
export async function saveDiagramImage(
  w: Workspace,
  id: string,
  png: { bytes: Uint8Array; width: number; height: number },
  reviewed: boolean,
) {
  const d = w.project.diagrams.find((d) => d.id === id);
  if (!reviewed || !d || !diagramCurrent(w.project, d) || !d.nodes.length)
    throw new Error("请核对名称、连线、标签和范围后确认出图。");
  const next = await addImageAsset(w, d.name + ".png", png.bytes, png, d.kind);
  const a = next.project.assets.at(-1)!;
  a.diagram = {
    id: d.id,
    version: d.version,
    theme: diagramTheme(w.project),
    reviewedAt: new Date().toISOString(),
  };
  a.source = "Bookloom 原文示意图";
  a.review = "confirmed";
  a.knowledge = "position";
  a.revealedAt = { ...d.boundary };
  // A new rendering replaces this diagram at the same insertion point; old bytes remain archived.
  const end = resolvePosition(next.project, d.boundary)?.ordinal;
  const previous = next.project.illustrations.find(
    (item) =>
      next.project.assets.find((old) => old.id === item.assetId)?.diagram
        ?.id === d.id &&
      resolvePosition(next.project, item.position)?.ordinal === end,
  );
  next.project.illustrations = next.project.illustrations.filter(
    (item) =>
      next.project.assets.find((old) => old.id === item.assetId)?.diagram
        ?.id !== d.id ||
      resolvePosition(next.project, item.position)?.ordinal !== end,
  );
  next.project = attachIllustration(next.project, a.id, d.boundary);
  const placed = next.project.illustrations.at(-1)!;
  placed.caption = previous?.caption || "";
  placed.alt = d.name;
  placed.review = "confirmed";
  return next;
}
