import {
  readerFonts,
  type ReaderSettings,
  type ReaderTheme,
} from "../core/reader";
import type { PageLook } from "../core/page-look";

const faces = new Map<string, string>();
// Book pages are separate documents, so the app's bundled fonts are declared
// again inside them, as Readest does, with addresses that work from there.
export function fontFaces(family: string) {
  if (faces.has(family)) return faces.get(family)!;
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
      if (!names.includes(name)) continue;
      rules.push(
        rule.cssText.replace(
          /url\((["']?)([^)"']+)\1\)/g,
          (_, quote, url) => `url(${quote}${new URL(url, base).href}${quote})`,
        ),
      );
    }
  }
  const css = rules.join("\n");
  // Stylesheets load once; an empty result is retried on the next call.
  if (css) faces.set(family, css);
  return css;
}

// Notes open in a popup beside their reference, so the note text itself is
// hidden in the page, as in Readest. Pages are parsed as HTML, where the
// attribute keeps its literal name, so both forms are matched.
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

const published: PageLook = {
  made: false,
  css: "",
  paper: "",
  ink: "",
  accent: "",
  scale: 1,
  solid: false,
};
// The stylesheet foliate-js adds to every book page, after the book's own.
// The book's fonts, spacing and colours apply first. In a published book the
// reader's settings fill in what it leaves open, as in Readest; a book made
// here has decided all of them. Each override switch puts the reader's choice
// above either.
export function bookStyles(
  settings: ReaderSettings,
  theme: ReaderTheme & { chosen?: boolean },
  {
    look = published,
    fontCss = "",
  }: { look?: PageLook; fontCss?: string } = {},
) {
  const font = readerFonts[settings.font].value;
  const spacing = settings.overrideLayout || !look.made;
  const layout = settings.overrideLayout ? " !important" : "";
  // A book on dark paper of its own keeps its heading and accent colours.
  const color =
    settings.overrideColor || (theme.dark && theme.chosen !== false);
  const paper = theme.chosen || settings.overrideColor || look.solid;
  // @namespace must lead the stylesheet or the browser ignores it.
  return `@namespace epub "http://www.idpf.org/2007/ops";
${fontCss}
${look.css}
${notes} { display: none; }
html {
  color-scheme: ${theme.dark ? "dark" : "light"};
  background-color: ${theme.paper};
  --theme-bg-color: ${theme.paper};
  --override-color: ${paper};
  --default-text-align: ${settings.justify ? "justify" : "start"};
  hanging-punctuation: allow-end last;
}
html, body {
  color: ${theme.ink};
  font-size: ${Math.round(settings.fontSize * look.scale * 100) / 100}px !important;
  font-weight: ${settings.fontWeight};
  text-align: var(--default-text-align);
  -webkit-text-size-adjust: none;
  text-size-adjust: none;
}
/* Zero specificity, so any font the book declares still wins. */
:where(html) { font-family: ${font}; }
body {
  padding: unset;
  margin: unset;${look.made ? "" : "\n  line-height: unset;"}
}
${
  settings.overrideFont
    ? `html body, html body *:not(pre, code, kbd, pre *, code *, kbd *) { font-family: ${font} !important; }
p, li, div, dd { font-size: 1rem !important; }`
    : ""
}
${
  spacing
    ? `p, blockquote, dd, li {
  line-height: ${settings.lineHeight}${layout};
}
p, blockquote, dd {
  text-indent: ${settings.indent ? 2 : 0}em${layout};
}
p {
  margin-top: ${settings.paragraphGap / 2}em${layout};
  margin-bottom: ${settings.paragraphGap / 2}em${layout};
}`
    : ""
}
[align="center"], .aligned-center, li p, td p,
p:has(> img:only-child), p:has(> a:only-child > img:only-child),
.nonindent, .noindent, .scene-break, .volume, .source-indent {
  text-indent: initial !important;
}
:lang(zh), :lang(ja), :lang(ko) { widows: 1; orphans: 1; }
img, svg { -webkit-user-drag: none; }
${
  color
    ? `body, section, article, aside, div, p, span, font, blockquote, figure, header, footer, nav,
h1, h2, h3, h4, h5, h6, li, dd, dt, td, th {
  color: ${theme.ink} !important;
  background-color: transparent !important;
  border-color: ${theme.line} !important;
}
a:any-link { color: ${theme.primary} !important; }`
    : ""
}
a:any-link { text-decoration: none; }
${theme.dark ? "img { filter: brightness(0.9); }" : ""}
`;
}
const readerFace = (s: ReaderSettings, look: PageLook) =>
  s.overrideFont || !look.made ? fontFaces(readerFonts[s.font].value) : "";
export const pageStyles = (
  s: ReaderSettings,
  theme: ReaderTheme & { chosen?: boolean },
  look: PageLook,
) => bookStyles(s, theme, { look, fontCss: readerFace(s, look) });

const setAttributes = (el: Element, values: Record<string, string>) => {
  for (const [name, value] of Object.entries(values))
    if (el.getAttribute(name) !== value) el.setAttribute(name, value);
};
// Puts the reading settings on a foliate-js view: page flow, columns, margins
// and the stylesheet added to every page.
export function showPages(
  view: FoliateView,
  s: ReaderSettings,
  theme: ReaderTheme & { chosen?: boolean },
  look: PageLook,
  extra = "",
) {
  const r = view.renderer;
  setAttributes(r, {
    flow: s.mode === "scroll" ? "scrolled" : "paginated",
    "max-column-count": s.columns === "two" ? "2" : "1",
    "max-inline-size": `${s.columnWidth}px`,
    "max-block-size": `${Math.max(1440, window.screen.height)}px`,
    "margin-top": `${s.margin}px`,
    "margin-bottom": `${s.margin}px`,
    "margin-left": "16px",
    "margin-right": "16px",
    gap: `${s.gap}%`,
  });
  r.toggleAttribute("animated", s.animated);
  r.setStyles(pageStyles(s, theme, look) + extra);
}

// The footnote popup shows only the note, without the book's page spacing.
export const footnoteStyles = `
${notes} { display: block; }
html, body { background: transparent !important; margin: 0 !important; padding: 0 !important; }
body > * { margin-top: 0 !important; }
p, li, blockquote, dd { text-indent: 0 !important; }
a:any-link { pointer-events: none; }
`;
