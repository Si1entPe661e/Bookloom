import { describe, expect, it } from "vitest";
import { importBook, parseTxt, decodeText } from "../../src/book/import";
import { readCredits } from "../../src/book/import/txt";
import type { Chapter } from "../../src/book/model";
import { refused } from "../support/rules";
// Indented prose, as most web-novel TXT files are written.
const prose = (name: string, count: number) =>
  Array.from(
    { length: count },
    (_, i) => `　　${name}的第${i + 1}段，河风从堤岸上吹过来。`,
  );
const titles = (chapters: Chapter[]) => chapters.map((c) => c.title);
const texts = (chapter: Chapter) => chapter.blocks.map((b) => b.text.trim());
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
    expect(chapters[1].originalTitle).toBeUndefined();
    expect(texts(chapters[1])[0]).toBe("醒来的第1段，河风从堤岸上吹过来。");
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
  });
});
const novel =
  "第一卷 入城\r\n第一章 雨夜\r\n　　他推开门。  \r\n窗外  正下着雨。\r\n***\r\n第二章 来信\r\n第一章的事情，他仍记得。\r\n信中写道：<别来> & 等我。";
describe("TXT import and stable source positions", () => {
  it("recognizes volumes/chapters without dropping paragraphs or treating prose as headings", () => {
    const chapters = parseTxt(novel);
    expect(chapters.map((chapter) => chapter.title)).toEqual([
      "第一章 雨夜",
      "第二章 来信",
    ]);
    expect(chapters[0].volume).toBe("第一卷 入城");
    expect(chapters[0].blocks.map((block) => block.text)).toEqual([
      "　　他推开门。  ",
      "窗外  正下着雨。",
      "***",
    ]);
    expect(chapters[0].blocks[2].kind).toBe("scene-break");
    expect(chapters[1].blocks[0].text).toBe("第一章的事情，他仍记得。");
  });
  it("retains every paragraph across a long multi-volume novel", () => {
    const lines: string[] = [];
    for (let chapter = 1; chapter <= 600; chapter++) {
      if ((chapter - 1) % 60 === 0)
        lines.push(`第${Math.ceil(chapter / 60)}卷 远行`);
      lines.push(`第${chapter}章 途中`);
      for (let paragraph = 0; paragraph < 40; paragraph++)
        lines.push(
          `这一段是第${chapter}章的第${paragraph + 1}段。海风掠过灯塔，他们继续沿着堤岸前行。`,
        );
    }
    const chapters = parseTxt(lines.join("\r\n"));
    expect(chapters).toHaveLength(600);
    const blocks = chapters.flatMap((chapter) => chapter.blocks);
    expect(blocks).toHaveLength(24_000);
    expect(new Set(blocks.map((block) => block.id)).size).toBe(24_000);
    expect(chapters.at(-1)!.blocks.at(-1)!.text).toContain("第600章的第40段");
  });
  it("preserves preface text and supports unstructured short fiction", () => {
    expect(parseTxt("序章\n故事。\n\n第一章 初见\n正文。").length).toBe(2);
    expect(parseTxt("没有标题的短篇。\n第二段。")[0].blocks.length).toBe(2);
    expect(parseTxt("导言。\n第1章 初见\n正文。")[0].title).toBe("正文");
  });
  it("retains a trailing volume heading so structure correction cannot silently discard it", () => {
    const chapters = parseTxt("第一章 初见\n正文。\n第二卷 远行");
    expect(chapters.at(-1)?.volume).toBe("第二卷 远行");
  });
  it("decodes UTF-8, UTF-16 BOM and GB18030", () => {
    expect(decodeText(new TextEncoder().encode("小说")).encoding).toBe("utf-8");
    expect(decodeText(new Uint8Array([0xff, 0xfe, 0x2d, 0x4e])).text).toBe(
      "中",
    );
    expect(decodeText(new Uint8Array([0xd6, 0xd0, 0xce, 0xc4])).text).toBe(
      "中文",
    );
  });
  it("rejects empty, unsupported and textless files", async () => {
    await refused(importBook("a.txt", new Uint8Array()));
    await refused(importBook("a.pdf", new TextEncoder().encode("text")));
    await refused(importBook("a.txt", new TextEncoder().encode("  \n ")));
  });
});

const blockTexts = (blocks: { text: string }[]) =>
  blocks.map((block) => block.text);

function utf16(text: string, littleEndian: boolean) {
  const bytes = new Uint8Array(text.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < text.length; i++)
    view.setUint16(i * 2, text.charCodeAt(i), littleEndian);
  return bytes;
}

describe("TXT decoding", () => {
  const damaged = () => {
    const valid = new TextEncoder().encode("第一章 初见\n正文。\n结尾");
    const bytes = new Uint8Array(valid.length + 2);
    bytes.set(valid);
    bytes.set([0xe4, 0xb8], valid.length); // A truncated three-byte character.
    return bytes;
  };

  it("decodes UTF-8 with a damaged byte, marks it and warns", async () => {
    const decoded = decodeText(damaged());
    expect(decoded.encoding).toBe("utf-8");
    expect(decoded.text).toBe("第一章 初见\n正文。\n结尾\uFFFD");
    expect(decodeText(damaged(), "utf-8").text).toBe(decoded.text);
    const {
      book: { project },
      notices,
    } = await importBook("damaged.txt", damaged());
    expect(project.chapters[0].title).toBe("第一章 初见");
    expect(decoded.warning).toBeTruthy();
    expect(blockTexts(project.chapters[0].blocks).at(-1)).toBe("结尾\uFFFD");
    const intact = await importBook(
      "intact.txt",
      damaged().subarray(0, damaged().length - 2),
    );
    expect(
      decodeText(damaged().subarray(0, damaged().length - 2)).warning,
    ).toBeUndefined();
    expect(notices.length).toBeGreaterThan(intact.notices.length);
  });

  it("refuses a manual encoding that cannot read the file", async () => {
    await refused(() => decodeText(new Uint8Array([0xff, 0xff]), "gb18030"));
    await refused(
      importBook("a.txt", new Uint8Array([0xff, 0xff]), {
        encoding: "gb18030",
      }),
    );
  });

  it("detects UTF-16 without a byte order mark", () => {
    const text = "第一章 初见\r\n正文。\r\n第二章 重逢\r\n";
    for (const [littleEndian, encoding] of [
      [true, "utf-16le"],
      [false, "utf-16be"],
    ] as const)
      expect(decodeText(utf16(text, littleEndian))).toEqual({ text, encoding });
  });
});

describe("TXT headings", () => {
  it("splits a volume and chapter heading written on one line", () => {
    const chapters = parseTxt(
      "第一卷 第一章 风起\n风起的正文。\n第二章 远行\n远行的正文。",
    );
    expect(titles(chapters)).toEqual(["第一章 风起", "第二章 远行"]);
    expect(chapters.map((chapter) => chapter.volume)).toEqual([
      "第一卷",
      "第一卷",
    ]);
    expect(chapters[0].originalTitle).toBe("第一卷 第一章 风起");
    expect(blockTexts(chapters[0].blocks)).toEqual(["风起的正文。"]);
  });

  it("keeps sentences that begin like headings as paragraphs", () => {
    for (const line of [
      "第三节课上，老师说：“安静。”",
      "第一部分的内容，我们下次再说……",
      "Chapter 1 of the book was long.",
    ]) {
      const chapters = parseTxt(`第一章 开学\n${line}\n大家都坐好了。`);
      expect(titles(chapters), line).toEqual(["第一章 开学"]);
      expect(chapters[0].volume, line).toBe("");
      expect(blockTexts(chapters[0].blocks), line).toEqual([
        line,
        "大家都坐好了。",
      ]);
    }
  });

  it("recognizes full-width and financial numerals and keeps existing heading forms", () => {
    expect(
      titles(
        parseTxt(
          "第１章 初见\n正文。\n第贰章 重逢\n正文。\nChapter 3.\n正文。",
        ),
      ),
    ).toEqual(["第１章 初见", "第贰章 重逢", "Chapter 3."]);
    const chapters = parseTxt("第壹卷 远行\n第十二章 他说：“走。”\n正文。");
    expect(titles(chapters)).toEqual(["第十二章 他说：“走。”"]);
    expect(chapters[0].volume).toBe("第壹卷 远行");
  });
});

it("keeps only distinct source titles and offers no notice for valid legacy encoding", async () => {
  const chapters = parseTxt("正文 第一章 初见\n正文。\n第二章 重逢！\n后文。");
  expect(chapters.map((c) => c.title)).toEqual([
    "第一章 初见",
    "第二章 重逢！",
  ]);
  expect(chapters.map((c) => c.originalTitle)).toEqual([
    "正文 第一章 初见",
    undefined,
  ]);
  const { book, notices } = await importBook(
    "a.TXT",
    new Uint8Array([0xd6, 0xd0, 0xce, 0xc4]),
  );
  expect(book.project.source.encoding).toBe("gb18030");
  expect(notices).toEqual([]);
});

it("streams worker results in order and reports completion without transferring away the source", async () => {
  const { vi } = await import("vitest");
  const workerScope: {
    onmessage?: (e: { data: unknown }) => Promise<void>;
    postMessage?: (value: unknown) => void;
  } = {};
  vi.stubGlobal(
    "self",
    Object.assign(workerScope, { location: window.location }),
  );
  try {
    await import("../../src/book/import/worker");
    let stopped = false;
    class LocalWorker {
      onmessage?: (e: { data: unknown }) => void;
      postMessage(data: unknown) {
        workerScope.postMessage = (value) => this.onmessage?.({ data: value });
        void workerScope.onmessage!({ data });
      }
      terminate() {
        stopped = true;
      }
    }
    vi.stubGlobal("Worker", LocalWorker);
    const bytes = new TextEncoder().encode(
      Array.from(
        { length: 250 },
        (_, i) => "第" + (i + 1) + "章\n段落" + i,
      ).join("\n"),
    );
    const progress: number[] = [];
    const { book } = await importBook("worker.txt", bytes, {
      onProgress: (done) => progress.push(done),
    });
    expect(book.project.chapters.map((c) => c.blocks[0].text)).toEqual(
      Array.from({ length: 250 }, (_, i) => "段落" + i),
    );
    expect(book.source).toEqual(bytes);
    expect(progress.at(-1)).toBe(250);
    expect(stopped).toBe(true);
    await expect(
      importBook("broken.txt", new Uint8Array([0xff, 0xff]), {
        encoding: "gb18030",
      }),
    ).rejects.toThrow();
  } finally {
    vi.unstubAllGlobals();
  }
});

describe("name and author of a TXT", () => {
  it.each([
    ["晚明.txt", "《晚明》\n作者：柯山梦\n\n内容介绍", "晚明", "柯山梦"],
    [
      "无限恐怖 (zhttty).txt",
      "《无限恐怖》\n作者：zhttty\n",
      "无限恐怖",
      "zhttty",
    ],
    ["《长夜》作者：某某.txt", "第一章 起\n正文", "长夜", "某某"],
    ["长夜.txt", "第一章 起\n他说作者：不存在。", "长夜", ""],
    ["长夜.txt", "《长夜》 作者: 某某\n第一章", "长夜", "某某"],
  ])("%s", (name, text, title, author) => {
    expect(readCredits(name, text)).toEqual({ title, author });
  });
});
