import { isTauri } from "@tauri-apps/api/core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import App from "../src/App";
import type { App as AppState } from "../src/app/useApp";
import { importNovel } from "../src/core/import";
import { openLibraryBook, saveLibraryBook } from "../src/core/library";
import type { Workspace } from "../src/core/model";
import { loadDraft, saveDraft } from "../src/core/project";
import { changeTypography } from "../src/core/presets";
import { runCreation } from "../src/platform/creation";
import { templates } from "../src/core/templates";

vi.mock("../src/core/project", async (original) => ({
  ...(await original<typeof import("../src/core/project")>()),
  loadDraft: vi.fn(),
  saveDraft: vi.fn().mockResolvedValue(undefined),
  clearDraft: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../src/core/library", () => ({
  saveLibraryBook: vi.fn().mockResolvedValue(undefined),
  openLibraryBook: vi.fn(),
  loadShelf: vi.fn().mockResolvedValue([]),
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
    isFullscreen: async () => false,
    onResized: async () => () => {},
    onCloseRequested: async (handler: CloseHandler) => {
      desktopWindow.closeHandlers.add(handler);
      return () => desktopWindow.closeHandlers.delete(handler);
    },
  }),
}));
// Child surfaces are replaced by stand-ins that call the app the way they do,
// so these tests cover App state only. Book pages are drawn by foliate-js,
// which jsdom cannot render; the stand-in shows the chapter's text. Editing
// uses the real paragraph fields.
vi.mock("../src/book/BookWindow", async () => {
  const { default: TextEditor } = await import("../src/book/TextEditor");
  return {
    default: ({ app, workspace }: { app: AppState; workspace: Workspace }) => (
      <div>
        <p data-testid="mode">{app.mode}</p>
        <p data-testid="progress">{app.progress}</p>
        <p data-testid="template">{workspace.project.templateId}</p>
        <p data-testid="line-height">
          {workspace.project.typography.lineHeight}
        </p>
        <p data-testid="request-limit">
          {workspace.project.production.requestLimit}
        </p>
        <p data-testid="text">
          {workspace.project.chapters
            .find((c) => c.id === app.chapterId)
            ?.blocks.map((b) => b.text)
            .join("")}
        </p>
        {(["read", "design", "text"] as const).map((mode) => (
          <button key={mode} onClick={() => app.setMode(mode)}>
            {`stub-${mode}`}
          </button>
        ))}
        {templates.map((t) => (
          <button
            key={t.id}
            onClick={() =>
              app.applyProject((project) => ({ ...project, templateId: t.id }))
            }
          >
            {`stub-template-${t.id}`}
          </button>
        ))}
        {[2, 2.1, 2.2].map((lineHeight) => (
          <button
            key={lineHeight}
            onClick={() =>
              app.adjust("lineHeight", (project) =>
                changeTypography(project, { lineHeight }),
              )
            }
          >
            {`stub-line-height-${lineHeight}`}
          </button>
        ))}
        <button
          onClick={() =>
            void app.createIllustrations({
              readingModel: "fixture",
              imageModel: "fixture",
              reviewModel: "fixture",
              boundaries: [],
              kind: "scene",
            } as never)
          }
        >
          stub-run
        </button>
        <button onClick={() => app.setModal("account")}>stub-account</button>
        <button onClick={() => app.setSurface("shelf")}>stub-shelf</button>
        {app.mode === "text" && (
          <TextEditor app={app} project={workspace.project} view="edit" />
        )}
      </div>
    ),
  };
});
vi.mock("../src/shelf/Shelf", () => ({
  default: ({ app }: { app: AppState }) => (
    <button onClick={() => void app.openBook("other-book")}>stub-open</button>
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
const book = (name: string, text: string) =>
  importNovel(name, new TextEncoder().encode(text));
const draft = () =>
  book("雨舟.txt", "第一章 初见\n林舟穿着灰色旧外套。\n林舟走进码头。");
const texts = (workspace: Workspace | undefined) =>
  workspace?.project.chapters.map((c) => c.blocks.map((b) => b.text));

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

async function render(mode: "read" | "design" | "text") {
  localStorage.setItem("bookloom-surface", "book");
  localStorage.setItem("bookloom-mode", mode);
  await start();
}
async function start() {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root!.render(<App />));
}
const button = (name: string) =>
  [...container.querySelectorAll("button")].find(
    (node) => node.textContent === name,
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
// The paragraph editor showing a paragraph of the fixture book.
const paragraphEditor = (text: string) =>
  [...container.querySelectorAll("textarea")].find((t) => t.value === text)!;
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
const lastSaved = (save: typeof saveDraft | typeof saveLibraryBook) =>
  vi.mocked(save).mock.calls.at(-1)?.[0];

it("undoes with ⌘Z outside reading, without Shift and with no dialog open", async () => {
  const workspace = await draft();
  const original = workspace.project.templateId;
  const chosen = templates.find((t) => t.id !== original)!.id;
  vi.mocked(loadDraft).mockResolvedValue(workspace);
  await render("design");
  await click(`stub-template-${chosen}`);
  await settle(() =>
    expect(lastSaved(saveDraft)?.project.templateId).toBe(chosen),
  );
  await undoKey({ shiftKey: true });
  expect(testId("template")).toBe(chosen);
  const dialog = document.createElement("dialog");
  dialog.setAttribute("open", "");
  document.body.append(dialog);
  await undoKey();
  expect(testId("template")).toBe(chosen);
  dialog.remove();
  await click("stub-read");
  await undoKey();
  expect(testId("template")).toBe(chosen);
  await click("stub-design");
  await undoKey();
  expect(testId("template")).toBe(original);
  await settle(() =>
    expect(lastSaved(saveDraft)?.project.templateId).toBe(original),
  );
});

it("undoes a dragged slider in one step", async () => {
  const workspace = await draft();
  const before = workspace.project.typography.lineHeight;
  const revisions = workspace.project.revisions?.length;
  vi.mocked(loadDraft).mockResolvedValue(workspace);
  await render("design");
  for (const value of [2, 2.1, 2.2]) await click(`stub-line-height-${value}`);
  expect(testId("line-height")).toBe("2.2");
  await settle(() =>
    expect(lastSaved(saveDraft)?.project.typography.lineHeight).toBe(2.2),
  );
  if (revisions !== undefined)
    expect(lastSaved(saveDraft)?.project.revisions).toHaveLength(revisions + 1);
  await undoKey();
  expect(testId("line-height")).toBe(String(before));
});

it("opens a book for reading, also when another one was left in the editor", async () => {
  vi.mocked(loadDraft).mockResolvedValue(await draft());
  vi.mocked(openLibraryBook).mockResolvedValue(
    await book("灯塔.txt", "第一章 开端\n灯塔亮了。"),
  );
  await render("text");
  expect(testId("mode")).toBe("text");
  await click("stub-shelf");
  await click("stub-open");
  await settle(() => expect(testId("text")).toBe("灯塔亮了。"));
  expect(testId("mode")).toBe("read");
});

it("reopens at the place earlier versions left", async () => {
  vi.mocked(loadDraft).mockResolvedValue(await draft());
  for (const [stored, mode] of [
    [{ "bookloom-surface": "reader" }, "read"],
    [{ "bookloom-surface": "studio" }, "design"],
    [
      {
        "bookloom-surface": "studio",
        "bookloom-creation-tab": "illustrations",
      },
      "pictures",
    ],
    [
      { "bookloom-surface": "studio", "bookloom-creation-editor": "true" },
      "text",
    ],
  ] as const) {
    localStorage.clear();
    for (const [key, value] of Object.entries(stored))
      localStorage.setItem(key, value);
    await start();
    expect(testId("mode")).toBe(mode);
    await act(async () => root?.unmount());
    container.remove();
  }
});

it("saves a paragraph still being edited when the page is hidden", async () => {
  const workspace = await draft();
  const paragraph = workspace.project.chapters[0].blocks[0];
  const edited = `${paragraph.text}后来换了衣服。`;
  vi.mocked(loadDraft).mockResolvedValue(workspace);
  await render("text");
  const editor = paragraphEditor(paragraph.text);
  editor.focus();
  await type(editor, edited);
  vi.mocked(saveDraft).mockClear();
  await act(async () => {
    window.dispatchEvent(new Event("pagehide"));
  });
  await settle(() =>
    expect(lastSaved(saveDraft)?.project.chapters[0].blocks[0]).toMatchObject({
      id: paragraph.id,
      text: edited,
    }),
  );
});

it("saves a paragraph still being edited before the desktop window closes", async () => {
  vi.mocked(isTauri).mockReturnValue(true);
  const workspace = await draft();
  const paragraph = workspace.project.chapters[0].blocks[0];
  const edited = `${paragraph.text}后来换了衣服。`;
  vi.mocked(loadDraft).mockResolvedValue(workspace);
  await render("text");
  const editor = paragraphEditor(paragraph.text);
  editor.focus();
  await type(editor, edited);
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
  const text = (w: Workspace | undefined) => w?.project.chapters[0].blocks[0];
  expect(text(lastSaved(saveDraft))).toMatchObject({
    id: paragraph.id,
    text: edited,
  });
  expect(text(lastSaved(saveLibraryBook))).toMatchObject({
    id: paragraph.id,
    text: edited,
  });
  expect(
    vi.mocked(saveLibraryBook).mock.invocationCallOrder.at(-1),
  ).toBeLessThan(desktopWindow.destroy.mock.invocationCallOrder[0]);
});

it("keeps a book opened during startup when the earlier draft finishes loading", async () => {
  const earlier = await draft();
  const dropped = "第一章 开端\n灯塔亮了。";
  const expected = texts(await book("灯塔.txt", dropped));
  let finish!: (value: Workspace) => void;
  vi.mocked(loadDraft).mockReturnValue(new Promise((done) => (finish = done)));
  vi.mocked(openLibraryBook).mockRejectedValue(new Error("unavailable"));
  await render("read");
  const file = new File([new TextEncoder().encode(dropped)], "灯塔.txt");
  const drop = new Event("drop", { bubbles: true, cancelable: true });
  Object.defineProperty(drop, "dataTransfer", { value: { files: [file] } });
  await act(async () => {
    container.firstElementChild!.dispatchEvent(drop);
  });
  const shown = expected![0].join("");
  await settle(() => expect(testId("text")).toBe(shown));
  await act(async () => finish(earlier));
  // The earlier draft is kept in the library, but the opened book stays active.
  await settle(() =>
    expect(vi.mocked(saveLibraryBook)).toHaveBeenCalledWith(earlier),
  );
  await settle(() => expect(texts(lastSaved(saveDraft))).toEqual(expected));
  expect(
    vi
      .mocked(saveDraft)
      .mock.calls.some(([w]) => w.project.id === earlier.project.id),
  ).toBe(false);
  expect(testId("text")).toBe(shown);
});

it("clears creation progress when another book is opened", async () => {
  const progress = "正在阅读第 1 章";
  vi.mocked(loadDraft).mockResolvedValue(await draft());
  vi.mocked(openLibraryBook).mockResolvedValue(
    await book("灯塔.txt", "第一章 开端\n灯塔亮了。"),
  );
  vi.mocked(runCreation).mockImplementation(async (_options, hooks) => {
    hooks.progress(progress);
    return { inserted: 0, requests: 0 };
  });
  await render("design");
  await click("stub-account");
  await click("stub-connect");
  await click("stub-run");
  await settle(() => expect(testId("progress")).toBe(progress));
  await click("stub-shelf");
  await click("stub-open");
  await settle(() => expect(testId("text")).toBe("灯塔亮了。"));
  expect(testId("progress")).toBe("");
});

it("keeps the book request limit when a creation run asks for more", async () => {
  const workspace = await draft();
  const limit = workspace.project.production.requestLimit;
  vi.mocked(loadDraft).mockResolvedValue(workspace);
  vi.mocked(runCreation).mockResolvedValue({ inserted: 0, requests: 0 });
  await render("design");
  await click("stub-account");
  await click("stub-connect");
  await click("stub-run");
  await settle(() => expect(vi.mocked(runCreation)).toHaveBeenCalled());
  const [, hooks] = vi.mocked(runCreation).mock.calls[0];
  expect(hooks.get()?.project.production.requestLimit).toBe(limit);
  expect(testId("request-limit")).toBe(String(limit));
});

it("starts when browser storage is unavailable", async () => {
  vi.mocked(loadDraft).mockResolvedValue(undefined);
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new DOMException("Storage is disabled", "SecurityError");
  });
  await start();
  expect(button("stub-open")).toBeDefined();
});
