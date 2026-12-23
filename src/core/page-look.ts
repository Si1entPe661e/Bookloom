import { activeLayout } from "./layout";
import type { Project } from "./model";
import {
  readerThemes,
  type ReaderEdition,
  type ReaderSettings,
  type ReaderTheme,
} from "./reader";
import { bookCss, defaultTypography, designFor } from "./templates";

// How the open book wants its pages to look, before the reader's own choices.
export interface PageLook {
  made: boolean;
  // The stylesheet of a made book, put on the open pages again so that style
  // changes show without making the file again.
  css: string;
  paper: string;
  ink: string;
  accent: string;
  // Body size relative to the size the reader chose.
  scale: number;
  // The paper is the same on every page of the book.
  solid: boolean;
}

const channel = (value: number) => {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const rgb = (hex: string) => {
  const value = parseInt(hex.slice(1), 16);
  return [value >> 16, (value >> 8) & 255, value & 255];
};
export const isDark = (hex: string) => {
  const [r, g, b] = rgb(hex).map(channel);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.25;
};
export function mix(from: string, to: string, amount: number) {
  const a = rgb(from),
    b = rgb(to);
  return `#${a
    .map((c, i) =>
      Math.round(c + (b[i] - c) * amount)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

const hex = (value: string) => {
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(value);
  if (short)
    return `#${short
      .slice(1)
      .map((c) => c + c)
      .join("")}`;
  return /^#[0-9a-f]{6}$/i.test(value) ? value : "";
};
// The page colours a layout plan's stylesheet gives its body.
function bodyColours(css: string) {
  let paper = "",
    ink = "";
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const [, selectors, rules] of plain.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!selectors.split(",").some((s) => /^(html|body)$/.test(s.trim())))
      continue;
    for (const rule of rules.split(";")) {
      const [name, value = ""] = rule.split(":").map((part) => part.trim());
      const found = value.split(/\s+/).map(hex).find(Boolean);
      if (!found) continue;
      if (name === "background" || name === "background-color") paper = found;
      if (name === "color") ink = found;
    }
  }
  return { paper, ink };
}

export function pageLook(project: Project, edition: ReaderEdition): PageLook {
  const plain = {
    css: "",
    paper: readerThemes.light.paper,
    ink: readerThemes.light.ink,
    accent: readerThemes.light.primary,
    scale: 1,
    solid: false,
  };
  if (edition === "source") return { ...plain, made: false };
  const layout = activeLayout(project);
  if (layout) {
    const { paper, ink } = bodyColours(layout.plan.stylesheet);
    return {
      ...plain,
      made: true,
      paper: paper || plain.paper,
      ink: ink || plain.ink,
    };
  }
  const design = designFor(project);
  return {
    made: true,
    css: bookCss(project),
    paper: design.paper,
    ink: design.ink,
    accent: design.accent,
    scale: project.typography.fontSize / defaultTypography.fontSize,
    solid: true,
  };
}

// The colours around and under the page: the chosen theme, or the book's own.
export function pageTheme(
  look: PageLook,
  theme: ReaderSettings["theme"],
  darkApp: boolean,
): ReaderTheme & { chosen: boolean } {
  if (theme !== "auto") return { ...readerThemes[theme], chosen: true };
  const dark = isDark(look.paper);
  if (darkApp && !dark) return { ...readerThemes.dark, chosen: true };
  return {
    name: "",
    paper: look.paper,
    ink: look.ink,
    panel: mix(look.paper, look.ink, dark ? 0.07 : 0.05),
    line: mix(look.paper, look.ink, 0.14),
    muted: mix(look.paper, look.ink, 0.66),
    active: mix(look.paper, look.ink, 0.14),
    primary: look.solid ? look.accent : dark ? "#81d0ff" : look.accent,
    dark,
    chosen: false,
  };
}
