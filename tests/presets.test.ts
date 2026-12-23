import { describe, expect, it } from "vitest";
import { importNovel } from "../src/core/import";
import {
  applyPreset,
  changeDesign,
  changeTypography,
  currentPreset,
  resetStyle,
  styleChanged,
  stylePresets,
} from "../src/core/presets";
import { stylePackSchema } from "../src/core/style-schema";
import { createStylePack } from "../src/core/styles";
import { bookCss, defaultTypography, designFor } from "../src/core/templates";

const novel = async () =>
  (
    await importNovel(
      "晚明.txt",
      new TextEncoder().encode("第一章 抢衣服的劫犯\n一阵微风轻轻拂动在脸上。"),
    )
  ).project;

describe("page styles", () => {
  it("offers presets that each change the book and are recognised again", async () => {
    const project = await novel();
    const sheets = new Set(
      stylePresets.map((preset) => {
        const styled = applyPreset(project, preset);
        expect(currentPreset(styled)?.id).toBe(preset.id);
        expect(designFor(styled)).toEqual(preset.design);
        if (styled.stylePack) stylePackSchema.parse(styled.stylePack);
        return bookCss(styled);
      }),
    );
    expect(sheets.size).toBe(stylePresets.length);
  });

  it("keeps the chosen size and spacing when the preset changes", async () => {
    const adjusted = changeTypography(await novel(), {
      fontSize: 21,
      lineHeight: 2.2,
    });
    for (const preset of stylePresets)
      expect(applyPreset(adjusted, preset).typography).toMatchObject({
        fontSize: 21,
        lineHeight: 2.2,
      });
  });

  it("changes one part of the design and leaves the others", async () => {
    const preset = stylePresets.find((p) => p.name === "竹青")!;
    const styled = applyPreset(await novel(), preset);
    const changed = changeDesign(styled, { accent: "#112233" });
    expect(designFor(changed)).toEqual({ ...preset.design, accent: "#112233" });
    expect(currentPreset(changed)).toBeUndefined();
  });

  // The reader's stylesheet and the exported book both come from the pack.
  it("keeps the style pack's typography in step with the book's", async () => {
    const styled = applyPreset(await novel(), stylePresets.at(-1)!);
    const changed = changeTypography(styled, { lineHeight: 2.4 });
    expect(changed.stylePack!.typography).toEqual(changed.typography);
    expect(bookCss(changed)).toContain("2.4");
  });

  it("keeps directions for illustrations when the page style changes", async () => {
    const project = await novel();
    const pack = {
      ...createStylePack(project, "水墨"),
      visualDirection: "淡墨，留白",
    };
    const drawn = { ...project, stylePack: pack };
    for (const preset of stylePresets)
      expect(applyPreset(drawn, preset).stylePack?.visualDirection).toBe(
        pack.visualDirection,
      );
    expect(resetStyle(drawn).stylePack?.visualDirection).toBe(
      pack.visualDirection,
    );
  });

  it("goes back to the look the book was imported with", async () => {
    const project = await novel();
    expect(styleChanged(project)).toBe(false);
    const styled = changeTypography(
      applyPreset(project, stylePresets.at(-1)!),
      { fontSize: 24 },
    );
    expect(styleChanged(styled)).toBe(true);
    const reset = resetStyle(styled);
    expect(styleChanged(reset)).toBe(false);
    expect(reset.typography).toEqual(defaultTypography);
    expect(bookCss(reset)).toBe(bookCss(project));
  });
});
