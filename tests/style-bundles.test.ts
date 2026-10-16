import { expect, it } from "vitest";
import JSZip from "jszip";
import { importNovel } from "../src/core/import";
import { addImageAsset } from "../src/core/media";
import { createStylePack } from "../src/core/styles";
import {
  createStyleBundle,
  openStyleBundle,
  serializeStyleBundle,
  allStyleAnchors,
  matchStyleAnchors,
  portableStyleAnchor,
} from "../src/core/style-bundles";
import { diagramFixture } from "./fixtures/diagrams";
import { png } from "./fixtures/image";

it("shares selected grounded facts and pictures with attribution, without unselected novel text or project IDs", async () => {
  const { w, at } = await diagramFixture();
  const illustrated = await addImageAsset(
    w,
    "伙伴.png",
    png,
    { width: 1, height: 1 },
    "illustration",
  );
  const a = illustrated.project.assets[0];
  a.review = "confirmed";
  a.knowledge = "position";
  a.revealedAt = at;
  const fact = illustrated.project.knowledge.facts[0];
  const b = await createStyleBundle(
    illustrated,
    createStylePack(illustrated.project, "同行插画"),
    {
      assetIds: [a.id],
      factIds: [fact.id],
      visualScope: at,
      declarations: {
        [a.id]: {
          source: "本人绘制",
          license: "CC BY 4.0",
          attribution: "作者",
          usage: "保留署名",
        },
      },
    },
  );
  const zip = await JSZip.loadAsync(await serializeStyleBundle(b));
  const json = await zip.file("style.json")!.async("string");
  expect(json).toContain(illustrated.project.chapters[0].blocks[0].text);
  expect(json).not.toContain(illustrated.project.production.tasks[0].requestId);
  expect(json).not.toContain(illustrated.project.chapters[0].id);
  expect(json).toContain("CC BY 4.0");
  expect(json).not.toContain("兄妹");
  const opened = await openStyleBundle(await serializeStyleBundle(b));
  expect(opened.manifest).toEqual(b.manifest);
  expect(opened.bytes[b.manifest.materials[0].id]).toEqual(png);
  const matches = await matchStyleAnchors(
    illustrated.project,
    allStyleAnchors(opened.manifest),
  );
  expect(matches.every((m) => m.positions.length === 1)).toBe(true);
});
it("keeps configuration-only packs in the supported legacy format and excludes unselected assets", async () => {
  const { w } = await diagramFixture();
  const style = createStylePack(w.project, "通用");
  const pack = await createStyleBundle(w, style, { assetIds: [], factIds: [] });
  const zip = await JSZip.loadAsync(await serializeStyleBundle(pack));
  expect(Object.keys(zip.files)).toEqual(["style.json"]);
  expect(JSON.parse(await zip.file("style.json")!.async("string"))).toEqual(
    style,
  );
  expect(
    (await openStyleBundle(await serializeStyleBundle(pack))).manifest.style,
  ).toEqual(style);
});
it("matches changed chapter titles by exact paragraphs and reports ambiguity without guessing numbered chapters", async () => {
  const { w, at } = await diagramFixture();
  const anchor = await portableStyleAnchor(w.project, at);
  const copy = structuredClone(w.project);
  copy.chapters[0].title = "修订后的章节";
  const m = await matchStyleAnchors(copy, [anchor]);
  expect(m[0].positions[0].blockId).toBe(at.blockId);
  copy.chapters[0].blocks[1].text = "位置线索已改写。";
  expect((await matchStyleAnchors(copy, [anchor]))[0].positions).toHaveLength(
    0,
  );
  copy.chapters[0].blocks[1].text = w.project.chapters[0].blocks[1].text;
  copy.chapters[0].blocks.push({
    ...copy.chapters[0].blocks[1],
    id: crypto.randomUUID(),
  });
  expect((await matchStyleAnchors(copy, [anchor]))[0].positions).toHaveLength(
    2,
  );
});
it("rejects unreviewed materials, tampered bytes and undeclared package members", async () => {
  const { w } = await diagramFixture();
  const illustrated = await addImageAsset(
    w,
    "test.png",
    png,
    { width: 1, height: 1 },
    "illustration",
  );
  const style = createStylePack(w.project, "test"),
    a = illustrated.project.assets[0];
  await expect(
    createStyleBundle(illustrated, style, { assetIds: [a.id], factIds: [] }),
  ).rejects.toThrow("已确认");
  a.review = "confirmed";
  a.knowledge = "no-spoilers";
  const b = await createStyleBundle(illustrated, style, {
    assetIds: [a.id],
    factIds: [],
  });
  const zip = await JSZip.loadAsync(await serializeStyleBundle(b));
  zip.file(
    `materials/${b.manifest.materials[0].id}`,
    new Uint8Array([0, 1, 2]),
  );
  await expect(
    openStyleBundle(await zip.generateAsync({ type: "uint8array" })),
  ).rejects.toThrow("指纹");
  const clean = await JSZip.loadAsync(await serializeStyleBundle(b));
  clean.file("log.txt", "private-log");
  await expect(
    openStyleBundle(await clean.generateAsync({ type: "uint8array" })),
  ).rejects.toThrow("未列入");
});
it("does not match a quote when offsets or full paragraph anchors have changed", async () => {
  const w = await importNovel(
    "位置.txt",
    new TextEncoder().encode("第一章 开始\n林舟穿着灰色外套。"),
  );
  const ch = w.project.chapters[0],
    block = ch.blocks[0];
  const anchor = await portableStyleAnchor(
    w.project,
    { chapterId: ch.id, blockId: block.id, edge: "after" },
    { start: 0, end: 2, quote: "林舟" },
  );
  expect(
    (await matchStyleAnchors(w.project, [anchor]))[0].positions,
  ).toHaveLength(1);
  anchor.quote!.start = 1;
  expect(
    (await matchStyleAnchors(w.project, [anchor]))[0].positions,
  ).toHaveLength(0);
});
