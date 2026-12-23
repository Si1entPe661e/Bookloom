import { afterEach, expect, it } from "vitest";
import {
  defaultReaderSettings,
  readSettings,
  readerSettingsSchema,
  readerFonts,
  readerThemes,
} from "../src/core/reader";
import { bookStyles } from "../src/book/page-styles";

afterEach(() => {
  localStorage.clear();
  document.head.innerHTML = "";
  document.body.innerHTML = "";
});
it("uses the screen reading font, readable size, and an explicit adjustable weight", () => {
  expect(defaultReaderSettings).toMatchObject({
    font: "wenkai",
    fontSize: 22,
    fontWeight: 400,
    lineHeight: 1.6,
  });
  expect(readerFonts[defaultReaderSettings.font].value).toContain(
    "LXGW WenKai GB Screen",
  );
  expect(readerSettingsSchema.safeParse({ fontWeight: 99 }).success).toBe(
    false,
  );
  expect(readerSettingsSchema.safeParse({ fontWeight: 1000 }).success).toBe(
    false,
  );
});
it("puts the default reading font, size, weight and line height on body text", () => {
  document.head.innerHTML = `<style>${bookStyles(defaultReaderSettings, readerThemes.light)}</style>`;
  document.body.innerHTML = "<p>海风吹过旧码头。</p>";
  const body = getComputedStyle(document.querySelector("p")!);
  expect(body.fontFamily).toBe(readerFonts[defaultReaderSettings.font].value);
  expect(body.fontSize).toBe(`${defaultReaderSettings.fontSize}px`);
  expect(body.fontWeight).toBe(String(defaultReaderSettings.fontWeight));
  expect(body.lineHeight).toBe(String(defaultReaderSettings.lineHeight));
});
it("upgrades the old factory typography while retaining theme, layout, and custom settings", () => {
  localStorage.setItem(
    "bookloom-reader-settings",
    JSON.stringify({
      font: "serif",
      fontSize: 20,
      lineHeight: 1.9,
      paragraphGap: 0.7,
      theme: "dark",
      mode: "scroll",
      width: 800,
      columns: "one",
      indent: false,
    }),
  );
  expect(readSettings()).toMatchObject({
    typographyVersion: 3,
    font: "wenkai",
    fontSize: 22,
    fontWeight: 400,
    lineHeight: 1.6,
    theme: "dark",
    mode: "scroll",
    columns: "one",
    indent: false,
  });
  localStorage.setItem(
    "bookloom-reader-settings",
    JSON.stringify({
      font: "sans",
      fontSize: 26,
      lineHeight: 2,
      theme: "sepia",
    }),
  );
  expect(readSettings()).toMatchObject({
    font: "sans",
    fontSize: 26,
    lineHeight: 2,
    theme: "sepia",
    fontWeight: 400,
  });
});
it("keeps new explicit choices, including the former default size, after restarting", () => {
  localStorage.setItem(
    "bookloom-reader-settings",
    JSON.stringify({
      typographyVersion: 2,
      font: "serif",
      fontSize: 20,
      lineHeight: 1.9,
      paragraphGap: 0.7,
      fontWeight: 700,
    }),
  );
  expect(readSettings()).toMatchObject({
    typographyVersion: 3,
    font: "serif",
    fontSize: 20,
    fontWeight: 700,
  });
});
it("shows the book's own page to readers who never chose a theme, and keeps a chosen one", () => {
  for (const [stored, theme] of [
    [{ typographyVersion: 2, theme: "light" }, "auto"],
    [{ typographyVersion: 2, theme: "sepia" }, "sepia"],
    [{ typographyVersion: 3, theme: "light" }, "light"],
  ] as const) {
    localStorage.setItem("bookloom-reader-settings", JSON.stringify(stored));
    expect(readSettings().theme).toBe(theme);
  }
});
