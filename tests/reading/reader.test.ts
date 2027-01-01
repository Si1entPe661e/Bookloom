import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readReadingState, writeReadingState } from "../../src/reading/state";

vi.mock("foliate-js/view.js", () => ({}));
vi.mock("foliate-js/overlayer.js", () => ({ Overlayer: {} }));
vi.mock("foliate-js/footnotes.js", () => ({
  FootnoteHandler: class extends EventTarget {},
}));
const { Reader } = await import("../../src/reading/reader");

const saved = {
  ...readReadingState("none"),
  progress: 0.4,
  lastRead: "2026-12-31T00:00:00.000Z",
};
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});
const mounted = (id: string) => {
  const reader = new Reader(id);
  reader.mount(document.createElement("div"), document.createElement("div"));
  return reader;
};

it("leaves the saved place and marks alone when it has nothing new to save", () => {
  const unused = new Reader("book");
  const open = mounted("book");
  writeReadingState("book", saved);
  dispatchEvent(new Event("pagehide"));
  unused.dispose();
  open.dispose();
  expect(readReadingState("book")).toEqual(saved);
});

it("saves a mark when the window closes before the usual moment", () => {
  const reader = mounted("book");
  reader.annotate({
    kind: "selection",
    cfi: "",
    quote: "灯亮了",
    point: { chapterId: "one" },
    box: { left: 0, top: 0, right: 0, bottom: 0 },
  });
  dispatchEvent(new Event("pagehide"));
  expect(readReadingState("book").annotations).toMatchObject([
    { quote: "灯亮了", chapterId: "one" },
  ]);
  reader.dispose();
});
