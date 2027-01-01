import type { IncomingMessage, ServerResponse } from "node:http";
import { basename, isAbsolute } from "node:path";
import { TLSSocket } from "node:tls";
import type { Plugin } from "vite";
import { z } from "zod";
import type { CodexHost, WireError } from "../../src/codex/wire.ts";
import { createCodexHost } from "./codex-host.ts";

function sameOrigin(request: IncomingMessage) {
  const { host, origin, "sec-fetch-site": site } = request.headers;
  const { localPort, remoteAddress } = request.socket;
  if (
    !remoteAddress ||
    !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(remoteAddress)
  )
    return false;
  const protocol = request.socket instanceof TLSSocket ? "https" : "http";
  const port =
    localPort === (protocol === "https" ? 443 : 80) ? "" : ":" + localPort;
  if (
    !host ||
    !["localhost", "127.0.0.1", "[::1]"].some((name) => host === name + port)
  )
    return false;
  if (site !== undefined && site !== "same-origin") return false;
  return origin === undefined
    ? site === "same-origin"
    : origin === protocol + "://" + host;
}

const id = z.string().min(1);
const schema = z.record(z.string(), z.unknown());
const content = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), text: z.string() }),
  z.object({
    type: z.literal("image"),
    url: z.string().regex(/^data:image\/(png|jpeg);base64,[a-zA-Z0-9+/]+=*$/),
  }),
]);
const run = z.object({
  turn: z.object({
    id,
    model: id,
    effort: z.string().nullable(),
    instructions: z.string(),
    input: z.array(content).min(1),
    images: z.boolean(),
    schema: schema.nullable(),
    tools: z.array(
      z.object({ name: id, description: z.string(), parameters: schema }),
    ),
    minutes: z
      .number()
      .positive()
      .max(2_147_483_647 / 60_000),
  }),
});
const answer = z.object({
  turn: id,
  call: id,
  answer: z.object({ ok: z.boolean(), content: z.array(content) }),
});
const connect = z.object({
  path: z
    .string()
    .refine(
      (path) =>
        !path ||
        path === "codex" ||
        (isAbsolute(path) && /^codex(\.exe|\.cmd)?$/i.test(basename(path))),
    )
    .nullish(),
});
const invalid: WireError = {
  code: "invalidInput",
  message: "请求格式有误，请检查输入后重试。",
};

async function readBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > 64 * 1024 * 1024) throw invalid;
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function errorResponse(error: unknown): WireError {
  if (error instanceof z.ZodError || error instanceof SyntaxError)
    return invalid;
  if (
    error &&
    typeof error === "object" &&
    !(error instanceof Error) &&
    "code" in error &&
    "message" in error
  )
    return error as WireError;
  return { code: "disconnected", message: "Codex 连接已断开，请重新连接。" };
}

export function codexHandler(host: CodexHost) {
  return async (request: IncomingMessage, response: ServerResponse) => {
    response.setHeader("Cache-Control", "no-store");
    if (!sameOrigin(request)) return response.writeHead(403).end();
    if (request.method !== "POST") return response.writeHead(405).end();
    if (request.headers["content-type"]?.split(";")[0] !== "application/json")
      return response.writeHead(415).end();
    response.setHeader("Content-Type", "application/json; charset=utf-8");
    const method = request.url?.split("?")[0];
    try {
      const body = await readBody(request);
      if (response.destroyed) return;
      let result: unknown;
      switch (method) {
        case "/connect":
          result = await host.connect(connect.parse(body).path ?? null);
          break;
        case "/login":
          result = await host.login();
          break;
        case "/cancelLogin":
          await host.cancelLogin(z.object({ loginId: id }).parse(body).loginId);
          break;
        case "/logout":
          await host.logout();
          break;
        case "/answer": {
          const args = answer.parse(body);
          await host.answer(args.turn, args.call, args.answer);
          break;
        }
        case "/cancel":
          await host.cancel(z.object({ turn: id }).parse(body).turn);
          break;
        case "/run": {
          const { turn } = run.parse(body);
          response.setHeader(
            "Content-Type",
            "application/x-ndjson; charset=utf-8",
          );
          response.flushHeaders();
          const cancel = () => void host.cancel(turn.id).catch(() => {});
          response.once("close", cancel);
          try {
            const done = await host.run(turn, (event) => {
              response.write(JSON.stringify(event) + "\n");
            });
            response.end(JSON.stringify({ done }) + "\n");
          } finally {
            response.off("close", cancel);
          }
          return;
        }
        default:
          return response.writeHead(404).end();
      }
      response.end(JSON.stringify(result ?? null));
    } catch (cause) {
      if (response.destroyed) return;
      const error = errorResponse(cause);
      if (!response.headersSent)
        response.statusCode = error.code === "invalidInput" ? 400 : 500;
      response.end(JSON.stringify({ error }) + "\n");
    }
  };
}

export function codexPlugin(): Plugin {
  return {
    name: "bookloom-codex",
    apply: "serve",
    configureServer(server) {
      const host = createCodexHost();
      server.middlewares.use("/__codex", codexHandler(host));
      server.httpServer?.once("close", host.close);
    },
  };
}
