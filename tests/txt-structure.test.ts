import { describe, expect, it } from "vitest";
import { importNovel, parseTxt } from "../src/core/import";
import type { Chapter } from "../src/core/model";
import { possibleHeadings } from "../src/core/structure-review";

// Indented prose, as most web-novel TXT files are written.
const prose = (name: string, count: number) =>
  Array.from(
    { length: count },
    (_, i) => `　　${name}的第${i + 1}段，河风从堤岸上吹过来。`,
  );
const titles = (chapters: Chapter[]) => chapters.map((c) => c.title);
const texts = (chapter: Chapter) => chapter.blocks.map((b) => b.text.trim());
function expectSourcePositions(text: string, chapters: Chapter[]) {
  for (const chapter of chapters)
    for (const block of chapter.blocks)
      expect(text.slice(block.source.start, block.source.end)).toBe(
        block.sourceText,
      );
}

describe("TXT headings from the file's own layout", () => {
  // The unnumbered headings use words no keyword list would contain.
  it("treats flush-left short lines among indented prose as chapters", () => {
    const text = [
      "《河灯》",
      "作者：沈默",
      "",
      "导读",
      ...prose("导读", 2),
      "",
      "星图附录",
      "　　第一节 河道",
      ...prose("河道", 2),
      "　　第二节 渡口",
      ...prose("渡口", 2),
      "",
      "第一章 夜渡",
      ...prose("夜渡", 6),
      "",
      "第二章 灯火",
      ...prose("灯火", 6),
      "",
      "第三章 归舟",
      ...prose("归舟", 6),
      "",
      "写在完结之后——致读者，谢谢",
      ...prose("致读者", 2),
      "　　沈默",
    ].join("\r\n");
    const chapters = parseTxt(text);
    expect(titles(chapters)).toEqual([
      "正文",
      "导读",
      "星图附录",
      "第一章 夜渡",
      "第二章 灯火",
      "第三章 归舟",
      "写在完结之后——致读者，谢谢",
    ]);
    // The book's own title lines stay in the opening section.
    expect(texts(chapters[0])).toEqual(["《河灯》", "作者：沈默"]);
    // Indented numbered lines use a different unit from the book's chapters:
    // they are headings inside the section, not chapters of their own.
    expect(
      chapters[2].blocks.filter((b) => b.kind === "heading").map((b) => b.text),
    ).toEqual(["　　第一节 河道", "　　第二节 渡口"]);
    expect(chapters[6].blocks.at(-1)!.text).toBe("　　沈默");
    expect(chapters.every((c) => c.volume === "")).toBe(true);
    expectSourcePositions(text, chapters);
  });

  it("places part titles above volumes and joins a heading's second line", () => {
    const text = [
      "《长夜》",
      "作者：林川",
      "",
      "远行篇章 微光",
      "",
      "第一卷",
      "雪原",
      "",
      "第一章",
      "醒来",
      ...prose("醒来", 6),
      "第二章 渡河",
      ...prose("渡河", 6),
      "",
      "归途篇章 余烬",
      "",
      "第二卷 火种",
      "第三章 灯塔",
      ...prose("灯塔", 6),
      "第四章 回声",
      ...prose("回声", 6),
    ].join("\n");
    const chapters = parseTxt(text);
    expect(titles(chapters)).toEqual([
      "正文",
      "第一章 醒来",
      "第二章 渡河",
      "第三章 灯塔",
      "第四章 回声",
    ]);
    expect(chapters.map((c) => c.volume)).toEqual([
      "",
      "远行篇章 微光 · 第一卷 雪原",
      "远行篇章 微光 · 第一卷 雪原",
      "归途篇章 余烬 · 第二卷 火种",
      "归途篇章 余烬 · 第二卷 火种",
    ]);
    expect(chapters[1].originalTitle).toBe("第一章 醒来");
    expect(texts(chapters[1])[0]).toBe("醒来的第1段，河风从堤岸上吹过来。");
    expectSourcePositions(text, chapters);
  });

  it("keeps lines as prose when the layout gives no clear signal", () => {
    // Without indented prose, a short line is not singled out.
    const flat = [
      "第一章 开始",
      ...Array.from({ length: 24 }, (_, i) => `他走过第${i + 1}座桥。`),
      "远方",
      "她笑了。",
    ].join("\n");
    expect(titles(parseTxt(flat))).toEqual(["第一章 开始"]);
    expect(texts(parseTxt(flat)[0])).toContain("远方");

    const indented = [
      "第一章 启程",
      ...prose("启程", 8),
      "PS：明天还有一更",
      ...prose("启程后", 2),
      "他说完便走了。",
      "第二章 中途",
      ...prose("中途", 8),
      "　　第三章 归来",
      ...prose("归来", 8),
      "林川",
      "2024.5.1",
    ].join("\n");
    const chapters = parseTxt(indented);
    // A sloppily indented chapter heading with the book's own unit stays a chapter.
    expect(titles(chapters)).toEqual([
      "第一章 启程",
      "第二章 中途",
      "第三章 归来",
    ]);
    expect(texts(chapters[0])).toContain("PS：明天还有一更");
    expect(texts(chapters[0])).toContain("他说完便走了。");
    // A signature at the end is not followed by prose, so it stays in the chapter.
    expect(texts(chapters[2]).slice(-2)).toEqual(["林川", "2024.5.1"]);
    expectSourcePositions(indented, chapters);
  });

  it("reports short unsplit lines that may be headings after import", async () => {
    const flat = [
      "《雾港》",
      "作者：周宁",
      "第一章 开始",
      ...Array.from({ length: 24 }, (_, i) => `他走过第${i + 1}座桥。`),
      "远方",
      "她笑了。",
    ].join("\n");
    const { project } = await importNovel(
      "雾港.txt",
      new TextEncoder().encode(flat),
    );
    // The line is offered for review and the import says so.
    expect(possibleHeadings(project.chapters).map((c) => c.text)).toEqual([
      "远方",
    ]);
    expect(texts(project.chapters.at(-1)!)).toContain("远方");
    const clean = await importNovel(
      "雾港.txt",
      new TextEncoder().encode(flat.replace("远方\n", "")),
    );
    expect(possibleHeadings(clean.project.chapters)).toEqual([]);
    expect(clean.project.importWarnings).toEqual([]);
    expect(project.importWarnings.length).toBeGreaterThan(0);
  });
});
