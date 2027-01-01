import { SaxesParser } from "saxes";
import type { Checkpoint } from "./batch";

// Adobe RMSDK's flow limit includes the document around the chapter.
export const MAX_FLOW_BYTES = 260 * 1024;
const encoder = new TextEncoder();
export const byteSize = (text: string) => encoder.encode(text).length;

// Only reopen structural containers. A heading, figure or marked paragraph
// stays intact, even when a design wraps a whole chapter in a single div.
export async function splitBody(
  body: string,
  limit: number,
  checkpoint: Checkpoint,
): Promise<string[]> {
  if (body.length * 3 <= limit || byteSize(body) <= limit) return [body];
  const parser = new SaxesParser({ fragment: true });
  const wrappers: { open: string; close: string }[] = [];
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  let last = 0;
  let prefix = "";
  let reopen = "";
  let close = "";
  let size = 0;

  function boundary(end: number) {
    const suffix = wrappers
      .map((w) => w.close)
      .reverse()
      .join("");
    const added = byteSize(body.slice(last, end));
    if (size + added + suffix.length > limit && last > start) {
      parts.push(prefix + body.slice(start, last) + close);
      start = last;
      prefix = reopen;
      size = byteSize(prefix);
    }
    size += added;
    if (size + suffix.length > limit)
      throw new Error("单段内容过长，请拆分段落或缩短装饰后导出。");
    last = end;
    reopen = wrappers.map((w) => w.open).join("");
    close = suffix;
  }

  parser.on("opentag", ({ name, attributes, isSelfClosing }) => {
    if (
      depth === wrappers.length &&
      (name === "section" || name === "div") &&
      !attributes.id &&
      !isSelfClosing
    ) {
      const end = parser.position;
      wrappers.push({
        open: body.slice(body.lastIndexOf("<", end - 1), end),
        close: `</${name}>`,
      });
    }
    depth++;
  });
  parser.on("closetag", () => {
    if (depth === wrappers.length) wrappers.pop();
    if (--depth === wrappers.length) boundary(parser.position);
  });
  for (let offset = 0; offset < body.length; offset += 32768) {
    parser.write(body.slice(offset, offset + 32768));
    await checkpoint();
  }
  parser.close();
  boundary(body.length);
  parts.push(prefix + body.slice(start));
  return parts;
}
