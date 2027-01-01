import type { DesignFiles } from "../book/model";
import { designCss } from "../typeset/compile";
import { designOf, type Design } from "../typeset/design";
import { contrast, isDark, mix, type Theme } from "../typeset/theme";
import { artUrl } from "../typeset/art";
import { readerFonts, readerThemes, type ReaderSettings } from "./settings";

// What is around and under the pages.
export interface PageColors {
  paper: string;
  ink: string;
  primary: string;
  dark: boolean;
}

// A colour that stands out enough from the paper it is moved to.
function readableOn(color: string, paper: string, ink: string, least: number) {
  let result = color;
  for (let i = 0; i < 12 && contrast(result, paper) < least; i++)
    result = mix(result, ink, 0.14);
  return result;
}
// The design keeps its character on another paper: its accent moves only as
// far as reading asks for.
function onPaper(theme: Theme, paper: string, ink: string): Partial<Theme> {
  return {
    paper,
    ink,
    // An accent as strong as the text, such as black titles, stays as strong.
    accent:
      contrast(theme.accent, theme.paper) >
      contrast(theme.ink, theme.paper) * 0.8
        ? ink
        : readableOn(theme.accent, paper, ink, 4.5),
    muted: readableOn(mix(paper, ink, 0.5), paper, ink, 3.4),
    extra: Object.fromEntries(
      Object.entries(theme.extra).map(([name, value]) => [
        name,
        !/^#[0-9a-f]{6}$/i.test(value)
          ? value
          : contrast(value, theme.paper) < 2.2
            ? mix(paper, ink, 0.18)
            : readableOn(value, paper, ink, 4.5),
      ]),
    ),
  };
}

const NIGHT = { paper: "#1c1d20", ink: "#d3d4d6" };
export interface Dressed {
  design: Design;
  colors: PageColors;
}
// The files a page is set from while reading: the book's own design with the
// reader's choices in place of the values they are about.
const worn = new WeakMap<DesignFiles, Map<string, Dressed>>();
export function dress(
  files: DesignFiles,
  settings: ReaderSettings | null,
  darkApp: boolean,
): Dressed {
  const known = worn.get(files) || new Map<string, Dressed>();
  worn.set(files, known);
  const key = settings
    ? JSON.stringify([
        settings.theme,
        darkApp,
        settings.overrideFont && settings.font,
        settings.overrideLayout && [
          settings.lineHeight,
          settings.paragraphGap,
          settings.indent,
          settings.justify,
        ],
      ])
    : "";
  const before = known.get(key);
  if (before) return before;
  const plain = designOf(files);
  const theme = { ...plain.theme };
  if (settings) {
    if (settings.theme !== "auto") {
      const { paper, ink } = readerThemes[settings.theme];
      Object.assign(theme, onPaper(theme, paper, ink));
    } else if (darkApp && !isDark(theme.paper))
      Object.assign(theme, onPaper(theme, NIGHT.paper, NIGHT.ink));
    if (settings.overrideFont)
      theme.bodyFont = readerFonts[settings.font].value.replace(/["\\]/g, "'");
    if (settings.overrideLayout) {
      theme.lineHeight = settings.lineHeight;
      theme.paragraphGap = settings.paragraphGap / 2;
      theme.indent = settings.indent ? theme.indent || 2 : 0;
      theme.align = settings.justify ? "justify" : "left";
    }
  }
  const design = settings
    ? designOf({ ...files, "theme.json": JSON.stringify(theme) })
    : plain;
  const result: Dressed = {
    design,
    colors: {
      paper: design.theme.paper,
      ink: design.theme.ink,
      primary: design.theme.accent,
      dark: isDark(design.theme.paper),
    },
  };
  known.set(key, result);
  return result;
}

// The app's own fonts, declared again inside a page, which is a document of
// its own.
const faces = new Map<string, string>();
export function fontFaces(family: string) {
  const known = faces.get(family);
  if (known !== undefined) return known;
  const names = family
    .split(",")
    .map((name) => name.trim().replace(/^["']|["']$/g, ""));
  const rules: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    let list: CSSRuleList;
    try {
      list = sheet.cssRules;
    } catch {
      continue;
    }
    const base = sheet.href || document.baseURI;
    for (const rule of Array.from(list)) {
      if (!(rule instanceof CSSFontFaceRule)) continue;
      const name = rule.style
        .getPropertyValue("font-family")
        .trim()
        .replace(/^["']|["']$/g, "");
      if (names.includes(name))
        rules.push(
          rule.cssText.replace(
            /url\((["']?)([^)"']+)\1\)/g,
            (_, quote, url) =>
              `url(${quote}${new URL(url, base).href}${quote})`,
          ),
        );
    }
  }
  const css = rules.join("\n");
  // Stylesheets load once; an empty result is looked for again.
  if (css) faces.set(family, css);
  return css;
}

export function madePageCss(
  { design, colors }: Dressed,
  settings: Pick<
    ReaderSettings,
    "fontSize" | "fontWeight" | "font" | "overrideFont"
  >,
) {
  return `${settings.overrideFont ? fontFaces(readerFonts[settings.font].value) : ""}
${designCss(design, (path) => (design.art[path] ? artUrl(design.art[path]) : "data:,"))}
html {
  color-scheme: ${colors.dark ? "dark" : "light"};
  background-color: ${colors.paper};
  hanging-punctuation: allow-end last;
}
html, body {
  font-size: ${Math.round(settings.fontSize * design.theme.size * 100) / 100}px !important;
  font-weight: ${settings.fontWeight};
  text-size-adjust: none;
  -webkit-text-size-adjust: none;
}
body { margin: unset; padding: unset; }
img, svg { -webkit-user-drag: none; }
${colors.dark ? "figure img { filter: brightness(0.9); }" : ""}`;
}

// A published book keeps its own look; the reader's settings fill in what it
// leaves open and, where they were chosen, come first.
const noteTypes = ["footnote", "endnote", "note", "rearnote"];
const notes = [
  ".epubtype-footnote",
  ".duokan-footnote-content",
  ".duokan-footnote-item",
  ...noteTypes.flatMap((type) => [
    `aside[epub|type~="${type}"]`,
    `aside[epub\\:type~="${type}"]`,
  ]),
].join(", ");

export function publishedColors(
  settings: ReaderSettings,
  darkApp: boolean,
): PageColors {
  const theme =
    settings.theme !== "auto"
      ? readerThemes[settings.theme]
      : darkApp
        ? { ...NIGHT, primary: "#8fb8e6", dark: true }
        : readerThemes.light;
  return {
    paper: theme.paper,
    ink: theme.ink,
    primary: theme.primary,
    dark: theme.dark,
  };
}
export function publishedPageCss(settings: ReaderSettings, colors: PageColors) {
  const font = readerFonts[settings.font].value;
  const first = settings.overrideLayout ? " !important" : "";
  const plain = colors.paper === readerThemes.light.paper && !colors.dark;
  return `@namespace epub "http://www.idpf.org/2007/ops";
${fontFaces(font)}
${notes} { display: none; }
html {
  color-scheme: ${colors.dark ? "dark" : "light"};
  background-color: ${colors.paper};
  --default-text-align: ${settings.justify ? "justify" : "start"};
  hanging-punctuation: allow-end last;
}
html, body {
  color: ${colors.ink};
  font-size: ${settings.fontSize}px !important;
  font-weight: ${settings.fontWeight};
  text-align: var(--default-text-align);
  text-size-adjust: none;
  -webkit-text-size-adjust: none;
}
:where(html) { font-family: ${font}; }
body { padding: unset; margin: unset; line-height: unset; }
${
  settings.overrideFont
    ? `html body, html body *:not(pre, code, kbd, pre *, code *, kbd *) { font-family: ${font} !important; }
p, li, div, dd { font-size: 1rem !important; }`
    : ""
}
p, blockquote, dd, li { line-height: ${settings.lineHeight}${first}; }
p, blockquote, dd { text-indent: ${settings.indent ? 2 : 0}em${first}; }
p {
  margin-top: ${settings.paragraphGap / 2}em${first};
  margin-bottom: ${settings.paragraphGap / 2}em${first};
}
[align="center"], .aligned-center, li p, td p,
p:has(> img:only-child), p:has(> a:only-child > img:only-child),
.nonindent, .noindent { text-indent: initial !important; }
:lang(zh), :lang(ja), :lang(ko) { widows: 1; orphans: 1; }
img, svg { -webkit-user-drag: none; }
${
  plain
    ? ""
    : `body, section, article, aside, div, p, span, font, blockquote, figure, header, footer, nav,
h1, h2, h3, h4, h5, h6, li, dd, dt, td, th {
  color: ${colors.ink} !important;
  background-color: transparent !important;
  border-color: ${mix(colors.paper, colors.ink, 0.2)} !important;
}
a:any-link { color: ${colors.primary} !important; }`
}
a:any-link { text-decoration: none; }
${colors.dark ? "img { filter: brightness(0.9); }" : ""}`;
}
// The note popup shows the note alone.
export const noteCss = `
${notes} { display: block; }
html, body { background: transparent !important; margin: 0 !important; padding: 0 !important; }
body > * { margin-top: 0 !important; }
p, li, blockquote, dd { text-indent: 0 !important; }
a:any-link { pointer-events: none; }`;
