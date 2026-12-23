import { useState } from "react";
import { LoaderCircle } from "lucide-react";
import Dialog from "../ui/Dialog";
import {
  cancelCodexLogin,
  connectCodex,
  loginCodex,
  logoutCodex,
  planLabel,
  usageLabel,
  type CodexConnection,
} from "../platform/codex";
import { isTauri } from "../platform/files";

export default function AccountDialog({
  connection,
  onConnection,
  onClose,
}: {
  connection?: CodexConnection;
  onConnection: (value: CodexConnection) => void;
  onClose: () => void;
}) {
  const [path, setPath] = useState(
    connection?.executable || localStorage.getItem("bookloom-codex-path") || "",
  );
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [loginId, setLoginId] = useState<string>();
  const signedIn = connection?.accountType === "chatgpt";
  async function connect() {
    setBusy("正在连接…");
    setMessage("");
    try {
      const result = await connectCodex(path);
      onConnection(result);
      localStorage.setItem("bookloom-codex-path", result.executable);
      if (result.accountType === "chatgpt") {
        setLoginId(undefined);
        setMessage("已连接 ChatGPT 订阅账户。");
      } else setMessage("请登录 ChatGPT 订阅账户。");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "连接失败。");
    } finally {
      setBusy("");
    }
  }
  async function login() {
    setBusy("正在打开登录页…");
    setMessage("");
    try {
      if (loginId) await cancelCodexLogin(loginId);
      const result = await loginCodex();
      setLoginId(result.loginId);
      setMessage("在浏览器中完成登录后，点击「刷新连接」。");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "登录失败。");
    } finally {
      setBusy("");
    }
  }
  async function logout() {
    setBusy("正在退出登录…");
    setMessage("");
    try {
      await logoutCodex();
      onConnection(await connectCodex(path));
      setMessage("已退出登录。");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "退出登录失败。");
    } finally {
      setBusy("");
    }
  }
  async function cancelLogin() {
    if (!loginId) return;
    setBusy("正在取消登录…");
    try {
      await cancelCodexLogin(loginId);
      setLoginId(undefined);
      setMessage("已取消登录。");
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "无法取消登录，请重新连接。",
      );
    } finally {
      setBusy("");
    }
  }
  return (
    <Dialog title="账户与模型" onClose={onClose}>
      <div className="dialog-body account-body">
        <div className="account-heading">
          <div>
            <h3>ChatGPT</h3>
            {signedIn && connection.email && (
              <p className="account-email">{connection.email}</p>
            )}
          </div>
          <span>
            {signedIn ? planLabel(connection.plan) || "已登录" : "未登录"}
          </span>
        </div>
        {!isTauri() ? (
          <p>请在 Bookloom 桌面版连接订阅账户。</p>
        ) : (
          <>
            <details>
              <summary>Codex 路径</summary>
              <label className="field-label">
                可执行文件
                <input
                  aria-label="Codex 可执行文件"
                  value={path}
                  placeholder="自动查找"
                  onChange={(e) => setPath(e.target.value)}
                />
              </label>
            </details>
            <div className="account-actions">
              <button
                className="primary-button"
                disabled={!!busy}
                onClick={() => void connect()}
              >
                {busy ? <LoaderCircle size={15} className="spin" /> : null}
                {connection ? "刷新连接" : "连接 ChatGPT"}
              </button>
              {connection && !signedIn && (
                <button
                  className="secondary-button"
                  disabled={!!busy}
                  onClick={() => void login()}
                >
                  登录 ChatGPT
                </button>
              )}
              {signedIn && (
                <button
                  className="secondary-button"
                  disabled={!!busy}
                  onClick={() => void logout()}
                >
                  退出登录
                </button>
              )}
            </div>
            {loginId && (
              <button
                className="quiet-button"
                disabled={!!busy}
                onClick={() => {
                  void cancelLogin();
                }}
              >
                取消登录
              </button>
            )}
          </>
        )}
        {message && <p role="status">{message}</p>}
        <dl className="account-capabilities">
          <div>
            <dt>文本分析</dt>
            <dd>
              {signedIn
                ? connection.verifiedTextModels?.length
                  ? "可用"
                  : "尚未使用"
                : "未连接"}
            </dd>
          </div>
          <div>
            <dt>图片生成</dt>
            <dd>
              {!signedIn
                ? "未连接"
                : connection.verifiedImageModels?.length
                  ? "可用"
                  : connection.plan === "free"
                    ? "免费版不可用"
                    : "尚未使用"}
            </dd>
          </div>
          <div>
            <dt>订阅额度</dt>
            <dd>{usageLabel(connection)}</dd>
          </div>
        </dl>
      </div>
      <footer className="dialog-actions">
        <button className="secondary-button" onClick={onClose}>
          完成
        </button>
      </footer>
    </Dialog>
  );
}
