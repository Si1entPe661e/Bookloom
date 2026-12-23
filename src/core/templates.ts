import type { Project, TemplateId, Typography } from "./model";
import type { BookDesign } from "./style-schema";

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
export function designFor(
  project: Pick<Project, "templateId" | "stylePack">,
): BookDesign {
  const template = templateFor(project.templateId);
  return (
    project.stylePack?.design || {
      fontFamily: project.templateId === "modern" ? "sans" : "serif",
      paper: template.paper,
      ink: template.ink,
      accent: template.accent,
      headingSize: 1.5,
      headingSpace: 2,
      headingAlign: "center",
      ornament: "✦",
      imageWidth: 100,
    }
  );
}
// Exported books carry no font files, so each choice names fonts that come
// with macOS, Windows and common reading devices.
export const bookFonts: Record<
  BookDesign["fontFamily"],
  { name: string; value: string }
> = {
  serif: { name: "宋体", value: templates[0].font },
  sans: { name: "黑体", value: templates[1].font },
  kai: { name: "楷体", value: '"Kaiti SC", "STKaiti", "KaiTi", serif' },
  fangsong: { name: "仿宋", value: '"STFangsong", "FangSong", serif' },
};
export function fontFor(family: BookDesign["fontFamily"]) {
  return bookFonts[family].value;
}
export function bookCss(
  project: Pick<Project, "templateId" | "typography" | "stylePack">,
) {
  const design = designFor(project);
  const { fontSize, lineHeight, paragraphGap, indent } = project.typography;
  return `body { font-family: ${fontFor(design.fontFamily)}; font-size: ${fontSize / 16}em; line-height: ${lineHeight}; color: ${design.ink}; background: ${design.paper}; margin: 5%; }
    h1, h2 { font-weight: 500; line-height: 1.5; text-align: ${design.headingAlign}; color: ${design.accent}; break-after: avoid; }
    h1 { font-size: ${design.headingSize}em; margin: ${design.headingSpace}em 0; } h2 { font-size: 1.15em; margin: 1.5em 0; }
    p { margin: 0 0 ${paragraphGap}em; text-indent: ${indent ? "2em" : "0"}; orphans: 2; widows: 2; overflow-wrap: break-word; white-space: pre-wrap; }
    p.source-indent { text-indent: 0; }
    .volume { text-align: center; text-indent: 0; font-size: .8em; margin: 2em 0 .5em; }
    .scene-break { text-align: center; text-indent: 0; letter-spacing: .3em; margin: 1.5em 0; }
    figure { margin: 1.5em auto; width: ${design.imageWidth}%; break-inside: avoid; text-align: center; }
    figure img { max-width: 100%; height: auto; } figcaption { font-size: .8em; line-height: 1.6; margin-top: .5em; }
    .bookloom-ornament { text-align: center; color: ${design.accent}; font-size: .7em; margin-bottom: 2em; }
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
export function chapterHtml(
  chapter: Project["chapters"][number],
  design?: BookDesign,
) {
  return (
    `${chapter.volume ? `<p class="volume">${escapeXml(chapter.volume)}</p>` : ""}<h1>${escapeXml(chapter.title)}</h1>${design?.ornament ? `<div class="bookloom-ornament" aria-hidden="true">${escapeXml(design.ornament)}</div>` : ""}` +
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
