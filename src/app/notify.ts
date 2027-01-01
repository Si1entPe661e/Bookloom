import { createStore } from "./store";

export interface Notice {
  id: number;
  text: string;
  tone: "plain" | "error";
  action?: { label: string; run: () => void };
}
export const notices = createStore<{ list: Notice[] }>({ list: [] });
let last = 0;

export const dismiss = (id: number) =>
  notices.set(({ list }) => ({ list: list.filter((item) => item.id !== id) }));

export function notify(
  text: string,
  { tone = "plain", action }: Partial<Pick<Notice, "tone" | "action">> = {},
) {
  const id = ++last;
  // The same words again would only stack up.
  notices.set(({ list }) => ({
    list: [
      ...list.filter((item) => item.text !== text).slice(-2),
      { id, text, tone, action },
    ],
  }));
  setTimeout(() => dismiss(id), tone === "error" || action ? 8000 : 3200);
  return id;
}
export const reason = (error: unknown, fallback: string) =>
  error instanceof Error && /[\u4e00-\u9fff]/.test(error.message)
    ? error.message
    : fallback;
export const notifyError = (error: unknown, fallback: string) =>
  notify(reason(error, fallback), { tone: "error" });
