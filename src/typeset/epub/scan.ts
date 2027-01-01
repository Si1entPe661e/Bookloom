import { SaxesParser, type SaxesTagNS } from "saxes";
import type { Checkpoint } from "./batch";

export class Problem extends Error {}

export interface Paragraph {
  id: string;
  text: string;
}

export const attr = (tag: SaxesTagNS, name: string) =>
  tag.attributes[name]?.value ?? "";

export function cssLinks(css: string) {
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, "");
  return Array.from(
    plain.matchAll(/url\(\s*(["']?)([^"')]*?)\1\s*\)/gi),
    (match) => match[2],
  );
}

// Stream even the index files. A long book's NCX can have thousands of entries.
export async function scanXml(
  xml: string,
  checkpoint: Checkpoint,
  open: (tag: SaxesTagNS) => void,
  close?: (tag: SaxesTagNS) => void,
  text?: (value: string) => void,
) {
  const parser = new SaxesParser({ xmlns: true });
  parser.on("opentag", open);
  if (close) parser.on("closetag", close);
  if (text) {
    parser.on("text", text);
    parser.on("cdata", text);
  }
  parser.on("error", () => {
    throw new Problem("书页格式有误，请检查排版后重新导出。");
  });
  for (let i = 0; i < xml.length; i += 32768) {
    parser.write(xml.slice(i, i + 32768));
    await checkpoint();
  }
  parser.close();
}

export const brokenLink = "书中有失效的链接，请检查目录和插图后重新导出。";

export async function scanDocument(
  xml: string,
  checkpoint: Checkpoint,
  root: string,
  ids: Set<string>,
  link: (href: string) => string,
) {
  const paragraphs: Paragraph[] = [];
  const titles = new Map<string, Set<string>>();
  const images = new Set<string>();
  let first = true;
  let inBody = false;
  let toc: SaxesTagNS | undefined;
  let capture: SaxesTagNS | undefined;
  let value = "";
  let label = "";
  const title = (path: string, name: string) => {
    if (!titles.has(path)) titles.set(path, new Set());
    titles.get(path)!.add(name.trim());
  };

  await scanXml(
    xml,
    checkpoint,
    (tag) => {
      const { local } = tag;
      if (
        first &&
        (local !== root ||
          (root === "html" && tag.uri !== "http://www.w3.org/1999/xhtml"))
      )
        throw new Problem("书页格式错误，请检查排版后重新导出。");
      first = false;
      if (local === "body") inBody = true;
      if (local === "navPoint") label = "";
      if (
        local === "nav" &&
        attr(tag, "epub:type").split(/\s+/).includes("toc")
      )
        toc = tag;
      const id = attr(tag, "id");
      if (id) {
        if (ids.has(id))
          throw new Problem("书页中有重复内容，请检查排版后重新导出。");
        ids.add(id);
      }
      if (root === "html" && id.startsWith("b-")) {
        if (capture || !inBody)
          throw new Problem("正文位置有误，请检查排版后重新导出。");
        capture = tag;
        value = "";
      } else if (
        (local === "a" && toc) ||
        (local === "text" && root === "ncx") ||
        local === "style"
      ) {
        capture = tag;
        value = "";
      }
      let destination = "";
      for (const name of ["src", "href", "xlink:href"]) {
        if (!tag.attributes[name]) continue;
        const path = link(attr(tag, name));
        destination ||= path;
      }
      if (
        !destination &&
        ["a", "img", "image", "link", "content", "use"].includes(local)
      )
        throw new Problem(brokenLink);
      if (local === "img" || local === "image") images.add(destination);
      if (local === "content" && root === "ncx") title(destination, label);
      if (
        root === "svg" ||
        tag.uri === "http://www.w3.org/2000/svg" ||
        tag.attributes.style
      )
        for (const attribute of Object.values(tag.attributes))
          for (const url of cssLinks(attribute.value)) link(url);
    },
    (tag) => {
      if (tag === toc) toc = undefined;
      if (tag.local === "body") inBody = false;
      if (tag !== capture) return;
      if (tag.local === "a") title(link(attr(tag, "href")), value);
      else if (tag.local === "text") label = value;
      else if (tag.local === "style") {
        for (const url of cssLinks(value)) link(url);
      } else paragraphs.push({ id: attr(tag, "id"), text: value });
      capture = undefined;
    },
    (text) => {
      if (capture) value += text;
    },
  );
  return { paragraphs, titles, images };
}
