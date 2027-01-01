import { CodexError, codexHost } from "./host";
import type {
  CodexHost,
  WireAnswer,
  WireContent,
  WireEvent,
  WireTurn,
  WireUsage,
} from "./wire";

export interface ToolResult {
  text?: string;
  images?: string[];
  ok?: boolean;
}

export interface Tool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  run(
    args: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<ToolResult | string> | ToolResult | string;
}

export interface TurnRequest {
  model: string;
  effort?: string;
  instructions: string;
  input: WireContent[];
  tools?: Tool[];
  images?: boolean;
  schema?: Record<string, unknown>;
  minutes?: number;
  signal?: AbortSignal;
  onText?(text: string): void;
  onTool?(name: string, args: Record<string, unknown>): void;
  onImage?(bytes: Uint8Array): void;
}

export interface TurnReply {
  text: string;
  images: Uint8Array[];
  usage: WireUsage | null;
}

function answer({ text, images, ok = true }: ToolResult): WireAnswer {
  const content: WireContent[] = [];
  if (text !== undefined) {
    if (text.length > 60_000)
      text = text.slice(0, 60_000) + "\n[Output truncated]";
    content.push({ type: "text", text });
  }
  for (const url of images ?? []) content.push({ type: "image", url });
  return { ok, content };
}

async function useTool(
  request: TurnRequest,
  event: Extract<WireEvent, { type: "tool" }>,
  signal: AbortSignal,
) {
  const tool = request.tools?.find(({ name }) => name === event.name);
  const args = event.arguments;
  if (!tool || !args || typeof args !== "object" || Array.isArray(args))
    return answer({ ok: false, text: "Unknown tool or invalid arguments." });
  const params = args as Record<string, unknown>;
  try {
    request.onTool?.(event.name, params);
    signal.throwIfAborted();
    const result = await tool.run(params, signal);
    return answer(typeof result === "string" ? { text: result } : result);
  } catch (error) {
    return answer({
      ok: false,
      text: error instanceof Error ? error.message : String(error),
    });
  }
}

export async function runTurn(
  request: TurnRequest,
  host: CodexHost = codexHost(),
): Promise<TurnReply> {
  const signal = request.signal ?? new AbortController().signal;
  const cancelled = new CodexError({
    code: "cancelled",
    message: "已取消本次任务。",
  });
  if (signal.aborted) throw cancelled;
  const turn: WireTurn = {
    id: crypto.randomUUID(),
    model: request.model,
    effort: request.effort ?? null,
    instructions: request.instructions,
    input: request.input,
    tools: (request.tools ?? []).map(({ name, description, parameters }) => ({
      name,
      description,
      parameters,
    })),
    images: request.images ?? false,
    schema: request.schema ?? null,
    minutes: request.minutes ?? 10,
  };
  const images: Uint8Array[] = [];
  let text = "";
  return new Promise((resolve, reject) => {
    let finished = false;
    function finish() {
      finished = true;
      signal.removeEventListener("abort", abort);
    }
    function stop(error: unknown) {
      if (finished) return;
      finish();
      reject(error);
      void host.cancel(turn.id).catch(() => {});
    }
    const abort = () => stop(cancelled);
    signal.addEventListener("abort", abort, { once: true });
    async function handle(event: WireEvent) {
      if (finished) return;
      switch (event.type) {
        case "tool": {
          const result = await useTool(request, event, signal);
          if (!finished) await host.answer(turn.id, event.call, result);
          break;
        }
        case "text":
          text += event.delta;
          request.onText?.(text);
          break;
        case "image": {
          const bytes = Uint8Array.from(atob(event.data), (char) =>
            char.charCodeAt(0),
          );
          images.push(bytes);
          request.onImage?.(bytes);
          break;
        }
      }
    }
    host
      .run(turn, (event) => void handle(event).catch(stop))
      .then(
        (result) => {
          finish();
          resolve({ ...result, images });
        },
        (error: unknown) => {
          finish();
          reject(error);
        },
      );
  });
}
