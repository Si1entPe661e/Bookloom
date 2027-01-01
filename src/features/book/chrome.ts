import type { PageColors } from "../../reading/look";
import { mix } from "../../typeset/theme";

// Around a page being read, the app takes the page's paper and ink.
const names = [
  "--bg",
  "--surface",
  "--raised",
  "--text",
  "--text-2",
  "--text-3",
  "--line",
  "--fill",
  "--fill-2",
  "--accent",
  "--accent-text",
  "--accent-soft",
];
export function pageChrome(colors: PageColors | null) {
  const { style, dataset } = document.documentElement;
  if (!colors) {
    names.forEach((name) => style.removeProperty(name));
    style.colorScheme = "";
    delete dataset.page;
    return;
  }
  const { paper, ink, primary, dark } = colors;
  const over = (amount: number) => mix(paper, ink, amount);
  const values = [
    paper,
    dark ? mix(paper, "#ffffff", 0.05) : mix(paper, "#ffffff", 0.5),
    dark ? mix(paper, "#ffffff", 0.1) : mix(paper, "#ffffff", 0.72),
    ink,
    over(0.64),
    over(0.44),
    over(0.13),
    over(dark ? 0.09 : 0.06),
    over(dark ? 0.15 : 0.11),
    primary,
    dark ? mix(paper, "#000000", 0.3) : "#ffffff",
    mix(paper, primary, 0.16),
  ];
  names.forEach((name, i) => style.setProperty(name, values[i]));
  style.colorScheme = dark ? "dark" : "light";
  dataset.page = dark ? "dark" : "light";
}
