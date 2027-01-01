import { parse } from "postcss";
import { artPath } from "./markup";

// What a design's stylesheet may not do: load anything from outside, or keep
// the reader from seeing the text.
export interface CssFindings {
  errors: string[];
  warnings: string[];
  art: string[];
}
const withoutComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");

const hiding: [RegExp, string][] = [
  [/display\s*:\s*none/i, "display: none 会藏起文字"],
  [/visibility\s*:\s*(?:hidden|collapse)/i, "visibility 会藏起文字"],
  [
    /^color\s*:\s*(?:transparent|(?:rgb|hsl)a?\((?:(?:[^,)]*,){3}|[^)]*\/)\s*0+(?:\.0+)?%?\s*\))/i,
    "文字颜色不能透明",
  ],
  [/^opacity\s*:\s*(?:0+(?:\.0*)?|\.0+)%?$/i, "opacity: 0 会藏起文字"],
  [
    /^font(?:-size)?\s*:\s*(?:0+(?:\.0*)?|\.0+)[a-z%]*(?:\s|\/|$)/i,
    "字号不能为 0",
  ],
  [
    /(?:^|[;{\s])(?:max-)?height\s*:\s*0+(?:[a-z%]*)\s*(?:[;}!]|$)/i,
    "高度为 0 会藏起文字",
  ],
  [
    /position\s*:\s*(?:absolute|fixed|sticky)/i,
    "分页后绝对定位的内容会离开页面，请改用外边距",
  ],
  [/text-indent\s*:\s*-\s*\d{3,}/i, "负缩进会把文字移出页面"],
  [/^transform\s*:.*scale[xy]?\(\s*0(?:\.0+)?\s*\)/i, "缩放为 0 会藏起文字"],
];
const fragile: [RegExp, string][] = [
  [
    /display\s*:\s*(?:inline-)?(?:flex|grid)/i,
    "flex 和 grid 在旧阅读器中会失效，确认退化后仍可读",
  ],
  [
    /(?:^|[;{\s])(?:font-size|line-height)\s*:\s*[\d.]+px/i,
    "字号和行高用 em，读者才能调整",
  ],
  [/\b\d+(?:\.\d+)?v[wh]\b/i, "vw、vh 在分页中不可靠，用 em 或 %"],
];

export function checkCss(css: string): CssFindings {
  const errors: string[] = [],
    warnings: string[] = [];
  const art = new Set<string>();
  // Only accept the exact local references that designCss can rewrite.
  const checked = css.replace(
    /url\(\s*(["']?)(art\/[a-z0-9-]+\.svg)\1\s*\)/gi,
    (match, _quote, target: string) => {
      if (!artPath.test(target)) return match;
      art.add(target);
      return "none";
    },
  );
  const local = withoutComments(checked);
  // A comment delimiter inside a quoted string is literal.
  const outside =
    /\\|@import|@font-face|@namespace|(?:url|image(?:-set)?|src|expression)\s*\(|javascript:|behavior\s*:|-moz-binding|<\/?\w/i;
  if (outside.test(checked) || outside.test(local))
    errors.push("请去掉外部引用和转义写法，图片只用 url(art/名称.svg)");
  for (const [pattern, message] of fragile)
    if (pattern.test(local)) warnings.push(message);
  try {
    const sheet = parse(css, { map: false });
    sheet.walkDecls(({ parent, prop, value }) => {
      const declaration = withoutComments(prop + ":" + value).trim();
      for (const [pattern, message] of hiding)
        if (pattern.test(declaration)) errors.push(message);
      if (
        prop.toLowerCase() === "content" &&
        (parent?.type !== "rule" ||
          !parent.selectors.every((s) => /::?(?:before|after)\s*$/i.test(s)))
      )
        errors.push("content 只能用在 ::before 和 ::after");
    });
  } catch {
    errors.push("样式写法有误，请检查属性、冒号和括号");
  }
  return { errors: [...new Set(errors)], warnings, art: [...art] };
}

// The rules every design starts from. A design's own style.css comes after.
export const baseCss = `section, header, footer, figure, figcaption { display: block; }
body {
  margin: 0;
  font-family: var(--body-font);
  font-size: var(--size);
  line-height: var(--line-height);
  color: var(--ink);
  background-color: var(--paper);
}
p {
  margin: 0 0 var(--paragraph-gap);
  text-indent: var(--indent);
  text-align: var(--align);
  overflow-wrap: break-word;
  widows: 2;
  orphans: 2;
}
h1, h2, h3, h4 {
  margin: 0;
  font-family: var(--title-font);
  font-weight: 500;
  line-height: 1.4;
  text-indent: 0;
  text-align: center;
  color: var(--accent);
  break-after: avoid;
}
h1 { font-size: 1.5em; }
h2 { font-size: 1.15em; margin: 1.6em 0 0.8em; }
header, header p, footer p, .made, .made p { text-indent: 0; }
.chapter-head { margin: 2.4em 0 2.2em; break-inside: avoid; }
.scene-break {
  margin: 1.4em 0;
  text-indent: 0;
  text-align: center;
  color: var(--muted);
}
img { max-width: 100%; }
figure { margin: 1.4em auto; text-align: center; text-indent: 0; break-inside: avoid; }
figure img { width: 100%; height: auto; }
figure.small { width: 45%; }
figure.medium { width: 70%; }
figure.large { width: 100%; }
figure.page { width: 100%; margin: 0 auto; break-before: page; break-after: page; }
figcaption {
  margin-top: 0.6em;
  font-size: 0.8em;
  line-height: 1.6;
  text-indent: 0;
  text-align: center;
  color: var(--muted);
}`;
