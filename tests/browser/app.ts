import { expect, type Page } from "@playwright/test";
import type { Book, Project } from "../../src/book/model";
import type { WireAnswer, WireError, WireTurn } from "../../src/codex/wire";

// What a reader sees and does, and the book behind it. Names in the interface
// are looked up here once.

export const button = (page: Page, name: string | RegExp) =>
  page.getByRole("button", { name, exact: typeof name === "string" });
export const contents = (page: Page) =>
  page.getByRole("navigation", { name: "目录" });
export const studio = (page: Page) => page.getByTitle("书页").contentFrame();

export async function openBook(
  page: Page,
  name: string,
  data: string | Uint8Array,
) {
  if (page.url() === "about:blank") await page.goto("/");
  await page.locator('input[type="file"]').setInputFiles({
    name,
    mimeType: name.endsWith(".epub") ? "application/epub+zip" : "text/plain",
    buffer: Buffer.from(data),
  });
  await readerReady(page);
}
export const readerReady = (page: Page) =>
  expect.poll(() => visibleText(page), { timeout: 30_000 }).not.toBe("");

// The text on the pages in the window, without what lies on other screens.
export const visibleText = (page: Page) =>
  page.evaluate(() => {
    const frames: HTMLIFrameElement[] = [];
    const walk = (root: ParentNode) => {
      for (const element of root.querySelectorAll("*")) {
        if (element.localName === "iframe" && !element.closest(".studio"))
          frames.push(element as HTMLIFrameElement);
        if (element.shadowRoot) walk(element.shadowRoot);
      }
    };
    const stage = document.querySelector(".stage:not(.studio)");
    if (!stage || stage.hasAttribute("data-hidden")) return "";
    walk(stage);
    let text = "";
    for (const frame of frames) {
      const body = frame.contentDocument?.body;
      if (!body || getComputedStyle(frame).visibility === "hidden") continue;
      const outer = frame.getBoundingClientRect();
      for (const element of body.querySelectorAll("h1,h2,h3,p")) {
        const shown = [...element.getClientRects()].some((rect) => {
          const x = outer.left + rect.left + Math.min(rect.width, 40) / 2;
          const y = outer.top + rect.top + 4;
          return x > 0 && x < innerWidth && y > 0 && y < innerHeight;
        });
        if (shown) text += element.textContent!.trim() + "\n";
      }
    }
    return text;
  });
export const shows = (page: Page, text: string) =>
  expect.poll(() => visibleText(page)).toContain(text);

interface Exposed {
  bookloom: {
    library: { get(): { book: Book | null; mode: string } };
    designTask: { get(): { task: { files?: unknown; status: string } | null } };
  };
}
export const projectOf = (page: Page) =>
  page.evaluate(
    () =>
      (globalThis as unknown as Exposed).bookloom.library.get().book!.project,
  ) as Promise<Project>;
export const designTaskOf = (page: Page) =>
  page.evaluate(
    () => (globalThis as unknown as Exposed).bookloom.designTask.get().task,
  );

export async function goToChapter(page: Page, title: string) {
  // The panel is still in sight for a moment after it was closed.
  if (!(await page.locator(".panel.left[data-open]").count()))
    await page.keyboard.press("t");
  await contents(page)
    .getByRole("button", { name: title, exact: true })
    .click();
  await page.keyboard.press("Escape");
}
export async function switchTo(page: Page, mode: "阅读" | "排版") {
  await page.mouse.move(640, 20);
  await page.getByRole("radio", { name: mode }).click();
  if (mode === "排版")
    await expect(studio(page).locator("body > *").first()).toBeVisible();
  else await readerReady(page);
}
// Selects words in the pages being read, as a hand with a mouse would.
export async function selectWords(page: Page, text: string) {
  const box = await page.evaluate((text) => {
    const frames: HTMLIFrameElement[] = [];
    const walk = (root: ParentNode) => {
      for (const element of root.querySelectorAll("*")) {
        if (element.localName === "iframe")
          frames.push(element as HTMLIFrameElement);
        if (element.shadowRoot) walk(element.shadowRoot);
      }
    };
    walk(document.querySelector(".stage:not(.studio)")!);
    for (const frame of frames) {
      const document = frame.contentDocument!;
      const nodes = document.createTreeWalker(document.body, 4);
      for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
        const at = node.textContent!.indexOf(text);
        if (at < 0) continue;
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + text.length);
        const rects = range.getClientRects();
        const outer = frame.getBoundingClientRect();
        const [first] = rects;
        const last = rects[rects.length - 1];
        const from = [
          outer.left + first.left + 1,
          outer.top + first.top + first.height / 2,
        ];
        if (from[0] < 0 || from[0] > innerWidth) continue;
        return {
          from,
          to: [
            outer.left + last.right - 1,
            outer.top + last.top + last.height / 2,
          ],
        };
      }
    }
    return null;
  }, text);
  if (!box) throw new Error(`“${text}” is not on the page.`);
  await page.mouse.move(box.from[0], box.from[1]);
  await page.mouse.down();
  await page.mouse.move(box.to[0], box.to[1], { steps: 6 });
  await page.mouse.up();
}

// Codex as the development host would answer, following a script: each request
// plays the next list of steps.
export type Step =
  | { tool: string; arguments: unknown }
  | { image: string }
  | { error: WireError }
  | { wait: true }
  | { text: string };
export interface Played {
  turn: WireTurn;
  answers: WireAnswer[];
  cancelled: boolean;
}
export async function fakeCodex(page: Page, script: Step[][], signedIn = true) {
  await page.addInitScript(
    ({ script, signedIn }) => {
      const played: Played[] = [];
      const waiting: (() => void)[] = [];
      const answers = new Map<string, (answer: WireAnswer) => void>();
      let account = signedIn;
      Object.assign(window, {
        codex: { played, go: () => waiting.splice(0).forEach((go) => go()) },
      });
      const real = window.fetch;
      const json = (value: unknown, status = 200) =>
        new Response(JSON.stringify(value ?? null), { status });
      window.fetch = async (input, init) => {
        const url = String(input instanceof Request ? input.url : input);
        if (!url.includes("/__codex/")) return real(input, init);
        const method = url.split("/").pop();
        const args = init?.body ? JSON.parse(String(init.body)) : {};
        if (method === "connect")
          return json({
            executable: "codex",
            accountType: account ? "chatgpt" : null,
            email: null,
            plan: "plus",
            models: [
              {
                id: "model",
                name: "Model",
                isDefault: true,
                efforts: ["low", "medium", "high"],
              },
            ],
            imageGeneration: true,
            rateLimits: null,
          });
        if (method === "login") {
          account = true;
          return json({ loginId: "login" });
        }
        if (method === "answer") {
          answers.get(args.call)?.(args.answer);
          return json(null);
        }
        if (method === "cancel") {
          for (const item of played)
            if (item.turn.id === args.turn) item.cancelled = true;
          return json(null);
        }
        if (method !== "run") return json(null);
        const record: Played = {
          turn: args.turn,
          answers: [],
          cancelled: false,
        };
        const steps = script[played.length] ?? [{ text: "好了。" }];
        played.push(record);
        const encoder = new TextEncoder();
        const body = new ReadableStream({
          async start(stream) {
            const say = (value: unknown) =>
              stream.enqueue(encoder.encode(JSON.stringify(value) + "\n"));
            let text = "";
            try {
              for (const [i, step] of steps.entries()) {
                if ("wait" in step)
                  await new Promise<void>((go) => waiting.push(go));
                else if ("error" in step) {
                  say({ error: step.error });
                  return stream.close();
                } else if ("image" in step)
                  say({ type: "image", data: step.image });
                else if ("text" in step) {
                  text += step.text;
                  say({ type: "text", delta: step.text });
                } else {
                  const call = `${record.turn.id}-${i}`;
                  const answer = new Promise<WireAnswer>((done) =>
                    answers.set(call, done),
                  );
                  say({
                    type: "tool",
                    call,
                    name: step.tool,
                    arguments: step.arguments,
                  });
                  record.answers.push(await answer);
                }
              }
              say({ done: { text, usage: null } });
              stream.close();
            } catch {
              /* The request was stopped. */
            }
          },
        });
        init?.signal?.addEventListener("abort", () => {
          record.cancelled = true;
        });
        return new Response(body);
      };
    },
    { script, signedIn },
  );
}
export const played = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { codex: { played: Played[] } }).codex.played,
  );
export const goOn = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { codex: { go(): void } }).codex.go(),
  );

// Chapters of growing length with words that name their place.
export const novel = (lengths: number[]) =>
  lengths
    .flatMap((length, i) => [
      `第${"一二三四五六七八九十"[i]}章 灯火`,
      ...Array.from(
        { length },
        (_, k) =>
          `　　第${i + 1}夜的第${k + 1}盏灯亮了。${"海风越过旧码头，带来潮水的气味。".repeat(4)}`,
      ),
    ])
    .join("\n");
export const chapterTitle = (number: number) =>
  `第${"一二三四五六七八九十"[number - 1]}章 灯火`;
