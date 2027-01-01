import type { Chapter } from "../model";
import type { ImportResult } from "./base";
import { importTxt } from "./txt";
import type { Reply } from "./worker";

export { parseTxt, decodeText } from "./txt";
export const MAX_FILE_BYTES = 80 * 1024 * 1024;
export interface ImportOptions {
  encoding?: string;
  onProgress?(done: number, total: number): void;
}

export async function importBook(
  name: string,
  bytes: Uint8Array,
  options: ImportOptions = {},
): Promise<ImportResult> {
  if (!bytes.length) throw new Error("文件为空，请选择包含正文的小说。");
  if (bytes.length > MAX_FILE_BYTES)
    throw new Error("文件超过 80 MB，请先拆分或缩小文件。");
  if (/\.epub$/i.test(name)) {
    const { importEpub } = await import("./epub");
    return importEpub(name, bytes, options.onProgress);
  }
  if (!/\.txt$/i.test(name)) throw new Error("请选择 TXT 或 EPUB 文件。");
  const { encoding, onProgress } = options;
  if (typeof Worker === "undefined") {
    const result = await importTxt(name, bytes, encoding);
    const total = result.book.project.chapters.length;
    onProgress?.(total, total);
    return result;
  }
  const worker = new Worker(new URL("./worker.ts", import.meta.url), {
    type: "module",
  });
  try {
    return await new Promise<ImportResult>((resolve, reject) => {
      const chapters: Chapter[] = [];
      worker.onerror = () => reject(new Error("无法读取小说，请重新导入。"));
      worker.onmessage = ({ data }: MessageEvent<Reply>) => {
        if ("error" in data) reject(new Error(data.error));
        else if ("run" in data) {
          chapters.push(...data.run);
          onProgress?.(data.done, data.total);
        } else
          resolve({
            book: {
              project: { ...data.project, chapters },
              source: bytes,
              pictures: {},
            },
            notices: data.notices,
          });
      };
      worker.postMessage({ name, bytes, encoding });
    });
  } finally {
    worker.terminate();
  }
}
