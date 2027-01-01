import { expect, it, vi } from "vitest";
import { readArt } from "../../src/typeset/art";
import { checkCss } from "../../src/typeset/css";
import { designCss } from "../../src/typeset/compile";
import { readDesign } from "../../src/typeset/design";

const svg = (body: string) =>
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 10">' +
  body +
  "</svg>";

it.each([
  '@import "https://example.org";',
  '@im/**/port "//example.org";',
  '@\\69 mport "//example.org";',
  "@font-face {font-family:x;src:local(x)}",
  "p{background:url(https://example.org/a)}",
  'p{background:url("https://example.org/a(b).svg")}',
  'p{background:url(/**/"//example.org/a")}',
  "p{background:u/**/rl(//example.org/a)}",
  "p{background:\\75 rl(//example.org/a)}",
  "p{background:u\\72l(//example.org/a)}",
  'p{background:image-set("//example.org" 1x)}',
  'p{background:-webkit-image-set("//example.org" 1x)}',
  'p{background:src("//example.org")}',
  "p{background:url(art/../private.svg)}",
  'p{background:url("art/a.svg/**/")}',
  'p::after{content:"/*";background:url(//example.org);font-family:"*/"}',
  "p {color red}",
  "p {color:red",
  "p {visibility:hidden}",
  "p {dis\\70 lay:none}",
  'p {content:"另一个故事"}',
  'p, p::after {content:"另一个故事"}',
  "p {opacity:0}",
  "p {opacity:0%}",
  "p {content-visibility:hidden}",
  "p {font:0em serif}",
  "p {transform:scale(0)}",
  "p {color:rgba(0,0,0,0)}",
  'p {font-family:"/*"; display:none; font-family:"*/"}',
  "p {font-size:.0em}",
  "p {position:fixed}",
])("refuses invalid, remote or text-hiding CSS %s", (css) => {
  expect(checkCss(css).errors.length).toBeGreaterThan(0);
});

it("resolves all approved local drawings with the same paths the stylesheet checked", () => {
  const { design, issues } = readDesign({
    "art/a.svg": svg("<path/>"),
    "art/b.svg": svg("<path/>"),
    "style.css":
      'p {background:URL( art/a.svg )} p::after {content:url("art/b.svg");}',
  });
  expect(issues).toEqual([]);
  const resolve = vi.fn((name: string) => "local/" + name);
  designCss(design, resolve);
  expect(resolve.mock.calls.flat()).toEqual(["art/a.svg", "art/b.svg"]);
});

it("allows opaque colors with a zero blue channel and fractional sizes", () => {
  expect(
    checkCss("p {color:rgb(128, 80, 0); font-size:0.85em; opacity:0.9}").errors,
  ).toEqual([]);
});

it.each([
  { bodyFont: "url(//example.org)" },
  { titleFont: "constructor", extra: { ink: "transparent" } },
  { extra: { x: "url(//example.org)" } },
  { extra: { x: "red; display: none" } },
  { extra: { x: "var(--unknown)" } },
  { extra: { x: "var(--x)" } },
  { extra: { x: 'red" stroke="blue' } },
])(
  "validates values where they enter the finished stylesheet and SVG %j",
  (theme) => {
    const { issues } = readDesign({
      "theme.json": JSON.stringify(theme),
      "style.css": "p{background:var(--x, white)}",
      "art/a.svg": svg('<path stroke-width="2" fill="var(--x, white)"/>'),
    });
    expect(issues.some((issue) => issue.level === "error")).toBe(true);
  },
);

it("validates substituted CSS even when a function name comes from multiple sources", () => {
  const { design, issues } = readDesign({
    "theme.json": '{"extra":{"prefix":"ur"}}',
    "style.css": "p{background:var(--prefix)l(//example.org)}",
  });
  expect(issues.some((issue) => issue.level === "error")).toBe(true);
  expect(design.css).not.toContain("//example.org");
});

it.each([
  '<path style="fill:url(//example.org)"/>',
  '<path style="fill:\\75 rl(https://example.org)"/>',
  '<path style="background:image-set(&quot;//example.org&quot; 1x)"/>',
  '<path style="fill:u/**/rl(https://example.org)"/>',
  '<path fill="u&#x72;l(//example.org)"/>',
  '<path fill="u\\72l(//example.org)"/>',
  '<use href=" //example.org"/>',
  '<use href="&#x9;https://example.org"/>',
  '<use href="h&#10;ttps://example.org"/>',
  '<use xmlns:xlink="http://www.w3.org/1999/xlink" xlink:href="&#32;//example.org"/>',
  '<use xml:base="https://example.org/" href="#leaf"/>',
  '<path xmlns="http://www.w3.org/1999/xhtml"/>',
  "<script/>",
  '<image href="//example.org"/>',
  '<g onload="alert(1)"/>',
  '<?xml-stylesheet href="https://example.org/style.css"?>',
])("rejects outside content in drawings %s", (source) => {
  const result = readArt(svg(source));
  expect(result.issues.length).toBeGreaterThan(0);
  expect(result.svg).toBe("");
});

it.each([
  "<!DOCTYPE svg>",
  '<!DOCTYPE svg [<!ENTITY x "abc">]>',
  '<!DOCTYPE svg SYSTEM "https://example.org/evil.dtd">',
  '<?xml-stylesheet href="//example.org"?>',
])("rejects declarations before SVG parsing %s", (declaration) => {
  expect(readArt(declaration + svg("<path/>")).issues.length).toBeGreaterThan(
    0,
  );
});

it("supports quoted and unquoted references inside a drawing", () => {
  expect(
    readArt(
      svg(
        '<defs><linearGradient id="fade"/></defs><path id="leaf" fill="url( &quot;#fade&quot; )" stroke="url(#fade)"/><use href="#leaf"/>',
      ),
    ).issues,
  ).toEqual([]);
});

it("requires a usable viewBox and known theme values", () => {
  for (const drawing of [
    svg("").replace("30 10", "0 0"),
    svg('<path fill="var(--missing)"/>'),
  ]) {
    const { issues } = readDesign({ "art/a.svg": drawing });
    expect(
      issues.some(
        (issue) => issue.level === "error" && issue.file === "art/a.svg",
      ),
    ).toBe(true);
  }
});
