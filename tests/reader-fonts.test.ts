import { afterEach, expect, it } from "vitest";
import {
  defaultReaderSettings,
  readSettings,
  readerSettingsSchema,
  readerFonts,
} from "../src/core/reader";

afterEach(() => localStorage.clear());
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
    typographyVersion: 2,
    font: "wenkai",
    fontSize: 22,
    fontWeight: 400,
    lineHeight: 1.6,
    theme: "dark",
    mode: "scroll",
    width: 800,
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
    typographyVersion: 2,
    font: "serif",
    fontSize: 20,
    fontWeight: 700,
  });
});
