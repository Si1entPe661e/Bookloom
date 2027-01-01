import { box, label, widthOf, type Space } from "./print";
import type { Point } from "./spec";

export function beside(
  space: Space,
  p: Point,
  name: string,
  size: number,
  color: string,
  paper: string,
  important: boolean,
) {
  const w = widthOf(name, size);
  for (const gap of important ? [17, 30, 48, 70] : [17]) {
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, -1],
      [0, 1],
      [1, -1],
      [-1, -1],
      [1, 1],
      [-1, 1],
    ]) {
      const x = p[0] + dx * (gap + w / 2),
        y = p[1] + dy * (gap + size / 2);
      if (space.take(box(x, y, w, size)))
        return label(
          name,
          x,
          y,
          size,
          color,
          paper,
          0,
          0,
          important ? 'font-weight="bold"' : "",
        );
    }
  }
  return "";
}

export function across(
  space: Space,
  points: Point[],
  name: string,
  size: number,
  color: string,
  paper: string,
  allowed?: (p: Point) => boolean,
) {
  if (!name || !points.length) return "";
  const x = points.reduce((sum, p) => sum + p[0], 0) / points.length,
    y = points.reduce((sum, p) => sum + p[1], 0) / points.length;
  for (const font of [size, size * 0.8]) {
    const gap = font * 0.23,
      w = widthOf(name, font, gap);
    for (let ring = 0; ring < 12; ring++) {
      for (let i = 0; i <= ring * 6; i++) {
        const a = (i * 2 * Math.PI) / (ring * 6 + 1);
        const cx = x + ring * 14 * Math.cos(a),
          cy = y + ring * 14 * Math.sin(a);
        if (allowed && !allowed([cx, cy])) continue;
        if (space.take(box(cx, cy, w, font)))
          return label(name, cx, cy, font, color, paper, gap);
      }
    }
  }
  return "";
}

// Choose a locally straight stretch long enough for the entire inscription.
export function along(
  space: Space,
  points: Point[],
  name: string,
  size: number,
  color: string,
  paper: string,
  italic = false,
) {
  if (!name || points.length < 2) return "";
  const gap = 1.8,
    w = widthOf(name, size, gap);
  const lengths = [0];
  for (let i = 1; i < points.length; i++)
    lengths.push(
      lengths[i - 1] +
        Math.hypot(
          points[i][0] - points[i - 1][0],
          points[i][1] - points[i - 1][1],
        ),
    );
  const total = lengths.at(-1)!;
  function at(d: number): Point {
    const i = lengths.findIndex((l) => l >= d);
    if (i <= 0) return points[0];
    const f = (d - lengths[i - 1]) / (lengths[i] - lengths[i - 1]);
    return [
      points[i - 1][0] * (1 - f) + points[i][0] * f,
      points[i - 1][1] * (1 - f) + points[i][1] * f,
    ];
  }
  for (const f of [0.5, 0.35, 0.65, 0.2, 0.8, 0.1, 0.9]) {
    const d = total * f;
    if (d < w / 2 || total - d < w / 2) continue;
    const [x, y] = at(d),
      a = at(d - w / 2),
      b = at(d + w / 2);
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < w * 0.69) continue;
    const angle = Math.atan((b[1] - a[1]) / (b[0] - a[0]));
    for (const off of [-size * 0.8, size * 0.8, -size * 1.35, size * 1.35]) {
      const cx = x - Math.sin(angle) * off,
        cy = y + Math.cos(angle) * off;
      if (space.take(box(cx, cy, w, size, angle)))
        return label(
          name,
          cx,
          cy,
          size,
          color,
          paper,
          gap,
          angle,
          italic ? 'font-style="italic"' : "",
        );
    }
  }
  return "";
}
