import { useEffect, useState } from "react";
import {
  appVersion,
  checkForUpdate,
  installUpdate,
  openRelease,
  updatesAvailable,
  watchUpdate,
  type UpdateState,
} from "../platform/update";

export function useUpdate(
  save: () => Promise<unknown>,
  onError: (message: string) => void,
) {
  const [state, setState] = useState<UpdateState>({ status: "idle" });
  const [version, setVersion] = useState("");
  useEffect(() => watchUpdate(setState), []);
  useEffect(() => {
    void appVersion()
      .then(setVersion)
      .catch(() => {});
  }, []);
  const attempt = async (action: () => Promise<unknown>, message: string) => {
    try {
      await action();
    } catch (error) {
      onError(typeof error === "string" ? error : message);
    }
  };
  return {
    state,
    version,
    available: updatesAvailable(),
    check: () => attempt(checkForUpdate, "检查更新失败，请重试。"),
    // Everything typed so far is saved before the app closes.
    install: () =>
      attempt(async () => {
        await save();
        await installUpdate();
      }, "更新未完成，请重试。"),
    download: () => attempt(openRelease, "无法打开下载页面。"),
  };
}
export type Update = ReturnType<typeof useUpdate>;
