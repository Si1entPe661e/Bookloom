import { describe, expect, it, vi } from "vitest";
import { runTurn, type Tool, type TurnRequest } from "../../src/codex/client";
import type {
  CodexHost,
  WireAnswer,
  WireEvent,
  WireResult,
  WireTurn,
} from "../../src/codex/wire";

function fakeHost() {
  const runs: {
    turn: WireTurn;
    emit(event: WireEvent): void;
    finish(result: WireResult): void;
  }[] = [];
  const answers: { turn: string; call: string; answer: WireAnswer }[] = [];
  const host = {
    connect: vi.fn(),
    login: vi.fn(),
    cancelLogin: vi.fn(),
    logout: vi.fn(),
    cancel: vi.fn(async (_id: string) => {}),
    run(turn: WireTurn, emit: (event: WireEvent) => void) {
      return new Promise<WireResult>((finish) =>
        runs.push({ turn, emit, finish }),
      );
    },
    async answer(turn: string, call: string, answer: WireAnswer) {
      answers.push({ turn, call, answer });
    },
  } satisfies CodexHost;
  return { runs, answers, host };
}

const base: TurnRequest = {
  model: "test",
  instructions: "test",
  input: [{ type: "text", text: "test" }],
};
const lookup = {
  name: "lookup",
  description: "lookup",
  parameters: { type: "object" },
};
const call = {
  type: "tool",
  call: "1",
  name: "lookup",
  arguments: { page: 2 },
} as const;
const end = {
  text: "结果",
  usage: { inputTokens: 4, outputTokens: 2, totalTokens: 6 },
};

describe("runTurn", () => {
  it("sends tool schemas and options, then answers with text and image data", async () => {
    const { runs, answers, host } = fakeHost();
    const url = "data:image/png;base64,AQID";
    const signal = new AbortController().signal;
    const run = vi.fn(async () => ({ images: [url], text: "page 2" }));
    const onTool = vi.fn();
    const options = {
      effort: "low",
      minutes: 3,
      images: true,
      schema: { type: "object" },
    };
    const result = runTurn(
      { ...base, ...options, signal, tools: [{ ...lookup, run }], onTool },
      host,
    );
    const { turn, emit, finish } = runs[0];
    expect(turn).toEqual({
      ...base,
      ...options,
      id: expect.any(String),
      tools: [lookup],
    });
    emit(call);
    await vi.waitFor(() => expect(answers).toHaveLength(1));
    expect(run).toHaveBeenCalledWith(call.arguments, signal);
    expect(onTool).toHaveBeenCalledWith("lookup", call.arguments);
    expect(answers[0]).toEqual({
      turn: turn.id,
      call: call.call,
      answer: {
        ok: true,
        content: [
          { type: "text", text: "page 2" },
          { type: "image", url },
        ],
      },
    });
    finish(end);
    await expect(result).resolves.toEqual({ ...end, images: [] });
  });

  it("returns thrown errors to Codex and truncates only oversized output", async () => {
    const { runs, answers, host } = fakeHost();
    const prefix = "文".repeat(60_000);
    const run: Tool["run"] = ({ page }) => {
      if (page === 2) throw new Error("missing");
      return page === 3 ? prefix : prefix + "extra".repeat(100);
    };
    const result = runTurn({ ...base, tools: [{ ...lookup, run }] }, host);
    const { emit, finish } = runs[0];
    for (const page of [2, 3, 4])
      emit({ ...call, call: String(page), arguments: { page } });
    await vi.waitFor(() => expect(answers).toHaveLength(3));
    const get = (id: string) => answers.find((row) => row.call === id)!.answer;
    expect(get("2")).toEqual({
      ok: false,
      content: [{ type: "text", text: "missing" }],
    });
    expect(get("3").content).toEqual([{ type: "text", text: prefix }]);
    const truncated = get("4").content[0];
    if (truncated.type !== "text") throw new Error();
    expect(truncated.text.startsWith(prefix)).toBe(true);
    expect(truncated.text.length).toBeGreaterThan(60_000);
    expect(truncated.text.length).toBeLessThan(60_100);
    finish(end);
    await result;
  });

  it("rejects immediately on abort and suppresses late answers and events", async () => {
    const { runs, answers, host } = fakeHost();
    const controller = new AbortController();
    const onImage = vi.fn();
    let release!: (text: string) => void;
    const run = () =>
      new Promise<string>((resolve) => {
        release = resolve;
      });
    const request = {
      ...base,
      signal: controller.signal,
      onImage,
      tools: [{ ...lookup, run }],
    };
    const result = runTurn(request, host);
    const { turn, emit, finish } = runs[0];
    emit(call);
    controller.abort();
    await expect(result).rejects.toMatchObject({ code: "cancelled" });
    expect(host.cancel).toHaveBeenCalledWith(turn.id);
    release("late");
    emit({ type: "image", data: "AA==" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(answers).toHaveLength(0);
    expect(onImage).not.toHaveBeenCalled();
    finish(end);
    await expect(runTurn(request, host)).rejects.toMatchObject({
      code: "cancelled",
    });
    expect(runs).toHaveLength(1);
  });

  it("keeps simultaneous deltas, images and identical call IDs separate", async () => {
    const { runs, answers, host } = fakeHost();
    const texts: string[] = [];
    const received: Uint8Array[] = [];
    const first = runTurn(
      {
        ...base,
        onText: (text) => texts.push(text),
        onImage: (image) => received.push(image),
        tools: [{ ...lookup, run: () => "first" }],
      },
      host,
    );
    const second = runTurn(
      { ...base, tools: [{ ...lookup, run: () => "second" }] },
      host,
    );
    const [a, b] = runs;
    expect(a.turn.id).not.toBe(b.turn.id);
    a.emit({ type: "text", delta: "结" });
    b.emit({ type: "text", delta: "B" });
    b.emit(call);
    a.emit(call);
    a.emit({ type: "text", delta: "果" });
    a.emit({ type: "image", data: "AP+A" });
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    for (const [index, label] of ["first", "second"].entries()) {
      expect(
        answers.find((row) => row.turn === runs[index].turn.id)?.answer.content,
      ).toEqual([{ type: "text", text: label }]);
    }
    b.finish({ text: "B", usage: null });
    a.finish(end);
    expect(texts).toEqual(["结", "结果"]);
    expect(received).toEqual([new Uint8Array([0, 255, 128])]);
    expect((await first).images).toEqual(received);
    expect((await second).images).toEqual([]);
  });
});
