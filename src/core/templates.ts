import type { Project, TemplateId, Typography } from "./model";

export const templates: {
  id: TemplateId;
  name: string;
  description: string;
  font: string;
  paper: string;
  ink: string;
  accent: string;
}[] = [
  {
    id: "press",
    name: "经典书页",
    description: "宋体正文 · 克制的章节标题",
    font: '"Songti SC", "Noto Serif CJK SC", "SimSun", serif',
    paper: "#fffefb",
    ink: "#2c3035",
    accent: "#52637a",
  },
  {
    id: "modern",
    name: "清晰阅读",
    description: "黑体正文 · 舒展的段落",
    font: '-apple-system, "Microsoft YaHei", sans-serif',
    paper: "#ffffff",
    ink: "#283341",
    accent: "#3d665d",
  },
  {
    id: "night",
    name: "夜色书页",
    description: "深色底 · 柔和的文字对比",
    font: '"Songti SC", "Noto Serif CJK SC", "SimSun", serif',
    paper: "#222a33",
    ink: "#dddfe2",
    accent: "#a3b5c9",
  },
];
export const defaultTypography: Typography = {
  fontSize: 18,
  lineHeight: 1.9,
  paragraphGap: 0.6,
  indent: true,
};
export function templateFor(id: TemplateId) {
  return templates.find((template) => template.id === id)!;
}
// The editor and the generated EPUB share these rules. Typography is relative to reader font size.
export function bookCss(project: Pick<Project, "templateId" | "typography">) {
  const template = templateFor(project.templateId);
  const { fontSize, lineHeight, paragraphGap, indent } = project.typography;
  return `body { font-family: ${template.font}; font-size: ${fontSize / 16}em; line-height: ${lineHeight}; color: ${template.ink}; background: ${template.paper}; margin: 5%; }
    h1, h2 { font-weight: 500; line-height: 1.5; text-align: center; color: ${template.accent}; break-after: avoid; }
    h1 { font-size: 1.5em; margin: 2em 0; } h2 { font-size: 1.15em; margin: 1.5em 0; }
    p { margin: 0 0 ${paragraphGap}em; text-indent: ${indent ? "2em" : "0"}; orphans: 2; widows: 2; overflow-wrap: break-word; white-space: pre-wrap; }
    p.source-indent { text-indent: 0; }
    .volume { text-align: center; text-indent: 0; font-size: .8em; margin: 2em 0 .5em; }
    .scene-break { text-align: center; text-indent: 0; letter-spacing: .3em; margin: 1.5em 0; }
    nav ol { list-style: none; padding: 0; } nav a { color: inherit; text-decoration: none; }`;
}
export const escapeXml = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (character) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&apos;",
      })[character]!,
  );
export const hasSourceIndent = (text: string) =>
  /^(?:\u3000|[ \t]{2,})/.test(text);
export function chapterHtml(chapter: Project["chapters"][number]) {
  return (
    `${chapter.volume ? `<p class="volume">${escapeXml(chapter.volume)}</p>` : ""}<h1>${escapeXml(chapter.title)}</h1>` +
    chapter.blocks
      .map((block) => {
        const tag = block.kind === "heading" ? "h2" : "p";
        const className =
          block.kind === "scene-break"
            ? "scene-break"
            : block.kind === "paragraph" && hasSourceIndent(block.text)
              ? "source-indent"
              : "";
        return `<${tag} id="b-${block.id}"${className ? ` class="${className}"` : ""}>${escapeXml(block.text)}</${tag}>`;
      })
      .join("\n")
  );
}
