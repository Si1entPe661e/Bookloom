import { invoke, isTauri } from "@tauri-apps/api/core";
import { z } from "zod";
import type { AnalysisTask } from "../core/knowledge-schema";

const windowSchema = z
  .object({
    usedPercent: z.number().nullable(),
    windowDurationMins: z.number().nullable(),
    resetsAt: z.number().nullable(),
  })
  .nullable();
export const connectionSchema = z.object({
  executable: z.string(),
  accountType: z.string().nullable(),
  email: z.string().nullish(),
  plan: z.string().nullish(),
  models: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      isDefault: z.boolean(),
      efforts: z.array(z.string()),
    }),
  ),
  advertisedImageGeneration: z.boolean().nullable(),
  rateLimits: z
    .array(
      z.object({
        name: z.string().nullable(),
        primary: windowSchema,
        secondary: windowSchema,
      }),
    )
    .nullable(),
});
export type CodexConnection = z.infer<typeof connectionSchema> & {
  verifiedTextModels?: string[];
  verifiedImageModels?: string[];
};
export class ModelError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}
const MESSAGES: Record<string, string> = {
  notInstalled: "未找到 Codex CLI，请安装后连接，或填写可执行文件路径。",
  rpcRejected: "Codex 拒绝当前操作，请检查模型与 CLI 版本。",
  notConnected: "请先连接 Codex。",
  notAuthenticated: "请先登录 ChatGPT 订阅账户。",
  apiAccount: "请使用 ChatGPT 订阅账户登录。",
  busy: "已有制作任务正在运行，请等待或取消后继续。",
  invalidImage: "图片数据无效或超过制作大小限制。",
  imageLimit: "图片调用超过限制，已停止任务，请核实订阅用量。",
  quotaExceeded: "图片额度不足，请等待额度恢复后继续。",
  imageUnavailable: "本次请求未返回图片，请检查模型和订阅图片额度。",
  cancelled: "已取消制作，本次请求仍可能计入订阅用量。",
  unknown: "请求结果未知，请核实后再决定是否重试。",
  timeout: "Codex 响应超时，请检查连接。",
  invalidOutput: "分析结果格式无效，请核对记录。",
  failed: "制作未完成，请检查连接或订阅额度。",
  browserFailed: "无法打开浏览器，请检查默认浏览器后重新登录。",
  loginFailed: "登录未完成，请检查系统凭证存储或重新登录。",
};
async function call<T>(
  command: string,
  args?: Record<string, unknown>,
): Promise<T> {
  if (!isTauri())
    throw new ModelError(
      "desktopRequired",
      "请在 Bookloom 桌面版连接 ChatGPT / Codex。",
    );
  try {
    return await invoke<T>(command, args);
  } catch (error) {
    const code =
      error &&
      typeof error === "object" &&
      "code" in error &&
      typeof error.code === "string"
        ? error.code
        : "connectionFailed";
    // Never display raw RPC, host paths, authentication payloads or CLI stderr.
    throw new ModelError(
      code,
      MESSAGES[code] || "Codex 连接中断，请重新连接。",
    );
  }
}
// A refreshed connection keeps the models already verified for the same CLI and account.
export function refreshConnection(
  previous: CodexConnection | undefined,
  next: CodexConnection,
): CodexConnection {
  if (
    previous?.executable !== next.executable ||
    previous.accountType !== next.accountType ||
    (previous.email ?? null) !== (next.email ?? null) ||
    (previous.plan ?? null) !== (next.plan ?? null)
  )
    return next;
  const merged = (a?: string[], b?: string[]) =>
    a || b ? [...new Set([...(a || []), ...(b || [])])] : undefined;
  const text = merged(previous.verifiedTextModels, next.verifiedTextModels);
  const image = merged(previous.verifiedImageModels, next.verifiedImageModels);
  return {
    ...next,
    ...(text && { verifiedTextModels: text }),
    ...(image && { verifiedImageModels: image }),
  };
}
export async function connectCodex(path?: string) {
  return connectionSchema.parse(
    await call("codex_connect", { path: path?.trim() || null }),
  );
}
export async function loginCodex() {
  return z.object({ loginId: z.string() }).parse(await call("codex_login"));
}
export async function logoutCodex() {
  await call("codex_logout");
}
export async function cancelCodexLogin(loginId: string) {
  await call("codex_cancel_login", { loginId });
}
export async function cancelCodexAnalysis(requestId: string) {
  await call("codex_cancel_analysis", { requestId });
}
export async function runCodexAnalysis(
  requestId: string,
  model: string,
  prompt: string,
  schema: unknown,
  references: string[] = [],
  effort?: string,
  // Paragraphs before the illustration, searched by the agent's book tools.
  book?: { blockId: string; chapter: string; text: string }[],
) {
  const result = z
    .object({
      output: z.unknown(),
      threadId: z.string(),
      turnId: z.string(),
      usage: z.record(z.string(), z.unknown()).nullable(),
    })
    .parse(
      await call("codex_analyse", {
        requestId,
        model,
        prompt,
        schema,
        references,
        effort: effort ?? null,
        book: book ?? null,
      }),
    );
  const numeric = (key: string) =>
    typeof result.usage?.[key] === "number" &&
    Number.isSafeInteger(result.usage[key]) &&
    result.usage[key] >= 0
      ? (result.usage[key] as number)
      : null;
  const usage: AnalysisTask["usage"] =
    result.usage === null
      ? null
      : {
          inputTokens: numeric("inputTokens"),
          outputTokens: numeric("outputTokens"),
          totalTokens: numeric("totalTokens"),
        };
  return { ...result, usage };
}
const PLANS: Record<string, string> = {
  free: "免费版",
  go: "Go",
  plus: "Plus",
  pro: "Pro",
  prolite: "Pro Lite",
  team: "Team",
  business: "Business",
  enterprise: "Enterprise",
  edu: "Edu",
};
// The ChatGPT plan as users know it; unfamiliar internal plan names are not shown.
export function planLabel(plan: string | null | undefined) {
  return (plan && PLANS[plan]) || null;
}
export function usageLabel(connection?: CodexConnection) {
  const buckets = connection?.rateLimits;
  if (!buckets?.length) return "订阅额度未知";
  return (
    buckets
      .flatMap((b) =>
        [b.primary, b.secondary]
          .filter((w) => w !== null)
          .map((w) => {
            const label =
              w!.windowDurationMins === null
                ? "额度"
                : w!.windowDurationMins >= 1440
                  ? `${Math.round(w!.windowDurationMins / 1440)} 天额度`
                  : `${w!.windowDurationMins / 60} 小时额度`;
            return w!.usedPercent === null
              ? `${label}未知`
              : `${label}剩余 ${Math.max(0, Math.min(100, 100 - w!.usedPercent)).toFixed(0)}%`;
          }),
      )
      .join(" · ") || "订阅额度未知"
  );
}

export async function runCodexImage(
  requestId: string,
  model: string,
  prompt: string,
  references: string[],
) {
  const result = z
    .object({
      imageBase64: z.string().max(28_000_000),
      threadId: z.string(),
      turnId: z.string(),
      usage: z.record(z.string(), z.unknown()).nullable(),
      imageCalls: z.number().int().min(1),
    })
    .parse(
      await call("codex_generate", { requestId, model, prompt, references }),
    );
  const number = (key: string) =>
    typeof result.usage?.[key] === "number" &&
    Number.isSafeInteger(result.usage[key]) &&
    result.usage[key] >= 0
      ? (result.usage[key] as number)
      : null;
  const bytes = Uint8Array.from(atob(result.imageBase64), (c) =>
    c.charCodeAt(0),
  );
  return {
    bytes,
    threadId: result.threadId,
    turnId: result.turnId,
    imageCalls: result.imageCalls,
    usage: result.usage
      ? {
          inputTokens: number("inputTokens"),
          outputTokens: number("outputTokens"),
          totalTokens: number("totalTokens"),
        }
      : null,
  };
}
