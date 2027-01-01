import type { DesignFiles, Project } from "../../book/model";
import { bookTools } from "../../codex/book-tools";
import { runTurn, type Tool, type ToolResult } from "../../codex/client";
import type { WireContent } from "../../codex/wire";
import { entriesOf, paragraphRef } from "../compile";
import { designOf } from "../design";
import { snapshotPage } from "../snapshot";
import spec from "../SPEC.md?raw";
import { surveyDesign, surveyText } from "../survey";
import { DesignDraft } from "./files";

// One request about the look of the book: Codex reads the design files and the
// book, edits the files, looks at the pages and says what it did.

export interface Selection {
  // What was picked on the page, in the reader's terms: 章节标题, 段落, 插图…
  what: string;
  chapterId?: string;
  blockId?: string;
  text: string;
  // The element as it stands on the page.
  html: string;
  page: string;
}
export type DesignStep =
  | { kind: "reading" }
  | { kind: "searching"; words: string }
  | { kind: "writing"; files: string[] }
  | { kind: "looking"; page: string };
export interface DesignRequest {
  project: Project;
  pictures: Record<string, Uint8Array>;
  files: DesignFiles;
  request: string;
  selection?: Selection;
  // The chapter on screen.
  chapterId?: string;
  model: string;
  effort?: string;
  signal: AbortSignal;
  onFiles(files: DesignFiles): void;
  onStep(step: DesignStep): void;
}
export interface DesignReply {
  files: DesignFiles;
  reply: string;
}

const role = `你是 Bookloom 的排版师。用户用一句话说想要的样子，你按下面的规范修改这本书的排版文件，做到为止。只用提供的工具。

`;

const clip = (text: string, length: number) =>
  text.length > length ? `${text.slice(0, length)}…` : text;

function outline(project: Project): string {
  const { chapters } = project;
  const picked = new Set<number>();
  for (let i = 0; i < Math.min(14, chapters.length); i++) picked.add(i);
  for (let i = 1; i < 14; i++)
    picked.add(Math.floor((i * chapters.length) / 14));
  for (let i = Math.max(0, chapters.length - 8); i < chapters.length; i++)
    picked.add(i);
  const volumes = [...new Set(chapters.map((c) => c.volume).filter(Boolean))];
  const opening = entriesOf(chapters[0])
    .slice(0, 14)
    .map(({ block, text }) => `[${paragraphRef(block.id)}] ${clip(text, 200)}`);
  const kinds = { "scene-break": new Map<string, number>(), heading: 0 };
  for (const chapter of chapters)
    for (const block of chapter.blocks) {
      if (block.kind === "heading") kinds.heading++;
      if (block.kind === "scene-break") {
        const text = block.text.trim();
        kinds["scene-break"].set(
          text,
          (kinds["scene-break"].get(text) || 0) + 1,
        );
      }
    }
  const breaks = [...kinds["scene-break"]]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([text, count]) => `“${clip(text, 20)}” ${count} 处`);
  return [
    `书名：${project.title}`,
    `作者：${project.author || "（未知）"}`,
    `章节：${chapters.length} 个${volumes.length ? `；卷：${volumes.slice(0, 30).join(" / ")}` : "；不分卷"}`,
    `章节标题举例：\n${[...picked]
      .sort((a, b) => a - b)
      .map((i) => `${i + 1}. ${clip(chapters[i].title, 60)}`)
      .join("\n")}`,
    `场景分隔：${breaks.join("；") || "没有"}；章内小标题：${kinds.heading} 个；插图：${project.figures.length} 幅`,
    `第 1 个章节「${chapters[0].title}」的开头：\n${opening.join("\n") || "（空）"}`,
  ].join("\n");
}

function requestText(request: DesignRequest, state: string): string {
  const { project, files, selection } = request;
  const history = project.designLog
    .slice(-8)
    .filter((entry) => entry.request)
    .map(
      (entry) =>
        `- 用户：${clip(entry.request, 300)}\n  结果：${clip(entry.reply, 300)}`,
    );
  const at = project.chapters.findIndex((c) => c.id === request.chapterId);
  return [
    `# 书\n${outline(project)}`,
    `# 现在的排版文件\n${
      Object.entries(files)
        .map(([path, text]) => `## ${path}\n\`\`\`\n${text}\n\`\`\``)
        .join("\n") || "（还没有，全部是默认）"
    }`,
    `# 现在的效果\n${state}`,
    history.length ? `# 之前的要求\n${history.join("\n")}` : "",
    at >= 0
      ? `# 用户正在看\n第 ${at + 1} 个章节「${project.chapters[at].title}」`
      : "",
    selection
      ? `# 用户选中的元素\n${selection.what}${selection.blockId ? `，段落编号 ${paragraphRef(selection.blockId)}` : ""}，在 ${selection.page}\n文字：${clip(selection.text, 400)}\nHTML：${clip(selection.html, 1200)}`
      : "",
    `# 用户的要求\n${request.request}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

export async function runDesignTurn(
  request: DesignRequest,
): Promise<DesignReply> {
  const { project, pictures, signal } = request;
  const draft = new DesignDraft(request.files, request.onFiles);
  const survey = async () =>
    surveyText(
      await surveyDesign(project, designOf(draft.files), signal),
      project,
    );
  const saved = async (
    issues: { level: string; file: string; message: string }[],
    paths: string[],
  ): Promise<ToolResult> => ({
    text: [
      "已保存。",
      ...issues.map((issue) => `注意 ${issue.file}：${issue.message}`),
      paths.includes("layout.json") ? await survey() : "",
    ]
      .filter(Boolean)
      .join("\n"),
  });
  const text = (value: unknown, name: string) => {
    if (typeof value !== "string") throw new Error(`缺少 ${name}`);
    return value;
  };
  const tools: Tool[] = [
    {
      name: "write_files",
      description:
        "写入一个或几个排版文件（整个文件的内容）。一起写入的文件一起检查，有一处错误就都不保存。",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["files"],
        properties: {
          files: {
            type: "array",
            minItems: 1,
            maxItems: 20,
            items: {
              type: "object",
              additionalProperties: false,
              required: ["path", "content"],
              properties: {
                path: { type: "string" },
                content: { type: "string" },
              },
            },
          },
        },
      },
      async run(args) {
        const files = (Array.isArray(args.files) ? args.files : []).map(
          (file: Record<string, unknown>) => ({
            path: text(file?.path, "path"),
            content: text(file?.content, "content"),
          }),
        );
        if (!files.length) throw new Error("files 不能为空");
        const paths = files.map((file) => file.path);
        request.onStep({ kind: "writing", files: paths });
        return saved(draft.write(files), paths);
      },
    },
    {
      name: "edit_file",
      description:
        "替换一个排版文件里的一段内容。find 要和文件里的文字完全一致。",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["path", "find", "replace"],
        properties: {
          path: { type: "string" },
          find: { type: "string" },
          replace: { type: "string" },
          all: { type: "boolean" },
        },
      },
      async run(args) {
        const path = text(args.path, "path");
        request.onStep({ kind: "writing", files: [path] });
        return saved(
          draft.edit(
            path,
            text(args.find, "find"),
            text(args.replace, "replace"),
            args.all === true,
          ),
          [path],
        );
      },
    },
    {
      name: "delete_file",
      description: "删除一个排版文件，恢复默认。",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["path"],
        properties: { path: { type: "string" } },
      },
      async run(args) {
        const path = text(args.path, "path");
        request.onStep({ kind: "writing", files: [path] });
        return saved(draft.remove(path), [path]);
      },
    },
    {
      name: "read_file",
      description: "读一个排版文件现在的内容。",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["path"],
        properties: { path: { type: "string" } },
      },
      run(args) {
        const path = text(args.path, "path");
        if (!(path in draft.files))
          throw new Error(
            `没有 ${path}。现有：${Object.keys(draft.files).join("、") || "无"}`,
          );
        return draft.files[path];
      },
    },
    {
      name: "preview",
      description:
        "看实际页面的样子（手机大小的第一屏）。page 可以写页面文件名（title.html）、volume、chapter、章节序号（12）、栏目名或标题里的字；paragraph 是段落编号，会翻到那一段。一次最多 4 页。",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["pages"],
        properties: {
          pages: {
            type: "array",
            minItems: 1,
            maxItems: 4,
            items: {
              type: "object",
              additionalProperties: false,
              required: ["page"],
              properties: {
                page: { type: "string" },
                paragraph: { type: "string" },
              },
            },
          },
        },
      },
      async run(args) {
        const wanted = (Array.isArray(args.pages) ? args.pages : []).slice(
          0,
          4,
        );
        const images: string[] = [];
        const lines: string[] = [];
        for (const item of wanted as Record<string, unknown>[]) {
          const name = text(item?.page, "page");
          const shot = await snapshotPage(
            project,
            pictures,
            designOf(draft.files),
            name,
            typeof item.paragraph === "string" ? item.paragraph : undefined,
          );
          if (!shot) {
            lines.push(`没有找到页面“${name}”。`);
            continue;
          }
          request.onStep({ kind: "looking", page: shot.title });
          images.push(shot.image);
          lines.push(
            `图 ${images.length}：${shot.title}${shot.findings.length ? `。${shot.findings.join("；")}` : ""}`,
          );
        }
        return { text: lines.join("\n"), images };
      },
    },
    ...bookTools(project).map((tool) => ({
      ...tool,
      run: (args: Record<string, unknown>, toolSignal: AbortSignal) => {
        request.onStep(
          tool.name === "search_book" && Array.isArray(args.words)
            ? { kind: "searching", words: args.words.join(" ") }
            : { kind: "reading" },
        );
        return tool.run(args, toolSignal);
      },
    })),
  ];
  const input: WireContent[] = [
    { type: "text", text: requestText(request, await survey()) },
  ];
  const { text: reply } = await runTurn({
    model: request.model,
    effort: request.effort,
    instructions: role + spec,
    input,
    tools,
    minutes: 15,
    signal,
  });
  return { files: draft.files, reply: reply.trim() };
}
