import { z } from "zod";
import type { Project } from "./model";

export const readerSettingsSchema = z.object({
  typographyVersion: z.literal(3).default(3),
  // "auto" keeps the page the book was made with, and turns dark with the app.
  theme: z
    .enum([
      "auto",
      "light",
      "gray",
      "sepia",
      "green",
      "cherry",
      "sky",
      "solarized",
      "dark",
      "gruvbox",
      "nord",
      "contrast",
    ])
    .default("auto"),
  font: z.enum(["wenkai", "serif", "sans", "kai"]).default("wenkai"),
  fontSize: z.number().min(14).max(36).default(22),
  fontWeight: z.number().int().min(100).max(900).default(400),
  lineHeight: z.number().min(1.2).max(2.6).default(1.6),
  paragraphGap: z.number().min(0).max(2).default(1),
  indent: z.boolean().default(true),
  justify: z.boolean().default(true),
  // Readest's defaults: the book's own fonts, layout and colours apply unless
  // the reader chooses to override them.
  overrideFont: z.boolean().default(false),
  overrideLayout: z.boolean().default(false),
  overrideColor: z.boolean().default(false),
  mode: z.enum(["paged", "scroll"]).default("paged"),
  columns: z.enum(["one", "two"]).default("two"),
  columnWidth: z.number().min(400).max(1200).default(720),
  margin: z.number().min(0).max(120).default(44),
  gap: z.number().min(0).max(20).default(5),
  animated: z.boolean().default(false),
});
export type ReaderSettings = z.infer<typeof readerSettingsSchema>;
export const defaultReaderSettings = readerSettingsSchema.parse({});
// Readest's built-in palettes: page, text, the two darker tiers for panels and selection, and accent.
export const readerThemes = {
  light: {
    name: "明亮",
    paper: "#ffffff",
    ink: "#171717",
    panel: "#f2f2f2",
    line: "#e0e0e0",
    muted: "#5d5d5d",
    active: "#e0e0e0",
    primary: "#0066cc",
    dark: false,
  },
  gray: {
    name: "灰色",
    paper: "#e0e0e0",
    ink: "#222222",
    panel: "#d3d3d3",
    line: "#c1c1c1",
    muted: "#5b5b5b",
    active: "#c1c1c1",
    primary: "#4488cc",
    dark: false,
  },
  sepia: {
    name: "纸色",
    paper: "#f1e8d0",
    ink: "#5b4636",
    panel: "#ebdebc",
    line: "#e3d1a1",
    muted: "#7a6653",
    active: "#e3d1a1",
    primary: "#008b8b",
    dark: false,
  },
  green: {
    name: "护眼",
    paper: "#d7dbbd",
    ink: "#232c16",
    panel: "#cdd2ac",
    line: "#bfc595",
    muted: "#4f573e",
    active: "#bfc595",
    primary: "#177b4d",
    dark: false,
  },
  cherry: {
    name: "樱桃",
    paper: "#f0d1d5",
    ink: "#4e1609",
    panel: "#eabec3",
    line: "#e1a3ab",
    muted: "#74423b",
    active: "#e1a3ab",
    primary: "#de3838",
    dark: false,
  },
  sky: {
    name: "天空",
    paper: "#cedef5",
    ink: "#262d48",
    panel: "#b9d0f1",
    line: "#9bbceb",
    muted: "#4e586f",
    active: "#9bbceb",
    primary: "#2d53e5",
    dark: false,
  },
  solarized: {
    name: "日光",
    paper: "#fdf6e3",
    ink: "#586e75",
    panel: "#fbeecb",
    line: "#f9e4aa",
    muted: "#6f7f7f",
    active: "#f9e4aa",
    primary: "#268bd2",
    dark: false,
  },
  dark: {
    name: "夜间",
    paper: "#222222",
    ink: "#e0e0e0",
    panel: "#2f2f2f",
    line: "#414141",
    muted: "#a7a7a7",
    active: "#414141",
    primary: "#77bbee",
    dark: true,
  },
  gruvbox: {
    name: "暖褐",
    paper: "#282828",
    ink: "#ebdbb2",
    panel: "#353535",
    line: "#474747",
    muted: "#b0a589",
    active: "#474747",
    primary: "#83a598",
    dark: true,
  },
  nord: {
    name: "北境",
    paper: "#2e3440",
    ink: "#d8dee9",
    panel: "#39404f",
    line: "#485164",
    muted: "#a5abb6",
    active: "#485164",
    primary: "#88c0d0",
    dark: true,
  },
  contrast: {
    name: "高对比",
    paper: "#000000",
    ink: "#ffffff",
    panel: "#0d0d0d",
    line: "#2b2b2b",
    muted: "#b2b2b2",
    active: "#2b2b2b",
    primary: "#88ccee",
    dark: true,
  },
} as const;
export type ReaderTheme = {
  name: string;
  paper: string;
  ink: string;
  panel: string;
  line: string;
  muted: string;
  active: string;
  primary: string;
  dark: boolean;
};
export const readerFonts = {
  wenkai: {
    name: "霞鹜文楷屏幕版",
    value: '"LXGW WenKai GB Screen", "Noto Sans SC Variable", sans-serif',
  },
  serif: {
    name: "宋体",
    value: '"Songti SC", "Noto Serif CJK SC", "SimSun", Georgia, serif',
  },
  sans: {
    name: "Noto 黑体",
    value:
      '"Inter", "Noto Sans SC Variable", "PingFang SC", "Microsoft YaHei", sans-serif',
  },
  kai: { name: "楷体", value: '"Kaiti SC", "STKaiti", "KaiTi", serif' },
} as const;
export const highlightColors = {
  yellow: "#facc15",
  red: "#f87171",
  green: "#4ade80",
  blue: "#60a5fa",
  violet: "#a78bfa",
} as const;
export type HighlightColor = keyof typeof highlightColors;
export type HighlightStyle = "highlight" | "underline" | "squiggly";
// Which file the reader shows: the imported EPUB itself, or the book Bookloom makes.
export type ReaderEdition = "source" | "made";

// A saved place in the book. The CFI locates it in the edition it was made
// in; the quote and chapter let the reader find it again after an edit or in
// the other edition.
// foliate-js can report a fraction slightly past the end; a place is never lost for it.
const fraction = z
  .number()
  .transform((value) => Math.min(1, Math.max(0, value)))
  .default(0);
const positionSchema = z.object({
  cfi: z.string(),
  edition: z.enum(["source", "made"]),
  fraction,
  quote: z.string().max(400).default(""),
  chapterId: z.string().default(""),
});
export type ReadingPosition = z.infer<typeof positionSchema>;
const bookmarkSchema = positionSchema.extend({
  id: z.string(),
  label: z.string(),
  createdAt: z.string(),
});
export type ReaderBookmark = z.infer<typeof bookmarkSchema>;
const annotationSchema = positionSchema.extend({
  id: z.string(),
  label: z.string().default(""),
  note: z.string().max(10000),
  color: z.enum(["yellow", "red", "green", "blue", "violet"]),
  style: z.enum(["highlight", "underline", "squiggly"]).default("highlight"),
  createdAt: z.string(),
});
export type ReaderAnnotation = z.infer<typeof annotationSchema>;

// Positions saved by the earlier reader, which addressed paragraphs directly.
const legacyLocationSchema = z.object({
  chapterId: z.string(),
  blockId: z.string().default(""),
  offset: z.number().int().min(0).default(0),
  fraction: z.number().min(0).max(1).default(0),
});
export type LegacyLocation = z.infer<typeof legacyLocationSchema>;
const legacyBookmarkSchema = legacyLocationSchema.extend({
  id: z.string(),
  label: z.string(),
  createdAt: z.string(),
});
const legacyAnnotationSchema = z.object({
  id: z.string(),
  chapterId: z.string(),
  ranges: z.array(
    z.object({
      blockId: z.string(),
      start: z.number().int().min(0),
      end: z.number().int().min(0),
      quote: z.string(),
    }),
  ),
  quote: z.string(),
  note: z.string().max(10000),
  // "red" is how the reader writes a converted "pink" back before conversion.
  color: z
    .enum(["yellow", "green", "blue", "pink", "red"])
    .transform((c) => (c === "pink" ? "red" : c)),
  createdAt: z.string(),
});
export type LegacyAnnotation = z.infer<typeof legacyAnnotationSchema>;
export const legacySchema = z.object({
  location: legacyLocationSchema.optional(),
  bookmarks: z.array(legacyBookmarkSchema).default([]),
  annotations: z.array(legacyAnnotationSchema).default([]),
});
export type LegacyReading = z.infer<typeof legacySchema>;

export const readingStateSchema = z.object({
  location: positionSchema.optional(),
  progress: fraction,
  finished: z.boolean().default(false),
  lastRead: z.string().default(""),
  bookmarks: z.array(bookmarkSchema).default([]),
  annotations: z.array(annotationSchema).default([]),
  legacy: legacySchema.optional(),
});
export type ReadingState = z.infer<typeof readingStateSchema>;
// Settings saved by earlier versions, brought up to the current one step by step.
function upgradeSettings(old: Record<string, unknown>) {
  let next = old;
  if (next.typographyVersion === undefined) {
    // Update the previous factory typography once; preserve deliberate font,
    // size, theme, and layout choices on all subsequent launches.
    const factory =
      next.font === "serif" &&
      (next.fontSize ?? 20) === 20 &&
      (next.lineHeight ?? 1.9) === 1.9 &&
      (next.paragraphGap ?? 0.7) === 0.7;
    next = {
      ...next,
      typographyVersion: 2,
      ...(factory && {
        font: "wenkai",
        fontSize: 22,
        lineHeight: 1.6,
        paragraphGap: 1,
      }),
    };
  }
  if (next.typographyVersion === 2) {
    // Books now show their own fonts and spacing until the reader picks others,
    // so choices that were already made have to be marked as such.
    const d = defaultReaderSettings;
    const chose = (key: keyof ReaderSettings) =>
      next[key] !== undefined && next[key] !== d[key];
    next = {
      ...next,
      typographyVersion: 3,
      theme: next.theme === "light" ? "auto" : next.theme,
      overrideFont: !!next.overrideFont || chose("font"),
      overrideLayout:
        !!next.overrideLayout ||
        chose("lineHeight") ||
        chose("paragraphGap") ||
        chose("indent") ||
        chose("justify"),
    };
  }
  return next;
}
export function readSettings(): ReaderSettings {
  try {
    const stored: unknown = JSON.parse(
      localStorage.getItem("bookloom-reader-settings") || "{}",
    );
    const settings =
      stored && typeof stored === "object" && !Array.isArray(stored)
        ? upgradeSettings(stored as Record<string, unknown>)
        : stored;
    return readerSettingsSchema.parse(settings);
  } catch {
    return { ...defaultReaderSettings };
  }
}
export function readReadingState(id: string): ReadingState {
  let stored: unknown;
  try {
    stored = JSON.parse(localStorage.getItem(`bookloom-reading:${id}`) || "{}");
  } catch {
    return readingStateSchema.parse({});
  }
  // One unreadable field must not discard the book's other bookmarks and notes,
  // because the reader writes the recovered state back.
  const record =
    stored && typeof stored === "object" && !Array.isArray(stored)
      ? (stored as Record<string, unknown>)
      : {};
  const field = <T>(schema: z.ZodType<T>, value: unknown, fallback: T) => {
    const result = schema.safeParse(value);
    return result.success ? result.data : fallback;
  };
  const items = <T>(schema: z.ZodType<T>, value: unknown) =>
    Array.isArray(value)
      ? value.flatMap((item) => {
          const result = schema.safeParse(item);
          return result.success ? [result.data] : [];
        })
      : [];
  const previous = field(legacySchema, record.legacy, {
    bookmarks: [],
    annotations: [],
  });
  // Earlier records keep their paragraph addresses until the reader converts
  // them. A current place also passes the earlier schema, which would drop its
  // CFI, so places that have one are left out.
  const earlier = (value: unknown) =>
    value && typeof value === "object" && "cfi" in value ? undefined : value;
  const legacy: LegacyReading = {
    location:
      field(
        legacyLocationSchema.optional(),
        earlier(record.location),
        undefined,
      ) ?? previous.location,
    bookmarks: [
      ...previous.bookmarks,
      ...items(
        legacyBookmarkSchema,
        Array.isArray(record.bookmarks) ? record.bookmarks.map(earlier) : [],
      ),
    ],
    annotations: [
      ...previous.annotations,
      ...items(legacyAnnotationSchema, record.annotations),
    ],
  };
  const hasLegacy =
    !!legacy.location || legacy.bookmarks.length || legacy.annotations.length;
  return {
    location: field(positionSchema.optional(), record.location, undefined),
    progress: field(fraction, record.progress, 0),
    finished: field(z.boolean(), record.finished, false),
    lastRead: field(z.string(), record.lastRead, ""),
    bookmarks: items(bookmarkSchema, record.bookmarks),
    annotations: items(annotationSchema, record.annotations),
    ...(hasLegacy ? { legacy } : {}),
  };
}
export function writeReadingState(id: string, state: ReadingState) {
  localStorage.setItem(`bookloom-reading:${id}`, JSON.stringify(state));
}
