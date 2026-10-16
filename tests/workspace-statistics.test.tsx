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
}));

afterEach(() => vi.restoreAllMocks());

it("keeps chapter word counts when only the view or inspector changes", async () => {
  localStorage.setItem("bookloom-surface", "studio");
  localStorage.setItem("bookloom-creation-editor", "true");
  const text = Array.from(
    { length: 30 },
    (_, i) =>
      `第${i + 1}章 远行\n${"海风掠过灯塔，他们继续前行。\n".repeat(40)}`,
  ).join("\n");
  const workspace = await importNovel(
    "statistics.txt",
    new TextEncoder().encode(text),
  );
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
  try {
    await act(async () => root.render(<App />));
    expect(container.querySelectorAll(".chapter-item")).toHaveLength(30);
    expect(
      container.querySelector(".chapter-item-text")?.textContent,
    ).toContain("480 字");
    expect(count).toHaveBeenCalled();
    count.mockClear();
    const button = (name: string) =>
      [...container.querySelectorAll("button")].find(
        (node) =>
          node.textContent === name || node.getAttribute("aria-label") === name,
      )!;
    await act(async () => button("原文对照").click());
    await act(async () => button("显示设置")?.click());
    await act(async () => button("关闭设置").click());
    expect(count).not.toHaveBeenCalled();
    expect(
      container.querySelector(".chapter-item-text")?.textContent,
    ).toContain("480 字");
  } finally {
    await act(async () => root.unmount());
    container.remove();
    localStorage.removeItem("bookloom-surface");
    localStorage.removeItem("bookloom-creation-editor");
    localStorage.removeItem("bookloom-active-book");
    if (scrollTo)
      Object.defineProperty(HTMLElement.prototype, "scrollTo", scrollTo);
    else Reflect.deleteProperty(HTMLElement.prototype, "scrollTo");
    (
      globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = false;
  }
});
