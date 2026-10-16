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
import JSZip from "jszip";

import { diagramFixture } from "./fixtures/diagrams";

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
    expect(svg).toContain("同行的伙伴");
    expect(svg).not.toContain("兄妹");
    expect(svg).not.toContain(d.nodes[0].id);
    expect(
      diagramCurrent(w.project, d, {
        ...at,
        blockId: w.project.chapters[0].blocks[0].id,
        edge: "before",
      }),
    ).toBe(false);
    expect(() =>
      addDiagramNode(
        w.project,
        d.id,
        w.project.knowledge.facts.at(-1)!.id,
        "阿澜",
      ),
    ).toThrow("当前范围");
    const p = changeDiagram(w.project, d.id, (d) => {
      d.name = '<script>alert("x")</script>';
    });
    expect(diagramSvg(p, p.diagrams[0])).toContain("&lt;script&gt;");
    expect(diagramSvg(p, p.diagrams[0])).not.toContain("<script>");
  });
  it("marks geographical coordinates unknown and distinguishes artistic connections", async () => {
    const { w, d } = await graph("map");
    expect(diagramSvg(w.project, d)).toContain("地理坐标未知");
    const p = addDiagramEdge(w.project, d.id, {
      source: d.nodes[1].id,
      target: d.nodes[0].id,
      label: "构图路线",
      direction: "both",
      factId: null,
    });
    expect(diagramSvg(p, p.diagrams[0])).toContain('stroke-dasharray="7 5"');
    expect(() =>
      addDiagramEdge(p, d.id, {
        source: d.nodes[0].id,
        target: d.nodes[1].id,
        label: "兄妹",
        direction: "none",
        factId: p.knowledge.facts[0].id,
      }),
    ).toThrow("明确关系");
    expect(() =>
      addDiagramNode(p, d.id, d.nodes[0].basis.factId, "皇城"),
    ).toThrow("名称需要");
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
    expect(() => diagramSvg(w.project, d)).toThrow("依据已变化");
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
    const zip = await JSZip.loadAsync(out);
    const html = (
      await Promise.all(
        Object.values(zip.files)
          .filter((f) => /\.xhtml$/.test(f.name))
          .map((f) => f.async("string")),
      )
    ).join("\n");
    expect(html).toContain("同行的伙伴");
    expect(html).not.toContain("兄妹");
    expect(Object.keys(zip.files).some((f) => /\.png$/.test(f))).toBe(true);
  });
  it("migrates v7 without fictional diagrams and rejects invalid graph positions", async () => {
    const { w, d } = await graph();
    const old = { ...w.project, schemaVersion: 7, diagrams: undefined };
    expect(validateProject(old).diagrams).toEqual([]);
    expect(() =>
      changeDiagram(w.project, d.id, (d) => {
        d.nodes[0].x = Infinity;
      }),
    ).toThrow();
  });
});

it("rejects duplicate graph identities and dangling historical endpoints on project open", async () => {
  const { w, d } = await graph();
  const p = structuredClone(w.project);
  p.diagrams[0].nodes.push({ ...d.nodes[0] });
  expect(() => validateProject(p)).toThrow("图");
  const historical = structuredClone(w.project);
  historical.diagrams[0].history
    .at(-1)!
    .edges.push({ ...d.edges[0], id: newId(), source: newId() });
  expect(() => validateProject(historical)).toThrow("图");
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
