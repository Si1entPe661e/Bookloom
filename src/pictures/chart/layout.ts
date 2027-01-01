import {
  forceCollide,
  forceLink,
  forceSimulation,
  forceX,
  forceY,
} from "d3-force";
import { xy, widthOf, type Space } from "../map/print";
import type { Point } from "../map/spec";
import type { ChartSpec } from "./spec";

export type Person = ChartSpec["people"][number] & {
  x: number;
  y: number;
  w: number;
  h: number;
  size: number;
  cx: number;
  cy: number;
};
export function layout(s: ChartSpec, space: Space) {
  const { w, h } = space;
  const groups = [...new Set(s.people.map((p) => p.group))];
  const cols = Math.max(
    1,
    Math.min(groups.length, Math.round(Math.sqrt((groups.length * w) / h))),
  );
  const rows = Math.ceil(groups.length / cols);
  const nodes: Person[] = s.people.map((p, i) => {
    const group = groups.indexOf(p.group);
    const cx = 45 + ((w - 90) * ((group % cols) + 0.5)) / cols;
    const cy = 108 + ((h - 153) * (Math.floor(group / cols) + 0.5)) / rows;
    const self = p.role === "self";
    const size = Math.min(
      self ? 23 : p.role === "major" ? 20 : 17,
      112 / widthOf(p.name, 1),
    );
    const width = Math.max(self ? 86 : 68, widthOf(p.name, size) + 26);
    const angle = i * 2.4;
    return {
      ...p,
      cx,
      cy,
      size,
      w: width,
      h: self ? 56 : 44,
      x: cx + Math.cos(angle) * 85,
      y: cy + Math.sin(angle) * 85,
      ...(self ? { fx: w / 2, fy: h / 2 } : {}),
    };
  });
  const edges = s.links.map((l) => ({ source: l.from, target: l.to }));
  const simulation = forceSimulation(nodes)
    .stop()
    .force("x", forceX<Person>((p) => p.cx).strength(0.1))
    .force("y", forceY<Person>((p) => p.cy).strength(0.1))
    .force(
      "links",
      forceLink<Person, (typeof edges)[number]>(edges)
        .id((p) => p.name)
        .distance(170)
        .strength(0.025),
    )
    .force(
      "collide",
      forceCollide<Person>((p) => p.w / 2 + Math.min(w, h) * 0.044).iterations(
        3,
      ),
    );
  simulation.tick(320);
  // Shorten links by exchanging positions within a cluster. The force
  // simulation can settle into a local minimum with crossed family ties.
  const byName = new Map(nodes.map((p) => [p.name, p]));
  const pairs = s.links.map((l) => [byName.get(l.from)!, byName.get(l.to)!]);
  const cost = () =>
    pairs.reduce((sum, [a, b]) => sum + Math.hypot(a.x - b.x, a.y - b.y), 0);
  function swap(a: Person, b: Person) {
    [a.x, b.x] = [b.x, a.x];
    [a.y, b.y] = [b.y, a.y];
  }
  let best = cost();
  for (let pass = 0; pass < 4; pass++) {
    let changed = false;
    nodes.forEach((a, i) => {
      for (const b of nodes.slice(i + 1)) {
        if (a.group !== b.group || a.role === "self" || b.role === "self")
          continue;
        swap(a, b);
        const next = cost();
        if (next < best - 0.01) {
          changed = true;
          best = next;
        } else swap(a, b);
      }
    });
    if (!changed) break;
  }
  // Clamping at a page edge can undo the force collision pass.
  const ordered = [...nodes].sort(
    (a, b) => Number(b.role === "self") - Number(a.role === "self"),
  );
  const dense =
    nodes.reduce((area, p) => area + (p.w + 26) * (p.h + 32), 0) > w * h * 0.4;
  for (const p of ordered) {
    const x = Math.max(p.w / 2 + 58, Math.min(w - 58 - p.w / 2, p.x));
    const y = Math.max(104, Math.min(h - 82, p.y));
    let placed = false;
    for (let radius = 0; radius < Math.max(w, h) && !placed; radius += 10) {
      for (let i = 0; i <= radius; i++) {
        const a = (2 * Math.PI * i) / (radius + 1);
        const b = {
          x: x + radius * Math.cos(a),
          y: y + radius * Math.sin(a),
          w: p.w + (dense ? 10 : 26),
          h: p.h + (dense ? 12 : 32),
        };
        if (!space.free(b)) continue;
        p.x = b.x;
        p.y = b.y;
        space.boxes.push(b);
        placed = true;
        break;
      }
    }
  }
  return nodes;
}

export function hull(nodes: Person[]): Point[] {
  const pts = nodes
    .flatMap((p) =>
      Array.from({ length: 12 }, (_, i): Point => {
        const a = (Math.PI * i) / 6;
        return [
          p.x + (p.w / 2 + 31) * Math.cos(a),
          p.y + (p.h / 2 + 32) * Math.sin(a),
        ];
      }),
    )
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  function chain(list: Point[]) {
    const result: Point[] = [];
    for (const p of list) {
      while (result.length > 1) {
        const [a, b] = result.slice(-2);
        if ((b[0] - a[0]) * (p[1] - a[1]) > (p[0] - a[0]) * (b[1] - a[1]))
          break;
        result.pop();
      }
      result.push(p);
    }
    result.pop();
    return result;
  }
  return [...chain(pts), ...chain(pts.reverse())];
}

// Quadratics through edge midpoints keep uneven hull edges convex.
export function contour(points: Point[]) {
  const mids = points.map(([x, y], i) => {
    const [a, b] = points[(i + 1) % points.length];
    return xy([(x + a) / 2, (y + b) / 2]);
  });
  return (
    "M" +
    mids.at(-1) +
    points.map((p, i) => "Q" + xy(p) + " " + mids[i]).join("") +
    "Z"
  );
}
