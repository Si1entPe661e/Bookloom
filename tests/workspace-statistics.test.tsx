import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import App from "../src/App";
import * as model from "../src/core/model";
import { importNovel } from "../src/core/import";
import { loadDraft } from "../src/core/project";

vi.mock("../src/core/project", async (original) => ({
  ...(await original<typeof import("../src/core/project")>()),
  loadDraft: vi.fn(),
  saveDraft: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../src/core/library", () => ({
  saveLibraryBook: vi.fn().mockResolvedValue(undefined),
  loadShelf: vi.fn().mockResolvedValue([]),
}));

afterEach(() => vi.restoreAllMocks());

// The controls that change the view alone, found by their accessible names.
const controls = {
  original: "对照原文",
  hideChapters: "收起侧栏",
  showChapters: "展开侧栏",
};

it("keeps chapter word counts when only the view changes", async () => {
  localStorage.setItem("bookloom-surface", "book");
  localStorage.setItem("bookloom-mode", "text");
  // Chapters differ in length so each count can be matched to its chapter.
  const text = Array.from(
    { length: 30 },
    (_, i) =>
      `第${i + 1}章 远行${i + 1}\n${"海风掠过灯塔，他们继续前行。\n".repeat(20 + i)}`,
  ).join("\n");
  const workspace = await importNovel(
    "statistics.txt",
    new TextEncoder().encode(text),
  );
  const chapters = workspace.project.chapters;
  const words = new Map(chapters.map((c) => [c.id, model.chapterWords(c)]));
  vi.mocked(loadDraft).mockResolvedValue(workspace);
  const count = vi.spyOn(model, "chapterWords");
  const scrollTo = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    "scrollTo",
  );
  Object.defineProperty(HTMLElement.prototype, "scrollTo", {
    configurable: true,
    value: vi.fn(),
  });
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const button = (name: string) =>
    [...container.querySelectorAll("button")].find(
      (node) =>
        node.textContent === name || node.getAttribute("aria-label") === name,
    )!;
  // Each chapter's entry in the chapter list, found by its title.
  const chapterEntry = (title: string) =>
    [...container.querySelectorAll("nav button")].find(
      (node) => node.querySelector("span")?.textContent === title,
    );
  const expectCounts = () => {
    for (const chapter of chapters)
      expect(chapterEntry(chapter.title)?.textContent).toContain(
        `${words.get(chapter.id)} 字`,
      );
  };
  try {
    await act(async () => root.render(<App />));
    expectCounts();
    expect(count).toHaveBeenCalled();
    count.mockClear();
    await act(async () => button(controls.original).click());
    expect(count).not.toHaveBeenCalled();
    expectCounts();
    await act(async () => button(controls.hideChapters).click());
    await act(async () => button(controls.showChapters).click());
    expectCounts();
  } finally {
    await act(async () => root.unmount());
    container.remove();
    localStorage.removeItem("bookloom-surface");
    localStorage.removeItem("bookloom-mode");
    localStorage.removeItem("bookloom-active-book");
    if (scrollTo)
      Object.defineProperty(HTMLElement.prototype, "scrollTo", scrollTo);
    else Reflect.deleteProperty(HTMLElement.prototype, "scrollTo");
    (
      globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = false;
  }
});
