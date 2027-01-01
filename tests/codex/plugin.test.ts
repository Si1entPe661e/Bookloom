import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { afterEach, expect, it, vi } from "vitest";
import { codexHandler } from "../../scripts/dev/codex-plugin";
import { codexHost, CodexError } from "../../src/codex/host";
import type { CodexHost, WireEvent, WireTurn } from "../../src/codex/wire";

const turn: WireTurn = {
  id: "id",
  model: "model",
  instructions: "",
  input: [{ type: "text", text: "test" }],
  tools: [],
  images: false,
  effort: null,
  schema: null,
  minutes: 1,
};
const origin = "http://localhost:1433";
const host = "localhost:1433";

function request(
  headers: Record<string, string | undefined>,
  body: object = { turn },
) {
  const socket = new Socket();
  Object.defineProperties(socket, {
    localPort: { value: 1433 },
    remoteAddress: { value: "127.0.0.1" },
  });
  const req = new IncomingMessage(socket);
  req.method = "POST";
  req.url = "/run";
  req.headers = { "content-type": "application/json", ...headers };
  req.push(Buffer.from(JSON.stringify(body)));
  req.push(null);
  const response = new ServerResponse(req);
  const api = {
    connect: vi.fn(),
    login: vi.fn(),
    cancelLogin: vi.fn(),
    logout: vi.fn(),
    cancel: vi.fn(async () => {}),
    run: vi.fn<CodexHost["run"]>(),
    answer: vi.fn(),
  };
  return { api, response, submit: () => codexHandler(api)(req, response) };
}

it.each([
  { host },
  { host, origin: "null" },
  { host, origin: "http://localhost:1434" },
  { host, origin, "sec-fetch-site": "cross-site" },
  { host: "remote.test:1433", origin: "http://remote.test:1433" },
  { host: "localhost:1434", origin: "http://localhost:1434" },
])(
  "rejects nonlocal or unverified origins before dispatch",
  async (headers) => {
    const { response, submit, api } = request(headers);
    await submit();
    expect(response.statusCode).toBe(403);
    expect(api.run).not.toHaveBeenCalled();
  },
);

it("rejects local file inputs at the HTTP boundary", async () => {
  const { response, submit, api } = request(
    { host, origin },
    {
      turn: { ...turn, input: [{ type: "localImage", path: "/x" }] },
    },
  );
  await submit();
  expect(response.statusCode).toBe(400);
  expect(api.run).not.toHaveBeenCalled();
});

it("cancels on disconnect during streaming", async () => {
  const { response, submit, api } = request({ host, origin });
  api.run.mockImplementation(async (value, emit) => {
    emit({ type: "text", delta: "文" });
    response.emit("close");
    expect(api.cancel).toHaveBeenCalledWith(value.id);
    throw { code: "cancelled", message: "" };
  });
  await submit();
  expect(api.cancel).toHaveBeenCalledOnce();
});

it("ends with a result and leaves completed turns alone", async () => {
  const { response, submit, api } = request({
    host,
    "sec-fetch-site": "same-origin",
  });
  const end = vi.spyOn(response, "end");
  const done = { text: "文", usage: null };
  api.run.mockResolvedValue(done);
  await submit();
  response.emit("close");
  expect(JSON.parse(String(end.mock.calls[0][0]))).toEqual({ done });
  expect(api.cancel).not.toHaveBeenCalled();
});

afterEach(() => vi.unstubAllGlobals());

it("decodes split UTF-8 and multiple NDJSON events in one response", async () => {
  const frames = [
    { type: "text", delta: "书" },
    { type: "image", data: "AQ==" },
  ];
  const done = { text: "书", usage: null };
  const bytes = new TextEncoder().encode(
    [...frames, { done }].map((row) => JSON.stringify(row)).join("\n") + "\n",
  );
  const index = bytes.indexOf(0xe4) + 1;
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.slice(0, index));
      controller.enqueue(bytes.slice(index));
      controller.close();
    },
  });
  vi.stubGlobal("fetch", async () => new Response(body));
  const events: WireEvent[] = [];
  const result = await codexHost().run(turn, (event) => events.push(event));
  expect(result).toEqual(done);
  expect(events).toEqual(frames);
});

it("preserves wire errors and normalizes a missing final frame", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { code: "quota", message: "" } })),
      )
      .mockResolvedValueOnce(new Response("")),
  );
  const api = codexHost();
  await expect(api.run(turn, vi.fn())).rejects.toMatchObject({ code: "quota" });
  const error = await api.run(turn, vi.fn()).catch((reason: unknown) => reason);
  expect(error).toBeInstanceOf(CodexError);
  expect(error).toMatchObject({ code: "disconnected" });
});

it("aborts a pending upload even if the cancel request arrives first", async () => {
  let signal: AbortSignal | undefined;
  vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
    if (path.endsWith("/cancel")) return new Response("null");
    signal = init.signal ?? undefined;
    return new Promise<Response>((_, reject) =>
      signal?.addEventListener("abort", () => reject(signal?.reason)),
    );
  });
  const api = codexHost();
  const pending = api.run(turn, vi.fn());
  await api.cancel(turn.id);
  expect(signal?.aborted).toBe(true);
  await expect(pending).rejects.toMatchObject({ code: "cancelled" });
});

it("passes the turn and event channel to Tauri, preserving command errors", async () => {
  const { clearMocks, mockIPC } = await import("@tauri-apps/api/mocks");
  const { Channel } = await import("@tauri-apps/api/core");
  vi.stubGlobal("isTauri", true);
  const done = { text: "OK", usage: null };
  mockIPC((name, args) => {
    if (name === "codex_answer") throw { code: "invalidInput", message: "" };
    if (
      name !== "codex_run" ||
      !args ||
      !("onEvent" in args) ||
      !(args.onEvent instanceof Channel)
    )
      throw new Error();
    expect(args).toMatchObject({ turn });
    args.onEvent.onmessage({ type: "text", delta: "OK" });
    return done;
  });
  try {
    const api = codexHost();
    const emit = vi.fn();
    await expect(api.run(turn, emit)).resolves.toEqual(done);
    expect(emit).toHaveBeenCalledWith({ type: "text", delta: "OK" });
    await expect(
      api.answer(turn.id, "abc", { ok: true, content: [] }),
    ).rejects.toMatchObject({
      code: "invalidInput",
    });
  } finally {
    clearMocks();
  }
});

it("disables every method outside Tauri and browser development", async () => {
  vi.stubEnv("DEV", false);
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  try {
    const api = codexHost();
    const results = await Promise.allSettled([
      api.connect(null),
      api.login(),
      api.cancelLogin("id"),
      api.logout(),
      api.run(turn, vi.fn()),
      api.answer(turn.id, "1", { ok: true, content: [] }),
      api.cancel(turn.id),
    ]);
    for (const result of results)
      expect(result).toMatchObject({
        status: "rejected",
        reason: { code: "notConnected" },
      });
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllEnvs();
  }
});
