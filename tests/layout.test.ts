import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { importNovel } from "../src/core/import";
import { generateEpub, exportSnapshot } from "../src/core/export";
import {
  activeLayout,
  bindLayoutRefs,
  bookAuthor,
  compilePattern,
  layoutDocuments,
  layoutRequestData,
  layoutTextIssue,
  resolveLayout,
  splitTitle,
  stylesheetIssues,
} from "../src/core/layout";
import { defaultLayoutChoices } from "../src/core/layout-schema";
import { newId, projectSchema, validateProject } from "../src/core/model";
import { novelText } from "./fixtures/novel";
import { layoutPlan, withLayout } from "./fixtures/layout";

const headed = `《潮汐来信》
作者：林遥
　　一只铁盒，一封二十年前的信。
${novelText}`;
async function book(text = headed) {
  const { project } = await importNovel(
    "潮汐来信.txt",
    new TextEncoder().encode(text),
  );
  return { ...project, title: "潮汐来信", author: "林遥" };
}
async function files(bytes: Uint8Array) {
  const zip = await JSZip.loadAsync(bytes);
  const read = async (suffix: string) =>
    zip
      .file(Object.keys(zip.files).find((p) => p.endsWith(suffix))!)!
      .async("string");
  const opf = await read(".opf");
  const spine = [...opf.matchAll(/<itemref idref="([^"]+)"/g)].map((m) => m[1]);
  const hrefs = new Map(
    [...opf.matchAll(/<item [^>]*id="([^"]+)"[^>]*href="([^"]+)"/g)].map(
      (m) => [m[1], m[2]],
    ),
  );
  return { zip, read, spine: spine.map((id) => hrefs.get(id)!) };
}

describe("layout plan safety", () => {
  it("rejects stylesheets that load resources, hide text or inject words", () => {
    for (const css of [
      "@import url(x.css);",
      'p { background: url("https://x") }',
      "p { display: none }",
      ".bl-chapter p { visibility:hidden; }",
      "p { color: transparent }",
      "p { font-size: 0 }",
      "p { position: absolute; left: -9999px }",
      'p { content: "广告" }',
      "p { color: red",
    ])
      expect(stylesheetIssues(css), css).not.toEqual([]);
    expect(
      stylesheetIssues(
        '.bl-end::before { content: "· "; } p { text-indent: 2em; opacity: .9 } /* url( */',
      ),
    ).toEqual([]);
  });
  it("splits titles only when the pattern reproduces the whole title", () => {
    const pattern = compilePattern(
      "^(?<label>第[一二三四五六七八九十百千]+章)\\s*(?<name>.*)$",
    );
    expect(splitTitle("第一章 陨落的天才", pattern)).toEqual({
      label: "第一章",
      name: "陨落的天才",
    });
    expect(splitTitle("第一章", pattern)).toEqual({
      label: "",
      name: "第一章",
    });
    expect(splitTitle("尾声 茶馆", pattern)).toEqual({
      label: "",
      name: "尾声 茶馆",
    });
    expect(compilePattern("^(?<label>(a+)+)(?<name>.*)$")).toBeNull();
    expect(compilePattern("^(?<label>第.)(.*)$")).toBeNull();
    expect(compilePattern("^(?<label>[)(?<name>.*)$")).toBeNull();
  });
  it("keeps every introduction line that is not repeated on the title page", async () => {
    const project = await book();
    const [titleLine, authorLine, intro] = project.chapters[0].blocks;
    const { plan, notes } = resolveLayout(
      project,
      layoutPlan(project, {
        intro: {
          chapterId: project.chapters[0].id,
          heading: "内容简介",
          omitBlockIds: [titleLine.id, authorLine.id, intro.id],
        },
        titlePage: { include: true, authorLine: "佚名 著" },
        ending: { include: true, chapterId: newId(), text: "完" },
      }),
    );
    expect(plan.intro.omitBlockIds).toEqual([titleLine.id, authorLine.id]);
    expect(plan.titlePage.authorLine).toBe("林遥");
    expect(plan.ending.include).toBe(false);
    expect(notes.length).toBeGreaterThan(0);
    const later = resolveLayout(
      project,
      layoutPlan(project, {
        intro: {
          chapterId: project.chapters[1].id,
          heading: "内容简介",
          omitBlockIds: [],
        },
      }),
    );
    expect(later.plan.intro.chapterId).toBeNull();
  });
  it("accepts the author the model read only when the opening lines state it", async () => {
    const project = { ...(await book()), author: "" };
    const [titleLine, authorLine] = project.chapters[0].blocks;
    const plan = layoutPlan(project, {
      author: "林遥",
      titlePage: { include: true, authorLine: "林遥 著" },
      intro: {
        chapterId: project.chapters[0].id,
        heading: "内容简介",
        omitBlockIds: [titleLine.id, authorLine.id],
      },
    });
    expect(bookAuthor(project, plan)).toBe("林遥");
    const resolved = resolveLayout(project, plan).plan;
    expect(resolved.titlePage.authorLine).toBe("林遥 著");
    expect(resolved.intro.omitBlockIds).toEqual([titleLine.id, authorLine.id]);
    const invented = { ...plan, author: "周澜" };
    expect(bookAuthor(project, invented)).toBe("");
    expect(resolveLayout(project, invented).plan.titlePage.authorLine).toBe("");
    expect(resolveLayout(project, invented).plan.intro.omitBlockIds).toEqual([
      titleLine.id,
    ]);
  });
  it("sends the model the book's structure, not its whole text", async () => {
    const project = await book();
    const data = layoutRequestData(project, defaultLayoutChoices, null);
    expect(data.front.blocks[0].text).toBe("《潮汐来信》");
    expect(data.titles).toContain("第二章 灯塔");
    expect(data.volumes).toEqual([{ name: "第一卷 海边", chapters: 3 }]);
    expect(data.choices.mood).toBe("由模型判断");
    expect(JSON.stringify(data).length).toBeLessThan(8000);
    expect(data.front).toMatchObject({ chapterId: "c0" });
    expect(data.front.blocks.map((b) => b.id).slice(0, 2)).toEqual([
      "b0",
      "b1",
    ]);
    expect(data.ending.chapters.at(-1)!.id).toBe(
      `c${project.chapters.length - 1}`,
    );
  });
  it("binds the model's short references to this book and sends them back for revisions", async () => {
    const project = await book();
    const answer = layoutPlan(project, {
      intro: {
        chapterId: "c0",
        heading: "内容简介",
        omitBlockIds: ["b0", "b1", "b99"],
      },
      ending: {
        include: true,
        chapterId: `c${project.chapters.length - 1}`,
        text: "完",
      },
    });
    const bound = bindLayoutRefs(project, answer);
    expect(bound.intro.chapterId).toBe(project.chapters[0].id);
    expect(bound.intro.omitBlockIds).toEqual(
      project.chapters[0].blocks.slice(0, 2).map((b) => b.id),
    );
    expect(bound.ending.chapterId).toBe(project.chapters.at(-1)!.id);
    expect(
      bindLayoutRefs(project, {
        ...answer,
        ending: { ...answer.ending, chapterId: project.chapters[1].id },
      }).ending.chapterId,
    ).toBeNull();
    const previous = layoutRequestData(
      project,
      defaultLayoutChoices,
      bound,
    ).previous!;
    expect(previous.intro).toMatchObject({
      chapterId: "c0",
      omitBlockIds: ["b0", "b1"],
    });
    expect(previous.ending.chapterId).toBe(`c${project.chapters.length - 1}`);
  });
});

describe("EPUB with a layout plan", () => {
  it("adds title, introduction and volume pages, two-line headings and an end mark around unchanged text", async () => {
    const base = await book();
    const [titleLine, authorLine] = base.chapters[0].blocks;
    const project = withLayout(
      base,
      layoutPlan(base, {
        intro: {
          chapterId: base.chapters[0].id,
          heading: "内容简介",
          omitBlockIds: [titleLine.id, authorLine.id],
        },
      }),
    );
    const bytes = await generateEpub(project);
    const { read, spine, zip } = await files(bytes);
    expect(spine).toEqual([
      "bl-title.xhtml",
      "bl-0001.xhtml",
      "toc.xhtml",
      "bl-volume-3.xhtml",
      "bl-0002.xhtml",
      "bl-0003.xhtml",
      "bl-0004.xhtml",
    ]);
    const title = await read("bl-title.xhtml");
    expect(title).toContain('<h1 class="bl-book-title">潮汐来信</h1>');
    expect(title).toContain("林遥 著");
    const intro = await read("bl-0001.xhtml");
    expect(intro).toContain("内容简介");
    expect(intro).not.toContain("作者：林遥");
    expect(intro).toContain(">一只铁盒，一封二十年前的信。</p>");
    expect(await read("bl-volume-3.xhtml")).toContain(
      '<span class="bl-volume-label">第一卷</span> <span class="bl-volume-name">海边</span>',
    );
    const first = await read("bl-0002.xhtml");
    expect(first).toContain(
      '<h1 class="bl-chapter-title bl-two-line"><span class="bl-chapter-label">第一章</span> <span class="bl-chapter-name">潮声</span></h1>',
    );
    expect(first).toContain(">傍晚，林遥在旧码头捡到了一只铁盒。");
    expect(first).not.toContain("　");
    expect(await read("bl-0004.xhtml")).toContain(
      '<p class="bl-end bl-generated">完</p>',
    );
    const nav = await read("toc.xhtml");
    expect(nav).toMatch(
      /<a href="bl-volume-3.xhtml">第一卷 海边<\/a><ol><li><a href="bl-0002.xhtml">第一章 潮声<\/a>/,
    );
    expect(nav).not.toContain("潮汐来信</a>");
    const ncx = await read("toc.ncx");
    expect(ncx).toMatch(
      /<text>第一卷 海边<\/text><\/navLabel><content src="bl-volume-3.xhtml"\/><navPoint/,
    );
    const css = await zip
      .file(Object.keys(zip.files).find((p) => p.endsWith(".css"))!)!
      .async("string");
    expect(css).toContain(".bl-chapter-name { font-size: 1.4em");

    const reopened = await importNovel("潮汐来信.epub", bytes);
    expect(reopened.project.chapters.map((c) => [c.title, c.volume])).toEqual([
      ["内容简介", ""],
      ["第一章 潮声", "第一卷 海边"],
      ["第二章 灯塔", "第一卷 海边"],
      ["第三章 晴日", "第一卷 海边"],
    ]);
    const text = (chapters: typeof project.chapters) =>
      chapters.flatMap((c) => c.blocks.map((b) => b.text.trim()));
    expect(text(reopened.project.chapters)).toEqual(
      text(project.chapters).filter(
        (t) => t !== "《潮汐来信》" && t !== "作者：林遥",
      ),
    );
    const snapshot = await exportSnapshot(project, "潮汐来信.epub");
    expect(snapshot.layoutRecordId).toBe(project.layout.active!.recordId);
  });

  it("leaves the end mark out once chapters are appended after the plan", async () => {
    const base = await book();
    const project = withLayout(base, layoutPlan(base));
    const appended = {
      ...project,
      chapters: [
        ...project.chapters,
        {
          ...structuredClone(project.chapters.at(-1)!),
          id: newId(),
          title: "第四章 归来",
          blocks: [],
        },
      ],
    };
    const pages = layoutDocuments(
      appended,
      activeLayout(appended)!.plan,
      appended.chapters,
      activeLayout(appended)!.lastChapterId,
    );
    expect(pages.some((page) => page.html.includes("bl-end"))).toBe(false);
  });

  it("detects changed, missing or added source text", async () => {
    const base = await book();
    const project = withLayout(base, layoutPlan(base));
    const page = layoutDocuments(
      project,
      activeLayout(project)!.plan,
      project.chapters,
      project.chapters.at(-1)!.id,
    ).find((p) => p.kind === "chapter")!;
    const parse = (html: string) =>
      new DOMParser().parseFromString(
        `<html xmlns="http://www.w3.org/1999/xhtml"><body>${html}</body></html>`,
        "application/xhtml+xml",
      );
    expect(layoutTextIssue(parse(page.html), page)).toBeUndefined();
    const id = page.blocks[0].id;
    expect(
      layoutTextIssue(parse(page.html.replace("傍晚", "黄昏")), page),
    ).toContain("正文与原文不一致");
    expect(
      layoutTextIssue(
        parse(page.html.replace(new RegExp(`<p id="b-${id}">.*?</p>`), "")),
        page,
      ),
    ).toContain("正文与原文不一致");
    expect(
      layoutTextIssue(parse(`${page.html}<p>多出来的话</p>`), page),
    ).toContain("原文以外的文字");
    expect(
      layoutTextIssue(parse(page.html.replace("潮声", "海浪")), page),
    ).toContain("标题与原文不一致");
  });

  it("falls back to the default style when the plan's stylesheet is unsafe", async () => {
    const base = await book();
    const project = withLayout(
      base,
      layoutPlan(base, { stylesheet: "p { display: none }" }),
    );
    expect(activeLayout(project)).toBeUndefined();
    const { spine } = await files(await generateEpub(project));
    expect(spine.some((href) => href.startsWith("bl-"))).toBe(false);
  });

  it("opens projects saved before layout plans existed", async () => {
    const project = await book();
    const { layout: _layout, ...older } = project;
    const migrated = validateProject({ ...older, schemaVersion: 9 });
    expect(migrated.schemaVersion).toBe(
      projectSchema.shape.schemaVersion.value,
    );
    expect(migrated.layout).toEqual({
      choices: defaultLayoutChoices,
      active: null,
    });
  });
});
