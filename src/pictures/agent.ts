import { z } from "zod";
import {
  chapterOf,
  newId,
  pointOrder,
  type Asset,
  type Book,
  type Point,
  type StoryNote,
} from "../book/model";
import { bookTools, readable } from "../codex/book-tools";
import { runTurn, type Tool } from "../codex/client";
import type { WireContent } from "../codex/wire";
import { designFor } from "../typeset/compile";
import { chartSpecSchema } from "./chart/spec";
import { mapSpecSchema } from "./map/spec";
import { printChart, printMap, type Printed } from "./print";
import role from "./GUIDE.md?raw";

// One request for a picture: Codex reads the novel as far as the reader has
// come, decides what the picture has to show and draws it.
export interface Drawn {
  kind: Asset["kind"];
  name: string;
  note: string;
  bytes: Uint8Array;
  spec?: unknown;
}
export type DrawStep =
  | { kind: "reading" }
  | { kind: "searching"; words: string }
  | { kind: "drawing" }
  | { kind: "checking" };
export interface DrawRequest {
  book: Book;
  request: string;
  // Nothing after this point is read or shown. Left out: the whole book.
  upTo?: Point;
  // Words the reader marked.
  passage?: string;
  // The picture to make again, with changes.
  from?: Asset;
  model: string;
  effort?: string;
  signal: AbortSignal;
  onStep(step: DrawStep): void;
}
export interface DrawReply {
  pictures: Drawn[];
  notes: StoryNote[];
  reply: string;
}

const dataUrl = async (bytes: Uint8Array, mime: string) => {
  const bitmap = await createImageBitmap(
    new Blob([new Uint8Array(bytes)], { type: mime }),
  );
  const scale = Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL("image/jpeg", 0.85);
};
const compact = (text: string) => text.replace(/\s+/g, "");
const jsonSchema = (schema: z.ZodType) => {
  const { $schema: _, ...rest } = z.toJSONSchema(schema) as Record<
    string,
    unknown
  >;
  return rest;
};

export async function drawPicture(request: DrawRequest): Promise<DrawReply> {
  const { book, upTo, from, signal, onStep } = request;
  const { project } = book;
  const chapters = readable(project, upTo);
  // A place that is no longer in the book must not open the rest of it.
  if (upTo && !chapters.length)
    throw new Error("找不到读到的地方，请翻一页再试。");
  const limit = upTo ? (pointOrder(project, upTo) ?? -1) : undefined;
  const known = (point: Point | undefined) =>
    limit === undefined ||
    (!!point && (pointOrder(project, point) ?? Infinity) <= limit);
  // A picture or note made further on would give away what is still to come.
  const notes = project.storyNotes.filter((note) => known(note.at));
  const pictures = project.assets.filter(
    (asset) =>
      asset.kind === "image" &&
      (asset.origin === "drawn" ? known(asset.upTo) : !upTo),
  );
  const drawn: Drawn[] = [];
  const added: StoryNote[] = [];
  const print = (
    name: string,
    description: string,
    schema: z.ZodType,
    draw: (input: unknown) => Promise<Printed>,
    kind: "map" | "chart",
  ): Tool => ({
    name,
    description,
    parameters: jsonSchema(schema),
    async run(args) {
      onStep({ kind: "drawing" });
      const result = await draw(args);
      const look = await result.look();
      const picture: Drawn = {
        kind,
        name: result.title,
        note: "",
        bytes: await result.bytes(),
        spec: result.spec,
      };
      // The latest version of a sheet is the one that counts.
      const at = drawn.findIndex((item) => item.kind === kind);
      if (at < 0) drawn.push(picture);
      else drawn[at] = picture;
      onStep({ kind: "checking" });
      return {
        text: "画好了，看一看。需要调整就用改过的数据再画一次。",
        images: [look],
      };
    },
  });
  const tools: Tool[] = [
    ...bookTools(project, upTo).map((tool) => ({
      ...tool,
      run: (args: Record<string, unknown>, toolSignal: AbortSignal) => {
        onStep(
          tool.name === "search_book" && Array.isArray(args.words)
            ? { kind: "searching", words: args.words.join(" ") }
            : { kind: "reading" },
        );
        return tool.run(args, toolSignal);
      },
    })),
    print("show_map", "画一张地图。", mapSpecSchema, printMap, "map"),
    print(
      "show_chart",
      "画一张人物关系图。",
      chartSpecSchema,
      printChart,
      "chart",
    ),
    {
      name: "view_picture",
      description: "看一张书里已有的图，保持人物和场景的样子一致。",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["name"],
        properties: { name: { type: "string" } },
      },
      async run(args) {
        const asset = pictures.find((item) => item.name === String(args.name));
        if (!asset || !book.pictures[asset.id]) throw new Error("没有这张图。");
        return {
          text: `${asset.name}。${asset.note}`,
          images: [await dataUrl(book.pictures[asset.id], asset.mime)],
        };
      },
    },
    {
      name: "remember",
      description:
        "记下以后画图要保持一致的事实（长相、衣着、器物、地方的样子、势力归属）。quote 是原文里的一句话，要一字不差。",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["subject", "detail", "quote", "chapter"],
        properties: {
          subject: { type: "string", description: "人物、地方或东西的名字" },
          detail: { type: "string" },
          quote: { type: "string" },
          chapter: { type: "integer", minimum: 1 },
        },
      },
      run(args) {
        const quote = compact(String(args.quote || ""));
        const chapter = chapters[Number(args.chapter) - 1];
        const block =
          quote.length > 3 &&
          chapter?.blocks.find((item) => compact(item.text).includes(quote));
        if (!chapter || !block) throw new Error("这一章里没有这句原文。");
        added.push({
          id: newId(),
          subject: String(args.subject).slice(0, 100),
          detail: String(args.detail).slice(0, 1000),
          quote: String(args.quote).slice(0, 500),
          at: { chapterId: chapter.id, blockId: block.id },
        });
        return "记下了。";
      },
    },
  ];

  const { theme } = designFor(project);
  const here = upTo && chapterOf(project, upTo);
  const at = here ? project.chapters.indexOf(here) + 1 : chapters.length;
  const input: WireContent[] = [
    {
      type: "text",
      text: [
        `书名：《${project.title}》${project.author ? `，作者 ${project.author}` : ""}`,
        upTo
          ? `读到：第 ${at} 章节「${here?.title}」，全书共 ${project.chapters.length} 个章节。之后的内容你看不到，也不要凭对原著的了解提到。`
          : `全书共 ${project.chapters.length} 个章节，都可以用。`,
        upTo && here
          ? `读到的地方：\n${chapters
              .at(-1)!
              .blocks.slice(-6)
              .map((block) => block.text.trim())
              .join("\n")
              .slice(-1200)}`
          : "",
        notes.length
          ? `已经记下的事实：\n${notes
              .slice(-80)
              .map((note) => `- ${note.subject}：${note.detail}`)
              .join("\n")}`
          : "",
        pictures.length
          ? `已有的图：\n${pictures
              .slice(-40)
              .map(
                (asset) =>
                  `- ${asset.name}${asset.note ? `：${asset.note}` : ""}`,
              )
              .join("\n")}`
          : "",
        `书页的颜色：纸 ${theme.paper}，字 ${theme.ink}，强调 ${theme.accent}。`,
        request.passage
          ? `选中的原文：\n${request.passage.slice(0, 3000)}`
          : "",
        from
          ? `在这张图的基础上改：「${from.name}」。${from.note}${
              from.spec ? `\n它的数据：${JSON.stringify(from.spec)}` : ""
            }`
          : "",
        `要画的：${request.request}`,
      ]
        .filter(Boolean)
        .join("\n\n"),
    },
  ];
  if (from && from.kind === "image" && book.pictures[from.id])
    input.push({
      type: "image",
      url: await dataUrl(book.pictures[from.id], from.mime),
    });
  onStep({ kind: "reading" });
  const reply = await runTurn({
    model: request.model,
    effort: request.effort,
    instructions: role,
    input,
    tools,
    images: true,
    minutes: 15,
    signal,
    onImage: () => onStep({ kind: "checking" }),
  });
  const { name, note } = readReply(reply.text);
  // The image model may be asked again for a better version; the last counts.
  const image = reply.images.at(-1);
  if (image) drawn.push({ kind: "image", name: "", note: "", bytes: image });
  if (!drawn.length)
    throw new Error(note || "这次没有画出来，换个说法再试一次。");
  return {
    pictures: drawn.map((picture) => ({
      ...picture,
      name: (picture.name || name || request.request.split("\n")[0]).slice(
        0,
        80,
      ),
      note,
    })),
    notes: added,
    reply: note,
  };
}
// The first line names the picture, the rest says what it shows.
export function readReply(text: string) {
  const [first = "", ...rest] = text.trim().split(/\n+/);
  const name = first
    .replace(/^[#*\s]+|[*\s]+$/g, "")
    .replace(/^图名[:：]\s*/, "");
  return name.length <= 40
    ? { name, note: rest.join("\n").trim().slice(0, 1000) }
    : { name: "", note: text.trim().slice(0, 1000) };
}
