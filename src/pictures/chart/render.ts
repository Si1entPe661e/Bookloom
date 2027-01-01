import { label, n, sheet, type PrintOptions } from "../map/print";
import { across } from "../map/labels";
import { contour, hull, layout } from "./layout";
import { connections } from "./links";
import type { ChartSpec } from "./spec";
export { lightMapTheme, darkMapTheme, type MapTheme } from "../map/print";

export function renderChart(s: ChartSpec, options: PrintOptions): string {
  const { theme: t } = options;
  const { space, id, finish } = sheet(options, s.title, s.subtitle);
  const nodes = layout(s, space);
  const colors = new Map(
    s.groups.map((g, i) => [
      g.id,
      [
        t.other[0],
        t.enemy[0],
        t.ally,
        ...t.enemy.slice(1),
        ...t.other.slice(1),
      ][i % (t.enemy.length + t.other.length + 1)],
    ]),
  );
  let headings = "";
  const groups = s.groups
    .map((g) => {
      const members = nodes.filter((p) => p.group === g.id);
      if (!members.length) return "";
      const shape = hull(members);
      const c = colors.get(g.id)!;
      const peak = shape.reduce((a, b) => (a[1] < b[1] ? a : b));
      headings += across(
        space,
        [[peak[0], peak[1] - 17]],
        g.name,
        20,
        c,
        t.paper,
      );
      return `<path d="${contour(shape)}" fill="${c}" fill-opacity=".085" stroke="${c}" stroke-opacity=".43" stroke-width="1.1"/>`;
    })
    .join("");
  const edges = connections(s, nodes, space, t, id);
  const plates = nodes
    .map((p, i) => {
      const self = p.role === "self";
      const c = self ? t.self : p.group ? colors.get(p.group) : t.line;
      const fill = self ? t.self : t.paper;
      return `<g data-person="${i}"><rect x="${n(p.x - p.w / 2)}" y="${n(p.y - p.h / 2)}" width="${n(p.w)}" height="${p.h}" rx="10" fill="${fill}" stroke="${c}" stroke-width="${p.role === "minor" ? 1 : 2}"/>${label(p.name, p.x, p.y, p.size, self ? t.paper : t.ink, "none", 0, 0, p.role === "minor" ? "" : 'font-weight="bold"')}</g>`;
    })
    .join("");
  return finish(
    groups + edges.lines + headings + edges.labels + plates,
    edges.defs,
  );
}
