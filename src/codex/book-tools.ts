import { pointOrder, type Point, type Project } from "../book/model";
import { readPattern } from "../typeset/patterns";
import { inTurns } from "../platform/idle";
import type { Tool } from "./client";

// Lets Codex read the novel for itself. With a limit, nothing after that
// point can be found or read.

const ref = (id: string) => id.slice(0, 8);
const excerpt = (text: string) => text.replace(/^(.{260}).+$/su, "$1…");
const number = (value: unknown, fallback: number, low: number, high: number) =>
  Math.min(
    high,
    Math.max(
      low,
      Number.isFinite(Number(value)) ? Math.trunc(Number(value)) : fallback,
    ),
  );

export interface Passage {
  chapter: number;
  title: string;
  blockId: string;
  chapterId: string;
  text: string;
}
// The paragraphs that may be read, chapter by chapter.
export function readable(project: Project, upTo?: Point) {
  if (!upTo) return project.chapters;
  const limit = pointOrder(project, upTo);
  if (limit === undefined) return [];
  let order = 0;
  const chapters: Project["chapters"] = [];
  for (const chapter of project.chapters) {
    if (order > limit) break;
    const rest = limit - order;
    chapters.push(
      rest >= chapter.blocks.length
        ? chapter
        : { ...chapter, blocks: chapter.blocks.slice(0, rest) },
    );
    order += chapter.blocks.length + 1;
  }
  return chapters;
}

export async function searchBook(
  chapters: Project["chapters"],
  words: string[],
  {
    regex = false,
    from = 1,
    to = chapters.length,
    limit = 30,
    newest = false,
    signal,
  }: {
    regex?: boolean;
    from?: number;
    to?: number;
    limit?: number;
    newest?: boolean;
    signal?: AbortSignal;
  } = {},
): Promise<{ total: number; found: Passage[] }> {
  const patterns = regex ? words.map(readPattern) : [];
  const found: Passage[] = [];
  let total = 0;
  const range = chapters
    .map((chapter, i) => ({ chapter, i }))
    .slice(from - 1, to);
  if (newest) range.reverse();
  await inTurns(
    range,
    ({ chapter, i }) => {
      const blocks = newest ? [...chapter.blocks].reverse() : chapter.blocks;
      for (const block of blocks) {
        const hit = regex
          ? patterns.some((pattern) => pattern.test(block.text))
          : words.every((word) => block.text.includes(word));
        if (!hit) continue;
        total++;
        if (found.length < limit)
          found.push({
            chapter: i + 1,
            title: chapter.title,
            blockId: block.id,
            chapterId: chapter.id,
            text: block.text.trim(),
          });
      }
    },
    { signal },
  );
  return { total, found };
}

export function bookTools(project: Project, upTo?: Point): Tool[] {
  const chapters = readable(project, upTo);
  return [
    {
      name: "search_book",
      description:
        "在小说正文里查找。words 里的词要同时出现在一段里；regex 为 true 时 words 是正则，符合任意一个即可。返回章节序号、段落编号和原文。",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["words"],
        properties: {
          words: {
            type: "array",
            items: { type: "string" },
            minItems: 1,
            maxItems: 6,
          },
          regex: { type: "boolean" },
          from_chapter: { type: "integer", minimum: 1 },
          to_chapter: { type: "integer", minimum: 1 },
          newest_first: {
            type: "boolean",
            description: "从后往前找，先看到离现在最近的",
          },
          limit: { type: "integer", minimum: 1, maximum: 80 },
        },
      },
      async run(args, signal) {
        const words = (Array.isArray(args.words) ? args.words : [])
          .map((word) => String(word).trim())
          .filter(Boolean);
        if (!words.length) throw new Error("words 不能为空");
        const { total, found } = await searchBook(chapters, words, {
          regex: args.regex === true,
          from: number(args.from_chapter, 1, 1, chapters.length),
          to: number(args.to_chapter, chapters.length, 1, chapters.length),
          limit: number(args.limit, 24, 1, 80),
          newest: args.newest_first === true,
          signal,
        });
        if (!total) return "没有找到。";
        return [
          `共 ${total} 段${total > found.length ? `，列出 ${found.length} 段` : ""}：`,
          ...found.map(
            (p) =>
              `第 ${p.chapter} 章节「${p.title}」[${ref(p.blockId)}] ${excerpt(p.text)}`,
          ),
        ].join("\n");
      },
    },
    {
      name: "read_chapter",
      description:
        "按顺序读一个章节的原文，每段前面有段落编号。长章节分次读，用 from 指定从第几段开始。",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["chapter"],
        properties: {
          chapter: {
            type: "integer",
            minimum: 1,
            description: "章节序号，从 1 开始",
          },
          from: { type: "integer", minimum: 1 },
          count: { type: "integer", minimum: 1, maximum: 200 },
        },
      },
      run(args) {
        if (!chapters.length) throw new Error("找不到阅读位置，请重新选择。");
        const index = number(args.chapter, 0, 0, chapters.length + 1);
        const chapter = chapters[index - 1];
        if (!chapter)
          throw new Error(`章节序号要在 1 到 ${chapters.length} 之间`);
        const from = number(
          args.from,
          1,
          1,
          Math.max(1, chapter.blocks.length),
        );
        const blocks = chapter.blocks.slice(
          from - 1,
          from - 1 + number(args.count, 80, 1, 200),
        );
        let text = `第 ${index} 章节「${chapter.title}」${chapter.volume ? `（${chapter.volume}）` : ""}，共 ${chapter.blocks.length} 段：`;
        for (const [i, block] of blocks.entries()) {
          const line = `\n[${ref(block.id)}] ${block.text.trim()}`;
          if (text.length + line.length > 24_000)
            return `${text}\n（从第 ${from + i} 段继续）`;
          text += line;
        }
        return text;
      },
    },
    {
      name: "list_chapters",
      description: "列出章节标题和所在的卷。",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          from: { type: "integer", minimum: 1 },
          count: { type: "integer", minimum: 1, maximum: 400 },
        },
      },
      run(args) {
        const from = number(args.from, 1, 1, chapters.length);
        const list = chapters.slice(
          from - 1,
          from - 1 + number(args.count, 200, 1, 400),
        );
        let volume = "";
        return list
          .map((chapter, i) => {
            const head =
              chapter.volume !== volume
                ? `【${chapter.volume || "不分卷"}】\n`
                : "";
            volume = chapter.volume;
            return `${head}${from + i}. ${chapter.title}`;
          })
          .join("\n");
      },
    },
  ];
}
