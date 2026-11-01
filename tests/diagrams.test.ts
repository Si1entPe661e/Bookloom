import { projectSchema } from "../src/core/model";
import { describe, expect, it } from "vitest";
import { reviewFact } from "../src/core/analysis";
import {
  addDiagramNode,
  addDiagramEdge,
  createDiagram,
  autoLayoutDiagram,
  changeDiagram,
  diagramSvg,
  diagramGeometry,
  saveDiagramImage,
} from "../src/core/diagrams";
import { diagramCurrent } from "../src/core/diagram-current";
import { assetAllowedAt, illustrationReady } from "../src/core/media";
import { openWorkspace, serializeWorkspace } from "../src/core/project";
import { validateProject, newId } from "../src/core/model";
import { generateEpub } from "../src/core/export";
import { png } from "./fixtures/image";
import { resolvePosition } from "../src/core/media";
import type { ContentPosition } from "../src/core/media-schema";
import type { Diagram } from "../src/core/diagram-schema";
import type { Project } from "../src/core/model";
import { laterClauses, leaks, split } from "./support/book";
import { figureNeighbours, readEpub } from "./support/epub";
import { refused } from "./support/rules";

import { diagramFixture } from "./fixtures/diagrams";

// Source text and fact values that only become known after the boundary.
function laterKnowledge(p: Project, boundary: ContentPosition) {
  const limit = resolvePosition(p, boundary)!.ordinal;
  const seen = split(p, boundary).earlier.join("\n");
  return [
    ...laterClauses(p, boundary),
    ...p.knowledge.facts
      .filter((f) => resolvePosition(p, f.revealedAt)!.ordinal > limit)
      .map((f) => f.value)
      .filter((value) => !seen.includes(value)),
  ];
}
const parseSvg = (svg: string) =>
  new DOMParser().parseFromString(svg, "image/svg+xml");
const texts = (doc: Document) =>
  [...doc.querySelectorAll("text")].map((t) => t.textContent || "");
// Text the drawing adds besides the diagram's own title, names and labels.
const notes = (p: Project, d: Diagram) => {
  const own = new Set([
    d.name,
    ...d.nodes.map((n) => n.name),
    ...d.edges.map((e) => e.label),
  ]);
  return texts(parseSvg(diagramSvg(p, d))).filter((t) => !own.has(t));
};
async function graph(kind: "map" | "relationship" = "relationship") {
  const { w, at } = await diagramFixture();
  const made = createDiagram(w.project, kind, at);
  let p = made.project;
  const names = kind === "map" ? ["旧码头", "石城"] : ["林舟", "阿澜"];
  for (const name of names)
    p = addDiagramNode(
      p,
      made.diagram.id,
      p.knowledge.facts.find((f) => f.subject === name)!.id,
      name,
    );
  const d = p.diagrams[0];
  p = addDiagramEdge(p, d.id, {
    source: d.nodes[0].id,
    target: d.nodes[1].id,
    label: kind === "map" ? "东侧" : "同行的伙伴",
    direction: "forward",
    factId: p.knowledge.facts.find((f) => f.subject === names[0])!.id,
  });
  p = autoLayoutDiagram(p, d.id);
  w.project = p;
  return { w, at, d: p.diagrams[0] };
}
describe("grounded editable book diagrams", () => {
  it("draws confirmed names and relations without revealing later kinship, IDs or quoted markup", async () => {
    const { w, d, at } = await graph();
    const svg = diagramSvg(w.project, d);
    const drawn = texts(parseSvg(svg));
    for (const label of [...d.nodes.map((n) => n.name), d.edges[0].label])
      expect(drawn).toContain(label);
    expect(leaks(svg, laterKnowledge(w.project, at))).toEqual([]);
    expect(
      leaks(
        svg,
        [...d.nodes, ...d.edges].map((x) => x.id),
      ),
    ).toEqual([]);
    expect(
      diagramCurrent(w.project, d, {
        ...at,
        blockId: w.project.chapters[0].blocks[0].id,
        edge: "before",
      }),
    ).toBe(false);
    const fresh = createDiagram(w.project, "relationship", at);
    await refused(() =>
      addDiagramNode(
        fresh.project,
        fresh.diagram.id,
        w.project.knowledge.facts.at(-1)!.id,
        "阿澜",
      ),
    );
    expect(fresh.project.diagrams.at(-1)!.nodes).toEqual([]);
    const name = '<script>alert("x")</script>';
    const p = changeDiagram(w.project, d.id, (d) => {
      d.name = name;
    });
    const doc = parseSvg(diagramSvg(p, p.diagrams[0]));
    expect(doc.querySelector("parsererror")).toBeNull();
    expect(doc.getElementsByTagName("script")).toHaveLength(0);
    expect(texts(doc)).toContain(name);
  });
  it("marks geographical coordinates unknown and distinguishes artistic connections", async () => {
    const { w, d } = await graph("map");
    const relationship = await graph();
    // The map carries its own note that positions are not geography.
    expect(notes(w.project, d).length).toBeGreaterThan(0);
    expect(notes(w.project, d)).not.toEqual(
      notes(relationship.w.project, relationship.d),
    );
    const p = addDiagramEdge(w.project, d.id, {
      source: d.nodes[1].id,
      target: d.nodes[0].id,
      label: "构图路线",
      direction: "both",
      factId: null,
    });
    const [sourced, artistic] = [
      ...parseSvg(diagramSvg(p, p.diagrams[0])).querySelectorAll(
        "svg > g path",
      ),
    ];
    expect(sourced.hasAttribute("stroke-dasharray")).toBe(false);
    expect(artistic.hasAttribute("stroke-dasharray")).toBe(true);
    await refused(() =>
      addDiagramEdge(p, d.id, {
        source: d.nodes[0].id,
        target: d.nodes[1].id,
        label: "兄妹",
        direction: "none",
        factId: p.knowledge.facts[0].id,
      }),
    );
    await refused(() =>
      addDiagramNode(p, d.id, d.nodes[0].basis.factId, "皇城"),
    );
    expect(p.diagrams[0].nodes).toHaveLength(2);
    expect(p.diagrams[0].edges).toHaveLength(2);
  });
  it("invalidates only source-dependent drawings, keeps old bytes, and requires a new render after layout edits", async () => {
    const { w, d, at } = await graph();
    let saved = await saveDiagramImage(
      w,
      d.id,
      { bytes: png, width: 1, height: 1 },
      true,
    );
    const a = saved.project.assets[0];
    expect(saved.project.illustrations[0].caption).toBe("");
    expect(assetAllowedAt(saved.project, a, at)).toBe(true);
    expect(
      assetAllowedAt(saved.project, { ...a, knowledge: "no-spoilers" }, at),
    ).toBe(false);
    expect(
      assetAllowedAt(saved.project, a, {
        ...at,
        edge: "before",
        blockId: saved.project.chapters[0].blocks[0].id,
      }),
    ).toBe(false);
    saved.project.illustrations[0].caption = "同行路线";
    const later = saved.project.knowledge.facts.at(-1)!;
    saved.project = reviewFact(
      saved.project,
      later.id,
      "confirmed",
      "更晚的信息校正",
    );
    expect(assetAllowedAt(saved.project, a, at)).toBe(true);
    saved.project = changeDiagram(saved.project, d.id, (d) => {
      d.nodes[0].x += 40;
    });
    expect(assetAllowedAt(saved.project, a, at)).toBe(false);
    expect(saved.assetBytes![a.id]).toEqual(png);
    const second = await saveDiagramImage(
      saved,
      d.id,
      { bytes: png, width: 1, height: 1 },
      true,
    );
    expect(assetAllowedAt(second.project, second.project.assets[1], at)).toBe(
      true,
    );
    expect(second.project.illustrations).toHaveLength(1);
    expect(second.project.illustrations[0].caption).toBe("同行路线");
    expect(second.project.illustrations[0].assetId).toBe(
      second.project.assets[1].id,
    );
    second.project = reviewFact(
      second.project,
      d.nodes[0].basis.factId,
      "confirmed",
      "关系已校正",
    );
    expect(diagramCurrent(second.project, second.project.diagrams[0])).toBe(
      false,
    );
    expect(assetAllowedAt(second.project, second.project.assets[1], at)).toBe(
      false,
    );
  });
  it("tracks complete source input rather than only unchanged quotations", async () => {
    const { w, d } = await graph();
    w.project.chapters[0].blocks[1].text += "新添一个路标。";
    expect(diagramCurrent(w.project, d)).toBe(false);
    await refused(() => diagramSvg(w.project, d));
    await refused(
      saveDiagramImage(w, d.id, { bytes: png, width: 1, height: 1 }, true),
    );
    expect(w.project.assets).toEqual([]);
  });
  it("lays out disconnected nodes and cycles with readable long labels, bounded history and stable identities", async () => {
    const { w, d } = await graph();
    let p = addDiagramEdge(w.project, d.id, {
      source: d.nodes[1].id,
      target: d.nodes[0].id,
      label: "反向关系".repeat(15),
      direction: "none",
      factId: null,
    });
    p = changeDiagram(p, d.id, (d) => {
      d.nodes.push({
        ...d.nodes[0],
        id: newId(),
        name: d.nodes[0].name,
        x: 0,
        y: 0,
      });
    });
    p = autoLayoutDiagram(p, d.id);
    const g = diagramGeometry(p.diagrams[0]);
    expect(g.nodes).toHaveLength(3);
    expect(g.edges[1].lines.length).toBeGreaterThan(2);
    expect(Math.abs(g.edges[1].y - g.edges[0].y)).toBeGreaterThan(
      (g.edges[1].height + g.edges[0].height) / 2 + 10,
    );
    for (const n of g.nodes) expect(Number.isFinite(n.x + n.y)).toBe(true);
    for (let i = 0; i < 25; i++)
      p = changeDiagram(p, d.id, (d) => {
        d.nodes[0].x += 1;
      });
    expect(p.diagrams[0].history).toHaveLength(20);
    expect(p.diagrams[0].nodes[0].id).toBe(d.nodes[0].id);
  });
  it("restores editable data, source dependencies and PNGs; EPUB exports only reviewed in-range graphs", async () => {
    const { w, d, at } = await graph();
    const saved = await saveDiagramImage(
      w,
      d.id,
      { bytes: png, width: 1, height: 1 },
      true,
    );
    saved.project.illustrations[0].review = "confirmed";
    saved.project.illustrations[0].caption = "同行的伙伴";
    const reopened = await openWorkspace(await serializeWorkspace(saved));
    expect(reopened.project.schemaVersion).toBe(
      projectSchema.shape.schemaVersion.value,
    );
    expect(reopened.project.diagrams).toEqual(saved.project.diagrams);
    expect(
      illustrationReady(reopened.project, reopened.project.illustrations[0]),
    ).toBe(true);
    const out = await generateEpub(reopened.project, {
      chapterIds: [reopened.project.chapters[0].id],
      assetBytes: reopened.assetBytes,
    });
    const epub = await readEpub(out);
    const figure = reopened.project.illustrations[0];
    const chapter = reopened.project.chapters[0];
    expect(figureNeighbours(epub, figure.id)?.before).toBe(
      chapter.blocks.at(-1)!.id,
    );
    const shipped = epub.figures.find((f) => f.id === figure.id)!;
    expect(await epub.bytes(shipped.image)).toEqual(png);
    expect(epub.text).toContain(figure.caption);
    expect(leaks(epub.text, laterKnowledge(reopened.project, at))).toEqual([]);
  });
  it("migrates v7 without fictional diagrams and rejects invalid graph positions", async () => {
    const { w, d } = await graph();
    const old = { ...w.project, schemaVersion: 7, diagrams: undefined };
    expect(validateProject(old).diagrams).toEqual([]);
    await refused(() =>
      changeDiagram(w.project, d.id, (d) => {
        d.nodes[0].x = Infinity;
      }),
    );
  });
});

it("rejects duplicate graph identities and dangling historical endpoints on project open", async () => {
  const { w, d } = await graph();
  const p = structuredClone(w.project);
  p.diagrams[0].nodes.push({ ...d.nodes[0] });
  await refused(() => validateProject(p));
  const historical = structuredClone(w.project);
  historical.diagrams[0].history
    .at(-1)!
    .edges.push({ ...d.edges[0], id: newId(), source: newId() });
  await refused(() => validateProject(historical));
  expect(validateProject(structuredClone(w.project)).diagrams).toEqual(
    w.project.diagrams,
  );
});

it("requires fresh artwork when the book diagram palette changes", async () => {
  const { w, d, at } = await graph();
  const saved = await saveDiagramImage(
    w,
    d.id,
    { bytes: png, width: 1, height: 1 },
    true,
  );
  saved.project.templateId = "night";
  expect(assetAllowedAt(saved.project, saved.project.assets[0], at)).toBe(
    false,
  );
});
