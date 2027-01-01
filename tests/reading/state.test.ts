import { afterEach, expect, it } from "vitest";
import {
  readReadingState,
  readingStateSchema,
  removeReadingState,
  writeReadingState,
} from "../../src/reading/state";

const seed = (data: unknown) =>
  localStorage.setItem("bookloom-reading:a", JSON.stringify(data));
const place = {
  cfi: "epubcfi(/6/4!/4/2/1:0)",
  edition: "made",
  fraction: 0.5,
  quote: "海风",
  chapterId: "chapter",
} as const;
const createdAt = "2026-10-01T00:00:00.000Z";
const bookmark = { ...place, id: "b", label: "第一章", createdAt };
const note = {
  ...place,
  id: "n",
  note: "保留",
  label: "第一章",
  color: "yellow",
  style: "underline",
  createdAt,
} as const;
const location = {
  chapterId: "chapter",
  blockId: "p",
  offset: 3,
  fraction: 0.2,
};
const oldBookmark = { ...location, id: "old", label: "序", createdAt };
const oldNote = {
  id: "pink",
  chapterId: "chapter",
  ranges: [{ blockId: "p", start: 0, end: 2, quote: "海风" }],
  quote: "海风",
  note: "",
  color: "pink",
  createdAt,
};
afterEach(() => localStorage.clear());

it("recovers a default state from unreadable data", () => {
  for (const value of ["{broken", "null", "false", "[]"]) {
    localStorage.setItem("bookloom-reading:a", value);
    expect(readReadingState("a")).toEqual(readingStateSchema.parse({}));
  }
});

it("round-trips each book independently without duplicating current places as legacy records", () => {
  const state = {
    location: place,
    progress: 0.5,
    finished: true,
    lastRead: createdAt,
    bookmarks: [bookmark],
    annotations: [note],
  };
  writeReadingState("a", state);
  writeReadingState("b", state);
  expect(readReadingState("a")).toEqual(state);
  removeReadingState("a");
  expect(readReadingState("a")).toEqual(readingStateSchema.parse({}));
  expect(readReadingState("b")).toEqual(state);
});

it("clamps fractions without losing the place", () => {
  seed({
    progress: 1.03,
    location: { ...place, fraction: 1.04 },
    bookmarks: [{ ...bookmark, fraction: -0.001 }],
  });
  const state = readReadingState("a");
  expect(state.progress).toBe(1);
  expect(state.location).toEqual({ ...place, fraction: 1 });
  expect(state.bookmarks[0].fraction).toBe(0);
});

it("keeps good items of both generations through a restart before conversion", () => {
  seed({
    progress: 0.4,
    finished: "?",
    lastRead: 1,
    location,
    bookmarks: [oldBookmark, null, bookmark],
    annotations: [note, { ...note, color: "orange" }, oldNote],
  });
  const state = readReadingState("a");
  expect(state.location).toBeUndefined();
  expect(state).toEqual({
    progress: 0.4,
    finished: false,
    lastRead: "",
    bookmarks: [bookmark],
    annotations: [note],
    legacy: {
      location,
      bookmarks: [oldBookmark],
      annotations: [{ ...oldNote, color: "red" }],
    },
  });
  writeReadingState("a", state);
  expect(readReadingState("a")).toEqual(state);
});

it("recovers individual legacy records even inside a damaged pending conversion", () => {
  seed({
    location: place,
    legacy: {
      location: null,
      bookmarks: [null, oldBookmark],
      annotations: [oldNote, {}],
    },
  });
  expect(readReadingState("a")).toMatchObject({
    location: place,
    legacy: {
      bookmarks: [oldBookmark],
      annotations: [{ ...oldNote, color: "red" }],
    },
  });
});

it("keeps long highlights and their notes intact", () => {
  const long = { ...note, quote: "海风".repeat(300) };
  seed({ annotations: [long] });
  expect(readReadingState("a").annotations).toEqual([long]);
});
