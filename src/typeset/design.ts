import type { DesignFiles } from "../book/model";
import { readArt } from "./art";
import { baseCss, checkCss } from "./css";
import {
  layoutSchema,
  type ChapterWhen,
  type Layout,
  type Rule,
  type Section,
} from "./layout";
import {
  artPath,
  escapeXml,
  innerMarkup,
  readMarkup,
  readTemplate,
  type Template,
} from "./markup";
import { defaultTitles, groupNames, readPattern } from "./patterns";
import {
  contrast,
  defaultTheme,
  fillValues,
  themeSchema,
  themeValues,
  type Theme,
} from "./theme";

// A design is a handful of small files. Reading them gives everything needed
// to set a book, or says what is wrong and in which file.

export interface Issue {
  file: string;
  // "error" keeps the file from being used; "warning" is worth a second look.
  level: "error" | "warning";
  message: string;
}
export interface ReadySection extends Omit<Section, "when" | "template"> {
  when: ReadyChapterWhen;
  template?: Template;
}
export interface ReadyChapterWhen {
  title?: RegExp;
  volume?: RegExp;
  position?: ChapterWhen["position"];
}
export interface ReadyRule {
  id: string;
  when: Omit<
    Rule["when"],
    "text" | "from" | "until" | "previous" | "next" | "chapter"
  > & {
    text?: RegExp;
    from?: RegExp;
    until?: RegExp;
    previous?: RegExp;
    next?: RegExp;
    chapter?: ReadyChapterWhen;
  };
  do: Omit<Rule["do"], "mark"> & {
    mark?: { pattern: RegExp; groups: string[]; class?: string }[];
  };
}
export interface ReadyPage {
  file: string;
  at: "start" | "end";
  name: string;
  toc: boolean;
  template: Template;
}
export interface Design {
  theme: Theme;
  // Base rules and style.css with the theme's values filled in; drawings are
  // still named by their path.
  css: string;
  art: Record<string, string>;
  chapter: Template;
  volume?: Template;
  sections: ReadySection[];
  pages: ReadyPage[];
  rules: ReadyRule[];
  titles: { chapter: RegExp[]; volume: RegExp[] };
}

export const defaultFiles: DesignFiles = {
  "chapter.html": `<section class="chapter">
  <header class="chapter-head">
    <h1 class="chapter-title">{{#label}}<span class="label">{{label}}</span> {{/label}}{{#name}}<span class="name">{{name}}</span>{{/name}}</h1>
  </header>
  {{picture}}
  {{content}}
</section>`,
};

const place = (path: PropertyKey[]) =>
  path
    .map((part) =>
      typeof part === "number" ? `[${part}]` : `.${String(part)}`,
    )
    .join("")
    .replace(/^\./, "");

function readJson<T>(
  files: DesignFiles,
  file: string,
  parse: (value: unknown) => {
    success: boolean;
    data?: T;
    error?: { issues: { path: PropertyKey[]; message: string }[] };
  },
  fallback: T,
  issues: Issue[],
): T {
  const source = files[file];
  if (source === undefined) return fallback;
  let value: unknown;
  try {
    value = JSON.parse(source);
  } catch (error) {
    issues.push({
      file,
      level: "error",
      message: `不是有效的 JSON：${(error as Error).message}`,
    });
    return fallback;
  }
  const result = parse(value);
  if (result.success) return result.data!;
  for (const issue of result.error!.issues.slice(0, 8))
    issues.push({
      file,
      level: "error",
      message: `${place(issue.path) || "内容"}：${issue.message}`,
    });
  return fallback;
}

export function readDesign(files: DesignFiles): {
  design: Design;
  issues: Issue[];
} {
  const issues: Issue[] = [];
  const say = (
    file: string,
    message: string,
    level: Issue["level"] = "error",
  ) => issues.push({ file, level, message });
  for (const [file, text] of Object.entries(files))
    if (text.length > 200_000) say(file, "文件太长，请缩减到 20 万字符以内");
  const theme = readJson(
    files,
    "theme.json",
    (value) => themeSchema.safeParse(value),
    defaultTheme,
    issues,
  );
  const layout: Layout = readJson(
    files,
    "layout.json",
    (value) => layoutSchema.safeParse(value),
    layoutSchema.parse({}),
    issues,
  );
  const values = themeValues(theme);
  if (contrast(theme.ink, theme.paper) < 4.5)
    say("theme.json", "正文颜色和纸色太接近，对比度要达到 4.5", "warning");

  const art: Record<string, string> = {};
  const drawingValues = Object.fromEntries(
    Object.entries(values).map(([key, value]) => [
      key,
      escapeXml(value).replace(/'/g, "&apos;"),
    ]),
  );
  for (const [file, source] of Object.entries(files)) {
    if (!file.startsWith("art/")) continue;
    if (!artPath.test(file)) {
      say(file, "文件名用小写字母、数字和连字符，例如 art/cloud.svg");
      continue;
    }
    const drawing = fillValues(source, drawingValues);
    if (/var\(\s*--/.test(drawing))
      say(file, "有变量未定义或循环引用，请检查 theme.json");
    const result = readArt(drawing);
    for (const message of result.issues) say(file, message);
    if (result.svg) art[file] = result.svg;
  }
  const needArt = (file: string, used: string[]) => {
    for (const path of used)
      if (!(path in files)) say(file, `引用了不存在的 ${path}`);
  };

  const source = fillValues(files["style.css"] || "", values);
  const css = checkCss(source);
  for (const message of css.errors) say("style.css", message);
  for (const message of css.warnings) say("style.css", message, "warning");
  needArt("style.css", css.art);
  const unresolved = /var\(\s*--([\w-]+)/.exec(source);
  if (unresolved)
    say("style.css", `--${unresolved[1]} 未定义或循环引用，请检查 theme.json`);

  const templates = new Map<string, Template | null>();
  const template = (file: string): Template | null => {
    if (!templates.has(file)) {
      const text = files[file] ?? defaultFiles[file];
      if (text === undefined) templates.set(file, null);
      else {
        const result = readTemplate(text);
        for (const message of result.issues) say(file, message);
        needArt(file, result.art);
        templates.set(file, result.template);
      }
    }
    return templates.get(file)!;
  };
  const flowing = new Map<string, Template | null>();
  const flows = (file: string): Template | null => {
    if (flowing.has(file)) return flowing.get(file)!;
    let ready = template(file);
    if (ready && !ready.slots.has("content")) {
      say(file, "缺少 {{content}}，正文没有地方放");
      ready = null;
    } else if (ready && !ready.slots.has("title") && !ready.slots.has("name"))
      say(file, "页面上看不到章名（{{title}} 或 {{name}}）", "warning");
    flowing.set(file, ready);
    return ready;
  };
  const chapter =
    flows("chapter.html") ||
    readTemplate(defaultFiles["chapter.html"]).template!;
  // Some volumes open with a few words of their own.
  const volume = "volume.html" in files ? template("volume.html") : null;
  if (volume && !volume.slots.has("content"))
    say("volume.html", "缺少 {{content}}，卷首的文字没有地方放");
  if (volume && !volume.slots.has("volume") && !volume.slots.has("volume.name"))
    say(
      "volume.html",
      "页面上看不到卷名（{{volume}} 或 {{volume.name}}）",
      "warning",
    );

  const pattern = (where: string, value: string | undefined) => {
    if (value === undefined) return undefined;
    try {
      return readPattern(value);
    } catch (error) {
      say("layout.json", `${where}：${(error as Error).message}`);
      return undefined;
    }
  };
  const chapterWhen = (where: string, when: ChapterWhen): ReadyChapterWhen => ({
    title: pattern(`${where}.title`, when.title),
    volume: pattern(`${where}.volume`, when.volume),
    position: when.position,
  });
  const title = (key: "chapter" | "volume") => {
    const own = layout.titles[key];
    if (!own) return defaultTitles[key];
    const ready = pattern(`titles.${key}`, own);
    if (!ready) return defaultTitles[key];
    const groups = groupNames(own);
    if (!groups.includes("label") || !groups.includes("name")) {
      say("layout.json", `titles.${key} 要有 (?<label>…) 和 (?<name>…) 两组`);
      return defaultTitles[key];
    }
    return [ready, ...defaultTitles[key]];
  };
  const sections = layout.sections.flatMap(
    ({ when, template: file, ...section }): ReadySection[] => {
      const known = issues.length;
      const condition = chapterWhen(`sections ${section.name}`, when);
      if (known !== issues.length) return [];
      const ready = file ? flows(file) : null;
      if (file && !(file in files))
        say("layout.json", `栏目 ${section.name} 引用了不存在的 ${file}`);
      return [
        {
          ...section,
          when: condition,
          ...(ready && { template: ready }),
        },
      ];
    },
  );
  const names = new Set(sections.map((section) => section.name));
  const pageFiles = new Set<string>();
  const pages = layout.pages.flatMap((page): ReadyPage[] => {
    if (pageFiles.has(page.file)) {
      say("layout.json", `重复添加了 ${page.file}，请为不同页面使用不同文件名`);
      return [];
    }
    pageFiles.add(page.file);
    if (!(page.file in files)) {
      say("layout.json", `pages 引用了不存在的 ${page.file}`);
      return [];
    }
    const ready = template(page.file);
    if (!ready) return [];
    if (ready.slots.has("content")) {
      say(page.file, "这一页没有正文，不能使用 {{content}}");
      return [];
    }
    return [{ ...page, toc: !!page.toc, template: ready }];
  });
  const snippet = (where: string, html: string | undefined) => {
    if (html === undefined) return undefined;
    const result = readMarkup(html);
    for (const message of result.issues)
      say("layout.json", `${where}：${message}`);
    needArt("layout.json", result.art);
    return result.root && !result.issues.length
      ? innerMarkup(result.root)
      : undefined;
  };
  const rules = layout.rules.flatMap((rule): ReadyRule[] => {
    const where = `规则 ${rule.id}`;
    const known = issues.length;
    const { when } = rule;
    if (rule.when.until && !rule.when.from)
      say("layout.json", `${where}：until 要和 from 一起用`);
    if (when.section && !names.has(when.section))
      say("layout.json", `${where}：没有名为 ${when.section} 的栏目`);
    const result: ReadyRule = {
      id: rule.id,
      when: {
        ...when,
        text: pattern(`${where} text`, when.text),
        from: pattern(`${where} from`, when.from),
        until: pattern(`${where} until`, when.until),
        previous: pattern(`${where} previous`, when.previous),
        next: pattern(`${where} next`, when.next),
        chapter: when.chapter && chapterWhen(`${where} chapter`, when.chapter),
      },
      do: {
        ...rule.do,
        before: snippet(`${where} before`, rule.do.before),
        after: snippet(`${where} after`, rule.do.after),
        replace: snippet(`${where} replace`, rule.do.replace),
        mark: rule.do.mark?.flatMap((mark) => {
          const ready = pattern(`${where} mark`, mark.pattern);
          return ready
            ? [
                {
                  pattern: new RegExp(ready.source, "gdu"),
                  groups: groupNames(mark.pattern),
                  class: mark.class,
                },
              ]
            : [];
        }),
      },
    };
    // A condition that could not be read would match every paragraph.
    return issues.length > known ? [] : [result];
  });

  for (const file of Object.keys(files))
    if (
      !["theme.json", "layout.json", "style.css"].includes(file) &&
      !file.startsWith("art/")
    ) {
      if (!/^[a-z][a-z0-9-]{0,40}\.html$/.test(file))
        say(
          file,
          "只能有 theme.json、layout.json、style.css、名称.html 和 art/名称.svg",
        );
      else template(file);
    }
  return {
    design: {
      theme,
      css:
        fillValues(baseCss, values) + "\n" + (css.errors.length ? "" : source),
      art,
      chapter,
      ...(volume?.slots.has("content") && { volume }),
      sections,
      pages,
      rules,
      titles: { chapter: title("chapter"), volume: title("volume") },
    },
    issues,
  };
}

const ready = new WeakMap<DesignFiles, Design>();
// The design of files that were checked when they were made.
export function designOf(files: DesignFiles): Design {
  let design = ready.get(files);
  if (!design) {
    const result = readDesign(files);
    const error = result.issues.find((issue) => issue.level === "error");
    if (error) throw new Error(`${error.file}：${error.message}`);
    design = result.design;
    ready.set(files, design);
  }
  return design;
}
