import { importTxt } from "./txt";
import type { Chapter, Project } from "../model";

export type Reply =
  | { error: string }
  | { run: Chapter[]; done: number; total: number }
  | { project: Project; notices: string[] };

self.onmessage = async (
  event: MessageEvent<{ name: string; bytes: Uint8Array; encoding?: string }>,
) => {
  const { name, bytes, encoding } = event.data;
  try {
    const {
      book: { project },
      notices,
    } = await importTxt(name, bytes, encoding);
    // Bound the main thread work of deserializing a long book per message.
    const { chapters } = project;
    for (let i = 0; i < chapters.length; i += 100) {
      const run = chapters.slice(i, i + 100);
      self.postMessage({ run, done: i + run.length, total: chapters.length });
    }
    self.postMessage({ project: { ...project, chapters: [] }, notices });
  } catch (error) {
    self.postMessage({
      error:
        error instanceof Error ? error.message : "无法读取小说，请检查文件。",
    });
  }
};
