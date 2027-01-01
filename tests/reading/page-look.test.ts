import { expect, it } from "vitest";
import { dress, publishedColors } from "../../src/reading/look";
import {
  defaultReaderSettings,
  readerFonts,
  readerThemes,
} from "../../src/reading/settings";

it("uses the book's paper in auto, keeping dark paper and adapting light paper at night", () => {
  const day = {
    "theme.json": JSON.stringify({ paper: "#eef3ea", ink: "#26332b" }),
  };
  const night = {
    "theme.json": JSON.stringify({ paper: "#232b32", ink: "#efefef" }),
  };
  const auto = defaultReaderSettings;
  expect(dress(day, auto, false).colors).toMatchObject({
    paper: "#eef3ea",
    ink: "#26332b",
    dark: false,
  });
  expect(dress(day, auto, true).colors.dark).toBe(true);
  expect(dress(night, auto, true).colors.paper).toBe("#232b32");
  const chosen = { ...auto, theme: "sepia" as const };
  expect(dress(night, chosen, true).colors.paper).toBe(
    readerThemes.sepia.paper,
  );
  expect(publishedColors(chosen, true).paper).toBe(readerThemes.sepia.paper);
  expect(publishedColors(auto, false).paper).toBe(readerThemes.light.paper);
  expect(publishedColors(auto, true).dark).toBe(true);
});

it("honours independent font and layout overrides without changing the saved design", () => {
  const theme = {
    bodyFont: "kai",
    size: 1.2,
    lineHeight: 2.3,
    indent: 0,
    paragraphGap: 0.75,
  };
  const files = { "theme.json": JSON.stringify(theme) };
  const settings = {
    ...defaultReaderSettings,
    lineHeight: 1.4,
    justify: false,
  };
  expect(dress(files, settings, false).design.theme).toMatchObject(theme);
  const font = dress(files, { ...settings, overrideFont: true }, false).design
    .theme;
  expect(font.bodyFont.replaceAll("'", '"')).toBe(
    readerFonts[settings.font].value,
  );
  expect(font.lineHeight).toBe(theme.lineHeight);
  expect(
    dress(files, { ...settings, overrideLayout: true }, false).design.theme,
  ).toMatchObject({
    bodyFont: "kai",
    size: 1.2,
    lineHeight: 1.4,
    indent: 2,
    align: "left",
  });
  expect(dress(files, null, false).design.theme).toMatchObject(theme);
});

it("keeps titles set in the text's own strength as strong on a dark page", () => {
  const plain = {
    "theme.json": JSON.stringify({
      paper: "#ffffff",
      ink: "#24262a",
      accent: "#24262a",
    }),
  };
  const coloured = {
    "theme.json": JSON.stringify({
      paper: "#ffffff",
      ink: "#24262a",
      accent: "#a01818",
    }),
  };
  const night = dress(plain, defaultReaderSettings, true).colors;
  expect(night.primary).toBe(night.ink);
  const red = dress(coloured, defaultReaderSettings, true).colors;
  expect(red.primary).not.toBe(red.ink);
});
