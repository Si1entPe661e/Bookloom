import { LoaderCircle } from "lucide-react";
import Dialog from "../ui/Dialog";
import type { Update } from "./useUpdate";

export default function AboutDialog({
  update,
  onClose,
}: {
  update: Update;
  onClose: () => void;
}) {
  const { state } = update;
  const working = state.status === "checking" || state.status === "downloading";
  return (
    <Dialog title="关于 Bookloom" onClose={onClose}>
      <div className="dialog-body about">
        <img src="/bookloom.svg" alt="" width={96} height={96} />
        <h3>Bookloom</h3>
        <p className="muted">{update.version || "网页版"}</p>
        {update.available && (
          <>
            <p className="about-status" role="status">
              {working && <LoaderCircle size={15} className="spinner" />}
              {state.status === "checking"
                ? "正在检查更新…"
                : state.status === "downloading"
                  ? `正在下载 ${state.version}，已完成 ${state.percent}%`
                  : state.status === "latest"
                    ? "已是最新版本"
                    : state.status === "ready"
                      ? `${state.version} 已下载`
                      : state.status === "manual"
                        ? `${state.version} 可以下载`
                        : state.status === "failed"
                          ? state.message
                          : ""}
            </p>
            {state.status === "ready" ? (
              <button
                type="button"
                className="primary-button pill"
                onClick={() => void update.install()}
              >
                重新启动并更新
              </button>
            ) : state.status === "manual" ? (
              <button
                type="button"
                className="primary-button pill"
                onClick={() => void update.download()}
              >
                下载新版本
              </button>
            ) : (
              <button
                type="button"
                className="secondary-button pill"
                disabled={working}
                onClick={() => void update.check()}
              >
                检查更新
              </button>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
