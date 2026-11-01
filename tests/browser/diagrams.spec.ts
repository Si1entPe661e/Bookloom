import { expect, test, type Page } from "@playwright/test";
import type { Project } from "../../src/core/model";
import { diagramCurrent } from "../../src/core/diagram-current";
import { serializeWorkspace } from "../../src/core/project";
import { diagramFixture } from "../fixtures/diagrams";
import { laterKnowledge } from "../support/book";
import { previewFrames } from "./reader-helpers";
import { draft, savedDraft } from "./support/state";
import { openCreation, openEditor, openProjectFile } from "./support/creation";
import {
  addEdge,
  addNode,
  autoLayout,
  clearStaleBasis,
  dragNode,
  drawn,
  editParagraph,
  exportEpub,
  exportSvg,
  insertButton,
  insertDiagram,
  listedDiagrams,
  mapNotice,
  newDiagram,
  nudgeNode,
  openDiagrams,
  openPreview,
  readTo,
  saveProjectFile,
  workspaceText,
} from "./support/diagrams";

async function start(page: Page) {
  const { w, at } = await diagramFixture();
  await openProjectFile(page, await serializeWorkspace(w));
  await openCreation(page);
  await openEditor(page);
  await openDiagrams(page);
  const p = w.project;
  // Confirmed facts of the first chapter, which the diagram may use.
  const fact = (subject: string) =>
    p.knowledge.facts.find(
      (f) => f.subject === subject && f.revealedAt.chapterId === at.chapterId,
    )!;
  return { p, at, fact, later: laterKnowledge(p, at) };
}
const diagram = (p: Project) => p.diagrams.at(-1)!;
// Width and height from a PNG's header.
const pngSize = (bytes: Uint8Array) => {
  expect([...bytes.slice(1, 4)]).toEqual([0x50, 0x4e, 0x47]);
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  return { width: view.getUint32(16), height: view.getUint32(20) };
};

test("relationship canvas draws grounded labels, persists dragged positions and exports real PNG and SVG", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { p, at, fact, later } = await start(page);
  const lin = fact("林舟"),
    lan = fact("阿澜");
  await newDiagram(page, "relationship");
  await addNode(page, lin.id, "林舟");
  await addNode(page, lan.id, "阿澜");
  const [a, b] = diagram(
    await savedDraft(page, (d) => diagram(d)?.nodes.length === 2),
  ).nodes;
  await addEdge(page, {
    source: a.id,
    target: b.id,
    factId: lin.id,
    direction: "both",
  });
  // An edge without a basis carries only the user's label.
  await addEdge(page, { source: b.id, target: a.id, label: "归途的安排" });
  await autoLayout(page);
  const laid = diagram(
    await savedDraft(page, (d) => diagram(d)?.edges.length === 2),
  );
  expect(laid.edges.map((e) => [e.label, e.basis?.factId ?? null])).toEqual([
    [lin.value, lin.id],
    ["归途的安排", null],
  ]);
  await expect(drawn(page, lin.value)).toBeVisible();
  // Nothing revealed after the diagram's position reaches the panel.
  const panel = await workspaceText(page);
  expect(later.filter((t) => panel.includes(t))).toEqual([]);

  await dragNode(page, "林舟", 60, 35);
  const dragged = diagram(
    await savedDraft(page, (d) => {
      const n = diagram(d).nodes.find((n) => n.id === a.id)!;
      const was = laid.nodes.find((n) => n.id === a.id)!;
      return n.x > was.x && n.y > was.y;
    }),
  );
  const saved = await saveProjectFile(page);
  expect(diagram(saved.project).nodes).toEqual(dragged.nodes);

  const svg = await exportSvg(page);
  expect(svg).toContain(lin.value);
  expect(later.filter((t) => svg.includes(t))).toEqual([]);

  await insertDiagram(page);
  const inserted = await savedDraft(page, (d) =>
    d.assets.some((x) => x.role === "relationship"),
  );
  const asset = inserted.assets.find((x) => x.role === "relationship")!;
  const placed = inserted.illustrations.find((i) => i.assetId === asset.id)!;
  expect(placed.position).toEqual(at);
  const file = await saveProjectFile(page);
  const png = await file.zip.file(`assets/${asset.id}`)!.async("uint8array");
  expect(pngSize(png)).toEqual({ width: asset.width, height: asset.height });
  expect(asset.width).toBeGreaterThan(600);
  expect(asset.height).toBeGreaterThan(400);

  await page.reload();
  await openEditor(page);
  await openDiagrams(page);
  await expect(drawn(page, "林舟")).toBeVisible();
  await expect(drawn(page, "阿澜")).toBeVisible();
  // The diagram is in the chapter's page, as the reader shows it.
  await openPreview(page);
  await expect
    .poll(async () => {
      for (const frame of await previewFrames(page).all())
        if (
          await frame
            .contentFrame()
            .getByAltText(placed.alt)
            .count()
            .catch(() => 0)
        )
          return true;
      return false;
    })
    .toBe(true);

  const epub = await exportEpub(page, 0);
  expect(epub.figures.map((f) => f.id)).toEqual([placed.id]);
  expect(await epub.bytes(epub.figures[0].image)).toEqual(png);
  const text = await epub.allText();
  expect(later.filter((t) => text.includes(t))).toEqual([]);

  // Before the diagram's position it is neither listed nor drawn.
  await openDiagrams(page);
  await readTo(page, p.chapters[0].blocks[0].id);
  await expect(drawn(page, "林舟")).toHaveCount(0);
  expect(await listedDiagrams(page)).toEqual([]);
  expect(errors).toEqual([]);
});

test("map shows unknown positions and a stale diagram conceals labels until rebuilt", async ({
  page,
}) => {
  const { p, fact } = await start(page);
  await newDiagram(page, "map");
  await addNode(page, fact("旧码头").id, "旧码头");
  await addNode(page, fact("石城").id, "石城");
  await expect(mapNotice(page)).toBeVisible();
  // A narrow window keeps the workspace within its width.
  await page.setViewportSize({ width: 950, height: 850 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);

  // The places' source paragraph changes.
  const cited = p.chapters[0].blocks.findIndex(
    (b) => b.id === fact("旧码头").evidence[0].blockId,
  );
  await editParagraph(page, cited, "旧码头已经拆除。");
  const edited = await savedDraft(
    page,
    (d) => !!diagram(d) && !diagramCurrent(d, diagram(d)),
  );
  expect(diagram(edited).nodes).toHaveLength(2);
  await openDiagrams(page);
  await expect(drawn(page, "旧码头")).toHaveCount(0);
  await expect(drawn(page, "石城")).toHaveCount(0);
  await expect(insertButton(page)).toBeDisabled();

  await clearStaleBasis(page);
  const rebuilt = await savedDraft(page, (d) => !diagram(d).nodes.length);
  expect(diagramCurrent(rebuilt, diagram(rebuilt))).toBe(true);
});

test("keyboard node adjustments survive project save and reopen", async ({
  page,
}) => {
  const { fact } = await start(page);
  await newDiagram(page, "relationship");
  await addNode(page, fact("林舟").id, "林舟");
  const before = diagram(
    await savedDraft(page, (d) => diagram(d)?.nodes.length === 1),
  ).nodes[0];
  await nudgeNode(page, "林舟", 2);
  const moved = await savedDraft(
    page,
    (d) => diagram(d).nodes[0].x !== before.x,
  );
  // Each arrow press moves the node by 5.
  expect(diagram(moved).nodes[0]).toMatchObject({
    x: before.x + 10,
    y: before.y,
  });
  const saved = await saveProjectFile(page);
  expect(diagram(saved.project).nodes[0].x).toBe(before.x + 10);
  await page.reload();
  expect(diagram((await draft(page))!).nodes[0].x).toBe(before.x + 10);
  await openEditor(page);
  await openDiagrams(page);
  await expect(drawn(page, "林舟")).toBeVisible();
});
