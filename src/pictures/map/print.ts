import type { Point } from "./spec";

export type MapTheme = {
  paper: string;
  land: string;
  sea: string;
  ink: string;
  line: string;
  self: string;
  ally: string;
  enemy: string[];
  other: string[];
};
export type PrintOptions = {
  width: number;
  height: number;
  theme: MapTheme;
  fontFamily?: string;
};
export const lightMapTheme: MapTheme = {
  paper: "#faf6e9",
  land: "#f4edd9",
  sea: "#c9dcda",
  ink: "#302c26",
  line: "#7d7056",
  self: "#b53220",
  ally: "#ad5b27",
  enemy: ["#39557d", "#584572", "#287379", "#43526a"],
  other: ["#687043", "#946724", "#775743", "#547462"],
};
export const darkMapTheme: MapTheme = {
  paper: "#212527",
  land: "#353434",
  sea: "#1e333b",
  ink: "#f4ead2",
  line: "#b1a586",
  self: "#ff7759",
  ally: "#edab71",
  enemy: ["#8fb2e7", "#b4a2eb", "#79c6cd", "#9eaeca"],
  other: ["#bcc88b", "#deb464", "#cea28b", "#92bba5"],
};
export function esc(s: string) {
  return s
    .replace(
      /[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu,
      "",
    )
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
export function widthOf(s: string, size: number, gap = 0) {
  return (
    [...s].reduce(
      (w, c) => w + size * (c.codePointAt(0)! > 255 ? 1 : 0.55) + gap,
      0,
    ) - gap
  );
}
export const n = (x: number) => Math.round(x * 100) / 100;
export const xy = ([x, y]: Point) => n(x) + "," + n(y);
export type Box = { x: number; y: number; w: number; h: number };
export function overlaps(a: Box, b: Box) {
  return (
    2 * Math.abs(a.x - b.x) < a.w + b.w && 2 * Math.abs(a.y - b.y) < a.h + b.h
  );
}
export class Space {
  boxes: Box[] = [];
  constructor(
    readonly w: number,
    readonly h: number,
    readonly inset = 20,
  ) {}
  free(b: Box) {
    return (
      b.x >= this.inset + b.w / 2 &&
      b.x <= this.w - this.inset - b.w / 2 &&
      b.y >= this.inset + b.h / 2 &&
      b.y <= this.h - this.inset - b.h / 2 &&
      !this.boxes.some((a) => overlaps(a, b))
    );
  }
  take(b: Box) {
    if (!this.free(b)) return false;
    this.boxes.push(b);
    return true;
  }
}
export function box(
  x: number,
  y: number,
  width: number,
  size: number,
  angle = 0,
): Box {
  const c = Math.abs(Math.cos(angle)),
    s = Math.abs(Math.sin(angle));
  const h = size * 1.25;
  return { x, y, w: c * width + s * h + 7, h: s * width + c * h + 7 };
}
export function label(
  s: string,
  x: number,
  y: number,
  size: number,
  color: string,
  halo: string,
  gap = 0,
  angle = 0,
  extra = "",
) {
  if (!s) return "";
  return `<text x="${n(x)}" y="${n(y)}" font-size="${n(size)}" fill="${color}" textLength="${n(widthOf(s, size, gap))}" lengthAdjust="spacingAndGlyphs" letter-spacing="${gap}" stroke="${halo}" stroke-width="3.6" paint-order="stroke" ${angle ? `transform="rotate(${n((angle * 180) / Math.PI)} ${n(x)} ${n(y)})"` : ""} ${extra}>${esc(s)}</text>`;
}
let sequence = 0;
export function sheet(
  { width: w, height: h, theme: t, fontFamily }: PrintOptions,
  title: string,
  subtitle: string,
) {
  const id = "bl" + ++sequence + "-";
  const space = new Space(w, h);
  const font = esc(
    fontFamily || '"Songti SC","Noto Serif CJK SC","SimSun",serif',
  );
  const size = Math.min(32, (w * 0.65) / Math.max(1, widthOf(title, 1, 0.12)));
  const sub = Math.min(
    16,
    (w * 0.65) / Math.max(1, widthOf(subtitle, 1, 0.09)),
  );
  const tw = widthOf(title, size, size * 0.12),
    sw = widthOf(subtitle, sub, sub * 0.09);
  const bw = Math.max(tw, sw) + 40,
    bh = subtitle ? 94 : 68;
  const titleBox = { x: 16 + bw / 2, y: 16 + bh / 2, w: bw + 8, h: bh + 8 };
  space.boxes.push(titleBox);
  const heading =
    `<rect x="16" y="16" width="${bw}" height="${bh}" fill="${t.paper}" opacity=".93"/>` +
    label(
      title,
      36 + tw / 2,
      49,
      size,
      t.ink,
      "none",
      size * 0.12,
      0,
      'font-weight="bold"',
    ) +
    label(subtitle, 36 + sw / 2, 84, sub, t.line, "none", sub * 0.09) +
    `<path d="M36 ${bh + 4}h${bw - 40}" stroke="${t.line}"/><path d="M36 ${bh + 4}h25" stroke="${t.self}" stroke-width="3"/>`;
  function finish(body: string, defs = "") {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="${font}" text-anchor="middle" dominant-baseline="central" stroke-linejoin="round" stroke-linecap="round"><title>${esc(title)}</title><defs><clipPath id="${id}page"><rect x="16" y="16" width="${w - 32}" height="${h - 32}"/></clipPath>${defs}</defs><rect width="100%" height="100%" fill="${t.paper}"/><g clip-path="url(#${id}page)">${body}${heading}</g><g fill="none" stroke="${t.line}"><rect x="11" y="11" width="${w - 22}" height="${h - 22}" stroke-width=".7"/><rect x="16" y="16" width="${w - 32}" height="${h - 32}" stroke-width="1.4"/></g></svg>`;
  }
  return { id, space, finish, titleBox };
}

// Cubic controls for uniform Catmull–Rom interpolation.
export function curve(p: Point[], closed = false) {
  if (!p.length) return "";
  let d = "M" + xy(p[0]);
  for (let i = 0; i < p.length - (closed ? 0 : 1); i++) {
    const a = p[i - 1] ?? (closed ? p[p.length - 1] : p[0]),
      b = p[i],
      c = p[(i + 1) % p.length],
      e = p[i + 2] ?? (closed ? p[(i + 2) % p.length] : c);
    d +=
      "C" +
      xy([b[0] + (c[0] - a[0]) / 6, b[1] + (c[1] - a[1]) / 6]) +
      " " +
      xy([c[0] - (e[0] - b[0]) / 6, c[1] - (e[1] - b[1]) / 6]) +
      " " +
      xy(c);
  }
  return d + (closed ? "Z" : "");
}
