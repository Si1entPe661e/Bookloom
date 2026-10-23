import { isTauri } from "@tauri-apps/api/core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import App from "../src/App";
import { importNovel } from "../src/core/import";
import { openLibraryBook, saveLibraryBook } from "../src/core/library";
import type { Workspace } from "../src/core/model";
import { loadDraft, saveDraft } from "../src/core/project";
import { runCreation } from "../src/platform/creation";

vi.mock("../src/core/project", async (original) => ({
  ...(await original<typeof import("../src/core/project")>()),
  loadDraft: vi.fn(),
  saveDraft: vi.fn().mockResolvedValue(undefined),
  clearDraft: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../src/core/library", () => ({
  saveLibraryBook: vi.fn().mockResolvedValue(undefined),
  openLibraryBook: vi.fn(),
}));
vi.mock("../src/platform/creation", () => ({ runCreation: vi.fn() }));
type CloseHandler = (event: { preventDefault(): void }) => Promise<void>;
const desktopWindow = vi.hoisted(() => ({
  closeHandlers: new Set<CloseHandler>(),
  destroy: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", async (original) => ({
  ...(await original<typeof import("@tauri-apps/api/core")>()),
  isTauri: vi.fn(() => false),
}));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    onCloseRequested: async (handler: CloseHandler) => {
      desktopWindow.closeHandlers.add(handler);
      return () => desktopWindow.closeHandlers.delete(handler);
    },
  }),
}));
// Child surfaces are replaced by their prop contracts so these tests cover
// App state only.
vi.mock("../src/components/Creation", () => ({
  default: (props: {
    workspace: Workspace;
    progress: string;
    onRun: (options: unknown) => void;
    onAccount: () => void;
    onLibrary: () => void;
  }) => (
    <div>
      <p data-testid="progress">{props.progress}</p>
      <p data-testid="font-size">
        {props.workspace.project.typography.fontSize}
      </p>
      <p data-testid="request-limit">
        {props.workspace.project.production.requestLimit}
      </p>
      <button
        onClick={() =>
          props.onRun({
            readingModel: "fixture",
            imageModel: "fixture",
            reviewModel: "fixture",
            boundaries: [],
            kind: "scene",
            requestLimit: 20,
          })
        }
      >
        stub-run
      </button>
      <button onClick={props.onAccount}>stub-account</button>
      <button onClick={props.onLibrary}>stub-library</button>
    </div>
  ),
}));
vi.mock("../src/components/AccountDialog", () => ({
  default: (props: {
    onConnection: (value: unknown) => void;
    onClose: () => void;
  }) => (
    <button
      onClick={() => {
        props.onConnection({
          executable: "codex",
          accountType: "chatgpt",
          models: [],
          advertisedImageGeneration: null,
          rateLimits: null,
        });
        props.onClose();
      }}
    >
      stub-connect
    </button>
  ),
}));
vi.mock("../src/components/reader/Library", () => ({
  default: (props: { onOpen: (id: string) => void }) => (
    <button onClick={() => props.onOpen("other-book")}>stub-open</button>
  ),
}));
vi.mock("../src/components/reader/Reader", () => ({
  default: (props: {
    workspace: Workspace;
    initialChapterId: string;
    onStudio: (id: string) => void;
  }) => (
    <div>
      <p data-testid="font-size">
        {props.workspace.project.typography.fontSize}
      </p>
      <button onClick={() => props.onStudio(props.initialChapterId)}>
        stub-studio
      </button>
    </div>
  ),
}));
vi.mock("../src/components/EpubPreview", () => ({
  default: () => <p data-testid="sample">sample</p>,
}));

const book = (name: string, text: string) =>
  importNovel(name, new TextEncoder().encode(text));
const draft = () =>
  book("雨舟.txt", "第一章 初见\n林舟穿着灰色旧外套。\n林舟走进码头。");

vi.setConfig({ testTimeout: 15_000 });
let root: Root | undefined;
let container: HTMLDivElement;
const scrollTo = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  "scrollTo",
);
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(isTauri).mockReturnValue(false);
  Object.defineProperty(HTMLElement.prototype, "scrollTo", {
    configurable: true,
    value: vi.fn(),
  });
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  container?.remove();
  document.querySelectorAll("dialog").forEach((d) => d.remove());
  vi.restoreAllMocks();
  localStorage.clear();
  if (scrollTo)
    Object.defineProperty(HTMLElement.prototype, "scrollTo", scrollTo);
  else Reflect.deleteProperty(HTMLElement.prototype, "scrollTo");
});

async function render(surface: "studio" | "library", editor = true) {
  localStorage.setItem("bookloom-surface", surface);
  if (editor) localStorage.setItem("bookloom-creation-editor", "true");
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root!.render(<App />));
}
const button = (name: string) =>
  [...container.querySelectorAll("button")].find(
    (node) =>
      node.textContent === name || node.getAttribute("aria-label") === name,
  )!;
const click = (name: string) => act(async () => button(name).click());
const testId = (id: string) =>
  container.querySelector(`[data-testid="${id}"]`)?.textContent;
// Each tick ends an act scope so React renders before the check runs.
async function settle(check: () => void) {
  const start = Date.now();
  for (;;) {
    await act(async () => {
      await new Promise((done) => setTimeout(done, 20));
    });
    try {
      return check();
    } catch (error) {
      if (Date.now() - start > 5000) throw error;
    }
  }
}
const fontSize = () =>
  container.querySelector<HTMLInputElement>('input[aria-label="字号"]')!.value;
async function type(
  element: HTMLInputElement | HTMLTextAreaElement,
  value: string,
) {
  const setter = Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(element),
    "value",
  )!.set!;
  await act(async () => {
    setter.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const undoKey = (init: KeyboardEventInit = {}) =>
  act(async () => {
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "z", metaKey: true, ...init }),
    );
  });

it("returns to the reading view when a change replaces the EPUB sample", async () => {
  vi.mocked(loadDraft).mockResolvedValue(await draft());
  await render("studio");
  await click("制作样章");
  await settle(() => expect(testId("sample")).toBe("sample"));
  await click("显示设置");
  await type(
    container.querySelector<HTMLInputElement>('input[aria-label="字号"]')!,
    "20",
  );
  expect(testId("sample")).toBeUndefined();
  expect(button("阅读预览").getAttribute("aria-pressed")).toBe("true");
});

it("undoes with ⌘Z only in the studio, without Shift and with no dialog open", async () => {
  const workspace = await draft();
  const original = String(workspace.project.typography.fontSize);
  vi.mocked(loadDraft).mockResolvedValue(workspace);
  await render("studio");
  await click("显示设置");
  await type(
    container.querySelector<HTMLInputElement>('input[aria-label="字号"]')!,
    "20",
  );
  await undoKey({ shiftKey: true });
  expect(fontSize()).toBe("20");
  const dialog = document.createElement("dialog");
  dialog.setAttribute("open", "");
  document.body.append(dialog);
  await undoKey();
  expect(fontSize()).toBe("20");
  dialog.remove();
  await click("开始阅读");
  await undoKey();
  expect(testId("font-size")).toBe("20");
  await click("stub-studio");
  expect(testId("font-size")).toBe("20");
  await undoKey();
  expect(testId("font-size")).toBe(original);
});

it("treats one slider drag as one undo step", async () => {
  const workspace = await draft();
  const original = String(workspace.project.typography.fontSize);
  vi.mocked(loadDraft).mockResolvedValue(workspace);
  await render("studio");
  await click("显示设置");
  for (const value of ["19", "20", "21"])
    await type(
      container.querySelector<HTMLInputElement>('input[aria-label="字号"]')!,
      value,
    );
  await undoKey();
  expect(fontSize()).toBe(original);
});

it("saves a paragraph still being edited when the page is hidden", async () => {
  vi.mocked(loadDraft).mockResolvedValue(await draft());
  await render("studio");
  await click("正文编辑");
  const paragraph = container.querySelector<HTMLTextAreaElement>(
    '[aria-label="第 1 段"]',
  )!;
  paragraph.focus();
  await type(paragraph, "林舟换上了白色衬衣。");
  vi.mocked(saveDraft).mockClear();
  await act(async () => {
    window.dispatchEvent(new Event("pagehide"));
  });
  await settle(() =>
    expect(
      vi.mocked(saveDraft).mock.calls.at(-1)?.[0].project.chapters[0].blocks[0]
        .text,
    ).toBe("林舟换上了白色衬衣。"),
  );
});

it("saves a paragraph still being edited before the desktop window closes", async () => {
  vi.mocked(isTauri).mockReturnValue(true);
  vi.mocked(loadDraft).mockResolvedValue(await draft());
  await render("studio");
  await click("正文编辑");
  const paragraph = container.querySelector<HTMLTextAreaElement>(
    '[aria-label="第 1 段"]',
  )!;
  paragraph.focus();
  await type(paragraph, "林舟换上了白色衬衣。");
  vi.mocked(saveDraft).mockClear();
  vi.mocked(saveLibraryBook).mockClear();
  await settle(() => expect(desktopWindow.closeHandlers.size).toBe(1));
  // Mirrors Window.onCloseRequested: the window is destroyed once the
  // handler settles unless it prevented the close.
  await act(async () => {
    let prevented = false;
    for (const handler of desktopWindow.closeHandlers)
      await handler({ preventDefault: () => (prevented = true) });
    if (!prevented) desktopWindow.destroy();
  });
  expect(desktopWindow.destroy).toHaveBeenCalledOnce();
  const text = (workspace: Workspace | undefined) =>
    workspace?.project.chapters[0].blocks[0].text;
  expect(text(vi.mocked(saveDraft).mock.calls.at(-1)?.[0])).toBe(
    "林舟换上了白色衬衣。",
  );
  expect(text(vi.mocked(saveLibraryBook).mock.calls.at(-1)?.[0])).toBe(
    "林舟换上了白色衬衣。",
  );
  expect(
    vi.mocked(saveLibraryBook).mock.invocationCallOrder.at(-1),
  ).toBeLessThan(desktopWindow.destroy.mock.invocationCallOrder[0]);
});

it("keeps a book opened during startup when the earlier draft finishes loading", async () => {
  const earlier = await draft();
  let finish!: (value: Workspace) => void;
  vi.mocked(loadDraft).mockReturnValue(new Promise((done) => (finish = done)));
  vi.mocked(openLibraryBook).mockRejectedValue(new Error("unavailable"));
  await render("studio");
  const file = new File(
    [new TextEncoder().encode("第一章 开端\n灯塔亮了。")],
    "灯塔.txt",
  );
  const drop = new Event("drop", { bubbles: true, cancelable: true });
  Object.defineProperty(drop, "dataTransfer", { value: { files: [file] } });
  await act(async () => {
    container.firstElementChild!.dispatchEvent(drop);
  });
  await settle(() => expect(container.textContent).toContain("灯塔亮了"));
  await act(async () => finish(earlier));
  await settle(() =>
    expect(vi.mocked(saveLibraryBook)).toHaveBeenCalledWith(earlier),
  );
  expect(container.textContent).toContain("灯塔亮了");
  expect(container.textContent).not.toContain("林舟");
});

it("clears creation progress when another book is opened", async () => {
  vi.mocked(loadDraft).mockResolvedValue(await draft());
  vi.mocked(openLibraryBook).mockResolvedValue(
    await book("灯塔.txt", "第一章 开端\n灯塔亮了。"),
  );
  vi.mocked(runCreation).mockImplementation(async (_options, hooks) => {
    hooks.progress("正在阅读第 1 章");
    return { inserted: 0, requests: 0 };
  });
  await render("studio", false);
  await click("stub-account");
  await click("stub-connect");
  await click("stub-run");
  await settle(() => expect(testId("progress")).toBe("正在阅读第 1 章"));
  await click("stub-library");
  await click("stub-open");
  await settle(() => expect(button("stub-studio")).toBeDefined());
  await click("stub-studio");
  expect(testId("progress")).toBe("");
});

it("keeps the book request limit when a creation run asks for more", async () => {
  const workspace = await draft();
  const limit = workspace.project.production.requestLimit;
  vi.mocked(loadDraft).mockResolvedValue(workspace);
  vi.mocked(runCreation).mockResolvedValue({ inserted: 0, requests: 0 });
  await render("studio", false);
  await click("stub-account");
  await click("stub-connect");
  await click("stub-run");
  await settle(() => expect(vi.mocked(runCreation)).toHaveBeenCalled());
  const hooks = vi.mocked(runCreation).mock.calls[0][1];
  expect(hooks.get()?.project.production.requestLimit).toBe(limit);
  expect(testId("request-limit")).toBe(String(limit));
});

it("starts when browser storage is unavailable", async () => {
  vi.mocked(loadDraft).mockResolvedValue(undefined);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new DOMException("Storage is disabled", "SecurityError");
  });
  await act(async () => root!.render(<App />));
  expect(button("stub-open")).toBeDefined();
});
