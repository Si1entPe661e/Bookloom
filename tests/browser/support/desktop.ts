import type { Page } from "@playwright/test";

// What a model request asks for, told apart by the output schema it must
// fill rather than by the wording of its instructions.
export type RequestKind =
  | "facts" // chapter analysis
  | "observations" // creation: reading the passage
  | "notes" // creation: summaries and context
  | "scene" // creation: illustration design
  | "critic" // creation: checking the picture
  | "layout"
  | "structure"
  | "other";
export type ModelCall = {
  command: string;
  args: Record<string, unknown>;
  kind: RequestKind;
  // The JSON the request carries after its instructions.
  data: any;
};
// Returns the model output for codex_analyse, or undefined for the default.
// It runs inside the page, so it must not use anything from this file's scope.
export type ModelScript = (call: ModelCall, arg: any) => unknown;

// Stands in for the desktop app: Tauri reports itself present, Codex is
// connected with a ChatGPT account, images come back as a 1×1 PNG and the
// chosen script answers model requests. Every invoke is logged.
export async function desktop(
  page: Page,
  script: ModelScript = () => undefined,
  arg: unknown = {},
) {
  await page.addInitScript({
    content: `(${host.toString()})(${script.toString()}, ${JSON.stringify(arg)});`,
  });
}

function host(script: ModelScript, arg: any) {
  const w = window as unknown as {
    isTauri: boolean;
    __TAURI_INTERNALS__: unknown;
    __bookloomCalls: ModelCall[];
    __bookloomPending: ((error: unknown) => void)[];
  };
  const payload = (prompt: string) => {
    const lines = prompt.split("\n");
    for (let i = 0; i < lines.length; i++)
      if (/^\s*[[{]/.test(lines[i]))
        try {
          return JSON.parse(lines.slice(i).join("\n"));
        } catch {
          /* Not the payload. */
        }
    return null;
  };
  const kindOf = (schema: unknown): RequestKind => {
    const keys = Object.keys(
      (schema as { properties?: object } | null)?.properties || {},
    );
    if (keys.includes("facts")) return "facts";
    if (keys.includes("observations")) return "observations";
    if (keys.includes("composition")) return "scene";
    if (keys.includes("plot")) return "critic";
    if (keys.includes("notes")) return "notes";
    if (keys.some((k) => /layout|css|titlePage/i.test(k))) return "layout";
    if (keys.some((k) => /decision|heading|candidate/i.test(k)))
      return "structure";
    return "other";
  };
  const meta = { threadId: "fixture-thread", turnId: "fixture-turn" };
  w.isTauri = true;
  w.__bookloomCalls = [];
  w.__bookloomPending = [];
  w.__TAURI_INTERNALS__ = {
    invoke: async (command: string, args: Record<string, unknown> = {}) => {
      const call: ModelCall = {
        command,
        args,
        kind: command === "codex_analyse" ? kindOf(args.schema) : "other",
        data:
          typeof args.prompt === "string" ? payload(args.prompt) : undefined,
      };
      w.__bookloomCalls.push(call);
      // The script may answer any command; throwing rejects the call, and
      // "hang" leaves it open until the analysis is cancelled.
      const answer = await script(call, arg);
      if (answer === "hang")
        return new Promise((_, reject) => w.__bookloomPending.push(reject));
      if (answer !== undefined)
        return command === "codex_analyse"
          ? { ...meta, usage: null, output: answer }
          : answer;
      if (command === "codex_connect")
        return {
          executable: "/fixture/codex",
          accountType: "chatgpt",
          advertisedImageGeneration: true,
          rateLimits: null,
          models: [
            { id: "fast", name: "Fast", isDefault: false, efforts: ["low"] },
            { id: "main", name: "Main", isDefault: true, efforts: [] },
          ],
        };
      if (command === "codex_cancel_analysis") {
        for (const reject of w.__bookloomPending.splice(0))
          reject({ code: "unknown", message: "raw provider detail" });
        return null;
      }
      if (command === "codex_generate")
        return {
          ...meta,
          usage: null,
          imageCalls: 1,
          imageBase64:
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=",
        };
      throw { code: "failed", message: `unexpected command ${command}` };
    },
  };
}

// The model and app calls the page has made so far.
export const calls = (page: Page, command?: string) =>
  page.evaluate(
    (command) =>
      (
        window as unknown as { __bookloomCalls: ModelCall[] }
      ).__bookloomCalls.filter((c) => !command || c.command === command),
    command,
  ) as Promise<ModelCall[]>;
