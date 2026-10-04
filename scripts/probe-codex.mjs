import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Read-only integration probe. Never print the server's raw account/config/error payloads.
const directory = await mkdtemp(join(tmpdir(), "bookloom-codex-probe-"));
const environment = { ...process.env };
for (const key of ["OPENAI_API_KEY", "CODEX_API_KEY", "OPENAI_BASE_URL"])
  delete environment[key];
const proc = spawn(
  process.env.BOOKLOOM_CODEX_PATH || "codex",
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
    ...[
      "shell_tool",
      "unified_exec",
      "code_mode",
      "code_mode_host",
      "apps",
      "plugins",
      "hooks",
      "browser_use",
      "computer_use",
      "multi_agent",
      "image_generation",
      "view_image",
    ].flatMap((feature) => ["--disable", feature]),
  ],
  { cwd: directory, env: environment, stdio: ["pipe", "pipe", "ignore"] },
);
const pending = new Map();
let nextId = 0;
const lines = createInterface({ input: proc.stdout });
lines.on("line", (line) => {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return;
  }
  if (message.method && message.id !== undefined) {
    proc.stdin.write(
      JSON.stringify({
        id: message.id,
        error: {
          code: -32601,
          message: "Bookloom does not allow this operation.",
        },
      }) + "\n",
    );
    return;
  }
  const waiting = pending.get(message.id);
  if (!waiting) return;
  pending.delete(message.id);
  clearTimeout(waiting.timer);
  message.error
    ? waiting.reject(new Error("RPC request failed: " + waiting.method))
    : waiting.resolve(message.result);
});
proc.on("error", () => {
  for (const item of pending.values()) {
    clearTimeout(item.timer);
    item.reject(new Error("Codex executable could not be started."));
  }
});
function call(method, params) {
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error("RPC timed out: " + method));
    }, 30_000);
    pending.set(id, { resolve, reject, timer, method });
    proc.stdin.write(JSON.stringify({ id, method, params }) + "\n");
  });
}
try {
  const initialized = await call("initialize", {
    clientInfo: { name: "bookloom", title: "Bookloom", version: "0.1.0" },
    capabilities: { experimentalApi: true },
  });
  proc.stdin.write(
    JSON.stringify({ method: "initialized", params: {} }) + "\n",
  );
  const account = await call("account/read", { refreshToken: false });
  const models = await call("model/list", { includeHidden: false });
  let capability = null;
  try {
    capability = await call("modelProvider/capabilities/read", {});
  } catch {
    /* Older servers may not expose this optional endpoint. */
  }
  console.log(
    JSON.stringify(
      {
        platform: initialized.platformOs,
        credentialStore: "keyring",
        accountType: account.account?.type || null,
        accountPlan: account.account?.planType || null,
        requiresOpenaiAuth: account.requiresOpenaiAuth,
        models: models.data?.map((model) => ({
          model: model.model,
          default: model.isDefault,
          modalities: model.inputModalities,
        })),
        advertisedCapabilities: capability,
        verifiedTextAnalysis: false,
        verifiedImageGeneration: false,
      },
      null,
      2,
    ),
  );
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  lines.close();
  proc.kill();
  for (const item of pending.values()) clearTimeout(item.timer);
  await rm(directory, { recursive: true, force: true });
}
