import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import AccountDialog from "../src/components/AccountDialog";
import type { CodexConnection } from "../src/platform/codex";

const bridge = vi.hoisted(() => ({
  logoutCodex: vi.fn(),
  connectCodex: vi.fn(),
}));
vi.mock("../src/platform/codex", async (original) => ({
  ...(await original<typeof import("../src/platform/codex")>()),
  ...bridge,
}));
vi.mock("../src/platform/files", async (original) => ({
  ...(await original<typeof import("../src/platform/files")>()),
  isTauri: () => true,
}));

it("退出登录后刷新连接，界面回到未登录，可以换另一个账户登录", async () => {
  const account = {
    executable: "/opt/homebrew/bin/codex",
    models: [],
    advertisedImageGeneration: true,
    rateLimits: null,
  };
  const signedIn: CodexConnection = {
    ...account,
    accountType: "chatgpt",
    email: "reader@example.com",
    plan: "free",
  };
  const signedOut: CodexConnection = {
    ...account,
    accountType: null,
    email: null,
    plan: null,
  };
  const order: string[] = [];
  bridge.logoutCodex.mockImplementation(async () => void order.push("logout"));
  bridge.connectCodex.mockImplementation(async () => {
    order.push("connect");
    return signedOut;
  });
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom has no modal dialogs.
  HTMLDialogElement.prototype.showModal = () => undefined;
  HTMLDialogElement.prototype.close = () => undefined;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const onConnection = vi.fn<(value: CodexConnection) => void>();
  const render = (connection: CodexConnection) =>
    act(async () =>
      root.render(
        <AccountDialog
          connection={connection}
          onConnection={onConnection}
          onClose={() => undefined}
        />,
      ),
    );
  const button = (label: string) =>
    [...container.querySelectorAll("button")].find(
      (b) => b.textContent === label,
    );
  try {
    await render(signedIn);
    expect(container.textContent).toContain(signedIn.email);
    expect(button("登录 ChatGPT")).toBeUndefined();
    await act(async () => button("退出登录")!.click());
    // The credential store is cleared before the connection is read again.
    expect(order).toEqual(["logout", "connect"]);
    expect(onConnection).toHaveBeenLastCalledWith(signedOut);
    await render(onConnection.mock.lastCall![0]);
    expect(button("退出登录")).toBeUndefined();
    expect(button("登录 ChatGPT")).toBeDefined();
    expect(container.textContent).not.toContain(signedIn.email);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
