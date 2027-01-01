import { expect, it, vi } from "vitest";
import { DesignDraft } from "../../src/typeset/agent/files";
import { designOf, readDesign } from "../../src/typeset/design";
import { fillTemplate, readTemplate } from "../../src/typeset/markup";
import type { DesignFiles } from "../../src/book/model";

function render(source: string, values: Parameters<typeof fillTemplate>[1]) {
  const { template, issues } = readTemplate(source);
  expect(issues).toEqual([]);
  const result = fillTemplate(template!, values);
  const doc = new DOMParser().parseFromString(result, "application/xhtml+xml");
  expect(doc.querySelector("parsererror")).toBeNull();
  return doc.documentElement;
}

it.each([
  ["甲", "乙", "甲乙"],
  ["甲", "", "甲无名"],
  ["", "乙", "乙"],
  ["", "", "空"],
])(
  "evaluates nested adjacent conditions with label %s and name %s",
  (label, name, result) => {
    const page = render(
      "<section>{{#label}}<b>{{label}}</b>{{^name}}无名{{/name}}{{/label}}" +
        "{{#name}}{{name}}{{/name}}{{^name}}{{^label}}空{{/label}}{{/name}}{{content}}</section>",
      { label, name, content: "文" },
    );
    expect(page.textContent).toBe(result + "文");
  },
);

it("keeps untrusted titles as text, including values that look like more slots", () => {
  const title = '" lang="x"><img src="https://example.org"/> & {{content}}';
  const page = render('<div lang="zh">{{title}}{{content}}</div>', {
    title,
    content: "原文",
  });
  expect(page.textContent).toBe(title + "原文");
  expect(page.childElementCount).toBe(0);
});

it("does not strip literal namespace examples or swallow the body during serialization", () => {
  const page = render(
    '<section><p>写作 xmlns="</p>{{content}}<p lang="zh">尾</p></section>',
    {
      content: "原文",
    },
  );
  expect(page.textContent).toBe('写作 xmlns="原文尾');
});

it("refuses excessively deep conditions before rendering them can overflow", () => {
  const deep = "{{#author}}".repeat(6000) + "署名" + "{{/author}}".repeat(6000);
  const files = {
    "chapter.html": "<section>" + deep + "{{content}}</section>",
  };
  expect(
    readDesign(files).issues.some(
      (i) => i.file === "chapter.html" && i.level === "error",
    ),
  ).toBe(true);
});

it.each([
  "{{#name}}",
  "{{/name}}",
  "{{^name}}{{/label}}",
  "{{#label}}{{^name}}{{/label}}{{/name}}",
  "{{#name}}<p>{{/name}}</p>",
  "{{unknown}}",
  "{{book",
  '<p lang="{{name}}"/>',
  '<img src="art/a.svg" alt="&#123;&#123;book}}"/>',
  "<!-- {{content}} -->",
  "<!-- {{/label}} -->",
  "<![CDATA[{{content}}]]>",
  "<![CDATA[><img src='https://example.org'/>]]>",
  '<!--><img src="https://example.org"/>-->',
  '<!---><img src="https://example.org"/>-->',
  '<?xml-stylesheet href="https://example.org"?>',
  '<img src="https://example.org"/>',
  '<img src="art/../x.svg"/>',
  '<img src="//example.org"/>',
  '<p style="display:none"/>',
  '<a href="https://example.org"/>',
  '<img src="art/a.svg" onerror="alert(1)"/>',
])("refuses unsafe or unbalanced template fragment %s", (fragment) => {
  const result = readTemplate("<section>" + fragment + "{{content}}</section>");
  expect(result.template).toBeNull();
  expect(result.issues.length).toBeGreaterThan(0);
});

it.each([
  "<section>{{title}}</section>",
  "<section>{{content}}{{content}}</section>",
  "<section>{{#author}}{{content}}{{/author}}</section>",
  "<section>{{^name}}<div>{{content}}</div>{{/name}}</section>",
  "<section><p>{{content}}</p></section>",
  "<section><img src='art/a.svg'>{{content}}</img></section>",
  "<section><img src='art/a.svg'><div>{{content}}</div></img></section>",
  "<section><table>{{content}}</table></section>",
  "<section aria-hidden='true'><div>{{content}}</div></section>",
])("requires exactly one visible body in a flowing template %s", (source) => {
  for (const file of ["chapter.html", "volume.html", "intro.html"]) {
    const { issues } = readDesign({
      [file]: source,
      "art/a.svg":
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>',
      "layout.json": JSON.stringify({
        sections: [{ name: "intro", when: {}, template: "intro.html" }],
      }),
    });
    expect(
      issues.some((issue) => issue.file === file && issue.level === "error"),
    ).toBe(true);
  }
});

const invalid: [string, DesignFiles][] = [
  ["theme.json", { "theme.json": '{"ink":"blue"}' }],
  ["style.css", { "style.css": "div { color: var(--missing) }" }],
  ["style.css", { "style.css": "div { color: var(--constructor) }" }],
  ["unused.html", { "unused.html": "<script/>" }],
  ["art/leaf.svg", { "art/leaf.svg": "<svg/>" }],
  ["layout.json", { "layout.json": "{]" }],
  ["layout.json", { "layout.json": '{"titles":{"chapter":"["}}' }],
  [
    "layout.json",
    {
      "layout.json":
        '{"sections":[{"name":"extra","when":{},"template":"extra.html"}]}',
    },
  ],
  [
    "layout.json",
    {
      "layout.json":
        '{"rules":[{"id":"x","when":{"until":"末"},"do":{"omit":true}}]}',
    },
  ],
  [
    "layout.json",
    {
      "layout.json":
        '{"rules":[{"id":"x","when":{},"do":{"before":"<script/>"}}]}',
    },
  ],
  [
    "layout.json",
    {
      "layout.json": JSON.stringify({
        rules: [
          {
            id: "x",
            when: {},
            do: { after: '<!--><img src="//example.org"/>-->' },
          },
        ],
      }),
    },
  ],
  [
    "layout.json",
    {
      "title.html": "<div>{{book}}</div>",
      "layout.json": JSON.stringify({
        pages: ["start", "end"].map((at) => ({
          at,
          name: "扉页",
          file: "title.html",
        })),
      }),
    },
  ],
  ["title.html", { "title.html": "字".repeat(200001) }],
  ["other.js", { "other.js": "" }],
];

it.each(invalid)("reports %s and refuses the entire update", (file, files) => {
  const changed = vi.fn();
  const draft = new DesignDraft({}, changed);
  const { issues } = readDesign(files);
  expect(
    issues.some(
      (issue) =>
        issue.level === "error" && issue.file === file && issue.message.trim(),
    ),
  ).toBe(true);
  expect(() =>
    draft.write(
      Object.entries(files).map(([path, content]) => ({ path, content })),
    ),
  ).toThrow(file);
  expect(draft.files).toEqual({});
  expect(changed).not.toHaveBeenCalled();
});

it("refuses broken stored designs instead of rendering partial results", () => {
  expect(() => designOf({ "chapter.html": "<section/>" })).toThrow(
    "chapter.html",
  );
});

it("keeps references intact across edits and removals", () => {
  const changed = vi.fn();
  const draft = new DesignDraft({}, changed);
  draft.write([
    {
      path: "chapter.html",
      content: "<div>{{title}}<img src='art/a.svg'/>{{content}}</div>",
    },
    {
      path: "art/a.svg",
      content: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>',
    },
  ]);
  const original = draft.files;
  expect(() => draft.remove("art/a.svg")).toThrow("chapter.html");
  expect(() => draft.edit("chapter.html", "{{content}}", "", false)).toThrow(
    "chapter.html",
  );
  expect(draft.files).toBe(original);
  expect(changed).toHaveBeenCalledTimes(1);
  draft.edit("chapter.html", "div", "section", true);
  expect(draft.files["chapter.html"]).toBe(
    original["chapter.html"].replaceAll("div", "section"),
  );
});

it.each(["constructor", "toString", "__proto__"])(
  "treats %s as a missing file",
  (path) => {
    const changed = vi.fn();
    const draft = new DesignDraft({}, changed);
    expect(() => draft.edit(path, "x", "y", true)).toThrow(path);
    expect(() => draft.remove(path)).toThrow(path);
    expect(changed).not.toHaveBeenCalled();
  },
);
