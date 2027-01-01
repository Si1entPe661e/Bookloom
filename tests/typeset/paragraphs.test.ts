import { expect, it } from "vitest";
import { assemble } from "../../src/book/import/base";
import { addPicture } from "../../src/book/pictures";
import { newId, type Chapter } from "../../src/book/model";
import { png } from "../fixtures/image";
import {
  blockElementId,
  entriesOf,
  matchRule,
  mayOmit,
  paragraphRef,
  typeset,
  type Page,
} from "../../src/typeset/compile";
import { designOf } from "../../src/typeset/design";
import { surveyDesign } from "../../src/typeset/survey";

async function bookWith(title: string, lines: string[]) {
  const chapter: Chapter = {
    id: newId(),
    title,
    volume: "",
    blocks: lines.map((text) => ({ id: newId(), text, kind: "paragraph" })),
  };
  const { book } = await assemble(
    "南楼.txt",
    new Uint8Array([1]),
    "txt",
    "UTF-8",
    { author: "云山", chapters: [chapter] },
    [],
  );
  return book;
}

function rendered(page: Page) {
  const html = page.html({ picture: () => '图" & <>', art: (path) => path });
  const doc = new DOMParser().parseFromString(
    '<body xmlns="http://www.w3.org/1999/xhtml">' + html + "</body>",
    "application/xhtml+xml",
  );
  expect(doc.querySelector("parsererror")).toBeNull();
  return doc;
}

const compact = (text: string) => text.replace(/\s/g, "");
function checkText(doc: Document, chapter: Chapter, expected: string[]) {
  const positions = chapter.blocks.map((block) => blockElementId(block.id));
  const paragraphs = [...doc.querySelectorAll("[id]")].filter((node) =>
    positions.includes(node.id),
  );
  expect(
    paragraphs.map((node) => [node.id, compact(node.textContent ?? "")]),
  ).toEqual(
    positions.flatMap((id, i) =>
      expected[i].trim() ? [[id, compact(expected[i])]] : [],
    ),
  );
}

it("preserves text and source positions across overlapping marks, ranges, figures and decorations", async () => {
  const lines = [
    "  父亲大人膝下  ",
    "“甲乙丙丁”\n𠮷野😀",
    "",
    " \t　",
    '<p>原文 &lt; & "{{content}}"</p> ]]>',
    "甲\r乙\r\n丙\t丁",
    "敬上",
    "＊＊＊",
    "三★四",
  ];
  const {
    book: { project },
    asset,
  } = await addPicture(await bookWith("第二章 信", lines), {
    bytes: png,
    name: "图",
  });
  const [chapter] = project.chapters;
  chapter.blocks[5].kind = "heading";
  chapter.blocks[7].kind = "scene-break";
  for (const edge of ["before", "after"] as const) {
    project.figures.push({
      id: newId(),
      chapterId: chapter.id,
      blockId: chapter.blocks[1].id,
      assetId: asset.id,
      slot: "text",
      size: "medium",
      edge,
      caption: edge + ' & "图"',
    });
  }
  const rules = [
    {
      id: "letter",
      when: { from: "父亲", until: "敬上" },
      do: { wrap: "letter", class: "writing" },
    },
    {
      id: "cross",
      when: { text: "乙" },
      do: {
        tag: "h3",
        wrap: "quote",
        before: "<p>※</p>",
        after: "<p>完</p>",
        mark: [
          { pattern: "(?<speech>甲(?<inner>乙)丙)", class: "whole" },
          { pattern: "乙丙丁", class: "overlap" },
          { pattern: "(?<person>𠮷野)(😀)?", class: "name" },
          { pattern: "(?=(?<start>甲乙))" },
          { pattern: "^|$", class: "empty" },
        ],
      },
    },
    {
      id: "all",
      when: {},
      do: {
        replace: "<span>✦</span>",
        omit: true,
        mark: [
          { pattern: ".", class: "unit" },
          { pattern: "[甲乙丙丁]+", class: "other" },
        ],
      },
    },
  ];
  const design = designOf({ "layout.json": JSON.stringify({ rules }) });
  const doc = rendered(typeset(project, design).pages[0]);
  const expected = [...lines];
  expected[7] = "✦";
  checkText(doc, chapter, expected);
  const sequence = compact(doc.documentElement.textContent!);
  expect(sequence).toContain('before&"图"※“甲乙丙丁”𠮷野😀完after&"图"');
  for (const text of ["“甲乙丙丁”", "𠮷野😀", "{{content}}", "三★四"])
    expect(sequence.split(text)).toHaveLength(2);
  const { rules: results } = await surveyDesign(project, design);
  expect(results[0].paragraphs).toBe(5);
  expect(results[1].marks).toBeGreaterThan(0);
  expect(results[2].kept).toBe(6);
});

it("keeps legal supplementary characters while filtering characters XML cannot represent", async () => {
  const lines = ["甲\u0000乙\u0007丙\u001f丁\ufffe", "戊\ud83d己\ude00庚😀𠮷"];
  const { project } = await bookWith("序", lines);
  const [page] = typeset(project, designOf({})).pages;
  checkText(rendered(page), project.chapters[0], ["甲乙丙丁", "戊己庚😀𠮷"]);
});

it("can render thousands of nested named matches on one line", async () => {
  const line = "甲".repeat(8000);
  const { project } = await bookWith("序", [line]);
  const rules = [
    { id: "run", when: {}, do: { mark: [{ pattern: "(?=(?<tail>甲+))" }] } },
  ];
  const design = designOf({ "layout.json": JSON.stringify({ rules }) });
  const [page] = typeset(project, design).pages;
  const html = page.html({ picture: () => "", art: (path) => path });
  expect(html.match(/甲/g)).toHaveLength(line.length);
});

it("matches inclusive bounded ranges and intersects all filters on nonempty entries", async () => {
  const { project } = await bookWith("信", [
    "起",
    "",
    "𠮷😀",
    "终",
    "起",
    "终",
    "起",
  ]);
  const entries = entriesOf(project.chapters[0]);
  const run = { from: /^起/u, until: /^终/u };
  expect(matchRule(run, entries)).toEqual([0, 1, 2, 3, 4]);
  expect(matchRule({ ...run, max: 2 }, entries)).toEqual([3, 4]);
  expect(matchRule({ from: /起/u }, entries)).toEqual([0, 3, 5]);
  expect(
    matchRule(
      {
        ...run,
        previous: /起/u,
        next: /终/u,
        shorter: 3,
        longer: 1,
        text: /😀/u,
        kind: "paragraph",
        paragraphs: [paragraphRef(entries[1].block.id)],
      },
      entries,
    ),
  ).toEqual([1]);
  expect(matchRule({ ...run, at: "last" }, entries)).toEqual([]);
  expect(matchRule({ ...run, at: "first" }, entries)).toEqual([0]);
});

it("keeps whole code points in clipped survey examples", async () => {
  const prefix = "人".repeat(47) + "𠮷";
  const { project } = await bookWith("序", [prefix + "野"]);
  const rules = [{ id: "example", when: {}, do: { tag: "h2" } }];
  const survey = await surveyDesign(
    project,
    designOf({ "layout.json": JSON.stringify({ rules }) }),
  );
  expect(survey.rules[0].examples[0].text.startsWith(prefix)).toBe(true);
});

const repeating = (title: string) =>
  designOf({
    "title.html": "<div>" + title + "</div>",
    "layout.json": JSON.stringify({
      pages: [{ file: "title.html", at: "start", name: "扉页" }],
      sections: [{ name: "intro", when: { title: "正文" } }],
      rules: [{ id: "repeat", when: {}, do: { omit: true } }],
    }),
  });

it("never omits a line just because it ends a heading or mentions the book or author", async () => {
  const lines = [
    "归来",
    "风雨归来",
    "南楼的灯灭了。",
    "云山一片青。",
    "南楼🌙",
  ];
  const { project } = await bookWith("第一章 风雨归来", lines);
  const [chapter] = project.chapters;
  const design = repeating("{{book}}{{author}}");
  const page = typeset(project, design).pages.at(-1)!;
  checkText(rendered(page), chapter, lines);
  expect((await surveyDesign(project, design)).rules[0].kept).toBe(
    lines.length,
  );
});

it.each([
  ["{{book}}", ["", "作者：云山", "起风了。"]],
  ["{{author}}", ["《南楼》", "", "起风了。"]],
  ["{{#label}}{{book}}{{/label}}", ["《南楼》", "作者：云山", "起风了。"]],
  ["题记", ["《南楼》", "作者：云山", "起风了。"]],
  ["{{book}}{{#author}}{{author}}{{/author}}", ["", "", "起风了。"]],
] as const)(
  "only omits metadata actually shown on the opening page %s",
  async (title, expected) => {
    const { project } = await bookWith("正文", [
      "《南楼》",
      "作者：云山",
      "起风了。",
    ]);
    const design = repeating(title);
    const pages = typeset(project, design).pages;
    checkText(rendered(pages.at(-1)!), project.chapters[0], [...expected]);
    expect((await surveyDesign(project, design)).rules[0].kept).toBe(
      expected.filter(Boolean).length,
    );
  },
);

it("allows exact repetitions only at the opening and skips a fully repeated front page", async () => {
  const { project } = await bookWith("正文", ["《南楼》", "作者：云山"]);
  const intro = project.chapters[0];
  const next = (await bookWith("第三章 北风", ["北风", "南楼", "北风"])).project
    .chapters[0];
  project.chapters.push(next);
  const design = repeating("{{book}}{{author}}");
  const pages = typeset(project, design).pages;
  expect(pages.map((page) => page.chapterId)).toEqual([undefined, next.id]);
  checkText(rendered(pages[1]), next, ["", "南楼", "北风"]);
  const allowed = (
    c: Chapter,
    i: number,
    p: number,
    text: string,
    title: boolean,
  ) => mayOmit(project, c, i, p, text, title);
  expect(allowed(intro, 0, 12, "南楼", true)).toBe(false);
  expect(allowed(intro, 0, 1, "云山", false)).toBe(false);
  expect(allowed(next, 1, 0, "第三章 北风", false)).toBe(true);
  expect(allowed(next, 1, 0, "南楼", true)).toBe(false);
});
