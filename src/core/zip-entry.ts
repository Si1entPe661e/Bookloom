import type JSZip from "jszip";

// JSZip documents this cross-platform API but omits it from its TypeScript declarations.
interface ZipEntryStream {
  on(event: "data", callback: (chunk: Uint8Array) => void): ZipEntryStream;
  on(event: "end", callback: () => void): ZipEntryStream;
  on(event: "error", callback: (error: Error) => void): ZipEntryStream;
  pause(): ZipEntryStream;
  resume(): ZipEntryStream;
}
export async function readZipEntry(
  file: JSZip.JSZipObject,
  limit: number,
  message = "压缩包文件解压后超过读取上限。",
) {
  if (!Number.isSafeInteger(limit) || limit < 0)
    throw new Error("压缩包读取上限无效。");
  const streamed = file as JSZip.JSZipObject & {
    internalStream(type: "uint8array"): ZipEntryStream;
  };
  return new Promise<Uint8Array>((resolve, reject) => {
    const chunks: Uint8Array[] = [];
    let size = 0,
      settled = false;
    const stream = streamed.internalStream("uint8array");
    stream
      .on("data", (chunk) => {
        if (settled) return;
        size += chunk.byteLength;
        if (size > limit) {
          settled = true;
          stream.pause();
          chunks.length = 0;
          reject(new Error(message));
        } else chunks.push(new Uint8Array(chunk));
      })
      .on("error", (e) => {
        if (!settled) {
          settled = true;
          reject(e);
        }
      })
      .on("end", () => {
        if (settled) return;
        settled = true;
        const bytes = new Uint8Array(size);
        let offset = 0;
        for (const chunk of chunks) {
          bytes.set(chunk, offset);
          offset += chunk.length;
        }
        resolve(bytes);
      })
      .resume();
  });
}
