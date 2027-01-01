import { afterEach, expect, it } from "vitest";
import { migrateProject } from "../../src/book/migrate";
import type { DesignFiles } from "../../src/book/model";
import { dress } from "../../src/reading/look";
import {
  defaultReaderSettings,
  readerThemes,
} from "../../src/reading/settings";
import { typeset, type Page } from "../../src/typeset/compile";
import { readDesign } from "../../src/typeset/design";
import { exportEpub } from "../../src/typeset/epub/export";
import { designFromLegacy } from "../../src/typeset/legacy";
import { splitTitle } from "../../src/typeset/patterns";
import {
  createStylePack,
  defaultTypography,
  layoutPlan,
  novel,
  source,
  templates,
  withLayout,
} from "../fixtures/legacy";

function checked(files: DesignFiles | null) {
  expect(files).not.toBeNull();
  const { design, issues } = readDesign(files!);
  expect(issues.filter((issue) => issue.level === "error")).toEqual([]);
  return design;
}

afterEach(() => {
  document.head.replaceChildren();
  document.body.replaceChildren();
});

function render(page: Page, css: string) {
  const style = document.createElement("style");
  style.textContent = css;
  document.head.replaceChildren(style);
  document.body.innerHTML = page.html({ picture: () => "", art: () => "" });
  return document.body.textContent!.replace(/\s+/g, "");
}
function styleOf(text: string) {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode())
    if (node.textContent?.trim() === text)
      return getComputedStyle(node.parentElement!);
  throw new Error("No matching text in page");
}

it("leaves the untouched press template and inactive plans without a design", async () => {
  const p = novel();
  const old = withLayout(p, layoutPlan(p));
  expect(migrateProject(p, designFromLegacy).design).toBeNull();
  expect(
    migrateProject({ ...old, layout: { active: null } }, designFromLegacy)
      .design,
  ).toBeNull();
  old.creation.records[0].status = "failed";
  expect(migrateProject(old, designFromLegacy).design).toBeNull();
});

it.each(templates)(
  "carries the $id template into a book with custom typography",
  async (template) => {
    const p = novel();
    const typography = {
      fontSize: 21,
      lineHeight: 2.1,
      paragraphGap: 0,
      indent: false,
    };
    const project = migrateProject(
      { ...p, templateId: template.id, typography },
      designFromLegacy,
    );
    const { theme } = checked(project.design);
    expect(theme).toMatchObject({
      size: 21 / defaultTypography.fontSize,
      lineHeight: 2.1,
      paragraphGap: 0,
      indent: 0,
      paper: template.paper,
      ink: template.ink,
      accent: template.accent,
      bodyFont: template.id === "modern" ? "hei" : "song",
    });
  },
);

it("keeps pack colours, fonts and headings, with the book's latest size and spacing", async () => {
  const p = novel();
  const stylePack = createStylePack("竹青");
  Object.assign(stylePack.design, {
    fontFamily: "kai",
    paper: "#eef3ea",
    ink: "#26332b",
    accent: "#3d7157",
    headingAlign: "start",
    headingSize: 1.7,
    headingSpace: 2.5,
    ornament: "<&>",
  });
  const project = migrateProject(
    { ...p, stylePack, typography: { ...p.typography, fontSize: 24 } },
    designFromLegacy,
  );
  const design = checked(project.design);
  expect(design.theme).toMatchObject({
    bodyFont: "kai",
    titleFont: "kai",
    paper: "#eef3ea",
    ink: "#26332b",
    accent: "#3d7157",
    size: 24 / 18,
    lineHeight: 1.9,
    paragraphGap: 0.6,
    indent: 2,
  });
  const page = typeset(project, design).pages[1];
  expect(render(page, design.css)).toContain(stylePack.design.ornament);
  const heading = styleOf(page.title);
  expect(heading.textAlign).toBe("start");
  expect(heading.fontSize).toBe("1.7em");
  expect(heading.marginBottom).toBe("2.5em");
});

it("uses the pack's own typography when the project settings are missing", async () => {
  const pack = createStylePack("旧书");
  pack.design.fontFamily = "fangsong";
  pack.design.ornament = "";
  pack.typography.fontSize = 15;
  const files = designFromLegacy({
    layout: null,
    records: [],
    stylePack: pack,
    templateId: "modern",
    typography: undefined,
  });
  expect(checked(files).theme).toMatchObject({
    bodyFont: "fangsong",
    size: 15 / 18,
  });
});

it("migrates the selected completed plan through compilation and EPUB verification", async () => {
  const p = novel();
  const [front, first] = p.chapters;
  const [title, author, description] = front.blocks;
  first.blocks[0].kind = "heading";
  const scene = first.blocks.find((b) => b.kind === "scene-break")!;
  const plan = layoutPlan(p, {
    intro: {
      chapterId: front.id,
      heading: "引言",
      omitBlockIds: [title.id, author.id, description.id],
    },
    headings: { twoLine: true, pattern: "^(?<label>第.+?章)\\s*(?<name>.*)$" },
    volumes: { pages: true, pattern: "^(?<label>第.+?卷)\\s*(?<name>.*)$" },
    ending: { include: true, chapterId: p.chapters.at(-1)!.id, text: "<终&>" },
    stylesheet: `body {background:#fee;color:#123456}
      .bl-scene-break { letter-spacing: .7em }
      .bl-subheading { font-size: 1.3em }
      .bl-chapter-label { font-size: .85em }`,
  });
  const old = withLayout(withLayout(p, layoutPlan(p)), plan);
  const project = migrateProject(
    { ...old, templateId: "night" },
    designFromLegacy,
  );
  const design = checked(project.design);
  expect(design.theme).toMatchObject({ paper: "#ffeeee", ink: "#123456" });
  expect(splitTitle("第甲章 云", design.titles.chapter)).toMatchObject({
    label: "第甲章",
    name: "云",
  });
  expect(splitTitle("第乙卷 海", design.titles.volume)).toMatchObject({
    label: "第乙卷",
    name: "海",
  });
  const { pages } = typeset(project, design);
  expect(render(pages[0], design.css)).toBe(p.title + p.author + "著");
  expect(pages[1].title).toBe(plan.intro.heading);
  expect(render(pages[1], design.css)).toBe(
    plan.intro.heading + description.text.trim(),
  );
  expect(pages[2].kind).toBe("volume");
  expect(render(pages[2], design.css)).toBe(first.volume.replace(/\s/g, ""));
  const text = render(pages[3], design.css);
  expect(text).toContain(plan.ornament);
  expect(text).not.toContain(plan.ending.text);
  expect(styleOf("第一章").fontSize).toBe("0.85em");
  expect(styleOf(first.blocks[0].text.trim()).fontSize).toBe("1.3em");
  expect(styleOf(scene.text.trim()).letterSpacing).toBe("0.7em");
  expect(render(pages.at(-1)!, design.css).endsWith(plan.ending.text)).toBe(
    true,
  );
  const bytes = await exportEpub({ project, source, pictures: {} });
  expect(bytes.byteLength).toBeGreaterThan(0);
});

it("keeps opted-out pages and decorations off, and ignores unusable title patterns", async () => {
  const p = novel();
  const plan = layoutPlan(p, {
    titlePage: { include: false, authorLine: "" },
    headings: { twoLine: false, pattern: "(?<label>[)(?<name>.*)" },
    volumes: { pages: false, pattern: "(x)(y)" },
    intro: { chapterId: null, heading: "", omitBlockIds: [] },
    ornament: "",
    ending: { include: false, chapterId: null, text: "终" },
  });
  const project = migrateProject(withLayout(p, plan), designFromLegacy);
  const design = checked(project.design);
  const { pages } = typeset(project, design);
  expect(pages.map((page) => page.title)).toEqual(
    project.chapters.map((c) => c.title),
  );
  expect(render(pages.at(-1)!, design.css)).not.toContain(plan.ending.text);
});

it("drops rejected declarations without losing neighboring styles or the reader's chosen paper", async () => {
  const p = novel();
  const plan = layoutPlan(p, {
    stylesheet: `@import url("https://example.invalid/old.css");
    html, body { background-color: #262; color: rgb(246, 244, 232); margin: 2em; }
    .bl-chapter-name { letter-spacing:.3em; position:sticky; display:none; font-size:1.4em; color:var(--missing); }
    .bl-ornament {background-image:url(art/missing.svg); opacity:.8; content:"x";}
    .bl-ornament::before {content:"✦;";}`,
  });
  const project = migrateProject(withLayout(p, plan), designFromLegacy);
  const design = checked(project.design);
  expect(design.theme).toMatchObject({ paper: "#226622", ink: "#f6f4e8" });
  const { pages } = typeset(project, design);
  const chapter = pages.find((page) => page.chapterId === p.chapters[1].id)!;
  render(chapter, design.css);
  expect(styleOf("潮声").letterSpacing).toBe("0.3em");
  expect(styleOf("潮声").fontSize).toBe("1.4em");
  expect(styleOf(plan.ornament).opacity).toBe("0.8");
  const settings = { ...defaultReaderSettings, theme: "sepia" as const };
  const { design: chosen } = dress(project.design!, settings, false);
  render(chapter, chosen.css);
  const color = document.createElement("span").style;
  color.color = readerThemes.sepia.paper;
  expect(getComputedStyle(document.body).backgroundColor).toBe(color.color);
});

it("recovers readable declarations from damaged old CSS", async () => {
  const p = novel();
  const plan = layoutPlan(p, {
    stylesheet: "body {color:#345; broken; background-color:#f8f8f8; }",
  });
  const project = migrateProject(withLayout(p, plan), designFromLegacy);
  expect(checked(project.design).theme).toMatchObject({
    ink: "#334455",
    paper: "#f8f8f8",
  });
});

it("reads named and functional page colours as theme colours", async () => {
  const p = novel();
  const plan = layoutPlan(p, {
    stylesheet: "body {color:hsl(0, 0%, 20%); background: ivory no-repeat;}",
  });
  const project = migrateProject(withLayout(p, plan), designFromLegacy);
  expect(checked(project.design).theme).toMatchObject({
    ink: "#333333",
    paper: "#fffff0",
  });
});

it("keeps the plan's body settings editable by the reader", async () => {
  const p = novel();
  const plan = layoutPlan(p, {
    stylesheet: `body {font-family: "Book Face", serif; line-height: 2.1;}
      p {text-indent:1.5em; margin:0 0 .4em; text-align:justify;}`,
  });
  const project = migrateProject(withLayout(p, plan), designFromLegacy);
  const design = checked(project.design);
  const page = typeset(project, design).pages.find(
    (page) => page.chapterId === p.chapters[1].id,
  )!;
  const line = p.chapters[1].blocks[0].text.trim();
  render(page, design.css);
  expect(styleOf(line).textIndent).toBe("1.5em");
  expect(getComputedStyle(document.body).lineHeight).toBe("2.1");
  const settings = {
    ...defaultReaderSettings,
    overrideLayout: true,
    overrideFont: true,
    lineHeight: 1.4,
    indent: false,
    justify: false,
    paragraphGap: 1,
  };
  const chosen = dress(project.design!, settings, false);
  render(page, chosen.design.css);
  expect(getComputedStyle(document.body).lineHeight).toBe("1.4");
  expect(getComputedStyle(document.body).fontFamily).not.toContain("Book Face");
  const style = styleOf(line);
  expect(parseFloat(style.textIndent)).toBe(0);
  expect(style.marginBottom).toBe("0.5em");
  expect(style.textAlign).toBe("left");
});

it("keeps valid style choices alongside a damaged colour or layout history", async () => {
  const p = novel();
  const pack = createStylePack("旧书");
  pack.design.fontFamily = "kai";
  pack.design.paper = "#e3eeef";
  pack.design.ink = "invalid";
  const migrated = migrateProject(
    { ...p, stylePack: pack, layout: { active: { recordId: "lost" } } },
    designFromLegacy,
  );
  expect(checked(migrated.design).theme).toMatchObject({
    bodyFont: "kai",
    paper: "#e3eeef",
    ink: templates[0].ink,
  });
});
