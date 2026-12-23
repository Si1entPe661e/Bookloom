import { isTauri } from "@tauri-apps/api/core";

/**
 * Runs `save` when the desktop window is asked to close, including when the
 * app quits, and closes the window once it settles. A save that stalls for
 * `timeout` ms no longer holds the window open.
 */
export function saveBeforeWindowCloses(
  save: () => Promise<unknown>,
  timeout = 10_000,
): () => void {
  if (!isTauri()) return () => {};
  let stopped = false;
  let unlisten: (() => void) | undefined;
  let saving: Promise<unknown> | undefined;
  void import("@tauri-apps/api/window")
    .then(({ getCurrentWindow }) =>
      getCurrentWindow().onCloseRequested(async (event) => {
        // A repeated request leaves closing to the first one.
        if (saving) {
          event.preventDefault();
          return;
        }
        let timer: ReturnType<typeof setTimeout> | undefined;
        saving = Promise.race([
          save().catch(() => {}),
          new Promise((done) => (timer = setTimeout(done, timeout))),
        ]);
        try {
          await saving;
        } finally {
          clearTimeout(timer);
          saving = undefined;
        }
      }),
    )
    .then((stop) => {
      if (stopped) stop();
      else unlisten = stop;
    })
    .catch(() => {});
  return () => {
    stopped = true;
    unlisten?.();
  };
}

const withWindow = (
  action: (window: import("@tauri-apps/api/window").Window) => Promise<unknown>,
) => {
  if (!isTauri()) return;
  void import("@tauri-apps/api/window")
    .then(({ getCurrentWindow }) => action(getCurrentWindow()))
    .catch(() => {});
};
/** Moves the desktop window with the pointer that is pressed now. */
export const dragWindow = () => withWindow((w) => w.startDragging());
/** Double-clicking a title bar fills the screen, or returns to the old size. */
export const zoomWindow = () => withWindow((w) => w.toggleMaximize());

/**
 * Marks the page while the window's own buttons sit inside its header bar,
 * which is so on macOS except in full screen.
 */
export function trackWindowButtons(): () => void {
  if (!isTauri() || !navigator.userAgent.includes("Mac")) return () => {};
  let stopped = false;
  let unlisten: (() => void) | undefined;
  withWindow(async (w) => {
    const update = async () => {
      const full = await w.isFullscreen();
      if (!stopped)
        document.documentElement.toggleAttribute("data-window-buttons", !full);
    };
    await update();
    const stop = await w.onResized(() => void update().catch(() => {}));
    if (stopped) stop();
    else unlisten = stop;
  });
  return () => {
    stopped = true;
    unlisten?.();
  };
}

/** Calls back with the id of a chosen item of the macOS menu bar. */
export function onMenu(choose: (id: string) => void): () => void {
  if (!isTauri()) return () => {};
  let stopped = false;
  let unlisten: (() => void) | undefined;
  void import("@tauri-apps/api/event")
    .then(({ listen }) =>
      listen<string>("menu", (event) => choose(event.payload)),
    )
    .then((stop) => {
      if (stopped) stop();
      else unlisten = stop;
    })
    .catch(() => {});
  return () => {
    stopped = true;
    unlisten?.();
  };
}
