import { invoke, isTauri } from "@tauri-apps/api/core";

/** What the desktop app knows about newer versions of itself. */
export type UpdateState =
  | { status: "idle" | "checking" | "latest" }
  | { status: "downloading"; version: string; percent: number }
  // Downloaded and checked; restarting puts it in place.
  | { status: "ready"; version: string }
  // This copy of the app cannot replace itself; the user downloads it.
  | { status: "manual"; version: string; url: string }
  | { status: "failed"; message: string };

export const updatesAvailable = isTauri;
export const appVersion = async () => {
  if (!isTauri()) return "";
  const { getVersion } = await import("@tauri-apps/api/app");
  return getVersion();
};
export const checkForUpdate = () => invoke<void>("check_update");
/** Closes the app, puts the downloaded version in place and opens it. */
export const installUpdate = () => invoke<void>("install_update");
export const openRelease = () => invoke<void>("open_release");

export function watchUpdate(onChange: (state: UpdateState) => void) {
  if (!isTauri()) return () => {};
  let stopped = false;
  let unlisten: (() => void) | undefined;
  void import("@tauri-apps/api/event")
    .then(({ listen }) =>
      listen<UpdateState>("update-state", (event) => onChange(event.payload)),
    )
    .then(async (stop) => {
      if (stopped) return stop();
      unlisten = stop;
      const now = await invoke<UpdateState>("update_state");
      if (!stopped) onChange(now);
    })
    .catch(() => {});
  return () => {
    stopped = true;
    unlisten?.();
  };
}
