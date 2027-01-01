import { layout } from "../../src/pictures/chart/layout";
import { writeFileSync } from "node:fs";
import { it, expect } from "vitest";
import {
  chartSpecIssues,
  chartSpecSchema,
  type ChartSpec,
} from "../../src/pictures/chart/spec";
import {
  renderChart,
  lightMapTheme,
  darkMapTheme,
} from "../../src/pictures/chart/render";
import { box, overlaps, Space } from "../../src/pictures/map/print";
const groups = ["临川府", "归云山庄", "北庭军", "听潮阁"].map((name) => ({
  name,
  id: name,
}));
const people: ChartSpec["people"] = [
  ["陆微", "陆衡", "沈昭", "罗晋", "方澄"],
  ["云岫", "云霁", "白芷", "柳青", "萧远"],
  ["顾长风", "顾明", "裴照", "秦征"],
  ["楚辞", "楚蘅", "江晚", "宁舟"],
].flatMap((names, g) =>
  names.map((name, i) => ({
    name,
    group: groups[g].id,
    role:
      name === "陆微"
        ? ("self" as const)
        : i === 0
          ? ("major" as const)
          : ("minor" as const),
    note: "",
    source: null,
  })),
);
function link(
  a: number,
  b: number,
  label: string,
  kind: ChartSpec["links"][number]["kind"],
  directed = false,
) {
  return { from: people[a].name, to: people[b].name, label, kind, directed };
}
const chart: ChartSpec = {
  title: "临川人物谱",
  subtitle: "卷三 · 风入楼台",
  groups,
  people,
  links: [
    link(0, 1, "兄妹", "kin"),
    link(1, 2, "故交", "ally"),
    link(1, 3, "部属", "lord", true),
    link(3, 4, "师徒", "other", true),
    link(0, 4, "同窗", "ally"),
    link(0, 5, "相知", "love"),
    link(5, 0, "相助", "ally", true),
    link(5, 6, "姐弟", "kin"),
    link(5, 7, "侍从", "lord", true),
    link(6, 8, "同门", "other"),
    link(7, 9, "盟友", "ally"),
    link(0, 10, "宿敌", "enemy"),
    link(10, 11, "父子", "kin"),
    link(10, 12, "副将", "lord", true),
    link(12, 13, "袍泽", "ally"),
    link(0, 14, "结盟", "ally"),
    link(14, 15, "兄妹", "kin"),
    link(14, 16, "师徒", "other", true),
    link(16, 17, "义亲", "kin"),
    link(12, 14, "对峙", "enemy"),
  ],
};
function inspect(svg: string) {
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  expect(doc.querySelector("parsererror")).toBeNull();
  expect(svg).not.toMatch(/(?:href="|url\()[^#]|NaN|Infinity/);
  const boxes = [...doc.querySelectorAll("text")].map((el) => {
    const b = box(
      Number(el.getAttribute("x")),
      Number(el.getAttribute("y")),
      Number(el.getAttribute("textLength")),
      Number(el.getAttribute("font-size")),
    );
    return { ...b, w: b.w - 6, h: b.h - 6, name: el.textContent };
  });
  boxes.forEach((b, i) =>
    expect(
      boxes.slice(0, i).filter((a) => overlaps(a, b)),
      b.name ?? "",
    ).toEqual([]),
  );
  return doc;
}
it("validates the graph and rejects ambiguous endpoints", () => {
  expect(chartSpecSchema.parse(chart)).toEqual(chart);
  expect(chartSpecIssues(chart)).toEqual([]);
  expect(
    chartSpecIssues({
      ...chart,
      people: [...people, { ...people[0], group: "?" }],
      links: [link(0, 0, "", "other"), { ...chart.links[0], to: "?" }],
    }),
  ).toHaveLength(4);
  expect(
    chartSpecSchema.safeParse({ ...chart, people: Array(41).fill(people[0]) })
      .success,
  ).toBe(false);
});
for (const [width, height] of [
  [1200, 800],
  [900, 1200],
]) {
  it(`renders a stable, labelled graph at ${width}×${height}`, () => {
    const draw = () =>
      renderChart(chart, { width, height, theme: lightMapTheme });
    const svg = draw();
    if (process.env.BOOKLOOM_PROOFS)
      writeFileSync(`output/maps/chart-${width}.svg`, svg);
    const doc = inspect(svg);
    const next = draw();
    expect(next.replaceAll(/bl\d+-/g, "")).toBe(svg.replaceAll(/bl\d+-/g, ""));
    expect(
      [...doc.querySelectorAll("[id]")].every(
        (e) => !next.includes('"' + e.id + '"'),
      ),
    ).toBe(true);
    const names = [...doc.querySelectorAll("text")].map((el) => el.textContent);
    expect(names.sort()).toEqual(
      [
        chart.title,
        chart.subtitle,
        ...people.map((p) => p.name),
        ...groups.map((g) => g.name),
        ...chart.links.map((l) => l.label),
      ].sort(),
    );
  });
}
it("separates 40 people in one group", () => {
  const all = Array.from({ length: 40 }, (_, i) => ({
    ...people[2],
    name: "张" + i,
  }));
  const doc = inspect(
    renderChart(
      { ...chart, people: all, links: [] },
      { width: 900, height: 1200, theme: darkMapTheme },
    ),
  );
  for (const p of all)
    expect(doc.documentElement.textContent).toContain(p.name);
});
it.each([
  [1200, 800],
  [900, 1200],
])("keeps 40 wide name plates inside %i × %i", (width, height) => {
  const people = Array.from({ length: 40 }, (_, i) => ({
    name: "上官长风明月" + i,
    role: "minor" as const,
    group: null,
    source: null,
    note: "",
  }));
  const space = new Space(width, height);
  const nodes = layout({ ...chart, people, links: [] }, space);
  for (const [i, p] of nodes.entries()) {
    expect(p.x - p.w / 2).toBeGreaterThan(16);
    expect(p.y - p.h / 2).toBeGreaterThan(16);
    expect(p.x + p.w / 2).toBeLessThan(width - 16);
    expect(p.y + p.h / 2).toBeLessThan(height - 16);
    expect(nodes.slice(0, i).some((q) => overlaps(p, q))).toBe(false);
  }
});
