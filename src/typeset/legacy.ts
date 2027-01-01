import { color as parseColor } from "d3-color";
import { list, parse, type Declaration } from "postcss";
import { z } from "zod";
import type { LegacyDesign } from "../book/migrate";
import type { DesignFiles } from "../book/model";
import { paragraphRef } from "./compile";
import { checkCss } from "./css";
import type { Layout } from "./layout";
import { escapeXml } from "./markup";
import { groupNames, readPattern } from "./patterns";
import {
  defaultTheme,
  fillValues,
  themeSchema,
  themeValues,
  type Theme,
} from "./theme";

type Old = Record<keyof LegacyDesign, unknown>;
const json = (value: unknown) => JSON.stringify(value, null, 2);
const ref = z.string().min(1).max(40);
const pattern = z.string().min(1).max(300).catch("");
const ornament = z
  .string()
  .max(12)
  .refine((s) => !/\{\{|\}\}/.test(s))
  .catch("");
const planSchema = z.object({
  stylesheet: z.string().max(30_000),
  author: z.string().max(100).catch(""),
  titlePage: z
    .object({
      include: z.boolean(),
      authorLine: z.string().max(200).catch(""),
    })
    .optional()
    .catch(undefined),
  intro: z
    .object({
      chapterId: ref,
      heading: z.string().max(40).catch(""),
      omitBlockIds: z.array(ref).max(12).catch([]),
    })
    .optional()
    .catch(undefined),
  headings: z
    .object({ twoLine: z.boolean().catch(false), pattern })
    .optional()
    .catch(undefined),
  volumes: z
    .object({ pages: z.boolean().catch(false), pattern })
    .optional()
    .catch(undefined),
  ornament,
  ending: z
    .object({
      include: z.boolean(),
      chapterId: ref,
      text: z.string().trim().max(20),
    })
    .optional()
    .catch(undefined),
});
type Plan = z.infer<typeof planSchema>;

const active = z.object({ active: z.object({ recordId: ref }) });
const completed = z.object({
  id: ref,
  role: z.literal("layout"),
  status: z.literal("completed"),
  result: z.unknown(),
});

function activePlan({ layout, records }: Old) {
  const id = active.safeParse(layout).data?.active.recordId;
  if (!id || !Array.isArray(records)) return;
  for (const record of records) {
    const parsed = completed.safeParse(record).data;
    if (parsed?.id === id) return planSchema.safeParse(parsed.result).data;
  }
}

function titlePattern(source?: string) {
  if (!source) return;
  try {
    readPattern(source);
    const groups = groupNames(source);
    if (groups.includes("label") && groups.includes("name")) return source;
  } catch {
    // Keep an unsplit heading if a previous pattern is no longer accepted.
  }
}

function parseSheet(source: string) {
  try {
    return parse(source, { map: false });
  } catch {
    // Let the browser recover valid declarations from malformed old CSS.
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(source);
    return parse(
      Array.from(sheet.cssRules, (rule) => rule.cssText).join("\n"),
      { map: false },
    );
  }
}

const values = themeValues(defaultTheme);
function allowed(css: string) {
  const filled = fillValues(css, values);
  const { errors, art } = checkCss(filled);
  return !errors.length && !art.length && !/var\(\s*--/.test(filled);
}

function bodyColor(theme: Partial<Theme>, decl: Declaration) {
  const key = decl.prop.toLowerCase() === "color" ? "ink" : "paper";
  for (const value of list.space(decl.value)) {
    const color = parseColor(value);
    if (color?.opacity !== 1) continue;
    theme[key] = color.formatHex();
    decl.value = decl.value.replace(value, `var(--${key})`);
    return;
  }
}

// Keep the reader's overrides effective. Only lift values the theme can
// express, leaving more specific selectors and other CSS units alone.
function textStyle(theme: Partial<Theme>, decl: Declaration) {
  const prop = decl.prop.toLowerCase();
  const value = decl.value.trim();
  const fields = themeSchema.shape;
  if (prop === "font-family" && fields.bodyFont.safeParse(value).success) {
    theme.bodyFont = value;
    decl.value = "var(--body-font)";
  } else if (
    prop === "line-height" &&
    fields.lineHeight.safeParse(Number(value)).success
  ) {
    theme.lineHeight = Number(value);
    decl.value = "var(--line-height)";
  } else if (
    prop === "text-align" &&
    (value === "justify" || value === "left")
  ) {
    theme.align = value;
    decl.value = "var(--align)";
  } else if (
    prop === "text-indent" ||
    prop === "margin-bottom" ||
    prop === "margin"
  ) {
    const size = prop === "margin" ? /^0\s+0\s+(\S+)$/.exec(value)?.[1] : value;
    if (!size || !/^(0|\d*\.?\d+em)$/.test(size)) return;
    const key = prop === "text-indent" ? "indent" : "paragraphGap";
    const number = parseFloat(size);
    if (!fields[key].safeParse(number).success) return;
    theme[key] = number;
    const variable =
      key === "indent" ? "var(--indent)" : "var(--paragraph-gap)";
    decl.value = prop === "margin" ? "0 0 " + variable : variable;
  }
}

function planStyle(stylesheet: string) {
  const sheet = parseSheet(stylesheet);
  // Check with the same selectors as the original. For instance, generated
  // content can be allowed on a pseudo-element but rejected on a paragraph.
  if (!allowed(stylesheet)) {
    sheet.walkDecls((decl) => {
      const selector =
        decl.parent?.type === "rule" ? decl.parent.selector : "body";
      if (!allowed(`${selector} { ${decl.toString()} }`)) decl.remove();
    });
    sheet.walk((node) => {
      if (node.type === "comment" && !allowed(node.toString())) node.remove();
      if (node.type === "atrule" && !allowed(`@${node.name} ${node.params} {}`))
        node.remove();
      if (node.type === "rule" && !allowed(`${node.selector} {}`))
        node.remove();
    });
  }

  const theme: Partial<Theme> = {};
  sheet.walkRules((rule) => {
    if (rule.parent?.type !== "root") return;
    const body = rule.selectors.some((s) => /^(body|html)$/i.test(s));
    const paragraph = rule.selectors.includes("p");
    if (!body && !paragraph) return;
    rule.each((decl) => {
      if (decl.type !== "decl") return;
      if (body && /^(background(-color)?|color)$/i.test(decl.prop))
        bodyColor(theme, decl);
      else if (paragraph || /^(font-family|line-height)$/i.test(decl.prop))
        textStyle(theme, decl);
    });
  });
  return {
    "theme.json": json(theme),
    "style.css": `h1.bl-two-line > span { display: block; }
.bl-ornament, .bl-end, .bl-scene-break { text-indent: 0; text-align: center; }
${sheet.toString()}`,
  };
}

function heading(kind: "chapter" | "volume", split: boolean, twoLine: boolean) {
  const prefix = kind === "volume" ? "volume." : "";
  const name = split ? prefix + "name" : kind === "volume" ? "volume" : "title";
  const label = prefix + "label";
  const line = split && twoLine ? "bl-two-line" : "bl-one-line";
  const number = split
    ? `{{#${label}}}<span class="bl-${kind}-label">{{${label}}}</span> {{/${label}}}`
    : "";
  return `<h1 class="bl-${kind}-title ${line}">${number}<span class="bl-${kind}-name">{{${name}}}</span></h1>`;
}

function authorLine(plan: Plan) {
  const line = plan.titlePage?.authorLine || "";
  if (plan.author && line.includes(plan.author) && !/[{}]/.test(line))
    return line.split(plan.author).map(escapeXml).join("{{author}}");
  return "{{author}}" + (line.match(/\s*著$/)?.[0] || "");
}

function fromPlan(plan: Plan): DesignFiles {
  const { intro, ending, headings, volumes } = plan;
  const titles = {
    chapter: titlePattern(headings?.pattern),
    volume: titlePattern(volumes?.pattern),
  };
  const layout: Layout = {
    titles,
    pages: [],
    sections: [],
    rules: [
      {
        id: "scene",
        when: { kind: "scene-break" },
        do: { class: "bl-scene-break" },
      },
      {
        id: "subheading",
        when: { kind: "heading" },
        do: { class: "bl-subheading" },
      },
    ],
  };
  const files: DesignFiles = {
    ...planStyle(plan.stylesheet),
    "chapter.html": `<section class="bl-chapter">
  ${heading("chapter", !!titles.chapter, !!headings?.twoLine)}
  ${plan.ornament ? `<p class="bl-ornament" aria-hidden="true">${escapeXml(plan.ornament)}</p>` : ""}
  {{picture}}
  {{content}}
</section>`,
  };
  if (volumes?.pages)
    files["volume.html"] = `<section class="bl-volume-page bl-volume-level-1">
  ${heading("volume", !!titles.volume, true)}
  {{picture}}
  {{content}}
</section>`;
  if (plan.titlePage?.include) {
    files["title.html"] = `<section class="bl-title-page" epub:type="titlepage">
  <h1 class="bl-book-title">{{book}}</h1>
  {{#author}}<p class="bl-book-author">${authorLine(plan)}</p>{{/author}}
</section>`;
    layout.pages.push({ file: "title.html", at: "start", name: "扉页" });
  }
  if (intro) {
    files["intro.html"] = `<section class="bl-intro">
  <h1 class="bl-intro-title">{{title}}</h1>
  {{picture}}
  {{content}}
</section>`;
    layout.sections.push({
      name: "intro",
      when: { position: "first" },
      heading: intro.heading,
      template: "intro.html",
    });
    if (intro.omitBlockIds.length)
      layout.rules.push({
        id: "repeated",
        when: {
          section: "intro",
          paragraphs: intro.omitBlockIds.map(paragraphRef),
        },
        do: { omit: true },
      });
  }
  // The new layout language identifies the ending by position.
  if (ending?.include && ending.text)
    layout.rules.push({
      id: "ending",
      when: { chapter: { position: "last" }, at: "last" },
      do: { after: `<p class="bl-end">${escapeXml(ending.text)}</p>` },
    });
  files["layout.json"] = json(layout);
  return files;
}

const templates = {
  press: {
    fontFamily: "serif",
    paper: "#fffefb",
    ink: "#2c3035",
    accent: "#52637a",
  },
  modern: {
    fontFamily: "sans",
    paper: "#ffffff",
    ink: "#283341",
    accent: "#3d665d",
  },
  night: {
    fontFamily: "serif",
    paper: "#222a33",
    ink: "#dddfe2",
    accent: "#a3b5c9",
  },
} as const;
const fonts = {
  serif: "song",
  sans: "hei",
  kai: "kai",
  fangsong: "fangsong",
} as const;
const typography = z.object({
  fontSize: z.number().min(14).max(26).optional().catch(undefined),
  lineHeight: z.number().min(1.4).max(2.4).optional().catch(undefined),
  paragraphGap: z.number().min(0).max(1.5).optional().catch(undefined),
  indent: z.boolean().optional().catch(undefined),
});
const color = z.string().regex(/^#[0-9a-f]{6}$/i);
const packSchema = z.object({
  design: z.object({
    fontFamily: z
      .enum(["serif", "sans", "kai", "fangsong"])
      .optional()
      .catch(undefined),
    paper: color.optional().catch(undefined),
    ink: color.optional().catch(undefined),
    accent: color.optional().catch(undefined),
    headingSize: z.number().min(1.1).max(2.4).catch(1.5),
    headingSpace: z.number().min(0.5).max(4).catch(2),
    headingAlign: z.enum(["center", "start"]).catch("center"),
    ornament,
  }),
  typography: typography.optional().catch(undefined),
});

function fromStyle(old: Old): DesignFiles | null {
  const pack = packSchema.safeParse(old.stylePack).data;
  const id = z
    .enum(["press", "modern", "night"])
    .catch("press")
    .parse(old.templateId);
  const type = typography.safeParse(old.typography).data;
  const fontSize = type?.fontSize ?? pack?.typography?.fontSize ?? 18;
  const lineHeight = type?.lineHeight ?? pack?.typography?.lineHeight ?? 1.9;
  const paragraphGap =
    type?.paragraphGap ?? pack?.typography?.paragraphGap ?? 0.6;
  const indent = type?.indent ?? pack?.typography?.indent ?? true;
  if (
    !pack &&
    id === "press" &&
    fontSize === 18 &&
    lineHeight === 1.9 &&
    paragraphGap === 0.6 &&
    indent
  )
    return null;
  const template = templates[id];
  const design = pack?.design ?? {
    headingSize: 1.5,
    headingSpace: 2,
    headingAlign: "center",
    ornament: "✦",
  };
  const font = fonts[design.fontFamily ?? template.fontFamily];
  const theme: Partial<Theme> = {
    bodyFont: font,
    titleFont: font,
    paper: design.paper ?? template.paper,
    ink: design.ink ?? template.ink,
    accent: design.accent ?? template.accent,
    size: fontSize / 18,
    lineHeight,
    paragraphGap,
    indent: indent ? 2 : 0,
  };
  return {
    "theme.json": json(theme),
    "style.css": `h1, h2 { line-height: 1.5; text-align: ${design.headingAlign}; }
h1 { font-size: ${design.headingSize}em; margin: ${design.headingSpace}em 0; }
h2 { margin: 1.5em 0; }
.volume { text-align: center; text-indent: 0; font-size: .8em; margin: 2em 0 .5em; }
.scene-break { letter-spacing: .3em; margin: 1.5em 0; }
.bookloom-ornament { text-align: center; color: var(--accent); font-size: .7em; margin-bottom: 2em; }`,
    "chapter.html": `<section>
  {{#volume}}<p class="volume">{{volume}}</p>{{/volume}}
  <h1>{{title}}</h1>
  ${design.ornament ? `<div class="bookloom-ornament" aria-hidden="true">${escapeXml(design.ornament)}</div>` : ""}
  {{picture}}
  {{content}}
</section>`,
  };
}

export function designFromLegacy(old: Old): DesignFiles | null {
  const plan = activePlan(old);
  return plan ? fromPlan(plan) : fromStyle(old);
}
