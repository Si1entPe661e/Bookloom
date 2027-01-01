import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import type { CodexHost, WireError, WireEvent, WireResult } from "./wire";

export class CodexError extends Error {
  readonly code: WireError["code"];

  constructor({ code, message }: WireError) {
    super(message);
    this.name = "CodexError";
    this.code = code;
  }
}

const codes = new Set<string>([
  "notInstalled",
  "notConnected",
  "notSignedIn",
  "loginFailed",
  "browserFailed",
  "busy",
  "invalidInput",
  "invalidImage",
  "rejected",
  "quota",
  "cancelled",
  "timeout",
  "disconnected",
  "failed",
] satisfies WireError["code"][]);

function isWireError(value: unknown): value is WireError {
  return (
    !!value &&
    typeof value === "object" &&
    "code" in value &&
    typeof value.code === "string" &&
    codes.has(value.code) &&
    "message" in value &&
    typeof value.message === "string"
  );
}

async function checked<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    throw new CodexError(
      isWireError(error)
        ? error
        : {
            code: "disconnected",
            message: "Codex 连接已断开，请重新连接。",
          },
    );
  }
}

async function post(method: string, args: object, signal?: AbortSignal) {
  const response = await fetch("/__codex/" + method, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(args),
    mode: "same-origin",
    redirect: "error",
    signal,
  });
  if (!response.ok) throw (await response.json()).error;
  return response;
}

async function stream(
  response: Response,
  emit: (event: WireEvent) => void,
): Promise<WireResult> {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split("\n");
      buffer = done ? "" : lines.pop()!;
      for (const line of lines) {
        if (!line) continue;
        const frame: WireEvent | { error: WireError } | { done: WireResult } =
          JSON.parse(line);
        if ("error" in frame) throw frame.error;
        if ("done" in frame) return frame.done;
        emit(frame);
      }
      if (done) throw new Error();
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export function codexHost(): CodexHost {
  const desktop = isTauri();
  if (!desktop && (!import.meta.env.DEV || typeof window === "undefined")) {
    const unavailable = async (): Promise<never> => {
      throw new CodexError({
        code: "notConnected",
        message: "请在桌面应用中连接 Codex。",
      });
    };
    return {
      connect: unavailable,
      login: unavailable,
      cancelLogin: unavailable,
      logout: unavailable,
      run: unavailable,
      answer: unavailable,
      cancel: unavailable,
    };
  }
  const requests = new Map<string, AbortController>();
  function call<T>(
    method: keyof CodexHost,
    args: Record<string, unknown> = {},
  ): Promise<T> {
    return checked(async () => {
      if (desktop)
        return invoke<T>(
          method === "cancelLogin" ? "codex_cancel_login" : "codex_" + method,
          args,
        );
      return (await post(method, args)).json();
    });
  }
  return {
    connect: (path) => call("connect", { path }),
    login: () => call("login"),
    cancelLogin: (loginId) => call("cancelLogin", { loginId }),
    logout: () => call("logout"),
    run: (turn, emit) =>
      checked(async () => {
        if (desktop) {
          const onEvent = new Channel<WireEvent>(emit);
          return invoke<WireResult>("codex_run", { turn, onEvent });
        }
        const controller = new AbortController();
        requests.set(turn.id, controller);
        try {
          return await stream(
            await post("run", { turn }, controller.signal),
            emit,
          );
        } finally {
          requests.delete(turn.id);
        }
      }),
    answer: (turn, callId, answer) =>
      call("answer", { turn, call: callId, answer }),
    cancel(turn) {
      // The cancel POST can overtake a large upload.
      requests
        .get(turn)
        ?.abort(
          new CodexError({ code: "cancelled", message: "已取消本次任务。" }),
        );
      return call<void>("cancel", { turn });
    },
  };
}
