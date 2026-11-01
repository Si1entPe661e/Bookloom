import { describe, expect, it } from "vitest";
import { readEpub, type Epub } from "./support/epub";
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
  moodLabels,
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
const parse = (text: string) =>
  new DOMParser().parseFromString(text, "application/xml");
const docText = (doc: Document) =>
  (doc.documentElement.textContent || "").replace(/\s+/g, " ").trim();
// The spine document that holds a paragraph of the project.
const docOf = (epub: Epub, blockId: string) =>
  epub.sequence.find((i) => i.type === "block" && i.id === blockId)?.doc;
// The CSS the reading system applies to a spine document.
async function appliedCss(epub: Epub, path: string) {
  const links = [...epub.docs.get(path)!.getElementsByTagName("link")].filter(
    (l) => l.getAttribute("rel") === "stylesheet",
  );
  const base = new URL(path, "https://book.invalid/");
  return (
    await Promise.all(
      links.map((l) =>
        epub.string(
          decodeURIComponent(
            new URL(l.getAttribute("href")!, base).pathname,
          ).slice(1),
        ),
      ),
    )
  ).join("\n");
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
    expect(plan.titlePage.authorLine).toBe(project.author);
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
    const sent = JSON.stringify(data);
    expect(data.front.blocks[0].text).toBe(project.chapters[0].blocks[0].text);
    for (const chapter of project.chapters)
      expect(data.titles).toContain(chapter.title);
    const volume = project.chapters[1].volume;
    expect(data.volumes).toEqual([
      {
        name: volume,
        chapters: project.chapters.filter((c) => c.volume === volume).length,
      },
    ]);
    expect(data.choices).toEqual({
      ...defaultLayoutChoices,
      mood: moodLabels[defaultLayoutChoices.mood],
    });
    // A middle chapter's body text stays out of the request.
    const middle = project.chapters[2].blocks.filter((b) => b.text.length > 8);
    expect(middle.length).toBeGreaterThan(0);
    for (const block of middle) expect(sent).not.toContain(block.text);
    // The short references the model sees bind back to this book.
    const bound = bindLayoutRefs(
      project,
      layoutPlan(project, {
        intro: {
          chapterId: data.front.chapterId,
          heading: "内容简介",
          omitBlockIds: data.front.blocks.slice(0, 2).map((b) => b.id),
        },
        ending: {
          include: true,
          chapterId: data.ending.chapters.at(-1)!.id,
          text: "完",
        },
      }),
    );
    expect(bound.intro.chapterId).toBe(project.chapters[0].id);
    expect(bound.intro.omitBlockIds).toEqual(
      project.chapters[0].blocks.slice(0, 2).map((b) => b.id),
    );
    expect(bound.ending.chapterId).toBe(project.chapters.at(-1)!.id);
  });
  it("binds the model's short references to this book and sends them back for revisions", async () => {
    const project = await book();
    const refs = layoutRequestData(project, defaultLayoutChoices, null);
    const [first, second] = refs.front.blocks.map((b) => b.id);
    const answer = layoutPlan(project, {
      intro: {
        chapterId: refs.front.chapterId,
        heading: "内容简介",
        omitBlockIds: [first, second, "b99"],
      },
      ending: {
        include: true,
        chapterId: refs.ending.chapters.at(-1)!.id,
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
      chapterId: refs.front.chapterId,
      omitBlockIds: [first, second],
    });
    expect(previous.ending.chapterId).toBe(refs.ending.chapters.at(-1)!.id);
  });
});

describe("EPUB with a layout plan", () => {
  it("adds title, introduction and volume pages, two-line headings and an end mark around unchanged text", async () => {
    const base = await book();
    const [titleLine, authorLine, introLine] = base.chapters[0].blocks;
    const plan = layoutPlan(base, {
      intro: {
        chapterId: base.chapters[0].id,
        heading: "内容简介",
        omitBlockIds: [titleLine.id, authorLine.id],
      },
    });
    const project = withLayout(base, plan);
    const resolved = activeLayout(project)!.plan;
    const bytes = await generateEpub(project);
    const epub = await readEpub(bytes);
    const [, ...story] = project.chapters;
    const volume = story[0].volume;

    // Reading order: title page, introduction, contents, volume page, chapters.
    const titlePage = epub.spine[0];
    const titleText = docText(epub.docs.get(titlePage)!);
    expect(titleText).toContain(project.title);
    expect(titleText).toContain(resolved.titlePage.authorLine);
    expect(epub.sequence.some((i) => i.doc === titlePage)).toBe(false);
    const intro = docOf(epub, introLine.id)!;
    const nav = epub.manifest.find((i) => i.properties.includes("nav"))!.path;
    const volumePage = epub.toc.find((t) => t.label === volume)!.path;
    const chapters = story.map((c) => docOf(epub, c.blocks[0].id)!);
    const order = [titlePage, intro, nav, volumePage, ...chapters];
    expect(new Set(order).size).toBe(order.length);
    expect(order.map((path) => epub.spine.indexOf(path))).toEqual(
      [...order.map((path) => epub.spine.indexOf(path))].sort((a, b) => a - b),
    );
    expect(epub.spine).toHaveLength(order.length);
    const volumeText = docText(epub.docs.get(volumePage)!);
    for (const part of Object.values(
      splitTitle(volume, compilePattern(resolved.volumes.pattern)),
    ))
      expect(volumeText).toContain(part);

    // Every source line outside the title page ships once, in order, without
    // the leading spaces the plan removes.
    const shown = project.chapters.flatMap((c) =>
      c.blocks.filter((b) => !resolved.intro.omitBlockIds.includes(b.id)),
    );
    expect(epub.blockIds).toEqual(shown.map((b) => b.id));
    expect(epub.sequence.map((i) => i.type === "block" && i.text)).toEqual(
      shown.map((b) => b.text.trim()),
    );
    expect(docText(epub.docs.get(intro)!)).not.toContain(authorLine.text);

    // Two-line chapter headings carry the label and the name separately.
    const headings = compilePattern(resolved.headings.pattern);
    for (const [i, chapter] of story.entries()) {
      const h1 = epub.docs.get(chapters[i])!.getElementsByTagName("h1")[0];
      const { label, name } = splitTitle(chapter.title, headings);
      expect(label).not.toBe("");
      expect([...h1.children].map((c) => c.textContent)).toEqual([label, name]);
    }
    // The end mark closes only the last chapter.
    const endsWithMark = chapters.map((path) =>
      docText(epub.docs.get(path)!).endsWith(resolved.ending.text),
    );
    expect(endsWithMark).toEqual(story.map((_, i) => i === story.length - 1));

    // Contents: the volume is a parent entry for its chapters; the title page is left out.
    const volumeEntry = epub.toc.find((t) => t.path === volumePage)!;
    expect(volumeEntry.depth).toBe(0);
    expect(
      epub.toc
        .filter((t) => chapters.includes(t.path))
        .map((t) => [t.label, t.depth, t.path]),
    ).toEqual(story.map((c, i) => [c.title, 1, chapters[i]]));
    expect(epub.toc.some((t) => t.label === project.title)).toBe(false);
    const ncxItem = epub.manifest.find(
      (i) => i.mediaType === "application/x-dtbncx+xml",
    )!;
    const ncx = parse((await epub.string(ncxItem.path))!);
    const volumePoint = [...ncx.getElementsByTagName("navPoint")].find(
      (n) => n.getElementsByTagName("text")[0].textContent === volume,
    )!;
    expect(
      new URL(
        volumePoint.getElementsByTagName("content")[0].getAttribute("src")!,
        `https://book.invalid/${ncxItem.path}`,
      ).pathname.slice(1),
    ).toBe(volumePage);
    expect(
      [...volumePoint.children]
        .filter((n) => n.localName === "navPoint")
        .map((n) => n.getElementsByTagName("text")[0].textContent),
    ).toEqual(story.map((c) => c.title));

    // The plan's stylesheet applies to the chapters.
    expect(await appliedCss(epub, chapters[0])).toContain(plan.stylesheet);

    const reopened = await importNovel("潮汐来信.epub", bytes);
    expect(reopened.project.chapters.map((c) => [c.title, c.volume])).toEqual([
      [resolved.intro.heading, ""],
      ...story.map((c) => [c.title, volume]),
    ]);
    const text = (chapters: typeof project.chapters) =>
      chapters.flatMap((c) => c.blocks.map((b) => b.text.trim()));
    expect(text(reopened.project.chapters)).toEqual(
      shown.map((b) => b.text.trim()),
    );
    const snapshot = await exportSnapshot(project, "潮汐来信.epub");
    expect(snapshot.layoutRecordId).toBe(project.layout.active!.recordId);
  });

  it("leaves the end mark out once chapters are appended after the plan", async () => {
    const base = await book();
    const mark = "全书终";
    const project = withLayout(
      base,
      layoutPlan(base, {
        ending: {
          include: true,
          chapterId: base.chapters.at(-1)!.id,
          text: mark,
        },
      }),
    );
    const pages = (p: typeof project) =>
      layoutDocuments(
        p,
        activeLayout(p)!.plan,
        p.chapters,
        activeLayout(p)!.lastChapterId,
      ).map(
        (page) =>
          parse(`<body>${page.html}</body>`).documentElement.textContent,
      );
    expect(pages(project).some((text) => text?.includes(mark))).toBe(true);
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
    expect(pages(appended).some((text) => text?.includes(mark))).toBe(false);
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
    const render = (change: (body: Element) => void = () => {}) => {
      const doc = new DOMParser().parseFromString(
        `<html xmlns="http://www.w3.org/1999/xhtml"><body>${page.html}</body></html>`,
        "application/xhtml+xml",
      );
      change(doc.getElementsByTagName("body")[0]);
      return doc;
    };
    const paragraph = (body: Element) =>
      body.ownerDocument.getElementById(`b-${page.blocks[0].id}`)!;
    expect(layoutTextIssue(render(), page)).toBeUndefined();
    // Changed wording, a dropped paragraph, added words and a changed title.
    for (const change of [
      (body: Element) => (paragraph(body).textContent += "又"),
      (body: Element) => paragraph(body).remove(),
      (body: Element) =>
        body
          .appendChild(body.ownerDocument.createElement("p"))
          .append("多出来的话"),
      (body: Element) => {
        const h1 = body.getElementsByTagName("h1")[0];
        h1.lastElementChild!.textContent += "又";
      },
    ])
      expect(layoutTextIssue(render(change), page)).toBeDefined();
  });

  it("falls back to the default style when the plan's stylesheet is unsafe", async () => {
    const base = await book();
    const unsafeCss = "p { display: none }";
    expect(stylesheetIssues(unsafeCss)).not.toEqual([]);
    const project = withLayout(
      base,
      layoutPlan(base, {
        stylesheet: `${unsafeCss} .unsafe-plan { color: red }`,
      }),
    );
    expect(activeLayout(project)).toBeUndefined();
    const unsafe = await readEpub(await generateEpub(project));
    const plain = await readEpub(await generateEpub(base));
    expect(unsafe.spine).toEqual(plain.spine);
    expect(unsafe.toc).toEqual(plain.toc);
    expect(unsafe.sequence).toEqual(plain.sequence);
    expect(await unsafe.allText()).not.toContain(".unsafe-plan");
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
