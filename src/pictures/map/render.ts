import { base } from "./base";
import { legend, scaleBar } from "./key";
import { across, along, beside } from "./labels";
import { route, seal, symbol } from "./marks";
import { curve, sheet, type PrintOptions } from "./print";
import { projection } from "./projection";
import { inFrame, inside, ring, type MapSpec, type Point } from "./spec";
import type { Geo } from "./geo";

export { lightMapTheme, darkMapTheme, type MapTheme } from "./print";
export type { Geo } from "./geo";

export function renderMap(
  s: MapSpec,
  geo: Geo | null,
  options: PrintOptions,
): string {
  const { width: w, height: h, theme: t } = options;
  const { space, finish, id, titleBox } = sheet(options, s.title, s.subtitle);
  const { project, globe } = projection(s, w, h, titleBox);
  const earth = s.world === "earth";
  const background = base(s, geo, id, t, space, globe, project);
  let defs = background.defs;
  const colors = new Map<string, string>();
  let enemy = 0,
    other = 0;
  for (const f of s.factions)
    colors.set(
      f.id,
      f.role === "enemy"
        ? t.enemy[enemy++ % t.enemy.length]
        : f.role === "other"
          ? t.other[other++ % t.other.length]
          : t[f.role],
    );
  const color = (key: string | null) => (key && colors.get(key)) || t.ink;
  const areas = s.territories.map((a) => ({
    ...a,
    points: ring(a.outline).map(project),
  }));
  const territories = areas
    .map(({ points, certainty, faction }, i) => {
      const key = id + "area" + i,
        c = color(faction),
        d = curve(points, true);
      const influence = certainty === "influence",
        contested = certainty === "contested";
      defs += `<clipPath id="${key}"><path d="${d}"/></clipPath>`;
      if (contested) {
        const rival = areas.find(
          (a) =>
            a.faction !== faction &&
            a.certainty !== "contested" &&
            (points.some((p) => inside(p, a.points)) ||
              a.points.some((p) => inside(p, points))),
        );
        const second = rival
          ? color(rival.faction)
          : c === t.enemy[0]
            ? t.self
            : t.enemy[0];
        defs += `<pattern id="${key}h" patternUnits="userSpaceOnUse" width="12" height="12" patternTransform="rotate(35)"><path d="M2 0V12" stroke="${c}" stroke-width="3"/><path d="M8 0V12" stroke="${second}" stroke-width="3"/></pattern>`;
      }
      return `<g data-territory="${i}" ${earth ? `clip-path="url(#${id}land)"` : ""}><path d="${d}" fill="${contested ? "url(#" + key + "h)" : c}" fill-opacity="${contested ? 0.58 : influence ? 0.105 : 0.225}" stroke="${c}" stroke-width="1.7" ${influence ? 'stroke-dasharray="7 5"' : ""}/><path d="${d}" fill="none" stroke="${c}" stroke-opacity="${influence ? 0.09 : 0.19}" stroke-width="13" clip-path="url(#${key})"/></g>`;
    })
    .join("");
  const here = s.here && project(s.here);
  const sites = s.places
    .map((p, i) => ({ p, i, at: project(p.at) }))
    .filter(
      ({ at: [x, y] }) => x >= 16 && x <= w - 16 && y >= 16 && y <= h - 16,
    );
  const current = sites.find(
    ({ at }) => here && Math.hypot(at[0] - here[0], at[1] - here[1]) < 12,
  );
  const reserve = ([x, y]: Point) => space.boxes.push({ x, y, w: 22, h: 22 });
  if (here) reserve(here);
  sites.forEach(({ at }) => reserve(at));
  const frame: Point[] = [
    [16, 16],
    [w - 16, 16],
    [w - 16, h - 16],
    [16, h - 16],
  ];
  const visible = {
    ...s,
    places: sites.map((site) => site.p),
    territories: areas.filter((a) => inFrame(a.points, true, frame)),
    routes: s.routes.filter((r) =>
      inFrame(r.points.map(project), false, frame),
    ),
  };
  const key =
    legend(visible, space, t, colors) +
    (earth ? scaleBar(space, t, globe) : "");
  let annotations = "";
  if (here && !current)
    annotations += beside(space, here, "主角所在", 18, t.self, t.paper, true);
  const places = sites
    .sort(
      (a, b) =>
        Number(b === current) - Number(a === current) ||
        Number(b.p.important) - Number(a.p.important),
    )
    .map((site) => {
      const { p, i, at } = site;
      const important = p.important || site === current;
      const mark =
        site === current ? "" : symbol(p, at, color(p.faction), t.paper);
      const name = beside(
        space,
        at,
        p.name,
        important ? 20 : 16,
        site === current ? t.self : t.ink,
        t.paper,
        important,
      );
      return `<g data-place="${i}">${mark}${name}${site === current && here ? seal(here, t) : ""}</g>`;
    })
    .join("");
  if (here && !current) annotations += seal(here, t);
  for (const a of visible.territories) {
    const name =
      a.label ||
      (a.certainty !== "contested" &&
        s.factions.find((f) => f.id === a.faction)?.name);
    if (
      !name ||
      sites.some(({ p, at }) => p.name === name && inside(at, a.points))
    )
      continue;
    annotations += across(
      space,
      a.points,
      name,
      a.certainty === "contested" ? 17 : 28,
      color(a.faction),
      t.land,
      (p) => inside(p, a.points) && background.onLand(p),
    );
  }
  const routes = visible.routes
    .map((r) => {
      const points = r.points.map(project),
        c = color(r.faction);
      annotations +=
        along(space, points, r.label, 16, c, t.paper) ||
        along(space, points, r.label, 14, c, t.paper) ||
        across(space, points, r.label, 14, c, t.paper);
      return route(points, c, ["sail", "supply"].includes(r.kind));
    })
    .join("");
  return finish(
    background.land +
      territories +
      background.details +
      routes +
      background.labels() +
      annotations +
      places +
      key,
    defs,
  );
}
