import { afterEach, expect, it } from "vitest";
import {
  defaultReaderSettings,
  readSettings,
  readerFonts,
  readerSettingsSchema,
  readerThemes,
  writeSettings,
} from "../../src/reading/settings";

const key = "bookloom-reader-settings";
const seed = (settings: unknown) =>
  localStorage.setItem(key, JSON.stringify(settings));
afterEach(() => localStorage.removeItem(key));

it("starts with the book's style and animated page turns", () => {
  const settings = readSettings();
  expect(settings).toEqual(defaultReaderSettings);
  expect(settings).toMatchObject({
    typographyVersion: 4,
    animated: true,
    theme: "auto",
    font: "wenkai",
    fontSize: 22,
    fontWeight: 400,
    lineHeight: 1.6,
    overrideFont: false,
    overrideLayout: false,
    overrideColor: false,
    columnWidth: 720,
    margin: 44,
    gap: 5,
  });
  expect(readerFonts[settings.font].value).toContain("LXGW WenKai GB Screen");
  expect(readerThemes.dark.dark).toBe(true);
  for (const fontWeight of [99, 1000])
    expect(readerSettingsSchema.safeParse({ fontWeight }).success).toBe(false);
});

it("recovers from corrupt storage and keeps valid preferences alongside bad fields", () => {
  localStorage.setItem(key, "{broken");
  expect(readSettings()).toEqual(defaultReaderSettings);
  seed({
    typographyVersion: 4,
    fontSize: 10000,
    theme: "green",
    animated: false,
  });
  expect(readSettings()).toEqual({
    ...defaultReaderSettings,
    theme: "green",
    animated: false,
  });
});

it("upgrades only the early factory typography and keeps the other choices", () => {
  const former = {
    font: "serif",
    fontSize: 20,
    lineHeight: 1.9,
    paragraphGap: 0.7,
  };
  const choices = {
    theme: "dark",
    mode: "scroll",
    columns: "one",
    indent: false,
  };
  seed({ ...former, ...choices, width: 800, animated: false });
  expect(readSettings()).toMatchObject({
    ...choices,
    columnWidth: 800,
    typographyVersion: 4,
    font: "wenkai",
    fontSize: 22,
    lineHeight: 1.6,
    paragraphGap: 1,
    overrideFont: false,
    overrideLayout: true,
    animated: true,
  });
  seed({ ...former, typographyVersion: 2, fontWeight: 700, theme: "light" });
  expect(readSettings()).toMatchObject({
    ...former,
    fontWeight: 700,
    theme: "auto",
    overrideFont: true,
    overrideLayout: true,
  });
  const custom = { font: "sans", fontSize: 26, lineHeight: 2, theme: "sepia" };
  seed(custom);
  expect(readSettings()).toMatchObject({
    ...custom,
    overrideFont: true,
    overrideLayout: true,
  });
});

it.each([1, 2, 3])(
  "upgrades the v%i animation default only once",
  (typographyVersion) => {
    const settings = {
      ...defaultReaderSettings,
      fontSize: 27,
      margin: 61,
      theme: "sepia" as const,
      overrideColor: true,
    };
    seed({ ...settings, typographyVersion, animated: false });
    expect(readSettings()).toEqual({
      ...settings,
      typographyVersion: 4,
      animated: true,
    });
    writeSettings({ ...settings, animated: false });
    expect(readSettings()).toEqual({ ...settings, animated: false });
  },
);

it("respects an explicit light theme and disabled overrides since version three", () => {
  const choices = {
    theme: "light",
    font: "kai",
    paragraphGap: 1.2,
    overrideFont: false,
    overrideLayout: false,
  };
  seed({ ...choices, typographyVersion: 3, animated: true });
  expect(readSettings()).toMatchObject({
    ...choices,
    typographyVersion: 4,
    animated: true,
  });
});
