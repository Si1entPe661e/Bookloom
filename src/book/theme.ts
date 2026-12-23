import type { CSSProperties } from "react";
import type { ReaderTheme } from "../core/reader";
import { mix } from "../core/page-look";

// Carries the page's colours into the window around it, so the header bar,
// sidebar and popovers of the reader belong to the page being read.
export function themeVariables(theme: ReaderTheme) {
  const lift = theme.dark ? mix(theme.paper, theme.ink, 0.09) : theme.paper;
  return {
    "--window-bg-color": theme.paper,
    "--window-fg-color": theme.ink,
    "--view-bg-color": theme.paper,
    "--headerbar-bg-color": theme.paper,
    "--sidebar-bg-color": theme.panel,
    "--popover-bg-color": lift,
    "--dialog-bg-color": lift,
    "--card-bg-color": theme.dark ? mix(theme.paper, theme.ink, 0.06) : lift,
    "--active-toggle-bg-color": theme.dark
      ? mix(theme.paper, theme.ink, 0.22)
      : theme.paper,
    "--line-color": theme.line,
    "--dim-color": theme.muted,
    "--accent-color": theme.primary,
    "--accent-bg-color": theme.primary,
    "--search-hit-color": theme.primary,
    "--accent-fg-color": theme.dark ? theme.paper : "#ffffff",
  } as CSSProperties;
}
