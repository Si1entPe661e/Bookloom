import { z } from "zod";

// Which file the reader shows: the imported EPUB itself, or the book Bookloom makes.
export type ReaderEdition = "source" | "made";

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
  // A highlight can span paragraphs and needs the full quote to reanchor.
  quote: z.string().default(""),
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
  fraction,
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

const key = (id: string) => `bookloom-reading:${id}`;
const record = z.record(z.string(), z.unknown()).catch({});
const earlier = (value: unknown) =>
  value && typeof value === "object" && "cfi" in value ? undefined : value;

function items<T>(schema: z.ZodType<T>, value: unknown): T[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const parsed = schema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}

// A place with a CFI also fits the old schema, which would silently strip it.
function oldItems<T>(schema: z.ZodType<T>, value: unknown) {
  return Array.isArray(value) ? items(schema, value.filter(earlier)) : [];
}

export function readReadingState(id: string): ReadingState {
  let stored: unknown;
  try {
    stored = JSON.parse(localStorage.getItem(key(id)) || "{}");
  } catch {
    return readingStateSchema.parse({});
  }
  // Recover each field and each list item independently, including records
  // saved again before paragraph addresses were converted.
  const current = record.parse(stored);
  const pending = record.parse(current.legacy);
  const legacy: LegacyReading = {
    location:
      legacyLocationSchema.safeParse(earlier(current.location)).data ??
      legacyLocationSchema.safeParse(earlier(pending.location)).data,
    bookmarks: [
      ...oldItems(legacyBookmarkSchema, pending.bookmarks),
      ...oldItems(legacyBookmarkSchema, current.bookmarks),
    ],
    annotations: [
      ...oldItems(legacyAnnotationSchema, pending.annotations),
      ...oldItems(legacyAnnotationSchema, current.annotations),
    ],
  };
  const hasLegacy =
    legacy.location || legacy.bookmarks.length || legacy.annotations.length;
  return {
    location: positionSchema.safeParse(current.location).data,
    progress: fraction.safeParse(current.progress).data ?? 0,
    finished: z.boolean().safeParse(current.finished).data ?? false,
    lastRead: z.string().safeParse(current.lastRead).data ?? "",
    bookmarks: items(bookmarkSchema, current.bookmarks),
    annotations: items(annotationSchema, current.annotations),
    ...(hasLegacy ? { legacy } : {}),
  };
}

export function writeReadingState(id: string, state: ReadingState) {
  localStorage.setItem(key(id), JSON.stringify(state));
}

export function removeReadingState(id: string) {
  localStorage.removeItem(key(id));
}
