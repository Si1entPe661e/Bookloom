import { geoMercator } from "d3-geo";
import type { MapSpec, Point } from "./spec";

import { overlaps, type Box } from "./print";

export function projection(s: MapSpec, w: number, h: number, heading: Box) {
  const earth = s.world === "earth";
  const v = s.view;
  const points: Point[] = v
    ? [
        [v.west, v.north],
        [v.east, v.south],
      ]
    : [
        ...s.places.map((p) => p.at),
        ...s.territories.flatMap((t) => t.outline),
        ...s.routes.flatMap((r) => r.points),
        ...s.terrain.flatMap((t) => t.points),
        ...(s.here ? [s.here] : []),
      ];
  if (!points.length)
    points.push(
      ...((earth
        ? [[0, 0]]
        : [
            [0, 0],
            [1000, 700],
          ]) as Point[]),
    );
  const merc = geoMercator().scale(1).translate([0, 0]);
  const raw = ([x, y]: Point): Point =>
    earth ? merc([x, Math.max(-89.99, Math.min(89.99, y))])! : [x, y];
  const projected = points.map(raw);
  const xs = projected.map((p) => p[0]),
    ys = projected.map((p) => p[1]);
  const l = Math.min(...xs),
    r = Math.max(...xs),
    top = Math.min(...ys),
    bottom = Math.max(...ys);
  const pad = v ? 28 : Math.min(w, h) * 0.115;
  function fit(upper: number) {
    const scale = Math.min(
      (w - pad * 2) / (r - l),
      (h - pad - upper) / (bottom - top),
    );
    const zoom = Number.isFinite(scale) ? scale : earth ? 9000 : 1;
    const tx = w / 2 - (zoom * (l + r)) / 2,
      ty = (h + upper - pad) / 2 - (zoom * (top + bottom)) / 2;
    const project = (p: Point): Point => {
      const [x, y] = raw(p);
      return [tx + x * zoom, ty + y * zoom];
    };
    const globe = geoMercator()
      .scale(zoom)
      .translate([tx, ty])
      .clipExtent([
        [-14, -14],
        [w + 14, h + 14],
      ])
      .precision(0.35);
    return { project, globe };
  }
  const initial = fit(pad);
  const symbols = s.places.map((p) => p.at);
  if (s.here) symbols.push(s.here);
  if (
    symbols.some((p) => {
      const [x, y] = initial.project(p);
      return overlaps(heading, { x, y, w: 24, h: 24 });
    })
  )
    return fit(heading.y + heading.h / 2 + 18);
  return initial;
}
