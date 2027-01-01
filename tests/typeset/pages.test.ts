import { existsSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { importBook } from "../../src/book/import";
import { assemble } from "../../src/book/import/base";
import { newId, type Chapter } from "../../src/book/model";
import { contents, typeset, type Page } from "../../src/typeset/compile";
import { designOf, readDesign } from "../../src/typeset/design";
import { looks } from "../../src/typeset/looks";
import { surveyDesign } from "../../src/typeset/survey";

function chapter(title: string, volume = "", text = "原文"): Chapter {
  return {
    id: newId(),
    title,
    volume,
    blocks: [{ id: newId(), kind: "paragraph", text }],
  };
}
const {
  book: { project },
} = await assemble(
  "行舟.txt",
  new Uint8Array([1]),
  "txt",
  "UTF-8",
  { chapters: [chapter("引子")] },
  [],
);
const volume = designOf({
  "volume.html": "<section>{{volume}}{{content}}</section>",
});
const plain = designOf({});
function text(page: Page) {
  const doc = new DOMParser().parseFromString(
    page.html({ picture: () => "", art: (path) => path }),
    "application/xhtml+xml",
  );
  expect(doc.querySelector("parsererror")).toBeNull();
  return doc.documentElement.textContent!.replace(/\s/g, "");
}

it.each([true, false])(
  "builds a nested tree with and without volume pages (%s)",
  (hasVolume) => {
    const chapters = [
      chapter("第一章 风", "上部 · 卷一"),
      chapter("第二章 雨", "上部 · 卷一"),
      chapter("第三章 夜", "上部 · 卷二"),
      chapter("终", "下部"),
    ];
    const { pages } = typeset(
      { ...project, chapters },
      hasVolume ? volume : plain,
    );
    expect(
      pages.filter((p) => p.kind === "volume").map((p) => p.title),
    ).toEqual(hasVolume ? ["上部", "卷一", "卷二", "下部"] : []);
    const target = (title: string) =>
      pages.find((page) => page.title === title)!.id;
    const leaf = (title: string) => ({
      title,
      page: target(title),
      children: [],
    });
    const [a, b, c, d] = chapters.map((item) => leaf(item.title));
    expect(contents(pages)).toEqual([
      {
        title: "上部",
        page: hasVolume ? target("上部") : a.page,
        children: [
          {
            title: "卷一",
            page: hasVolume ? target("卷一") : a.page,
            children: [a, b],
          },
          {
            title: "卷二",
            page: hasVolume ? target("卷二") : c.page,
            children: [c],
          },
        ],
      },
      {
        title: "下部",
        page: hasVolume ? target("下部") : d.page,
        children: [d],
      },
    ]);
  },
);

it.each([true, false])(
  "preserves EPUB volume entries and TXT prefaces (%s)",
  (hasVolume) => {
    const chapters = [
      chapter("上部", "", "上部引言"),
      chapter("卷一", "上部", "题记甲"),
      chapter("第一章 风", "上部 · 卷一", "风声"),
      chapter("卷首", "上部 · 卷二", "题记乙"),
      chapter("第二章 夜", "上部 · 卷二", "夜色"),
    ];
    const { pages } = typeset(
      { ...project, chapters },
      hasVolume ? volume : plain,
    );
    expect(pages.map((page) => page.chapterId)).toEqual(
      chapters.map((c) => c.id),
    );
    expect(pages.map(text)).toEqual([
      "上部上部引言",
      "卷一题记甲",
      "第一章风风声",
      "卷二题记乙",
      "第二章夜夜色",
    ]);
    const [root] = contents(pages);
    expect(root.page).toBe(pages[0].id);
    expect(
      root.children.map(({ title, page, children }) => [
        title,
        page,
        children[0].page,
      ]),
    ).toEqual([
      ["卷一", pages[1].id, pages[2].id],
      ["卷二", pages[3].id, pages[4].id],
    ]);
  },
);

it("never loses a second preface inside a volume that is already open", () => {
  const chapters = [
    chapter("第一章", "第一卷", "前文"),
    chapter("卷首", "第一卷", "另一篇引言"),
    chapter("第二章", "第一卷", "后文"),
  ];
  const { pages } = typeset({ ...project, chapters }, volume);
  expect(pages.filter((p) => p.chapterId).map((p) => p.chapterId)).toEqual(
    chapters.map((c) => c.id),
  );
  expect(pages.map(text).join("").split("另一篇引言")).toHaveLength(2);
});

it("keeps front matter contiguous when the first section belongs to a volume", () => {
  const chapters = [chapter("前言", "上部"), chapter("第一章", "上部")];
  const { pages } = typeset({ ...project, chapters }, designOf(looks[0].files));
  const readingOrder = [
    ...pages.filter((p) => p.front),
    ...pages.filter((p) => !p.front),
  ];
  expect(readingOrder.map((p) => p.id)).toEqual(pages.map((p) => p.id));
});

it("keeps chapter and volume identities when a chapter is inserted first in the same volume", () => {
  const chapters = [
    chapter("初见", "上部 · 卷一"),
    chapter("再会", "上部 · 卷二"),
  ];
  const original = typeset({ ...project, chapters }, volume).pages;
  const inserted = chapter("更早", "上部 · 卷一");
  const next = typeset(
    { ...project, chapters: [inserted, ...chapters] },
    volume,
  ).pages;
  const retained = next.filter((p) => p.chapterId !== inserted.id);
  expect(retained.map((p) => p.id)).toEqual(original.map((p) => p.id));
  expect(contents(retained)).toEqual(contents(original));
});

it("keeps repeated volume paths in reading order with distinct page targets", () => {
  const chapters = [
    chapter("始", "一"),
    chapter("中", "二"),
    chapter("末", "一"),
  ];
  const { pages } = typeset({ ...project, chapters }, volume);
  expect(new Set(pages.map((p) => p.id)).size).toBe(pages.length);
  expect(
    contents(pages).map((node) => [node.page, node.children[0].title]),
  ).toEqual([
    [pages[0].id, "始"],
    [pages[2].id, "中"],
    [pages[4].id, "末"],
  ]);
});

it.each(looks)(
  "uses $id without warnings and shows number-only, name-only and combined titles",
  ({ files }) => {
    const { design, issues } = readDesign(files);
    expect(issues).toEqual([]);
    const chapters = [
      chapter("第三章", "第一卷"),
      chapter("楔子", "冬日"),
      chapter("第五章 相逢", "第二卷 长夜"),
    ];
    const { pages } = typeset({ ...project, chapters }, design);
    const headings = pages.filter((page) => page.kind === "chapter").map(text);
    expect(headings[0]).toContain("第三章");
    expect(headings[1]).toContain("楔子");
    expect(headings[2]).toContain("相逢");
    expect(headings[2]).toMatch(/第五章|5/);
    const volumes = pages.filter((page) => page.kind === "volume").map(text);
    expect(volumes.slice(0, 2)).toEqual(["第一卷", "冬日"]);
    expect(volumes[2]).toContain("第二卷");
    expect(volumes[2]).toContain("长夜");
  },
);

it("sets 3000 chapters in under 50ms without rendering their bodies", () => {
  const chapters = Array.from({ length: 3000 }, (_, i) =>
    chapter(
      "第" + (i + 1) + "章 风雨",
      "卷" + Math.floor(i / 60),
      "风雨".repeat(1500),
    ),
  );
  const design = designOf(looks[0].files);
  const start = performance.now();
  const { pages } = typeset({ ...project, chapters }, design);
  const elapsed = performance.now() - start;
  expect(pages.filter((page) => page.kind === "chapter")).toHaveLength(3000);
  expect(elapsed).toBeLessThan(50);
});

const path = "test_books/斗破苍穹.txt";
it.skipIf(!existsSync(path))(
  "yields during a survey of 斗破苍穹",
  async () => {
    const { book } = await importBook(
      "斗破苍穹.txt",
      new Uint8Array(readFileSync(path)),
    );
    const design = designOf(looks[0].files);
    let ticked = false;
    const timer = setTimeout(() => {
      ticked = true;
    }, 0);
    try {
      const survey = await surveyDesign(book.project, design);
      expect(ticked).toBe(true);
      expect(survey.titles.split).toBeGreaterThan(1500);
      expect(survey.pages.chapter).toBeGreaterThan(1500);
    } finally {
      clearTimeout(timer);
    }
  },
  30000,
);
