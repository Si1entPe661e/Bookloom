import childProcess, { type ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, expect, it, vi } from "vitest";
import { createCodexHost } from "../../scripts/dev/codex-host";
import type { WireEvent, WireTurn } from "../../src/codex/wire";

const turn: WireTurn = {
  id: "local",
  model: "test",
  instructions: "test",
  input: [{ type: "text", text: "test" }],
  tools: [{ name: "find", parameters: { type: "object" }, description: "" }],
  images: false,
  effort: "low",
  schema: null,
  minutes: 1,
};
const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

function appServer() {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const kill = vi.fn();
  const spawn = vi.spyOn(childProcess, "spawn").mockReturnValue(
    Object.assign(new EventEmitter(), {
      stdin,
      stdout,
      kill,
    }) as unknown as ChildProcess,
  );
  const writes: {
    method?: string;
    params: Record<string, unknown>;
    id: number;
  }[] = [];
  const send = (frame: object) => stdout.write(JSON.stringify(frame) + "\n");
  const event = (method: string, params: object, id?: number) =>
    send({
      method,
      params: { threadId: "thread1", turnId: "remote1", ...params },
      id,
    });
  let threads = 0;
  stdin.on("data", (data: Buffer) => {
    const message = JSON.parse(data.toString());
    writes.push(message);
    const { method, id } = message;
    if (!method || method === "initialized" || method === "turn/start") return;
    let result: object = {};
    if (method === "account/read") result = { account: { type: "chatgpt" } };
    if (method === "config/read")
      result = { config: { mcp_servers: { local: {} } } };
    if (method === "model/list")
      result = {
        data: ["test", "other/test"].map((model) => ({
          id: model,
          model,
          isDefault: true,
          supportedReasoningEfforts: [],
        })),
      };
    if (method === "thread/start")
      result = { thread: { id: "thread" + ++threads } };
    send({ id, result });
  });
  const calls = (method: string) =>
    writes.filter((row) => row.method === method);
  async function start(count = 1) {
    await vi.waitFor(() => expect(calls("turn/start")).toHaveLength(count));
    calls("turn/start").forEach(({ id }, i) =>
      send({ id, result: { turn: { id: "remote" + (i + 1) } } }),
    );
  }
  function finish(index = 1, items: object[] = []) {
    event("turn/completed", {
      threadId: "thread" + index,
      turnId: "remote" + index,
      turn: { id: "remote" + index, status: "completed", items },
    });
  }
  return { event, writes, start, calls, finish, spawn };
}

const host = createCodexHost({ executable: "bookloom-mock-cli" });
afterEach(() => {
  host.close();
  vi.restoreAllMocks();
});

it("filters models, commentary and duplicate pictures, counts all tool rounds", async () => {
  const cli = appServer();
  const connection = await host.connect(null);
  expect(connection.models.map((row) => row.id)).toEqual(["test"]);
  const events: WireEvent[] = [];
  const result = host.run({ ...turn, images: true }, (event) =>
    events.push(event),
  );
  await cli.start();
  for (const phase of ["commentary", "final_answer"]) {
    cli.event("item/started", {
      item: { type: "agentMessage", phase, id: phase },
    });
    cli.event("item/agentMessage/delta", { itemId: phase, delta: phase });
  }
  const total = { inputTokens: 10, outputTokens: 3, totalTokens: 13 };
  cli.event("thread/tokenUsage/updated", {
    tokenUsage: { total, last: { totalTokens: 4 } },
  });
  const item = { type: "imageGeneration", id: "a", result: png };
  cli.event("item/completed", { item });
  cli.finish(1, [item, { ...item, id: "b" }]);
  await expect(result).resolves.toEqual({ text: "final_answer", usage: total });
  expect(events).toEqual([
    { type: "text", delta: "final_answer" },
    { type: "image", data: png },
    { type: "image", data: png },
  ]);
});

it("isolates four turns in one process and interrupts only the cancelled startup", async () => {
  const cli = appServer();
  await host.connect(null);
  await host.connect(null);
  expect(cli.spawn.mock.calls.length).toBe(1);
  const runs = Array.from({ length: 4 }, (_, i) =>
    host.run({ ...turn, id: String(i) }, vi.fn()),
  );
  await expect(host.run(turn, vi.fn())).rejects.toMatchObject({ code: "busy" });
  await vi.waitFor(() => expect(cli.calls("turn/start")).toHaveLength(4));
  await host.cancel("1");
  await expect(runs[1]).rejects.toMatchObject({ code: "cancelled" });
  await cli.start(4);
  for (const n of [1, 3, 4]) cli.finish(n);
  await Promise.all([runs[0], runs[2], runs[3]]);
  expect(cli.calls("turn/interrupt").map((row) => row.params)).toEqual([
    { threadId: "thread2", turnId: "remote2" },
  ]);
  expect(cli.calls("thread/start")[0].params).toMatchObject({
    approvalPolicy: "never",
    ephemeral: true,
    environments: [],
    config: {
      web_search: "disabled",
      mcp_servers: { local: { enabled: false } },
      features: { image_generation: false },
      permissions: { bookloom_analysis: { network: { enabled: false } } },
    },
  });
});

it("only dispatches registered tool calls once and answers the server request ID", async () => {
  const cli = appServer();
  await host.connect(null);
  const events: WireEvent[] = [];
  const result = host.run(turn, (event) => events.push(event));
  await cli.start();
  const args = { callId: "abc", tool: "find", arguments: {} };
  cli.event("item/tool/call", { ...args, namespace: "other" }, 201);
  cli.event("item/tool/call", args, 202);
  cli.event("item/tool/call", args, 203);
  cli.event("item/commandExecution/requestApproval", {}, 204);
  await vi.waitFor(() =>
    expect(cli.writes.some((row) => row.id === 203)).toBe(true),
  );
  expect(events).toHaveLength(1);
  await host.answer(turn.id, "abc", {
    ok: true,
    content: [{ type: "image", url: "data:image/png;base64," + png }],
  });
  expect(cli.writes.find((row) => row.id === 202)).toMatchObject({
    result: {
      success: true,
      contentItems: [
        { type: "inputImage", imageUrl: "data:image/png;base64," + png },
      ],
    },
  });
  cli.finish();
  await result;
});

it("rejects invalid input images before starting a turn", async () => {
  const cli = appServer();
  await host.connect(null);
  const result = host.run(
    { ...turn, input: [{ type: "image", url: "data:image/png;base64,AAAA" }] },
    vi.fn(),
  );
  await expect(result).rejects.toMatchObject({ code: "invalidImage" });
  expect(cli.calls("thread/start")).toHaveLength(0);
});
