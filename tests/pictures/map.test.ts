import { readFileSync, writeFileSync, readdirSync, statSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { z } from "zod";
import { loadGeo } from "../../src/pictures/map/geo";
import {
  mapSpecIssues,
  mapSpecSchema,
  type MapSpec,
  type Point,
} from "../../src/pictures/map/spec";
import {
  renderMap,
  lightMapTheme,
  darkMapTheme,
} from "../../src/pictures/map/render";
import { box, overlaps } from "../../src/pictures/map/print";

function site(
  name: string,
  kind: MapSpec["places"][number]["kind"],
  at: Point,
  faction: string | null,
  important = false,
  approximate = false,
) {
  return {
    name,
    kind,
    at,
    faction,
    important,
    approximate,
    note: "",
    source: null,
  };
}
const ming: MapSpec = {
  title: "辽海形势图",
  subtitle: "天启六年 · 登莱与辽东",
  world: "earth",
  view: null,
  factions: [
    { id: "w", name: "文登营", role: "self" },
    { id: "d", name: "东江镇", role: "ally" },
    { id: "j", name: "后金", role: "enemy" },
    { id: "m", name: "明军", role: "other" },
  ],
  territories: [
    {
      faction: "m",
      certainty: "held",
      label: "辽西走廊",
      outline: [
        [118.4, 39.4],
        [119.3, 41.25],
        [120.7, 41.65],
        [121.6, 41.14],
        [120.8, 40],
        [119.5, 39.2],
      ],
    },
    {
      faction: "j",
      certainty: "held",
      label: "后金",
      outline: [
        [121.55, 41.25],
        [122.15, 42.1],
        [124.2, 42.35],
        [125.5, 41.53],
        [124.1, 40.03],
        [122.4, 39.24],
        [121.2, 39.16],
        [122, 40.34],
      ],
    },
    {
      faction: "d",
      certainty: "influence",
      label: "东江镇",
      outline: [
        [123.95, 39.24],
        [124.35, 40.14],
        [125.4, 40.25],
        [125.85, 39.4],
        [125.2, 38.96],
      ],
    },
    {
      faction: "w",
      certainty: "held",
      label: "文登营",
      outline: [
        [121, 37.45],
        [121.8, 37.72],
        [122.86, 37.5],
        [122.52, 36.77],
        [121.6, 36.71],
      ],
    },
    {
      faction: "d",
      certainty: "contested",
      label: "",
      outline: [
        [121.03, 38.57],
        [121.7, 39.54],
        [123.85, 40.17],
        [124.13, 39.77],
        [122.1, 38.61],
      ],
    },
  ],
  places: [
    site("文登营", "camp", [122.07, 37.2], "w", true),
    site("登州", "port", [120.75, 37.81], "m", true),
    site("旅顺", "fort", [121.26, 38.81], "d", true),
    site("皮岛", "island", [124.33, 39.51], "d", true, true),
    site("沈阳", "capital", [123.43, 41.8], "j", true),
    site("辽阳", "city", [123.17, 41.27], "j"),
    site("山海关", "pass", [119.76, 40.01], "m", true),
    site("宁远", "fort", [120.71, 40.62], "m"),
    site("广宁", "town", [121.8, 41.59], "j"),
    site("金州", "city", [121.72, 39.1], "j"),
    site("盖州", "town", [122.35, 40.4], "j"),
    site("锦州", "city", [121.13, 41.1], "m"),
    site("鸭绿江口", "region", [124.12, 39.86], null),
  ],
  routes: [
    {
      kind: "sail",
      faction: "w",
      points: [
        [120.75, 37.81],
        [121.64, 38.2],
        [123, 38.57],
        [124.33, 39.51],
      ],
      label: "渡海援辽",
    },
  ],
  terrain: [
    { kind: "sea", points: [[119.7, 38.6]], label: "渤海" },
    { kind: "sea", points: [[124.4, 37.6]], label: "黄海" },
    {
      kind: "wall",
      points: [
        [118.5, 40.56],
        [119.2, 40.35],
        [119.76, 40.01],
      ],
      label: "长城",
    },
    {
      kind: "river",
      points: [
        [125.73, 41.4],
        [125.37, 40.86],
        [124.51, 40.16],
        [124.12, 39.86],
      ],
      label: "鸭绿江",
    },
  ],
  hideModernRivers: false,
  here: [122.07, 37.2],
};
const imagined: MapSpec = {
  title: "四境舆图",
  subtitle: "初夏 · 临川会盟前夕",
  world: "imagined",
  view: null,
  factions: [
    { id: "a", name: "云州", role: "self" },
    { id: "b", name: "西凉", role: "enemy" },
    { id: "c", name: "东越", role: "ally" },
    { id: "d", name: "北庭", role: "enemy" },
  ],
  territories: [
    {
      faction: "a",
      certainty: "held",
      label: "云州",
      outline: [
        [330, 277],
        [472, 243],
        [564, 340],
        [552, 475],
        [421, 490],
        [287, 427],
      ],
    },
    {
      faction: "b",
      certainty: "held",
      label: "西凉",
      outline: [
        [115, 250],
        [193, 180],
        [326, 216],
        [310, 321],
        [278, 418],
        [163, 408],
      ],
    },
    {
      faction: "c",
      certainty: "influence",
      label: "东越",
      outline: [
        [579, 326],
        [735, 282],
        [821, 374],
        [767, 465],
        [622, 494],
        [576, 433],
      ],
    },
    {
      faction: "d",
      certainty: "held",
      label: "北庭",
      outline: [
        [364, 194],
        [402, 99],
        [558, 79],
        [712, 113],
        [740, 219],
        [608, 282],
        [511, 225],
      ],
    },
  ],
  places: [
    site("云京", "capital", [442, 408], "a", true),
    site("石门", "pass", [321, 266], "a"),
    site("临川", "city", [553, 365], "a", true),
    site("朔风城", "fort", [566, 166], "d", true),
    site("白沙渡", "port", [706, 466], "c"),
    site("听潮港", "port", [790, 357], "c", true),
    site("鹿鸣", "town", [384, 458], "a"),
    site("孤山营", "camp", [239, 234], "b", false, true),
    site("玉垒", "city", [205, 363], "b", true),
    site("落星岛", "island", [874, 487], null),
  ],
  routes: [
    {
      kind: "march",
      faction: "a",
      points: [
        [442, 408],
        [487, 389],
        [544, 366],
      ],
      label: "东征",
    },
    {
      kind: "supply",
      faction: "d",
      points: [
        [566, 166],
        [463, 177],
        [337, 249],
      ],
      label: "粮道",
    },
  ],
  terrain: [
    {
      kind: "land",
      points: [
        [60, 213],
        [165, 126],
        [292, 152],
        [355, 48],
        [581, 34],
        [733, 66],
        [793, 159],
        [906, 209],
        [856, 323],
        [890, 383],
        [772, 524],
        [676, 503],
        [586, 590],
        [469, 567],
        [392, 626],
        [283, 526],
        [126, 485],
        [97, 354],
      ],
      label: "",
    },
    {
      kind: "land",
      points: [
        [839, 482],
        [871, 459],
        [910, 471],
        [903, 502],
        [851, 522],
      ],
      label: "",
    },
    {
      kind: "mountains",
      points: [
        [227, 145],
        [290, 187],
        [386, 222],
        [497, 234],
        [601, 292],
        [726, 262],
      ],
      label: "苍梧山",
    },
    {
      kind: "forest",
      points: [
        [292, 491],
        [379, 527],
        [478, 520],
        [571, 540],
      ],
      label: "青木原",
    },
    {
      kind: "river",
      points: [
        [421, 230],
        [456, 296],
        [531, 340],
        [573, 377],
        [654, 405],
        [770, 436],
        [805, 506],
      ],
      label: "沧江",
    },
    {
      kind: "lake",
      points: [
        [612, 346],
        [651, 332],
        [668, 357],
        [636, 375],
      ],
      label: "",
    },
  ],
  hideModernRivers: true,
  here: [458, 350],
};
function parse(svg: string) {
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  expect(doc.querySelector("parsererror")).toBeNull();
  expect(svg).not.toMatch(/(?:href="|url\()[^#]|NaN|Infinity/);
  const boxes = [...doc.querySelectorAll("text")].map((el) => {
    const translate = el.parentElement
      ?.getAttribute("transform")
      ?.match(/translate\(([-.\d]+) ([-.\d]+)/);
    const angle =
      (Number(
        el.getAttribute("transform")?.match(/rotate\(([-.\d]+)/)?.[1] ?? 0,
      ) *
        Math.PI) /
      180;
    const b = box(
      Number(el.getAttribute("x")) + Number(translate?.[1] ?? 0),
      Number(el.getAttribute("y")) + Number(translate?.[2] ?? 0),
      Number(el.getAttribute("textLength")),
      Number(el.getAttribute("font-size")),
      angle,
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
describe("atlas", () => {
  const fetcher = vi.fn(
    async (url: string) => new Response(readFileSync("public" + url, "utf8")),
  );
  beforeEach(() => {
    vi.stubGlobal("fetch", fetcher);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  it("identifies invalid geography and references", () => {
    const bad = structuredClone(imagined);
    bad.places.push({ ...bad.places[0], faction: "missing" });
    bad.territories[0].outline = [
      [1, 1],
      [3, 3],
      [1, 3],
      [3, 1],
    ];
    bad.territories[1].outline = [
      [1, 1],
      [3, 3],
    ];
    bad.here = [1001, -1];
    expect(mapSpecIssues(bad)).toHaveLength(5);
    expect(
      mapSpecIssues({
        ...ming,
        view: { west: 1, east: 2, north: 2, south: 1 },
      }),
    ).toHaveLength(1);
    expect(mapSpecIssues({ ...ming, here: [181, 45] })).toHaveLength(1);
    expect(mapSpecSchema.safeParse({ ...ming, here: undefined }).success).toBe(
      false,
    );
    expect(z.toJSONSchema(mapSpecSchema).required).toHaveLength(
      Object.keys(ming).length,
    );
  });
  it("loads each local layer once and keeps the geography compact", async () => {
    vi.resetModules();
    fetcher.mockClear();
    const { loadGeo } = await import("../../src/pictures/map/geo");
    const [a, b] = await Promise.all([loadGeo("10m"), loadGeo("10m")]);
    expect(a).toBe(b);
    expect(a.rivers.features.length).toBeGreaterThan(0);
    expect(a.rivers.features.every((f) => f.properties.scalerank <= 6)).toBe(
      true,
    );
    expect(a.rivers.features.some((f) => f.properties.name_zh === "辽河")).toBe(
      true,
    );
    await loadGeo("50m");
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(
      readdirSync("public/geo").reduce(
        (sum, f) => sum + statSync("public/geo/" + f).size,
        0,
      ),
    ).toBeLessThan(3500000);
  });
  for (const [name, s] of Object.entries({ ming, imagined }))
    for (const [width, height] of [
      [1200, 800],
      [900, 1200],
    ]) {
      it(`${name} ${width}×${height}`, async () => {
        expect(mapSpecSchema.parse(s)).toEqual(s);
        expect(mapSpecIssues(s)).toEqual([]);
        const geo = s.world === "earth" ? await loadGeo("10m") : null;
        const draw = () =>
          renderMap(s, geo, { width, height, theme: lightMapTheme });
        const svg = draw();
        if (process.env.BOOKLOOM_PROOFS)
          writeFileSync(`output/maps/${name}-${width}.svg`, svg);
        const doc = parse(svg);
        const second = draw();
        expect(second.replaceAll(/bl\d+-/g, "")).toBe(
          svg.replaceAll(/bl\d+-/g, ""),
        );
        expect(
          [...doc.querySelectorAll("[id]")].every(
            (e) => !second.includes('"' + e.id + '"'),
          ),
        ).toBe(true);
        for (const p of s.places)
          expect(doc.documentElement.textContent).toContain(p.name);
        for (const r of s.routes)
          expect(doc.documentElement.textContent).toContain(r.label);
        if (geo) {
          const areas = doc.querySelectorAll("[data-territory]");
          expect(areas.length).toBe(s.territories.length);
          for (const area of areas)
            expect(area.getAttribute("clip-path")).toBeTruthy();
        }
      });
    }
  it("hides modern rivers independently of historic courses", async () => {
    const geo = await loadGeo();
    const spec = { ...ming, hideModernRivers: true };
    const svg = renderMap(spec, geo, {
      width: 1200,
      height: 800,
      theme: lightMapTheme,
    });
    expect(svg).not.toContain("辽河");
    expect(svg).toContain("鸭绿江");
  });
  it("does not announce factions outside the map", () => {
    const s = {
      ...imagined,
      view: { west: 400, east: 480, north: 370, south: 440 },
      here: null,
      terrain: [],
      territories: [],
      routes: [],
    };
    const doc = parse(
      renderMap(s, null, { width: 1200, height: 800, theme: lightMapTheme }),
    );
    expect(doc.documentElement.textContent).toContain("云州");
    expect(doc.documentElement.textContent).not.toContain("西凉");
  });
  it("accepts a closed ring and lines with both endpoints outside the view", () => {
    const s: MapSpec = {
      ...imagined,
      view: { west: 400, east: 480, north: 370, south: 440 },
      places: [],
      here: null,
      terrain: [],
      territories: [],
      routes: [
        {
          ...imagined.routes[0],
          points: [
            [300, 390],
            [600, 390],
          ],
        },
      ],
    };
    expect(mapSpecIssues(s)).toEqual([]);
    const area = imagined.territories[0];
    expect(
      mapSpecIssues({
        ...s,
        routes: [],
        territories: [{ ...area, outline: [...area.outline, area.outline[0]] }],
      }),
    ).toEqual([]);
  });
  it("escapes input and drops low priority labels when crowded", () => {
    const s = {
      ...imagined,
      title: "<北&南>\u0001",
      places: Array.from({ length: 20 }, (_, i) =>
        site("城镇" + i, "town", [400 + i, 350], "a", i === 19),
      ),
    };
    const doc = parse(
      renderMap(s, null, { width: 900, height: 1200, theme: darkMapTheme }),
    );
    expect(doc.documentElement.textContent).toContain("城镇19");
    expect(doc.documentElement.textContent).not.toContain("城镇18");
  });
});
it("keeps the north-west site clear of the title when fitting the view", () => {
  const s: MapSpec = {
    ...imagined,
    view: { west: 0, east: 1000, north: 0, south: 700 },
    places: [site("望楼", "fort", [10, 10], "a", true)],
    terrain: [],
    routes: [],
    territories: [],
    here: null,
  };
  const doc = parse(
    renderMap(s, null, { width: 1200, height: 800, theme: lightMapTheme }),
  );
  expect(doc.documentElement.textContent).toContain("望楼");
});
