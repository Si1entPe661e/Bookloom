import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { saveBeforeWindowCloses } from "../src/platform/window";

type CloseHandler = (event: { preventDefault(): void }) => Promise<void>;
const desktop = vi.hoisted(() => ({
  handler: undefined as CloseHandler | undefined,
  unlisten: vi.fn(),
  destroy: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    onCloseRequested: async (handler: CloseHandler) => {
      desktop.handler = handler;
      return desktop.unlisten;
    },
  }),
}));

// Mirrors Window.onCloseRequested: the window is destroyed once the handler
// settles unless it prevented the close.
async function requestClose() {
  let prevented = false;
  await desktop.handler!({ preventDefault: () => (prevented = true) });
  if (!prevented) desktop.destroy();
}
async function listening() {
  await vi.waitFor(() => expect(desktop.handler).toBeDefined());
}
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => (resolve = done));
  return { promise, resolve };
}

beforeEach(() => {
  desktop.handler = undefined;
  vi.clearAllMocks();
});
afterEach(() => vi.useRealTimers());

it("keeps the window open until saving finishes", async () => {
  const save = deferred();
  saveBeforeWindowCloses(() => save.promise);
  await listening();
  const closing = requestClose();
  await new Promise((done) => setTimeout(done, 20));
  expect(desktop.destroy).not.toHaveBeenCalled();
  save.resolve();
  await closing;
  expect(desktop.destroy).toHaveBeenCalledOnce();
});

it("still closes the window when saving fails", async () => {
  saveBeforeWindowCloses(() => Promise.reject(new Error("quota")));
  await listening();
  await requestClose();
  expect(desktop.destroy).toHaveBeenCalledOnce();
});

it("closes the window when saving stalls", async () => {
  saveBeforeWindowCloses(() => new Promise(() => {}), 10_000);
  await listening();
  vi.useFakeTimers();
  const closing = requestClose();
  await vi.advanceTimersByTimeAsync(9_000);
  expect(desktop.destroy).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1_000);
  await closing;
  expect(desktop.destroy).toHaveBeenCalledOnce();
});

it("saves once when closing is requested again while saving", async () => {
  const save = deferred();
  const saving = vi.fn(() => save.promise);
  saveBeforeWindowCloses(saving);
  await listening();
  const first = requestClose();
  const second = requestClose();
  save.resolve();
  await Promise.all([first, second]);
  expect(saving).toHaveBeenCalledOnce();
  expect(desktop.destroy).toHaveBeenCalledOnce();
});

it("stops listening when disposed before the listener is ready", async () => {
  const stop = saveBeforeWindowCloses(() => Promise.resolve());
  stop();
  await listening();
  await vi.waitFor(() => expect(desktop.unlisten).toHaveBeenCalledOnce());
});
