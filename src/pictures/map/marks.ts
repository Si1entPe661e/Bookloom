import { curve, n, xy, type MapTheme } from "./print";
import type { MapSpec, Point } from "./spec";
type Place = MapSpec["places"][number];

export function symbol(p: Place, [x, y]: Point, c: string, paper: string) {
  const ring = '<circle r="5"/>';
  const shape = {
    capital: '<circle r="8"/><circle r="5"/><circle r="1.3" fill="' + c + '"/>',
    city: ring,
    town: '<circle r="3.4"/>',
    fort: '<rect x="-5" y="-5" width="10" height="10"/>',
    port: ring + '<path d="M0 -8V8M-6 4Q0 12 6 4M-3 -6H3" fill="none"/>',
    camp: '<path d="M-6 5L0 -6L6 5Z"/>',
    pass: '<path d="M-6 -6L-3 0L-6 6M6 -6L3 0L6 6" fill="none"/>',
    mountain: '<path d="M-8 5L-2 -6L2 2L5 -3L9 5Z"/>',
    island: '<ellipse rx="6" ry="3.5"/>',
    region: '<path d="M0 -5L5 0L0 5L-5 0Z"/>',
  }[p.kind];
  const hollow = p.approximate || ["capital", "city", "port"].includes(p.kind);
  return `<g transform="translate(${n(x)} ${n(y)})" stroke="${c}" stroke-width="2" fill="${hollow ? paper : c}">${shape}${p.approximate ? '<circle r="10" fill="none" stroke-dasharray="2 4" stroke-width="1.3"/>' : ""}</g>`;
}
export function seal([x, y]: Point, t: MapTheme) {
  return `<g transform="translate(${n(x)} ${n(y)}) rotate(-6)"><rect x="-10" y="-10" width="20" height="20" rx="3" stroke="${t.paper}" stroke-width="2" fill="${t.self}"/><path d="M0 -6V-4M-5 -3H5M-4 1H4M-6 5H6M0 -3V5" fill="none" stroke="${t.paper}" stroke-width="1.5"/></g>`;
}
export function route(points: Point[], c: string, dashed: boolean) {
  if (points.length < 2) return "";
  const end = points.at(-1)!,
    prev = points.at(-2)!;
  const angle = Math.atan2(end[1] - prev[1], end[0] - prev[0]);
  const body = points.slice();
  body[body.length - 1] = [
    end[0] - 10 * Math.cos(angle),
    end[1] - 10 * Math.sin(angle),
  ];
  function flank(sign: number): Point[] {
    return body.map(([x, y], i) => {
      const a = body[i - 1] ?? body[i],
        b = body[i + 1] ?? body[i];
      const dir = Math.atan2(b[1] - a[1], b[0] - a[0]);
      const r = sign * (0.65 + (i * 1.65) / (body.length - 1));
      return [x - r * Math.sin(dir), y + r * Math.cos(dir)];
    });
  }
  const shaft = dashed
    ? `<path d="${curve(body)}" fill="none" stroke="${c}" stroke-width="2.7" stroke-dasharray="9 6"/>`
    : `<path d="${curve(flank(1))}L${curve(flank(-1).reverse()).slice(1)}Z" fill="${c}"/>`;
  return (
    shaft +
    `<path transform="translate(${xy(end)}) rotate(${n((angle * 180) / Math.PI)})" d="M0 0L-17 -6L-12 0L-17 6Z" fill="${c}"/>`
  );
}
export function relief(kind: string, points: Point[], t: MapTheme) {
  const forest = kind === "forest";
  const mark = forest
    ? '<path d="M-4 4L0 -6L4 4Z M0 4V7"/>'
    : '<path d="M-11 6L-1 -8L9 6M-6 0L-2 -1L0 2L2 0" fill="none"/><path d="M-1 -8L9 6L2 4Z" stroke="none" fill="currentColor" opacity=".35"/>';
  let out = "";
  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i - 1],
      dx = points[i][0] - x,
      dy = points[i][1] - y;
    const count = Math.max(
      1,
      Math.min(200, Math.round(Math.hypot(dx, dy) / (forest ? 13 : 21))),
    );
    for (let j = 0; j < count; j++) {
      for (let row = -1; row <= 1; row++) {
        const seed = i * 31 + j * 7 + row;
        const a = (j + 0.5 + row * 0.22) / count;
        const tx =
            x + dx * a - ((row * dy) / count) * 0.76 + Math.sin(seed) * 3,
          ty = y + dy * a + ((row * dx) / count) * 0.76 + Math.cos(seed) * 3;
        out += `<g transform="translate(${n(tx)} ${n(ty)}) scale(${n(0.87 + 0.23 * Math.sin(seed))})">${mark}</g>`;
      }
    }
  }
  return `<g color="${forest ? t.other[0] : t.line}" stroke="currentColor" fill="currentColor" fill-opacity=".26" opacity=".72">${out}</g>`;
}
