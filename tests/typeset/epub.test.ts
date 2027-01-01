import { describe, expect, it, vi } from "vitest";
import JSZip from "jszip";
import { importBook } from "../../src/book/import";
import { assemble } from "../../src/book/import/base";
import { newId, type Book, type Chapter } from "../../src/book/model";
import { addPicture } from "../../src/book/pictures";
import { designFor, typeset } from "../../src/typeset/compile";
import { defaultFiles } from "../../src/typeset/design";
import { exportEpub } from "../../src/typeset/epub/export";
import { legacyBreaks } from "../../src/typeset/epub/package";
import { MAX_FLOW_BYTES } from "../../src/typeset/epub/split";
import { verifyEpub } from "../../src/typeset/epub/verify";
import { looks } from "../../src/typeset/looks";
import { png } from "../fixtures/image";
import { readEpub, type Epub } from "../support/epub";
import { refused } from "../support/rules";

function chapter(title: string, ...lines: string[]): Chapter {
  return {
    id: newId(),
    title,
    volume: "",
    blocks: lines.map((text) => ({ id: newId(), text, kind: "paragraph" })),
  };
}

async function sample(
  chapters = [
    chapter("第一章 潮声", "海面上的灯。", "远处有一只船。", "云散了。"),
    chapter("第二章 清晨", "天亮了。"),
  ],
) {
  const { book } = await assemble(
    "潮汐.txt",
    new Uint8Array([1]),
    "txt",
    "UTF-8",
    { chapters },
    [],
  );
  // Without a title page, so that what is counted is the text itself.
  book.project.design = defaultFiles;
  return book;
}

async function illustrated() {
  const { book, asset } = await addPicture(await sample(), {
    name: "封面",
    bytes: png,
  });
  book.project.coverId = asset.id;
  book.project.author = "林 & 叶";
  const [first] = book.project.chapters;
  for (const edge of ["before", "after"] as const) {
    book.project.figures.push({
      id: newId(),
      slot: "text",
      edge,
      blockId: first.blocks[0].id,
      chapterId: first.id,
      assetId: asset.id,
      caption: "海上 <日出>",
      size: "large",
    });
  }
  return book;
}

const pathOf = (epub: Epub, id: string) =>
  epub.manifest.find((item) => item.id === id)!.path;
const chapterPath = (epub: Epub, c: Chapter) => pathOf(epub, "c-" + c.id);
const xml = (text: string) =>
  new DOMParser().parseFromString(text, "application/xml");
const resolve = (base: string, href: string) =>
  new URL(href, "https://book.invalid/" + base).pathname.slice(1);
const archive = (zip: JSZip) => zip.generateAsync({ type: "uint8array" });

async function changeXml(
  epub: Epub,
  path: string,
  edit: (doc: Document) => void,
) {
  const doc = xml((await epub.string(path))!);
  edit(doc);
  epub.zip.file(path, new XMLSerializer().serializeToString(doc));
  return archive(epub.zip);
}

async function ncx(epub: Epub) {
  const path = pathOf(
    epub,
    epub.opf.querySelector("spine")!.getAttribute("toc")!,
  );
  const doc = xml((await epub.string(path))!);
  return {
    uid: doc.querySelector('meta[name="dtb:uid"]')!.getAttribute("content"),
    targets: Array.from(doc.querySelectorAll("content"), (node) =>
      resolve(path, node.getAttribute("src")!),
    ),
    orders: Array.from(doc.querySelectorAll("navPoint"), (node) =>
      Number(node.getAttribute("playOrder")),
    ),
  };
}

describe("finished EPUB", () => {
  it("round trips chapter text, language and special characters without project data", async () => {
    const book = await sample();
    const { project } = book;
    project.language = "en";
    project.title = '海 <岸> & "灯"';
    project.chapters[1].blocks[0].text = '🌌 <星空> & "海"';
    project.chapters[0].blocks[0].original = newId();
    const bytes = await exportEpub(book);
    expect(new TextDecoder().decode(bytes.slice(30, 38))).toBe("mimetype");
    expect(
      new DataView(bytes.buffer, bytes.byteOffset).getUint16(8, true),
    ).toBe(0);
    const epub = await readEpub(bytes);
    expect(epub.metadata).toEqual({
      identifier: "urn:uuid:" + project.id,
      creator: "",
      title: project.title,
      language: project.language,
    });
    expect(epub.opf.getElementsByTagNameNS("*", "creator")).toHaveLength(0);
    expect(epub.opf.documentElement.getAttribute("xml:lang")).toBe(
      project.language,
    );
    expect(await epub.allText()).not.toContain(
      project.chapters[0].blocks[0].original,
    );
    expect(epub.zip.file("source/original")).toBeNull();
    const reopened = (await importBook("潮汐.epub", bytes)).book;
    const text = (book: Book) =>
      book.project.chapters.map((c) => [
        c.title,
        ...c.blocks.map((b) => b.text),
      ]);
    expect(text(reopened)).toEqual(text(book));
    expect(reopened.project.language).toBe(project.language);
  });

  it("publishes one shared cover and illustration with matching guide, landmarks, NCX and metadata", async () => {
    const book = await illustrated();
    const epub = await readEpub(await exportEpub(book));
    const { project } = book;
    expect(epub.metadata.creator).toBe(project.author);
    const author = epub.opf.getElementsByTagNameNS("*", "creator")[0];
    expect(
      epub.opf.querySelector(`meta[refines="#${author.id}"][property="role"]`)
        ?.textContent,
    ).toBe("aut");
    const cover = epub.cover!;
    expect(
      epub.opf.querySelector('meta[name="cover"]')?.getAttribute("content"),
    ).toBe(cover.id);
    expect(await epub.bytes(cover.path)).toEqual(png);
    expect(
      epub.manifest.filter((m) => m.mediaType.startsWith("image/")),
    ).toEqual([cover]);
    const guide = Object.fromEntries(
      Array.from(epub.opf.querySelectorAll("reference"), (r) => [
        r.getAttribute("type"),
        resolve(epub.opfPath, r.getAttribute("href")!),
      ]),
    );
    expect(guide.cover).toBe(epub.spine[0]);
    expect(guide.text).toBe(chapterPath(epub, project.chapters[0]));
    expect(guide.toc).toBe(pathOf(epub, "nav"));
    const coverPage = epub.docs.get(guide.cover)!;
    const svg = coverPage.getElementsByTagNameNS(
      "http://www.w3.org/2000/svg",
      "svg",
    )[0];
    expect(svg.getAttribute("viewBox")).toBe(
      `0 0 ${project.assets[0].width} ${project.assets[0].height}`,
    );
    const links = [...epub.docs.get(guide.toc)!.querySelectorAll("a")].filter(
      (a) => a.hasAttribute("epub:type"),
    );
    expect(
      Object.fromEntries(
        links.map((a) => [
          a.getAttribute("epub:type"),
          resolve(guide.toc, a.getAttribute("href")!),
        ]),
      ),
    ).toEqual({ cover: guide.cover, toc: guide.toc, bodymatter: guide.text });
    expect((await ncx(epub)).uid).toBe(epub.metadata.identifier);
    const first = project.chapters[0];
    const positions = Array.from(
      epub.docs.get(guide.text)!.querySelectorAll("[id]"),
      (el) => el.id,
    );
    expect(positions.slice(0, 3)).toEqual([
      "f-" + project.figures[0].id,
      "b-" + first.blocks[0].id,
      "f-" + project.figures[1].id,
    ]);
  });

  it("keeps file paths and reading positions stable when earlier chapters change", async () => {
    const book = await sample();
    const last = book.project.chapters.at(-1)!;
    const location = async () => {
      const epub = await readEpub(await exportEpub(book));
      const path = chapterPath(epub, last);
      return {
        id: epub.opf.querySelector(`itemref[idref="c-${last.id}"]`)!.id,
        path,
        index: epub.spine.indexOf(path),
        identifier: epub.metadata.identifier,
      };
    };
    const before = await location();
    book.project.chapters.unshift(chapter("序章", "开始。"));
    expect(before.id).toBe("ir-c-" + last.id);
    expect(await location()).toEqual({ ...before, index: before.index + 1 });
  });

  it("keeps nested volumes and their first chapter on one NCX play order when sharing a file", async () => {
    const book = await sample();
    book.project.chapters[0].volume = "上部 · 第一卷";
    const epub = await readEpub(await exportEpub(book));
    expect(epub.toc.map((entry) => entry.depth)).toEqual([0, 1, 2, 0]);
    const index = await ncx(epub);
    expect(index.targets.slice(1)).toEqual(epub.toc.map((entry) => entry.path));
    expect(index.orders).toEqual([1, 2, 2, 2, 3]);
  });

  it("splits nested groups below the flow limit with one TOC target and no duplicated headings", async () => {
    const lines = Array.from(
      { length: 410 },
      (_, i) => `${i} ${"🌊潮声又起。".repeat(138)}`,
    );
    const first = chapter("第一章 长夜", ...lines);
    const book = await sample([first, chapter("第二章 天亮", "天亮了。")]);
    book.project.design = {
      "chapter.html":
        "<section><header><h1>{{title}}</h1></header><div>{{content}}</div></section>",
      "layout.json": JSON.stringify({
        rules: [{ id: "wrap", when: {}, do: { wrap: "letter" } }],
      }),
    };
    const bytes = await exportEpub(book);
    const epub = await readEpub(bytes);
    const parts = [...new Set(epub.sequence.slice(0, -1).map((s) => s.doc))];
    expect(parts.length).toBeGreaterThan(2);
    for (const path of parts)
      expect((await epub.bytes(path))!.byteLength).toBeLessThanOrEqual(
        MAX_FLOW_BYTES,
      );
    expect(epub.blockIds).toEqual(
      book.project.chapters.flatMap((c) => c.blocks.map((b) => b.id)),
    );
    expect(
      epub.sequence.flatMap((s) => (s.type === "block" ? [s.text] : [])),
    ).toEqual([...lines, "天亮了。"]);
    for (const targets of [
      epub.toc.map((e) => e.path),
      (await ncx(epub)).targets,
    ])
      expect(targets.filter((t) => parts.includes(t))).toEqual([parts[0]]);
    const reopened = (await importBook("长夜.epub", bytes)).book;
    expect(
      reopened.project.chapters.map((c) => c.blocks.map((b) => b.text)),
    ).toEqual([lines, ["天亮了。"]]);
  });

  it("supplies CSS 2 equivalents without introducing breaks for columns", () => {
    const css = legacyBreaks(
      'h1{break-before:page;break-after:avoid-page} figure{break-inside:avoid} div{break-after:column} p::after{content:" break-before:page;"}',
    );
    const style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);
    const rules = [...style.sheet!.cssRules] as CSSStyleRule[];
    expect(rules[0].style.getPropertyValue("page-break-before")).toBe("always");
    expect(rules[0].style.getPropertyValue("page-break-after")).toBe("avoid");
    expect(rules[1].style.getPropertyValue("page-break-inside")).toBe("avoid");
    expect(rules[2].style.getPropertyValue("page-break-after")).toBe("");
    expect(rules[3].style.content).toBe('" break-before:page;"');
    style.remove();
  });
});

const svg =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>';
async function decorated() {
  const book = await illustrated();
  book.project.design = {
    "art/star.svg": svg,
    "art/paper.svg": svg,
    "art/unused.svg": svg,
    "style.css":
      'body { background-image: url("art/paper.svg"); } /* url(art/unused.svg) */',
    "chapter.html":
      '<section><img src="art/star.svg" alt=""/><h1>{{title}}</h1>{{content}}</section>',
  };
  return (await addPicture(book, { name: "unused", bytes: png })).book;
}

it("only ships used pictures and drawings, including shared and CSS-only sources", async () => {
  const book = await decorated();
  delete book.pictures[book.project.assets[1].id];
  const epub = await readEpub(await exportEpub(book));
  expect(
    epub.manifest
      .filter((m) => m.mediaType === "image/svg+xml")
      .map((m) => m.path)
      .sort(),
  ).toEqual(["OEBPS/art/paper.svg", "OEBPS/art/star.svg"]);
  expect(epub.zip.file(/^OEBPS\/images\/.+/)).toHaveLength(1);
  expect(epub.zip.file(/^OEBPS\/art\/.+/)).toHaveLength(2);
  expect(epub.zip.file(/\.png$/)).toHaveLength(1);
});

it("leaves out pictures when the template skips the picture slot", async () => {
  const book = await illustrated();
  book.project.coverId = undefined;
  book.project.author = "";
  book.project.figures[0].slot = "opening";
  book.project.figures.pop();
  book.project.design = {
    "chapter.html":
      "<section>{{#author}}{{picture}}{{/author}}{{content}}</section>",
  };
  const epub = await readEpub(await exportEpub(book));
  expect(
    epub.manifest.filter((m) => m.mediaType.startsWith("image/")),
  ).toHaveLength(0);
});

for (const look of looks) {
  it(
    "exports front matter, volume pages and chapters in " + look.id,
    async () => {
      const book = await illustrated();
      book.project.design = look.files;
      for (const c of book.project.chapters) c.volume = "第一卷 海上";
      const intro = chapter("正文", "来信。");
      book.project.chapters.unshift(intro);
      const { pages } = typeset(book.project, designFor(book.project));
      const volume = pages.find((p) => p.kind === "volume")!;
      const bytes = await exportEpub(book);
      expect(await verifyEpub(bytes, book)).toEqual([]);
      const epub = await readEpub(bytes);
      expect(epub.spine).toEqual([
        pathOf(epub, "cover"),
        pathOf(epub, "p-title"),
        chapterPath(epub, intro),
        pathOf(epub, "nav"),
        pathOf(epub, volume.id),
        ...book.project.chapters.slice(1).map((c) => chapterPath(epub, c)),
      ]);
      expect(epub.toc.slice(-2).map((entry) => entry.label)).toEqual(
        book.project.chapters.slice(1).map((c) => c.title),
      );
    },
  );
}

describe("source integrity", () => {
  for (const [name, change] of [
    [
      "changed",
      ([a]) => {
        a.textContent += "新";
      },
    ],
    ["dropped", ([a]) => a.remove()],
    ["duplicated", ([a]) => a.after(a.cloneNode(true))],
    ["moved", ([a, b]) => b.after(a)],
  ] as [string, (nodes: Element[]) => void][]) {
    it("detects a paragraph that was " + name, async () => {
      const book = await sample();
      const first = book.project.chapters[0];
      const epub = await readEpub(await exportEpub(book));
      const bytes = await changeXml(epub, chapterPath(epub, first), (doc) =>
        change(first.blocks.map((b) => doc.getElementById("b-" + b.id)!)),
      );
      expect((await verifyEpub(bytes, book)).length).toBeGreaterThan(0);
    });
  }

  it.each(["nav", "cover"])(
    "counts copies inside %s, even if the original is still in order",
    async (id) => {
      const book = await illustrated();
      const epub = await readEpub(await exportEpub(book));
      const first = book.project.chapters[0];
      const block = epub.docs
        .get(chapterPath(epub, first))!
        .getElementById("b-" + first.blocks[0].id)!;
      const bytes = await changeXml(epub, pathOf(epub, id), (doc) =>
        doc.querySelector("body")!.append(doc.importNode(block, true)),
      );
      expect((await verifyEpub(bytes, book)).length).toBeGreaterThan(0);
    },
  );

  it("accepts whitespace changes, decorated symbols, hidden front titles and text added by the design", async () => {
    const first = chapter("正文", "潮汐");
    const next = chapter(
      "第一章 海边",
      "海边",
      "　潮 起\n潮落　",
      "* * *",
      " 　 ",
    );
    const book = await sample([first, next]);
    book.project.design = {
      "title.html": "<section>{{book}}</section>",
      "layout.json": JSON.stringify({
        pages: [{ file: "title.html", at: "start", name: "扉页" }],
        sections: [{ name: "intro", when: { position: "first" }, toc: false }],
        rules: [
          { id: "repeated", when: { at: "first" }, do: { omit: true } },
          {
            id: "stars",
            when: { at: "last" },
            do: { replace: "<span>✧</span>" },
          },
          {
            id: "speech",
            when: {},
            do: {
              mark: [{ pattern: "潮", class: "word" }],
              after: "<p>完</p>",
            },
          },
        ],
      }),
    };
    const epub = await readEpub(await exportEpub(book));
    expect(epub.blockIds).toEqual(next.blocks.slice(1, 3).map((b) => b.id));
    const changed = await changeXml(epub, chapterPath(epub, next), (doc) => {
      doc.getElementById("b-" + next.blocks[1].id)!.textContent = "潮起　 潮落";
    });
    expect(await verifyEpub(changed, book)).toEqual([]);
  });

  it("detects dropped text even when a rule asks to hide it", async () => {
    const book = await sample();
    book.project.design = {
      "layout.json": JSON.stringify({
        rules: [{ id: "bad", when: {}, do: { omit: true, replace: "<hr/>" } }],
      }),
    };
    const first = book.project.chapters[0];
    const epub = await readEpub(await exportEpub(book));
    const bytes = await changeXml(epub, chapterPath(epub, first), (doc) =>
      doc.getElementById("b-" + first.blocks[0].id)!.remove(),
    );
    expect((await verifyEpub(bytes, book)).length).toBeGreaterThan(0);
  });

  it("does not forgive a missing author when the title page only shows the book name", async () => {
    const first = chapter("正文", "潮汐", "叶遥", "海面。");
    const book = await sample([first]);
    book.project.author = "叶遥";
    book.project.design = {
      "title.html":
        "<section>{{book}}{{#volume}}{{author}}{{/volume}}</section>",
      "layout.json": JSON.stringify({
        pages: [{ file: "title.html", at: "start", name: "扉页" }],
        rules: [{ id: "omit", when: {}, do: { omit: true } }],
      }),
    };
    const epub = await readEpub(await exportEpub(book));
    const bytes = await changeXml(epub, chapterPath(epub, first), (doc) =>
      doc.getElementById("b-" + first.blocks[1].id)!.remove(),
    );
    expect((await verifyEpub(bytes, book)).length).toBeGreaterThan(0);
  });

  it("keeps supplementary characters across JSZip's 16 KiB boundaries", async () => {
    const book = await sample([chapter("海", "𠮷".repeat(32768))]);
    const bytes = await exportEpub(book);
    expect(await verifyEpub(bytes, book)).toEqual([]);
  });

  it("refuses a single unsplittable paragraph instead of dropping part of its text", async () => {
    const book = await sample([chapter("海", "浪".repeat(MAX_FLOW_BYTES))]);
    await refused(exportEpub(book));
  });

  it("blocks blank or damaged source fields and missing or damaged image bytes", async () => {
    for (const change of [
      (b) => {
        b.project.title = "";
      },
      (b) => {
        b.project.author += "\x01";
      },
      (b) => {
        b.project.chapters[0].volume += "\x05";
      },
      (b) => {
        b.project.chapters[0].title = "　";
      },
      (b) => {
        b.project.chapters[0].blocks[0].text += "\uD800";
      },
      (b) => {
        b.project.chapters[0].blocks[0].text = "\uFFFD";
      },
      (b) => {
        b.project.chapters = [chapter("序", "  ")];
      },
      (b) => {
        b.project.figures[0].caption += "\x0b";
      },
      (b) => {
        b.project.coverId = newId();
      },
      (b) => {
        b.pictures = {};
      },
      (b) => {
        b.pictures[b.project.coverId!][0] ^= 1;
      },
      (b) => {
        b.project.assets[0].mime = "image/jpeg";
      },
    ] as ((book: Book) => void)[]) {
      const book = await illustrated();
      change(book);
      await refused(exportEpub(book));
    }
  });
});

describe("broken archives", () => {
  it("reports unreadable or incomplete files", async () => {
    const book = await decorated();
    expect(
      (await verifyEpub(new Uint8Array([0]), book)).length,
    ).toBeGreaterThan(0);
    const bytes = await exportEpub(book);
    const epub = await readEpub(bytes);
    for (const path of [
      "mimetype",
      "META-INF/container.xml",
      epub.opfPath,
      epub.cover!.path,
      "OEBPS/art/star.svg",
      pathOf(epub, "ncx"),
      pathOf(epub, "nav"),
      pathOf(epub, "css"),
    ]) {
      const zip = await JSZip.loadAsync(bytes);
      zip.remove(path);
      expect(
        (await verifyEpub(await archive(zip), book)).length,
        path,
      ).toBeGreaterThan(0);
    }
  });

  it("checks title and destination in both contents, even when two chapters have the same title", async () => {
    const book = await sample([
      chapter("夜", "潮落。"),
      chapter("夜", "潮起。"),
    ]);
    for (const id of ["nav", "ncx"]) {
      const epub = await readEpub(await exportEpub(book));
      const bytes = await changeXml(epub, pathOf(epub, id), (doc) => {
        const labels = Array.from(doc.querySelectorAll("a, text")).filter(
          (node) => node.textContent === "夜",
        );
        labels.at(-1)!.textContent = "昼";
      });
      expect((await verifyEpub(bytes, book)).length).toBeGreaterThan(0);
    }
    const epub = await readEpub(await exportEpub(book));
    const missingLabel = await changeXml(epub, pathOf(epub, "ncx"), (doc) =>
      Array.from(doc.querySelectorAll("navLabel")).at(-1)!.remove(),
    );
    expect((await verifyEpub(missingLabel, book)).length).toBeGreaterThan(0);
  });

  it("detects bad reading order, broken fragments, cover links, remote links, CSS references and invalid XHTML", async () => {
    const book = await decorated();
    const first = book.project.chapters[0];
    const bytes = await exportEpub(book);
    const edits: ((e: Epub) => Promise<Uint8Array>)[] = [
      (e) =>
        changeXml(e, e.opfPath, (doc) =>
          doc.querySelector("itemref")!.setAttribute("idref", "absent"),
        ),
      (e) =>
        changeXml(e, e.opfPath, (doc) =>
          doc
            .querySelector('reference[type="text"]')!
            .setAttribute("href", "missing.xhtml"),
        ),
      (e) =>
        changeXml(e, pathOf(e, "nav"), (doc) => {
          const a = doc.querySelector("a")!;
          a.setAttribute("href", a.getAttribute("href") + "#lost");
        }),
      (e) =>
        changeXml(e, pathOf(e, "ncx"), (doc) =>
          doc.querySelector("content")!.setAttribute("src", "missing.xhtml"),
        ),
      (e) =>
        changeXml(e, pathOf(e, "cover"), (doc) =>
          doc.querySelector("image")!.remove(),
        ),
      (e) =>
        changeXml(e, pathOf(e, "cover"), (doc) => {
          const image = doc.querySelector("image")!;
          image.setAttribute("href", image.getAttribute("xlink:href")!);
          image.setAttributeNS(
            "http://www.w3.org/1999/xlink",
            "xlink:href",
            "missing.png",
          );
        }),
      (e) =>
        changeXml(e, chapterPath(e, first), (doc) =>
          doc
            .querySelector("img")!
            .setAttribute("src", "https://example.org/remote.svg"),
        ),
      (e) =>
        archive(
          e.zip.file(pathOf(e, "css"), "body{background:url(art/lost.svg)}"),
        ),
      (e) => archive(e.zip.file(chapterPath(e, first), "<html><body>")),
      (e) => archive(e.zip.file(e.cover!.path, new Uint8Array([42]))),
    ];
    for (const edit of edits)
      expect(
        (await verifyEpub(await edit(await readEpub(bytes)), book)).length,
      ).toBeGreaterThan(0);
  });
});

describe("responsive export", () => {
  it("yields during preparation and validation and reports monotonic streamed progress on a long novel", async () => {
    const book = await sample(
      Array.from({ length: 2050 }, (_, i) =>
        chapter("章" + i, "海边".repeat(1200)),
      ),
    );
    const turn = vi.fn(
      () => new Promise<void>((resolve) => setTimeout(resolve, 0)),
    );
    vi.stubGlobal("scheduler", { yield: turn });
    try {
      const progress: number[] = [];
      const totals = new Set<number>();
      const bytes = await exportEpub(book, {
        onProgress(done, total) {
          progress.push(done);
          totals.add(total);
        },
      });
      expect(totals.size).toBe(1);
      expect(progress[0]).toBe(0);
      const total = progress.at(-1)!;
      expect(totals.has(total)).toBe(true);
      expect(progress.every((n, i) => !i || n > progress[i - 1])).toBe(true);
      expect(
        progress.filter((n) => n > total / 3 && n < (total * 2) / 3).length,
      ).toBeGreaterThan(10);
      expect(turn.mock.calls.length).toBeGreaterThan(2);
      turn.mockClear();
      expect(await verifyEpub(bytes, book)).toEqual([]);
      expect(turn.mock.calls.length).toBeGreaterThan(2);
    } finally {
      vi.unstubAllGlobals();
    }
  }, 30000);

  it("can be cancelled before starting, during typesetting, compression and verification", async () => {
    const book = await sample(
      Array.from({ length: 32 }, (_, i) => chapter("章" + i, "正文")),
    );
    for (const fraction of [-1, 0.2, 0.5, 0.8]) {
      const controller = new AbortController();
      if (fraction < 0) controller.abort();
      const job = exportEpub(book, {
        signal: controller.signal,
        onProgress(done, total) {
          if (done >= total * fraction) controller.abort();
        },
      });
      await expect(job).rejects.toMatchObject({ name: "AbortError" });
    }
  });
});
