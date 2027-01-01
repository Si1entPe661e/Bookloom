// What the page and the Codex host say to each other. The desktop host is
// src-tauri/src/codex.rs; the development host is scripts/dev/codex-host.ts.
// A host only carries one turn of a conversation: what the tools do and what
// the text means is decided on the page.

export interface WireTool {
  name: string;
  description: string;
  // JSON Schema of the arguments.
  parameters: Record<string, unknown>;
}
export type WireContent =
  | { type: "text"; text: string }
  // A PNG or JPEG data URL.
  | { type: "image"; url: string };

export interface WireTurn {
  // Chosen by the page; names the turn in answers and when stopping it.
  id: string;
  model: string;
  effort: string | null;
  instructions: string;
  input: WireContent[];
  tools: WireTool[];
  // Whether Codex may use its own image generation tool.
  images: boolean;
  // JSON Schema of the final message, or null for plain text.
  schema: Record<string, unknown> | null;
  minutes: number;
}

export type WireEvent =
  // More of the final message.
  | { type: "text"; delta: string }
  | { type: "tool"; call: string; name: string; arguments: unknown }
  // A generated picture, base64 encoded PNG or JPEG.
  | { type: "image"; data: string };

export interface WireAnswer {
  ok: boolean;
  content: WireContent[];
}
export interface WireUsage {
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
}
export interface WireResult {
  text: string;
  usage: WireUsage | null;
}

export interface WireLimit {
  usedPercent: number | null;
  windowDurationMins: number | null;
  resetsAt: number | null;
}
export interface WireConnection {
  executable: string;
  // "chatgpt" when signed in with a subscription.
  accountType: string | null;
  email: string | null;
  plan: string | null;
  models: { id: string; name: string; isDefault: boolean; efforts: string[] }[];
  imageGeneration: boolean | null;
  rateLimits:
    | {
        name: string | null;
        primary: WireLimit | null;
        secondary: WireLimit | null;
      }[]
    | null;
}

export interface WireError {
  code:
    | "notInstalled"
    | "notConnected"
    | "notSignedIn"
    | "loginFailed"
    | "browserFailed"
    | "busy"
    | "invalidInput"
    | "invalidImage"
    | "rejected"
    | "quota"
    | "cancelled"
    | "timeout"
    | "disconnected"
    | "failed";
  message: string;
}

export interface CodexHost {
  connect(path: string | null): Promise<WireConnection>;
  // Opens the sign-in page in the browser.
  login(): Promise<{ loginId: string }>;
  cancelLogin(loginId: string): Promise<void>;
  logout(): Promise<void>;
  run(turn: WireTurn, onEvent: (event: WireEvent) => void): Promise<WireResult>;
  answer(turn: string, call: string, answer: WireAnswer): Promise<void>;
  cancel(turn: string): Promise<void>;
}
