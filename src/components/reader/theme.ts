import type { CSSProperties } from "react";
import type { ReaderTheme } from "../../core/reader";

function rgba(hex: string, alpha: number) {
  const value = parseInt(hex.slice(1), 16);
  return `rgba(${value >> 16}, ${(value >> 8) & 255}, ${value & 255}, ${alpha})`;
}

// Maps a reading theme onto the shared surface tokens, so menus, dialogs and
// buttons inside the reader and the shelf follow the chosen colours.
export function themeVariables(theme: ReaderTheme) {
  return {
    "--base-100": theme.paper,
    "--base-200": theme.panel,
    "--base-300": theme.active,
    "--base-content": theme.ink,
    "--muted": theme.muted,
    "--subtle": theme.muted,
    "--line": theme.line,
    "--line-strong": rgba(theme.ink, 0.28),
    "--hover": rgba(theme.ink, 0.07),
    "--hover-strong": rgba(theme.ink, 0.07),
    "--fill": rgba(theme.ink, theme.dark ? 0.1 : 0.06),
    "--divider": rgba(theme.ink, 0.08),
    "--primary": theme.primary,
    "--focus": rgba(theme.primary, 0.45),
    colorScheme: theme.dark ? "dark" : "light",
  } as CSSProperties;
}
