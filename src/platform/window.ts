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
