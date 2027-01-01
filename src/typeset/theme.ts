import { z } from "zod";

// The book-level choices of a design. Everything in style.css that should
// follow them is written with var(--name), so the controls in the app and
// Codex change the same thing.

export const bookFonts = {
  song: {
    name: "宋体",
    value:
      '"Songti SC", "STSong", "Noto Serif CJK SC", "Source Han Serif SC", "SimSun", serif',
  },
  kai: {
    name: "楷体",
    value: '"Kaiti SC", "STKaiti", "KaiTi", "BiauKai", "Songti SC", serif',
  },
  fangsong: {
    name: "仿宋",
    value: '"STFangsong", "FangSong", "Songti SC", "SimSun", serif',
  },
  hei: {
    name: "黑体",
    value:
      '"PingFang SC", "Heiti SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif',
  },
  yuan: {
    name: "圆体",
    value:
      '"Yuanti SC", "YouYuan", "PingFang SC", "Microsoft YaHei", sans-serif',
  },
} as const;
export type BookFont = keyof typeof bookFonts;

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, "写成 #rrggbb");
// One of the names above, or a font-family list of its own.
const font = z
  .string()
  .max(300)
  .regex(/^[^;{}<>\\()/]+$/, "写字体名称或 font-family 列表");
export const themeSchema = z
  .object({
    bodyFont: font.default("song"),
    titleFont: font.default("song"),
    size: z.number().min(0.7).max(1.6).default(1),
    lineHeight: z.number().min(1.2).max(2.8).default(1.8),
    paragraphGap: z.number().min(0).max(2).default(0.3),
    indent: z.number().min(0).max(4).default(2),
    align: z.enum(["justify", "left"]).default("justify"),
    paper: color.default("#ffffff"),
    ink: color.default("#24262a"),
    accent: color.default("#52637a"),
    muted: color.default("#7d838c"),
    // More named values for style.css and the drawings.
    extra: z
      .record(
        z.string().regex(/^[a-z][a-z0-9-]{0,30}$/),
        z
          .string()
          .max(200)
          .regex(/^[^;{}<>&"'\\]+$/, "请只写样式值"),
      )
      .refine(
        (extra) =>
          !Object.keys(extra).some((key) =>
            /^(body-font|title-font|size|line-height|paragraph-gap|indent|align|paper|ink|accent|muted)$/.test(
              key,
            ),
          ),
        "请在主题中直接设置已有变量",
      )
      .default({}),
  })
  .strict();
export type Theme = z.infer<typeof themeSchema>;
export const defaultTheme: Theme = themeSchema.parse({});

export const fontValue = (font: string) =>
  Object.hasOwn(bookFonts, font) ? bookFonts[font as BookFont].value : font;

const em = (value: number) => (value ? `${value}em` : "0");
export function themeValues(theme: Theme): Record<string, string> {
  return {
    "body-font": fontValue(theme.bodyFont),
    "title-font": fontValue(theme.titleFont),
    size: em(theme.size),
    "line-height": String(theme.lineHeight),
    "paragraph-gap": em(theme.paragraphGap),
    indent: em(theme.indent),
    align: theme.align,
    paper: theme.paper,
    ink: theme.ink,
    accent: theme.accent,
    muted: theme.muted,
    ...theme.extra,
  };
}
// Readers of old devices do not know custom properties, so the finished book
// carries the values themselves.
export function fillValues(text: string, values: Record<string, string>) {
  const fill = (input: string, depth: number): string =>
    input.replace(
      /var\(\s*--([a-zA-Z0-9-]+)\s*(?:,\s*((?:[^()]|\([^()]*\))*))?\)/g,
      (match, name: string, fallback?: string) => {
        const value = Object.hasOwn(values, name)
          ? values[name]
          : fallback?.trim();
        if (value === undefined) return match;
        return depth ? fill(value, depth - 1) : value;
      },
    );
  return fill(text, 3);
}
export const unknownValues = (text: string, values: Record<string, string>) => [
  ...new Set(
    Array.from(
      text.matchAll(/var\(\s*--([a-zA-Z0-9-]+)\s*\)/g),
      (match) => match[1],
    ).filter((name) => !Object.hasOwn(values, name)),
  ),
];

const channels = (hex: string) => {
  const value = parseInt(hex.slice(1), 16);
  return [value >> 16, (value >> 8) & 255, value & 255];
};
export function luminance(hex: string) {
  const [r, g, b] = channels(hex).map((value) => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export const isDark = (hex: string) => luminance(hex) < 0.25;
export function contrast(a: string, b: string) {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}
export function mix(from: string, to: string, amount: number) {
  const a = channels(from),
    b = channels(to);
  return `#${a
    .map((c, i) =>
      Math.round(c + (b[i] - c) * amount)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}
