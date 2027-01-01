import {
  box,
  label,
  overlaps,
  widthOf,
  xy,
  type MapTheme,
  type Space,
} from "../map/print";
import type { Point } from "../map/spec";
import type { Person } from "./layout";
import type { ChartSpec } from "./spec";

function boundary(p: Person, [x, y]: Point): Point {
  const dx = x - p.x,
    dy = y - p.y;
  const k = Math.min(
    (p.w / 2 + 2) / Math.abs(dx),
    (p.h / 2 + 2) / Math.abs(dy),
  );
  return [p.x + dx * k, p.y + dy * k];
}
function arc(a: Person, b: Person, bend: number) {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    len = Math.hypot(dx, dy);
  const c: Point = [
    a.x + dx / 2 - (dy * bend) / len,
    a.y + dy / 2 + (dx * bend) / len,
  ];
  const start = boundary(a, c),
    end = boundary(b, c);
  function at(t: number): Point {
    const u = 1 - t;
    return [
      u * u * start[0] + 2 * u * t * c[0] + t * t * end[0],
      u * u * start[1] + 2 * u * t * c[1] + t * t * end[1],
    ];
  }
  return { d: "M" + xy(start) + "Q" + xy(c) + " " + xy(end), at };
}
export function connections(
  s: ChartSpec,
  nodes: Person[],
  space: Space,
  t: MapTheme,
  id: string,
) {
  const paths: string[] = [],
    texts: string[] = [];
  const colors = {
    kin: t.line,
    love: t.self,
    ally: t.other[0],
    enemy: t.enemy[0],
    lord: t.ally,
    other: t.line,
  };
  const defs = Object.entries(colors)
    .map(
      ([kind, c]) =>
        `<marker id="${id + kind}" viewBox="0 0 10 8" refX="10" refY="4" markerWidth="10" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto"><path fill="${c}" d="M0 0L10 4L0 8L2 4Z"/></marker>`,
    )
    .join("");
  const pairs = new Map<string, ChartSpec["links"]>();
  for (const link of s.links) {
    const key = JSON.stringify([link.from, link.to].sort());
    const pair = pairs.get(key) ?? [];
    pair.push(link);
    pairs.set(key, pair);
  }
  for (const pair of pairs.values())
    pair.forEach((link, i) => {
      const a = nodes.find((p) => p.name === link.from)!,
        b = nodes.find((p) => p.name === link.to)!;
      const direction = link.from < link.to ? 1 : -1;
      const base = (i - (pair.length - 1) / 2) * 68 * direction;
      const size = 15,
        w = widthOf(link.label, size);
      const candidates = (
        pair.length === 1
          ? [0, 48, -48, 96, -96, 150, -150, 210, -210]
          : [0, 36, 72, 120, 170].map((d) => d * (Math.sign(base) || 1))
      ).map((extra) => {
        const path = arc(a, b, base + extra);
        let cost = Math.abs(extra);
        for (let j = 1; j < 20; j++) {
          const [x, y] = path.at(j / 20);
          if (
            space.boxes.some(
              (q) =>
                !(
                  (q.x === a.x && q.y === a.y) ||
                  (q.x === b.x && q.y === b.y)
                ) && overlaps(q, { x, y, w: 4, h: 4 }),
            )
          )
            cost += 90;
          if (x < 22 || x > space.w - 22 || y < 22 || y > space.h - 22)
            cost += 400;
        }
        for (const f of [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8]) {
          const [x, y] = path.at(f);
          const bounds = box(x, y, w, size);
          if (!link.label || space.free(bounds))
            return { path, cost: cost + Math.abs(f - 0.5) * 95, bounds };
        }
        return { path, cost: cost + 10000 };
      });
      const { path, bounds } = candidates.sort((a, b) => a.cost - b.cost)[0];
      const c = colors[link.kind];
      paths.push(
        `<path d="${path.d}" stroke="${c}" stroke-width="1.6" opacity=".84" fill="none" ${link.kind === "enemy" ? 'stroke-dasharray="6 5"' : ""} ${link.directed ? `marker-end="url(#${id + link.kind})"` : ""}/>`,
      );
      if (link.label && bounds) {
        space.boxes.push(bounds);
        texts.push(
          label(
            link.label,
            bounds.x,
            bounds.y,
            size,
            c,
            t.paper,
            0,
            0,
            'style="stroke-width:6px"',
          ),
        );
      }
    });
  return { defs, lines: paths.join(""), labels: texts.join("") };
}
