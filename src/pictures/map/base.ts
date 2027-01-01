import { geoPath, geoStream, type GeoProjection } from "d3-geo";
import type { Geo } from "./geo";
import { curve, n, type MapTheme, type Space } from "./print";
import { inside, type MapSpec, type Point } from "./spec";
import { along, across } from "./labels";
import { relief } from "./marks";

export function base(
  s: MapSpec,
  geo: Geo | null,
  id: string,
  t: MapTheme,
  space: Space,
  globe: GeoProjection,
  project: (p: Point) => Point,
) {
  const path = geoPath(globe);
  const earth = s.world === "earth";
  const terrain = s.terrain.map((a) => ({
    ...a,
    points: a.points.map(project),
  }));
  const continents = terrain.filter((a) => a.kind === "land");
  const coast =
    earth && geo
      ? path(geo.land) || ""
      : !earth && continents.length
        ? continents.map((a) => curve(a.points, true)).join("")
        : `M-20 -20H${space.w + 20}V${space.h + 20}H-20Z`;
  const defs = `<path id="${id}shore" d="${coast}"/><clipPath id="${id}land"><use href="#${id}shore"/></clipPath>`;
  const land =
    `<rect width="100%" height="100%" fill="${t.sea}"/>` +
    [16, 14.6, 8, 6.4, 1.6]
      .map(
        (width, i) =>
          `<use href="#${id}shore" fill="${t.land}" stroke="${i % 2 ? t.sea : t.line}" stroke-width="${width}" stroke-opacity="${i % 2 ? 1 : width > 2 ? 0.45 : 0.75}" paint-order="stroke"/>`,
      )
      .join("");
  const water = t.enemy[0] || t.ink;
  let details = "";
  function linesOf(object: GeoJSON.FeatureCollection | GeoJSON.Feature) {
    const lines: Point[][] = [];
    geoStream(
      object,
      globe.stream({
        lineStart() {
          lines.push([]);
        },
        point(x, y) {
          lines.at(-1)!.push([x, y]);
        },
        lineEnd() {},
        polygonStart() {},
        polygonEnd() {},
        sphere() {},
      }),
    );
    return lines;
  }
  const shores = earth && geo ? linesOf(geo.land) : [];
  const onLand = (p: Point) =>
    !geo ||
    !earth ||
    shores.reduce((land, ring) => land !== inside(p, ring), false);
  const labels: (() => string)[] = [];
  if (earth && geo) {
    if (!s.hideModernRivers) {
      const seen = new Set<string>();
      for (const river of geo.rivers.features) {
        const d = path(river);
        if (!d) continue;
        const { name_zh: name, scalerank: rank } = river.properties;
        details += `<path d="${d}" fill="none" stroke="${water}" stroke-width="${n(1.9 - rank * 0.16)}" opacity=".6"/>`;
        if (!name) continue;
        const lines = linesOf(river);
        labels.push(() => {
          if (seen.has(name)) return "";
          for (const line of lines.sort((a, b) => b.length - a.length)) {
            const text = along(space, line, name, 14, water, t.land, true);
            if (text) {
              seen.add(name);
              return text;
            }
          }
          return "";
        });
      }
    }
    for (const lake of geo.lakes.features) {
      const d = path(lake);
      if (!d) continue;
      details += `<path d="${d}" fill="${t.sea}" stroke="${water}" stroke-width=".6"/>`;
      if (lake.properties.name_zh && path.area(lake) > 1000)
        labels.push(() =>
          across(
            space,
            [path.centroid(lake)],
            lake.properties.name_zh,
            14,
            water,
            t.sea,
          ),
        );
    }
  }
  const custom = terrain.map(({ points, kind, label }) => {
    const line = kind === "river" || kind === "wall";
    const wet =
      kind === "sea" || kind === "lake" || kind === "river" || kind === "marsh";
    const color = wet ? water : t.line;
    const d = curve(points, !line);
    if (kind === "mountains" || kind === "forest")
      details += relief(kind, points, t);
    else if (line) {
      details += `<path d="${d}" stroke="${color}" stroke-width="2.2" fill="none"/>`;
      if (kind === "wall")
        details += `<path d="${d}" stroke="${color}" stroke-width="6" stroke-dasharray="2 6" fill="none"/>`;
    } else if (
      kind === "lake" ||
      (!earth && kind === "sea") ||
      kind === "desert" ||
      kind === "marsh"
    ) {
      details += `<path d="${d}" fill="${wet ? t.sea : t.other[1]}" fill-opacity="${kind === "lake" || kind === "sea" ? 1 : 0.18}" stroke="${color}" stroke-opacity=".5"/>`;
    }
    return () =>
      line
        ? along(space, points, label, 16, color, t.paper, kind === "river")
        : across(
            space,
            points,
            label,
            kind === "sea" ? 23 : 18,
            color,
            wet ? t.sea : t.land,
          );
  });
  return {
    defs,
    land,
    details,
    onLand,
    labels: () => [...custom, ...labels].map((f) => f()).join(""),
  };
}
