import { afterEach, describe, expect, it, vi } from "vitest";
import JSZip from "jszip";
import {
  decodeText,
  extractXhtml,
  importNovel,
  parseTxt,
} from "../src/core/import";
import { checkExport, generateEpub } from "../src/core/export";
import {
  MAX_PROJECT_BYTES,
  openWorkspace,
  serializeWorkspace,
} from "../src/core/project";
import {
  createStylePack,
  openStylePack,
  serializeStylePack,
} from "../src/core/styles";
import { addImageAsset, attachIllustration } from "../src/core/media";
import { png } from "./fixtures/image";
import { refused } from "./support/rules";
import { readEpub } from "./support/epub";

const story = () =>
  importNovel(
    "灯塔.txt",
    new TextEncoder().encode(
      "第一章 海岸\n海风掠过灯塔。\n船靠岸了。\n第二章 来信\n信里藏着后来的消息。",
    ),
  );

const xhtml = (body: string, title = "正文") =>
  `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>${title}</title></head><body>${body}</body></html>`;
const navPoint = (id: string, label: string, src: string, children = "") =>
  `<navPoint id="${id}"><navLabel><text>${label}</text></navLabel><content src="${src}"/>${children}</navPoint>`;
const ncx = (points: string) =>
  `<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head/><docTitle><text>回归测试</text></docTitle><navMap>${points}</navMap></ncx>`;

// An EPUB 2 package under OEBPS/ with the given manifest items, spine and files.
async function epub(
  manifest: string,
  spine: string,
  files: Record<string, string>,
) {
  const zip = new JSZip();
  zip.file("mimetype", "application/epub+zip", { compression: "STORE" });
  zip.file(
    "META-INF/container.xml",
    '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="OEBPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
  );
  zip.file(
    "OEBPS/book.opf",
    `<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="book-id" version="2.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="book-id">own-fixture</dc:identifier><dc:title>回归测试</dc:title><dc:language>zh-CN</dc:language></metadata><manifest>${manifest}<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/></manifest><spine toc="ncx">${spine}</spine></package>`,
  );
  for (const [path, content] of Object.entries(files))
    zip.file(`OEBPS/${path}`, content);
  return zip.generateAsync({ type: "uint8array" });
}
const item = (id: string) =>
  `<item id="${id}" href="Text/${id}.xhtml" media-type="application/xhtml+xml"/>`;

const titles = (chapters: { title: string }[]) =>
  chapters.map((chapter) => chapter.title);
const texts = (blocks: { text: string }[]) => blocks.map((block) => block.text);

function utf16(text: string, littleEndian: boolean) {
  const bytes = new Uint8Array(text.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < text.length; i++)
    view.setUint16(i * 2, text.charCodeAt(i), littleEndian);
  return bytes;
}

// Counts the bytes JSZip inflates from archive entries while a test runs.
function inflatedBytes() {
  type Stream = {
    on(event: "data", callback: (chunk: ArrayLike<unknown>) => void): unknown;
  };
  const prototype = Object.getPrototypeOf(
    new JSZip().file("a", "b").file("a")!,
  ) as { internalStream(type: string): Stream };
  const internalStream = prototype.internalStream;
  const counter = { bytes: 0 };
  vi.spyOn(prototype, "internalStream").mockImplementation(function (
    this: unknown,
    type: string,
  ) {
    const stream = internalStream.call(this, type);
    stream.on("data", (chunk) => {
      counter.bytes += chunk.length;
    });
    return stream;
  });
  return counter;
}
// Text from a four-letter alphabet compresses only about 4:1, so the archive stays small
// while inflating the whole entry would be many times the read limit.
function lowEntropyText(length: number) {
  let seed = 7;
  let text = "";
  for (let i = 0; i < length; i++) {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    text += "abcd"[seed >> 29];
  }
  return text;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("EPUB import edge cases", () => {
  it("imports text when the manifest names a navigation file that is missing", async () => {
    const bytes = await epub(
      item("one") + item("two"),
      '<itemref idref="one"/><itemref idref="two"/>',
      {
        "Text/one.xhtml": xhtml("<h1>第一章 初见</h1><p>初见的正文。</p>"),
        "Text/two.xhtml": xhtml("<h1>第二章 重逢</h1><p>重逢的正文。</p>"),
      },
    );
    const { project } = await Promise.race([
      importNovel("missing-toc.epub", bytes),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("导入在 3 秒内没有完成")), 3000),
      ),
    ]);
    expect(titles(project.chapters)).toEqual(["第一章 初见", "第二章 重逢"]);
    expect(project.chapters.map((c) => texts(c.blocks))).toEqual([
      ["初见的正文。"],
      ["重逢的正文。"],
    ]);
    expect(project.importWarnings.length).toBeGreaterThan(0);
  });

  it("titles a chapter from the chapter entry when its volume entry points to the same place", async () => {
    const bytes = await epub(item("volume"), '<itemref idref="volume"/>', {
      "toc.ncx": ncx(
        navPoint(
          "v1",
          "第一卷 风起",
          "Text/volume.xhtml",
          navPoint("c1", "第一章 初见", "Text/volume.xhtml") +
            navPoint("c2", "第二章 重逢", "Text/volume.xhtml#c2"),
        ),
      ),
      "Text/volume.xhtml": xhtml(
        '<h1>第一卷 风起</h1><h2>第一章 初见</h2><p>初见的正文。</p><h2 id="c2">第二章 重逢</h2><p>重逢的正文。</p>',
      ),
    });
    const { project } = await importNovel("volume.epub", bytes);
    expect(titles(project.chapters)).toEqual(["第一章 初见", "第二章 重逢"]);
    expect(project.chapters.map((chapter) => chapter.volume)).toEqual([
      "第一卷 风起",
      "第一卷 风起",
    ]);
    expect(texts(project.chapters[0].blocks)).toEqual(["初见的正文。"]);
  });

  it("keeps spine documents outside the default reading order and reports them", async () => {
    const bytes = await epub(
      item("one") + item("notes") + item("two"),
      '<itemref idref="one"/><itemref idref="notes" linear="no"/><itemref idref="two"/>',
      {
        "toc.ncx": ncx(
          navPoint("c1", "第一章 初见", "Text/one.xhtml") +
            navPoint("c2", "第二章 重逢", "Text/two.xhtml"),
        ),
        "Text/one.xhtml": xhtml("<p>初见的正文。</p>"),
        "Text/notes.xhtml": xhtml("<h1>注释</h1><p>注释的正文。</p>"),
        "Text/two.xhtml": xhtml("<p>重逢的正文。</p>"),
      },
    );
    const { project } = await importNovel("notes.epub", bytes);
    expect(titles(project.chapters)).toEqual([
      "第一章 初见",
      "第二章 重逢",
      "注释",
    ]);
    expect(texts(project.chapters[2].blocks)).toEqual(["注释的正文。"]);
    expect(project.importWarnings.length).toBeGreaterThan(0);
  });

  it("accepts navigation links with malformed percent escapes", async () => {
    const bytes = await epub(item("one"), '<itemref idref="one"/>', {
      "toc.ncx": ncx(
        navPoint("c1", "第一章 初见", "Text/one.xhtml") +
          navPoint("c2", "第二章 百分百", "Text/one.xhtml#100%"),
      ),
      "Text/one.xhtml": xhtml(
        '<p>初见的正文。</p><h2 id="100%">第二章 百分百</h2><p>后来的正文。</p>',
      ),
    });
    const { project } = await importNovel("escape.epub", bytes);
    expect(titles(project.chapters)).toEqual(["第一章 初见", "第二章 百分百"]);
  });

  it("keeps third-party volume-class paragraphs as text and only reads Bookloom's volume label", () => {
    const parse = (body: string) =>
      extractXhtml(
        new DOMParser().parseFromString(xhtml(body), "application/xhtml+xml"),
        "Text/a.xhtml",
      );
    const thirdParty = parse(
      '<div>开头<p class="volume">卷中提示</p>结尾</div><p class="volume">第二段</p><p>后文</p>',
    );
    expect(thirdParty.volume).toBe("");
    expect(texts(thirdParty.blocks)).toEqual([
      "开头",
      "卷中提示",
      "结尾",
      "第二段",
      "后文",
    ]);
    const bookloom = parse(
      '<p class="volume">第一卷 入城</p><h1>第一章 雨夜</h1><p id="b-1">正文。</p>',
    );
    expect(bookloom.volume).toBe("第一卷 入城");
    expect(bookloom.title).toBe("第一章 雨夜");
    expect(texts(bookloom.blocks)).toEqual(["正文。"]);
  });
});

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
    const { project } = await importNovel("damaged.txt", damaged());
    expect(project.chapters[0].title).toBe("第一章 初见");
    expect(decoded.warning).toBeTruthy();
    expect(texts(project.chapters[0].blocks).at(-1)).toBe("结尾\uFFFD");
    const intact = await importNovel(
      "intact.txt",
      damaged().subarray(0, damaged().length - 2),
    );
    expect(
      decodeText(damaged().subarray(0, damaged().length - 2)).warning,
    ).toBeUndefined();
    expect(project.importWarnings.length).toBeGreaterThan(
      intact.project.importWarnings.length,
    );
  });

  it("refuses a manual encoding that cannot read the file", async () => {
    await refused(() => decodeText(new Uint8Array([0xff, 0xff]), "gb18030"));
    await refused(
      importNovel("a.txt", new Uint8Array([0xff, 0xff]), "gb18030"),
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
    expect(texts(chapters[0].blocks)).toEqual(["风起的正文。"]);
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
      expect(texts(chapters[0].blocks), line).toEqual([line, "大家都坐好了。"]);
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

describe("project and style archives", () => {
  it("reopens a project saved at the resource limit with incompressible images", async () => {
    let workspace = await story();
    const megabytes = (n: number) => n * 1024 * 1024;
    const remaining = megabytes(160) - workspace.sourceBytes.byteLength;
    for (let i = 0; i < 8; i++) {
      const bytes = new Uint8Array(
        i < 7 ? megabytes(20) : remaining - 7 * megabytes(20),
      );
      for (let offset = 0; offset < bytes.length; offset += 65_536)
        crypto.getRandomValues(bytes.subarray(offset, offset + 65_536));
      bytes.set(png.subarray(0, 24));
      workspace = await addImageAsset(
        workspace,
        `图${i}.png`,
        bytes,
        { width: 1, height: 1 },
        "illustration",
      );
    }
    const saved = await serializeWorkspace(workspace);
    expect(saved.byteLength).toBeGreaterThan(megabytes(160));
    const reopened = await openWorkspace(saved);
    expect(reopened.project.assets).toHaveLength(8);
  }, 180_000);

  it("refuses to save a project archive that could not be reopened", async () => {
    const workspace = await story();
    vi.spyOn(JSZip.prototype, "generateAsync").mockResolvedValue(
      new Uint8Array(MAX_PROJECT_BYTES + 1) as never,
    );
    await refused(serializeWorkspace(workspace));
  });

  it("stops inflating a project source that is larger than its recorded size", async () => {
    const workspace = await story();
    const zip = await JSZip.loadAsync(await serializeWorkspace(workspace));
    zip.file("source/original", lowEntropyText(3 * 1024 * 1024));
    const bytes = await zip.generateAsync({
      type: "uint8array",
      compression: "DEFLATE",
    });
    const inflated = inflatedBytes();
    await refused(openWorkspace(bytes));
    expect(inflated.bytes).toBeLessThan(1024 * 1024);
  });

  it("stops inflating an oversized style pack manifest", async () => {
    const pack = createStylePack((await story()).project, "海岸排版");
    const zip = await JSZip.loadAsync(await serializeStylePack(pack));
    zip.file(
      "style.json",
      JSON.stringify({ ...pack, description: lowEntropyText(3 * 1024 * 1024) }),
    );
    const bytes = await zip.generateAsync({
      type: "uint8array",
      compression: "DEFLATE",
    });
    expect(bytes.byteLength).toBeLessThan(1024 * 1024);
    const inflated = inflatedBytes();
    await refused(openStylePack(bytes));
    expect(inflated.bytes).toBeLessThan(1024 * 1024);
    vi.restoreAllMocks();
    await expect(
      openStylePack(await serializeStylePack(pack)),
    ).resolves.toEqual(pack);
  });
});

describe("EPUB export metadata", () => {
  it("reports invalid characters in book, chapter and illustration fields", async () => {
    let workspace = await addImageAsset(
      await story(),
      "海岸.png",
      png,
      { width: 1, height: 1 },
      "illustration",
    );
    const chapter = workspace.project.chapters[0];
    workspace.project = attachIllustration(
      workspace.project,
      workspace.project.assets[0].id,
      { chapterId: chapter.id, blockId: chapter.blocks[0].id, edge: "after" },
    );
    const errors = (project: typeof workspace.project) =>
      checkExport(project)
        .filter((issue) => issue.level === "error")
        .map((issue) => issue.message);
    const base = errors(workspace.project);
    const cases: [string, (project: typeof workspace.project) => void][] = [
      ["书名", (p) => void (p.title = "书\x01名")],
      ["作者", (p) => void (p.author = "作\x02者")],
      ["章节标题", (p) => void (p.chapters[0].title = "第一章\x03")],
      ["卷名", (p) => void (p.chapters[0].volume = "第一卷\x04")],
      ["插图说明", (p) => void (p.illustrations[0].caption = "说明\x05")],
      ["替代文字", (p) => void (p.illustrations[0].alt = "替代\x06")],
    ];
    for (const [field, change] of cases) {
      const project = structuredClone(workspace.project);
      change(project);
      expect(errors(project).length, field).toBeGreaterThan(base.length);
    }
    const project = structuredClone((await story()).project);
    project.title = "书\x01名";
    await refused(generateEpub(project));
  });

  it("declares the book language on the package element", async () => {
    const { project } = await story();
    const { opf, metadata } = await readEpub(await generateEpub(project));
    expect(metadata.language).toBe(project.language);
    expect(
      opf.documentElement.getAttributeNS(
        "http://www.w3.org/XML/1998/namespace",
        "lang",
      ),
    ).toBe(project.language);
  });
});
