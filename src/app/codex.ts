import { CodexError, codexHost } from "../codex/host";
import type { WireConnection } from "../codex/wire";
import { notify, reason } from "./notify";
import { preferences } from "./preferences";
import { createStore } from "./store";

// The ChatGPT subscription everything made on request runs on.
export type AccountStatus =
  | "unknown"
  | "connecting"
  | "ready"
  | "signedOut"
  | "signingIn"
  | "missing"
  | "failed";
interface Account {
  status: AccountStatus;
  connection?: WireConnection;
  message: string;
}
export const account = createStore<Account>({ status: "unknown", message: "" });

let connecting: Promise<boolean> | undefined;
let login = "";

// Whether Codex can be used now. Asked for quietly when a book opens and again
// when something is requested.
export function connect(quiet = true): Promise<boolean> {
  connecting ??= (async () => {
    const before = account.get();
    if (before.status !== "ready")
      account.set({ status: "connecting", message: "" });
    try {
      const connection = await codexHost().connect(
        preferences.get().codexPath.trim() || null,
      );
      const ready = connection.accountType === "chatgpt";
      account.set({
        status: ready ? "ready" : "signedOut",
        connection,
        message: "",
      });
      return ready;
    } catch (error) {
      const code = error instanceof CodexError ? error.code : "failed";
      const message = reason(error, "无法连接 Codex，请稍后再试。");
      account.set({
        status:
          code === "notInstalled"
            ? "missing"
            : code === "notSignedIn"
              ? "signedOut"
              : "failed",
        connection: undefined,
        message,
      });
      if (!quiet) notify(message, { tone: "error" });
      return false;
    } finally {
      connecting = undefined;
    }
  })();
  return connecting;
}

export async function signIn() {
  try {
    if (!account.get().connection && account.get().status !== "signedOut")
      if (await connect(false)) return;
    if (account.get().status === "missing") return;
    login = (await codexHost().login()).loginId;
    account.set({ status: "signingIn", message: "" });
    const current = login;
    // The browser finishes the sign-in; the account appears here when it has.
    for (let i = 0; i < 150 && login === current; i++) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      if (login !== current) return;
      const connection = await codexHost()
        .connect(preferences.get().codexPath.trim() || null)
        .catch(() => undefined);
      if (login === current && connection?.accountType === "chatgpt") {
        login = "";
        account.set({ status: "ready", connection, message: "" });
        return;
      }
    }
    if (login === current) await cancelSignIn();
  } catch (error) {
    login = "";
    account.set({
      status: "signedOut",
      message: reason(error, "登录没有完成，请再试一次。"),
    });
  }
}
export async function cancelSignIn() {
  const current = login;
  login = "";
  account.set({ status: "signedOut", message: "" });
  if (current)
    await codexHost()
      .cancelLogin(current)
      .catch(() => {});
}
export async function signOut() {
  try {
    await codexHost().logout();
    account.set({ status: "signedOut", connection: undefined, message: "" });
  } catch (error) {
    notify(reason(error, "没有退出登录，请稍后再试。"), { tone: "error" });
  }
}

export function chosenModel() {
  const models = account.get().connection?.models || [];
  const { model, effort } = preferences.get();
  const found =
    models.find((item) => item.id === model) ||
    models.find((item) => item.isDefault) ||
    models[0];
  return {
    model: found?.id || "",
    effort: found?.efforts.includes(effort) ? effort : undefined,
  };
}
