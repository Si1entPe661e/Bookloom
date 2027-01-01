import childProcess from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import open from "open";
import { z } from "zod";
import type {
  CodexHost,
  WireConnection,
  WireContent,
  WireError,
  WireEvent,
  WireResult,
  WireTurn,
  WireUsage,
} from "../../src/codex/wire.ts";

const disabled = [
  "shell_tool",
  "unified_exec",
  "code_mode",
  "apps",
  "plugins",
  "hooks",
  "browser_use",
  "computer_use",
  "multi_agent",
  "view_image",
  "sleep_tool",
  "request_permissions_tool",
];

function failure(code: WireError["code"], message: string): WireError {
  return { code, message };
}
const disconnected = failure("disconnected", "Codex 连接已断开，请重新连接。");
const busy = failure("busy", "请等待当前任务完成后再试。");
const cancelled = failure("cancelled", "已取消本次任务。");
const timeout = failure("timeout", "任务超时，请检查进度后再试。");
const quota = failure("quota", "额度不足，请等待额度恢复后再试。");
const signIn = failure("notSignedIn", "请先登录 ChatGPT 订阅账户。");
const loginFailed = failure("loginFailed", "登录未完成，请重新登录。");
const invalidImage = failure("invalidImage", "无法读取图片，请重试。");

const invalid = failure("invalidInput", "请检查模型和输入内容。");
const rejected = failure("rejected", "Codex 未接受请求，请检查设置后重试。");
const failed = failure("failed", "任务未完成，请检查模型和额度后重试。");

function classify(info: unknown, fallback: WireError) {
  if (typeof info !== "string") return fallback;
  if (
    /^(usageLimit|rateLimit|sessionBudget|(apiKey|project|organization|gateway)SpendLimit)Exceeded$/.test(
      info,
    )
  )
    return quota;
  if (info === "unauthorized") return signIn;
  if (["badRequest", "modelNotFound", "contextWindowExceeded"].includes(info))
    return rejected;
  return fallback;
}

function imageMime(data: string) {
  const bytes = Buffer.from(data, "base64");
  if (bytes.length > 8 * 1024 * 1024 || bytes.toString("base64") !== data)
    throw invalidImage;
  if (bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a")
    return "data:image/png;base64";
  if (bytes.subarray(0, 3).toString("hex") === "ffd8ff")
    return "data:image/jpeg;base64";
  throw invalidImage;
}

function validate(content: WireContent[]) {
  let images = 0;
  let size = 0;
  for (const part of content) {
    if (part.type === "text") {
      size += Buffer.byteLength(part.text);
      if (size > 400_000) throw invalid;
    } else {
      const comma = part.url.indexOf(",");
      if (
        ++images > 6 ||
        comma === -1 ||
        part.url.slice(0, comma) !== imageMime(part.url.slice(comma + 1))
      )
        throw invalidImage;
    }
  }
}

type RpcId = string | number;
interface Item {
  id: string;
  type: string;
  phase?: string | null;
  text?: string;
  failure?: { type: string } | null;
  fileId?: string;
  result?: string;
}
interface Params {
  threadId: string;
  turnId: string;
  success: boolean;
  tokenUsage: { total?: WireUsage; last: WireUsage };
  namespace?: string | null;
  willRetry?: boolean;
  error?: { codexErrorInfo?: unknown };
  item: Item;
  itemId: string;
  delta: string;
  callId: string;
  tool: string;
  arguments: unknown;
  turn: {
    id: string;
    status: string;
    items?: Item[];
    error?: { codexErrorInfo?: unknown };
  };
}
interface Frame {
  id?: RpcId;
  method?: string;
  params: Params;
  result?: unknown;
  error?: { data?: { codexErrorInfo?: unknown } };
}

function startServer(executable: string) {
  const directory = mkdtempSync(join(tmpdir(), "bookloom-codex-"));
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(OPENAI_|CODEX_API_KEY$)/i.test(key)) delete env[key];
  }
  const child = childProcess.spawn(
    executable,
    [
      "app-server",
      "--listen",
      "stdio://",
      "-c",
      'cli_auth_credentials_store="keyring"',
      "-c",
      'model_provider="openai"',
      "-c",
      "analytics.enabled=false",
      ...disabled.flatMap((name) => ["--disable", name]),
      "--enable",
      "code_mode_host",
      "--enable",
      "image_generation",
    ],
    {
      cwd: directory,
      env,
      stdio: ["pipe", "pipe", "ignore"],
      windowsHide: true,
    },
  );

  const pending = new Map<
    RpcId,
    { resolve(value: unknown): void; reject(error: WireError): void }
  >();
  const threads = new Map<string, (frame: Frame) => void>();
  const onClose = new Set<(error: WireError) => void>();
  const lines = createInterface({ input: child.stdout });
  let next = 0;
  let closed = false;
  let loginError = false;

  function close(error: WireError = disconnected) {
    if (closed) return;
    closed = true;
    lines.close();
    child.kill();
    for (const request of pending.values()) request.reject(error);
    pending.clear();
    for (const stop of onClose) stop(error);
    rmSync(directory, { recursive: true, force: true });
  }
  child.once("error", () =>
    close(failure("notInstalled", "找不到 Codex，请检查安装路径。")),
  );
  child.once("exit", () => close());
  child.stdin.on("error", () => close());
  lines.on("error", () => close());

  function send(message: object) {
    if (!closed) child.stdin.write(JSON.stringify(message) + "\n");
  }
  function call<T>(method: string, params: object): Promise<T> {
    if (closed) return Promise.reject(disconnected);
    const id = ++next;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(timeout);
      }, 30_000);
      pending.set(id, {
        resolve(value) {
          clearTimeout(timer);
          resolve(value as T);
        },
        reject(error) {
          clearTimeout(timer);
          reject(error);
        },
      });
      send({ id, method, params });
    });
  }
  function refuse(id: RpcId) {
    send({ id, error: { code: -32601, message: "Operation unavailable." } });
  }
  lines.on("line", (line) => {
    try {
      const frame: Frame = JSON.parse(line);
      const { method, id, params } = frame;
      if (!method && id !== undefined) {
        const request = pending.get(id);
        pending.delete(id);
        if (frame.error)
          request?.reject(classify(frame.error.data?.codexErrorInfo, rejected));
        else request?.resolve(frame.result);
        return;
      }
      if (method === "account/login/completed") loginError = !params.success;
      const receive = threads.get(params?.threadId);
      if (id !== undefined && (method !== "item/tool/call" || !receive))
        refuse(id);
      else receive?.(frame);
    } catch {
      close();
    }
  });

  const ready = call("initialize", {
    clientInfo: { name: "bookloom", title: "Bookloom", version: "0.2.1" },
    capabilities: { experimentalApi: true },
  }).then(() => send({ method: "initialized", params: {} }));
  function account() {
    return call<{
      account: { type: string; email?: string; planType?: string } | null;
    }>("account/read", { refreshToken: false }).then(
      (result) => result.account,
    );
  }

  return {
    executable,
    directory,
    threads,
    onClose,
    ready,
    account,
    call,
    send,
    refuse,
    close,
    get closed() {
      return closed;
    },
    get loginError() {
      return loginError;
    },
    clearLoginError() {
      loginError = false;
    },
  };
}

type Server = ReturnType<typeof startServer>;
const limit = z
  .object({
    usedPercent: z.number().nullable(),
    windowDurationMins: z.number().nullable(),
    resetsAt: z.number().nullable(),
  })
  .nullable();
const bucket = z.object({
  limitName: z.string().nullish(),
  primary: limit,
  secondary: limit,
});
const limits = z.object({
  rateLimits: bucket,
  rateLimitsByLimitId: z.record(z.string(), bucket).nullish(),
});
async function readLimits(server: Server) {
  const raw = limits.parse(await server.call("account/rateLimits/read", {}));
  return Object.values(
    raw.rateLimitsByLimitId ?? { default: raw.rateLimits },
  ).map(({ limitName, primary, secondary }) => ({
    name: limitName ?? null,
    primary,
    secondary,
  }));
}

interface Model {
  id: string;
  model: string;
  displayName: string;
  isDefault: boolean;
  supportedReasoningEfforts: { reasoningEffort: string }[];
}
async function connection(server: Server): Promise<WireConnection> {
  await server.ready;
  const account = await server.account();
  if (!account && server.loginError) throw loginFailed;
  const models: WireConnection["models"] = [];
  let cursor: string | null = null;
  do {
    const page: { data: Model[]; nextCursor: string | null } =
      await server.call("model/list", {
        includeHidden: false,
        cursor,
      });
    for (const row of page.data) {
      const id = row.model ?? row.id;
      if (!id || id.includes("/") || row.id?.includes("/")) continue;
      models.push({
        id,
        name: row.displayName ?? id,
        isDefault: row.isDefault ?? false,
        efforts: (row.supportedReasoningEfforts ?? []).map(
          (option) => option.reasoningEffort,
        ),
      });
    }
    cursor = page.nextCursor;
  } while (cursor);
  const capabilities = await server
    .call<{ imageGeneration: boolean }>("modelProvider/capabilities/read", {})
    .catch(() => null);
  return {
    executable: server.executable,
    accountType: account?.type ?? null,
    email: account?.email ?? null,
    plan: account?.planType ?? null,
    models,
    imageGeneration: capabilities?.imageGeneration ?? null,
    rateLimits:
      account?.type === "chatgpt"
        ? await readLimits(server).catch(() => null)
        : null,
  };
}

async function startThread(server: Server, turn: WireTurn) {
  const { directory } = server;
  const { config } = await server.call<{ config: { mcp_servers?: object } }>(
    "config/read",
    {
      includeLayers: false,
    },
  );
  const servers = Object.fromEntries(
    Object.keys(config.mcp_servers ?? {}).map((name) => [
      name,
      { enabled: false },
    ]),
  );
  const { thread } = await server.call<{ thread: { id: string } }>(
    "thread/start",
    {
      model: turn.model,
      modelProvider: "openai",
      allowProviderModelFallback: false,
      cwd: directory,
      ephemeral: true,
      approvalPolicy: "never",
      permissions: "bookloom_analysis",
      environments: [],
      config: {
        mcp_servers: servers,
        features: { image_generation: turn.images },
        web_search: "disabled",
        default_permissions: "bookloom_analysis",
        permissions: {
          bookloom_analysis: {
            filesystem: { ":minimal": "read", [directory]: "read" },
            network: { enabled: false },
          },
        },
      },
      baseInstructions: turn.instructions,
      dynamicTools: turn.tools.map(({ name, description, parameters }) => ({
        type: "function",
        name,
        description,
        inputSchema: parameters,
      })),
    },
  );
  return thread.id;
}

function finalMessage(item: Item) {
  return (
    item.type === "agentMessage" &&
    (!item.phase || item.phase === "final_answer")
  );
}

function runJob(
  server: Server,
  turn: WireTurn,
  emit: (event: WireEvent) => void,
) {
  const calls = new Map<
    string,
    { id: RpcId; timer: ReturnType<typeof setTimeout> }
  >();
  const ignored = new Set<string>();
  const pictures = new Set<string>();
  let error: WireError | undefined;
  let threadId: string | undefined;
  let turnId: string | undefined;
  let text = "";
  let usage: WireUsage | null = null;
  let stopped: WireError | undefined;
  let complete = false;
  let resolve!: (result: WireResult) => void;
  let reject!: (error: WireError) => void;
  const result = new Promise<WireResult>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  const timer = setTimeout(
    () => stop(timeout),
    Math.min(30, Math.max(1, turn.minutes)) * 60_000,
  );
  server.onClose.add(stop);

  function interrupt() {
    void server.call("turn/interrupt", { threadId, turnId }).catch(() => {});
  }
  function stop(error: WireError) {
    if (stopped || complete) return;
    stopped = error;
    if (turnId) interrupt();
    reject(error);
  }

  async function completedItem(item: Item) {
    if (finalMessage(item)) text = item.text ?? text;
    if (
      item.type !== "imageGeneration" ||
      !turn.images ||
      pictures.has(item.id)
    )
      return;
    if (item.failure?.type === "usageLimitExceeded") {
      error = quota;
      return;
    }
    let data = item.result;
    if (!data && item.fileId) {
      const image = await server.call<{ result?: string; url?: string }>(
        "thread/images/read",
        {
          threadId,
          turnId,
          itemId: item.id,
          index: 0,
        },
      );
      data = image.result ?? image.url;
    }
    if (stopped || !data) return;
    data = data.replace(/^data:image\/(png|jpeg);base64,/, "");
    imageMime(data);
    pictures.add(item.id);
    emit({ type: "image", data });
  }

  async function receive({ method, params, id }: Frame) {
    if (
      stopped ||
      complete ||
      (turnId && params.turnId && turnId !== params.turnId)
    ) {
      if (id !== undefined) server.refuse(id);
      return;
    }
    const { item } = params;
    switch (method) {
      case "item/tool/call":
        if (id === undefined) break;
        if (
          params.turnId !== turnId ||
          params.namespace != null ||
          !params.callId ||
          calls.has(params.callId) ||
          !turn.tools.some((tool) => tool.name === params.tool)
        )
          return server.refuse(id);
        calls.set(params.callId, {
          id,
          timer: setTimeout(() => {
            calls.delete(params.callId);
            server.send({
              id,
              result: {
                success: false,
                contentItems: [{ type: "inputText", text: "Tool timed out." }],
              },
            });
          }, 180_000),
        });
        emit({
          type: "tool",
          call: params.callId,
          name: params.tool,
          arguments: params.arguments,
        });
        break;
      case "item/started":
        if (!finalMessage(item)) ignored.add(item.id);
        break;
      case "item/agentMessage/delta":
        if (!ignored.has(params.itemId)) {
          text += params.delta;
          emit({ type: "text", delta: params.delta });
        }
        break;
      case "item/completed":
        await completedItem(item);
        break;
      case "error":
        if (params.willRetry === false)
          error = classify(params.error?.codexErrorInfo, failed);
        break;
      case "thread/tokenUsage/updated": {
        const tokens = params.tokenUsage?.total ?? params.tokenUsage?.last;
        if (tokens)
          usage = {
            inputTokens: tokens.inputTokens ?? null,
            outputTokens: tokens.outputTokens ?? null,
            totalTokens: tokens.totalTokens ?? null,
          };
        break;
      }
      case "turn/completed": {
        const end = params.turn;
        if (turnId && end.id !== turnId) return;
        if (end.status !== "interrupted") {
          for (const item of end.items ?? []) await completedItem(item);
        }
        complete = true;
        if (end.status === "interrupted") reject(cancelled);
        else if (error) reject(error);
        else if (end.status !== "completed")
          reject(classify(end.error?.codexErrorInfo, failed));
        else resolve({ text, usage });
      }
    }
  }

  async function start() {
    await server.ready;
    if ((await server.account())?.type !== "chatgpt") throw signIn;
    if (stopped) return;
    threadId = await startThread(server, turn);
    if (stopped) return;
    // Keep completion behind deferred image reads, even in the same stdout chunk.
    let queue = started;
    server.threads.set(threadId, (frame) => {
      queue = queue
        .then(() => receive(frame))
        .catch((cause) =>
          stop(cause === invalidImage ? invalidImage : disconnected),
        );
    });
    const response = await server.call<{ turn: { id: string } }>("turn/start", {
      threadId,
      input: turn.input,
      effort: turn.effort,
      outputSchema: turn.schema,
      environments: [],
    });
    turnId = response.turn.id;
    if (stopped) interrupt();
  }

  const started = start().catch(stop);
  const done = result.finally(() => {
    clearTimeout(timer);
    server.onClose.delete(stop);
    for (const call of calls.values()) {
      clearTimeout(call.timer);
      server.refuse(call.id);
    }
    calls.clear();
    void started.then(() => {
      if (!threadId) return;
      server.threads.delete(threadId);
      return server.call("thread/unsubscribe", { threadId }).catch(() => {});
    });
  });
  return { done, calls, stop };
}

export function createCodexHost(
  options: { executable?: string } = {},
): CodexHost & { close(): void } {
  let current: Server | undefined;
  const jobs = new Map<string, ReturnType<typeof runJob>>();
  function connected() {
    if (!current) throw failure("notConnected", "请先连接 Codex。");
    if (current.closed) throw disconnected;
    return current;
  }
  return {
    async connect(path) {
      const executable = path || options.executable || "codex";
      if (!current || current.closed || current.executable !== executable) {
        if (jobs.size) throw busy;
        current?.close();
        current = startServer(executable);
        const server = current;
        void server.ready.catch(() => server.close());
      }
      return connection(current);
    },
    async login() {
      const server = connected();
      server.clearLoginError();
      const { authUrl, loginId } = await server.call<{
        authUrl: string;
        loginId: string;
      }>("account/login/start", { type: "chatgpt" });
      if (!authUrl?.startsWith("https://auth.openai.com/") || !loginId)
        throw loginFailed;
      try {
        await open(authUrl, { wait: true });
      } catch {
        throw failure(
          "browserFailed",
          "无法打开浏览器，请检查默认浏览器后重试。",
        );
      }
      return { loginId };
    },
    async cancelLogin(loginId) {
      await connected().call("account/login/cancel", { loginId });
    },
    async logout() {
      if (jobs.size) throw busy;
      const server = connected();
      await server.call("account/logout", {});
      server.clearLoginError();
    },
    async run(turn, emit) {
      if (jobs.size >= 4 || jobs.has(turn.id)) throw busy;
      if (
        !turn.id ||
        !turn.input.length ||
        !turn.model ||
        turn.model.includes("/") ||
        !(turn.minutes > 0)
      )
        throw invalid;
      validate(turn.input);
      const job = runJob(connected(), turn, emit);
      jobs.set(turn.id, job);
      try {
        return await job.done;
      } finally {
        jobs.delete(turn.id);
      }
    },
    async answer(turn, call, answer) {
      const job = jobs.get(turn);
      const pending = job?.calls.get(call);
      if (!job || !pending) throw invalid;
      validate(answer.content);
      const { id, timer } = pending;
      clearTimeout(timer);
      job.calls.delete(call);
      connected().send({
        id,
        result: {
          success: answer.ok,
          contentItems: answer.content.map((part) =>
            part.type === "text"
              ? { type: "inputText", text: part.text }
              : { type: "inputImage", imageUrl: part.url },
          ),
        },
      });
    },
    async cancel(turn) {
      jobs.get(turn)?.stop(cancelled);
    },
    close() {
      current?.close();
      current = undefined;
    },
  };
}
