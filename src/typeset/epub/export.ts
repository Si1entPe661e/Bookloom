import type JSZip from "jszip";
import type { Book, Project } from "../../book/model";
import { designFor, typeset } from "../compile";
import { batches, type Checkpoint, type ExportOptions } from "./batch";
import { packageEpub } from "./package";
import { checkPackage } from "./verify";

// Reject invalid source characters before XML escaping or UTF-8 encoding
// can silently remove or replace them.
const invalid = /[\x00-\x08\x0b\x0c\x0e-\x1f\uD800-\uDFFF\uFFFD-\uFFFF]/u;

async function checkSource(project: Project, checkpoint: Checkpoint) {
  if (!project.title.trim()) throw new Error("请填写书名后导出。");
  if (invalid.test(project.title) || invalid.test(project.author))
    throw new Error("书名或作者含乱码，请修改后导出。");
  let hasText = false;
  for (const [index, chapter] of project.chapters.entries()) {
    if (!chapter.title.trim())
      throw new Error(`请填写第 ${index + 1} 章的标题。`);
    if (invalid.test(chapter.title) || invalid.test(chapter.volume))
      throw new Error(`第 ${index + 1} 章的标题或卷名含乱码，请检查原文。`);
    for (const block of chapter.blocks) {
      if (invalid.test(block.text))
        throw new Error(`「${chapter.title}」含乱码，请检查原文编码。`);
      if (!hasText && block.text.trim()) hasText = true;
    }
    await checkpoint();
  }
  if (!hasText) throw new Error("书中没有正文，请添加内容后导出。");
  const assets = new Map(project.assets.map((asset) => [asset.id, asset]));
  for (const figure of project.figures) {
    const asset = assets.get(figure.assetId);
    if (!asset) throw new Error("插图缺失，请重新添加。");
    if (invalid.test(figure.caption || asset.name))
      throw new Error("图注或图片名称含乱码，请修改后导出。");
  }
}

async function compress(
  zip: JSZip,
  progress: (percent: number) => void,
  signal?: AbortSignal,
) {
  // Keep local file headers complete, especially the first mimetype entry.
  const stream = zip.generateInternalStream({
    type: "uint8array",
    compression: "DEFLATE",
    mimeType: "application/epub+zip",
  });
  return new Promise<Uint8Array>((resolve, reject) => {
    const abort = () => {
      stream.pause();
      reject(signal!.reason);
    };
    signal?.addEventListener("abort", abort, { once: true });
    stream
      .accumulate(({ percent }) => {
        if (!signal?.aborted) progress(percent);
      })
      .then(resolve, () => reject(new Error("EPUB 打包失败，请重新导出。")))
      .finally(() => signal?.removeEventListener("abort", abort));
  });
}

export async function exportEpub(
  book: Book,
  { signal, onProgress }: ExportOptions = {},
): Promise<Uint8Array> {
  signal?.throwIfAborted();
  const checkpoint = batches(signal);
  const { project } = book;
  await checkSource(project, checkpoint);
  const set = typeset(project, designFor(project));
  const count = set.pages.length;
  const total = count * 3;
  let previous = -1;
  const report = (done: number) => {
    if (done > previous) {
      previous = done;
      onProgress?.(done, total);
    }
  };
  report(0);
  await checkpoint(true);
  const zip = await packageEpub(book, set, checkpoint, report);
  await checkpoint(true);
  const bytes = await compress(
    zip,
    (percent) => report(count + Math.floor((count * percent) / 100)),
    signal,
  );
  await checkpoint(true);
  const problems = await checkPackage(bytes, book, set, checkpoint, (done) =>
    report(count * 2 + Math.min(count - 1, done)),
  );
  signal?.throwIfAborted();
  if (problems.length) throw new Error(problems.join("\n"));
  report(total);
  return bytes;
}
