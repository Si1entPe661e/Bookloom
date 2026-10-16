import { z } from "zod";
import type { Project } from "./model";

export const readerSettingsSchema = z.object({
  typographyVersion: z.literal(2).default(2),
  theme: z
    .enum([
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
    .default("light"),
  font: z.enum(["wenkai", "serif", "sans", "kai"]).default("wenkai"),
  fontSize: z.number().min(14).max(36).default(22),
  fontWeight: z.number().int().min(100).max(900).default(400),
  lineHeight: z.number().min(1.4).max(2.6).default(1.6),
  paragraphGap: z.number().min(0).max(2).default(1),
  width: z.number().min(520).max(1400).default(1000),
  mode: z.enum(["paged", "scroll"]).default("paged"),
  columns: z.enum(["one", "two"]).default("two"),
  indent: z.boolean().default(true),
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
export type ReaderTheme = (typeof readerThemes)[keyof typeof readerThemes];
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
const locationSchema = z.object({
  chapterId: z.string(),
  blockId: z.string().default(""),
  offset: z.number().int().min(0).default(0),
  fraction: z.number().min(0).max(1).default(0),
});
export type ReadingLocation = z.infer<typeof locationSchema>;
const rangeSchema = z.object({
  blockId: z.string(),
  start: z.number().int().min(0),
  end: z.number().int().min(0),
  quote: z.string(),
});
export type HighlightRange = z.infer<typeof rangeSchema>;
const bookmarkSchema = locationSchema.extend({
  id: z.string(),
  label: z.string(),
  createdAt: z.string(),
});
const annotationSchema = z.object({
  id: z.string(),
  chapterId: z.string(),
  ranges: z.array(rangeSchema),
  quote: z.string(),
  note: z.string().max(10000),
  color: z.enum(["yellow", "green", "blue", "pink"]),
  createdAt: z.string(),
});
export type ReaderAnnotation = z.infer<typeof annotationSchema>;
export const readingStateSchema = z.object({
  location: locationSchema.optional(),
  progress: z.number().min(0).max(1).default(0),
  finished: z.boolean().default(false),
  lastRead: z.string().default(""),
  bookmarks: z.array(bookmarkSchema).default([]),
  annotations: z.array(annotationSchema).default([]),
});
export type ReadingState = z.infer<typeof readingStateSchema>;
export function readSettings(): ReaderSettings {
  try {
    const stored: unknown = JSON.parse(
      localStorage.getItem("bookloom-reader-settings") || "{}",
    );
    if (stored && typeof stored === "object" && !Array.isArray(stored)) {
      const old = stored as Record<string, unknown>;
      // Update the previous factory typography once; preserve deliberate font,
      // size, theme, and layout choices on all subsequent launches.
      if (
        old.typographyVersion === undefined &&
        old.font === "serif" &&
        (old.fontSize ?? 20) === 20 &&
        (old.lineHeight ?? 1.9) === 1.9 &&
        (old.paragraphGap ?? 0.7) === 0.7
      ) {
        return readerSettingsSchema.parse({
          ...old,
          typographyVersion: 2,
          font: "wenkai",
          fontSize: 22,
          lineHeight: 1.6,
          paragraphGap: 1,
        });
      }
    }
    return readerSettingsSchema.parse(stored);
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
  const parsed = readingStateSchema.safeParse(stored);
  if (parsed.success) return parsed.data;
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
  return {
    location: field(locationSchema.optional(), record.location, undefined),
    progress: field(z.number().min(0).max(1), record.progress, 0),
    finished: field(z.boolean(), record.finished, false),
    lastRead: field(z.string(), record.lastRead, ""),
    bookmarks: items(bookmarkSchema, record.bookmarks),
    annotations: items(annotationSchema, record.annotations),
  };
}
export function writeReadingState(id: string, state: ReadingState) {
  localStorage.setItem(`bookloom-reading:${id}`, JSON.stringify(state));
}
export function resolveLocation(
  project: Project,
  location?: ReadingLocation,
): ReadingLocation {
  const chapter =
    project.chapters.find((c) => c.id === location?.chapterId) ||
    project.chapters[0];
  const block = chapter.blocks.find((b) => b.id === location?.blockId);
  return {
    chapterId: chapter.id,
    blockId: block?.id || "",
    offset: block ? Math.min(location?.offset || 0, block.text.length) : 0,
    fraction: chapter.id === location?.chapterId ? location.fraction : 0,
  };
}
export interface ReaderSearchResult {
  chapterId: string;
  chapterTitle: string;
  blockId: string;
  offset: number;
  text: string;
  before: string;
  match: string;
  after: string;
}
export function searchBook(project: Project, query: string, limit = 200) {
  const needle = query.trim();
  const results: ReaderSearchResult[] = [];
  if (!needle) return results;
  const pattern = new RegExp(
    needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
    "giu",
  );
  for (const chapter of project.chapters) {
    for (const block of chapter.blocks) {
      for (const match of block.text.matchAll(pattern)) {
        const offset = match.index;
        results.push({
          chapterId: chapter.id,
          chapterTitle: chapter.title,
          blockId: block.id,
          offset,
          text: block.text,
          before: block.text.slice(Math.max(0, offset - 28), offset),
          match: match[0],
          after: block.text.slice(
            offset + needle.length,
            offset + needle.length + 52,
          ),
        });
        if (results.length >= limit) return results;
      }
    }
  }
  return results;
}

// Ignore ranges whose source text has changed, rather than highlighting a different passage.
export function annotationSegments(
  text: string,
  blockId: string,
  annotations: ReaderAnnotation[],
) {
  const ranges = annotations.flatMap((a) =>
    a.ranges
      .filter(
        (r) =>
          r.blockId === blockId &&
          r.end > r.start &&
          text.slice(r.start, r.end) === r.quote,
      )
      .map((r) => ({ ...r, annotation: a })),
  );
  const boundaries = [
    ...new Set([0, text.length, ...ranges.flatMap((r) => [r.start, r.end])]),
  ].sort((a, b) => a - b);
  return boundaries.slice(0, -1).map((start, i) => ({
    text: text.slice(start, boundaries[i + 1]),
    start,
    annotation: [...ranges]
      .reverse()
      .find((r) => r.start <= start && r.end >= boundaries[i + 1])?.annotation,
  }));
}
