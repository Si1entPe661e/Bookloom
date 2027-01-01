import {
  volumePath,
  type Asset,
  type Block,
  type Chapter,
  type DesignFiles,
  type Figure,
  type Project,
} from "../book/model";
import { artUrl } from "./art";
import { plainLook } from "./looks";
import {
  designOf,
  type Design,
  type ReadyChapterWhen,
  type ReadyRule,
  type ReadySection,
} from "./design";
import {
  escapeXml,
  fillTemplate,
  type SlotValues,
  type Template,
} from "./markup";
import { defaultTitles, splitTitle } from "./patterns";

// Sets a book in its design: a list of pages whose HTML is made when asked
// for, so that opening a long novel or changing its design costs one chapter.

export interface Page {
  // Stays the same when chapters come and go before it.
  id: string;
  kind: "page" | "volume" | "chapter";
  // Classes of <body>, for the paper of the whole page. They start with
  // "page-" so that they never meet a class used inside the page.
  body: string;
  title: string;
  // The volumes this page is in, or those a volume page opens.
  path: string[];
  chapterId?: string;
  toc: boolean;
  // Comes before the contents page of the finished book.
  front: boolean;
  size: number;
  html(links: Links): string;
}
export interface Links {
  picture(asset: Asset): string;
  art(path: string): string;
}

const compact = (text: string) => text.replace(/\s/g, "");
export const shownText = (text: string) =>
  text.replace(/^[\s\u3000]+|[\s\u3000]+$/gu, "");
export const paragraphRef = (id: string) => id.slice(0, 8);
export const blockElementId = (id: string) => `b-${id}`;
export const figureElementId = (id: string) => `f-${id}`;

// Titles the importer gives to text that has none.
export const unnamed = (project: Project, title: string) =>
  title === "正文" || title === "卷首" || title === project.title;

export function matchesChapter(
  when: ReadyChapterWhen | undefined,
  chapter: Chapter,
  index: number,
  count: number,
) {
  if (!when) return true;
  return (
    (!when.title || when.title.test(chapter.title)) &&
    (!when.volume || when.volume.test(chapter.volume)) &&
    (when.position !== "first" || index === 0) &&
    (when.position !== "last" || index === count - 1)
  );
}

export interface Entry {
  block: Block;
  text: string;
}
export const entriesOf = (chapter: Chapter): Entry[] =>
  chapter.blocks.flatMap((block) => {
    const text = shownText(block.text);
    return text ? [{ block, text }] : [];
  });

// Positions of the paragraphs a rule is about.
export function matchRule(when: ReadyRule["when"], entries: Entry[]): number[] {
  const single = (i: number) => {
    const { block, text } = entries[i];
    return (
      (!when.kind || when.kind === block.kind) &&
      (!when.text || when.text.test(text)) &&
      (!when.shorter || [...text].length < when.shorter) &&
      (when.longer === undefined || [...text].length > when.longer) &&
      (when.at !== "first" || i === 0) &&
      (when.at !== "last" || i === entries.length - 1) &&
      (!when.previous || (i > 0 && when.previous.test(entries[i - 1].text))) &&
      (!when.next ||
        (i + 1 < entries.length && when.next.test(entries[i + 1].text))) &&
      (!when.paragraphs || when.paragraphs.includes(paragraphRef(block.id)))
    );
  };
  const found: number[] = [];
  if (!when.from) {
    for (let i = 0; i < entries.length; i++) if (single(i)) found.push(i);
    return found;
  }
  for (let i = 0; i < entries.length; i++) {
    if (!when.from.test(entries[i].text)) continue;
    let end = i;
    if (when.until) {
      const limit = Math.min(entries.length, i + (when.max || 60));
      while (end < limit && !when.until.test(entries[end].text)) end++;
      if (end >= limit) continue;
    }
    for (; i <= end; i++) if (single(i)) found.push(i);
    i = end;
  }
  return found;
}

// A line may only be left out when the page already says the same: the title or
// author on a title page, or the chapter's own title repeated as its first line.
export function mayOmit(
  project: Project,
  chapter: Chapter,
  chapterIndex: number,
  position: number,
  text: string,
  titled: boolean,
) {
  const line = compact(text);
  if (!position && line && !unnamed(project, chapter.title)) {
    const { name } = splitTitle(chapter.title, defaultTitles.chapter);
    if (line === compact(chapter.title) || line === compact(name)) return true;
  }
  if (!titled || chapterIndex || position >= 12 || text.length > 60)
    return false;
  const title = compact(project.title),
    author = compact(project.author);
  return (
    (!!title &&
      [title, "《" + title + "》"].includes(line.replace(/^书名[:：]/, ""))) ||
    (!!author &&
      [author, author + "著", author + "撰"].includes(
        line.replace(/^作者[:：]/, ""),
      ))
  );
}

// Only slots in branches that render can justify dropping a repeated line.
export function titlePageFields(project: Project, design: Design) {
  const values: SlotValues = { book: project.title, author: project.author };
  const shown = new Set<string>();
  const visit = (parts: Template["parts"]) => {
    for (const part of parts) {
      if (part.type === "slot") shown.add(part.slot);
      if (part.type === "when" && !!values[part.slot]?.trim() === part.present)
        visit(part.parts);
    }
  };
  for (const page of design.pages)
    if (page.at === "start") visit(page.template.parts);
  return {
    ...project,
    title: shown.has("book") ? project.title : "",
    author: shown.has("author") ? project.author : "",
  };
}
export const isSymbols = (text: string) => !/[\p{L}\p{N}]/u.test(text);

interface Range {
  start: number;
  end: number;
  class: string;
}
function markedText(text: string, marks: ReadyRule["do"]["mark"]): string {
  const plain = (part: string) => escapeXml(part).replace(/\n/g, "<br/>");
  if (!marks?.length) return plain(text);
  const ranges: Range[] = [];
  const add = (range: Range) => {
    const crosses = ranges.some(
      (r) =>
        (r.start < range.start && range.start < r.end && r.end < range.end) ||
        (range.start < r.start && r.start < range.end && range.end < r.end),
    );
    if (range.end > range.start && !crosses) ranges.push(range);
  };
  for (const mark of marks)
    for (const match of text.matchAll(mark.pattern)) {
      if (mark.class)
        add({
          start: match.index,
          end: match.index + match[0].length,
          class: mark.class,
        });
      for (const name of mark.groups) {
        const at = match.indices?.groups?.[name];
        if (at) add({ start: at[0], end: at[1], class: name });
      }
    }
  ranges.sort((a, b) => a.start - b.start || b.end - a.end);
  // A lookahead can capture a nested range at every character.
  const ends: number[] = [];
  let html = "",
    at = 0;
  const close = (until: number) => {
    while (ends.length && ends.at(-1)! <= until) {
      const end = ends.pop()!;
      html += plain(text.slice(at, end)) + "</span>";
      at = end;
    }
  };
  for (const range of ranges) {
    close(range.start);
    html +=
      plain(text.slice(at, range.start)) +
      `<span class="${escapeXml(range.class)}">`;
    at = range.start;
    ends.push(range.end);
  }
  close(text.length);
  return html + plain(text.slice(at));
}

export function figureHtml(
  project: Project,
  figure: Figure,
  links: Links,
): string {
  const asset = project.assets.find((item) => item.id === figure.assetId);
  if (!asset) return "";
  const kind = asset.kind === "image" ? "" : ` ${asset.kind}`;
  return `<figure id="${figureElementId(figure.id)}" class="${figure.size}${kind}"><img src="${escapeXml(links.picture(asset))}" alt="${escapeXml(figure.caption || asset.name || "插图")}"/>${figure.caption ? `<figcaption>${escapeXml(figure.caption)}</figcaption>` : ""}</figure>`;
}

interface Setting {
  project: Project;
  design: Design;
  fields: Project;
}
function contentHtml(
  { project, design, fields }: Setting,
  chapter: Chapter,
  index: number,
  section: ReadySection | undefined,
  figures: Figure[],
  links: Links,
): string {
  const entries = entriesOf(chapter);
  const effects = new Map<number, ReadyRule["do"][]>();
  const wraps = new Map<number, string>();
  for (const rule of design.rules) {
    if (
      (rule.when.section && rule.when.section !== section?.name) ||
      !matchesChapter(
        rule.when.chapter,
        chapter,
        index,
        project.chapters.length,
      )
    )
      continue;
    for (const position of matchRule(rule.when, entries)) {
      effects.set(position, [...(effects.get(position) || []), rule.do]);
      if (rule.do.wrap && !wraps.has(position))
        wraps.set(position, rule.do.wrap);
    }
  }
  const placed = new Map<string, Figure[]>();
  for (const figure of figures)
    if (figure.slot === "text" && figure.blockId)
      placed.set(figure.blockId, [
        ...(placed.get(figure.blockId) || []),
        figure,
      ]);
  const beside = (block: Block, edge: Figure["edge"]) =>
    (placed.get(block.id) || [])
      .filter((figure) => figure.edge === edge)
      .map((figure) => figureHtml(project, figure, links))
      .join("");
  const lines: string[] = [];
  let open = "";
  entries.forEach(({ block, text }, position) => {
    const list = effects.get(position) || [];
    const wrap = wraps.get(position) || "";
    if (wrap !== open) {
      if (open) lines.push("</div>");
      if (wrap) lines.push(`<div class="${escapeXml(wrap)}">`);
      open = wrap;
    }
    const before = list.map((effect) => effect.before || "").join("");
    const after = list.map((effect) => effect.after || "").join("");
    const omit =
      list.some((effect) => effect.omit) &&
      mayOmit(fields, chapter, index, position, text, true);
    const replace = isSymbols(text)
      ? list.find((effect) => effect.replace)?.replace
      : undefined;
    let html = "";
    if (replace !== undefined)
      html = `<div id="${blockElementId(block.id)}" class="made">${replace}</div>`;
    else if (!omit) {
      const tag =
        list
          .map((effect) => effect.tag)
          .filter(Boolean)
          .at(-1) || (block.kind === "heading" ? "h2" : "p");
      const names = [
        ...(block.kind === "scene-break" ? ["scene-break"] : []),
        ...list.flatMap((effect) => effect.class?.split(/\s+/) || []),
      ].filter(Boolean);
      html = `<${tag} id="${blockElementId(block.id)}"${names.length ? ` class="${escapeXml([...new Set(names)].join(" "))}"` : ""}>${markedText(
        text,
        list.flatMap((effect) => effect.mark || []),
      )}</${tag}>`;
    }
    lines.push(
      beside(block, "before") + before + html + after + beside(block, "after"),
    );
  });
  if (open) lines.push("</div>");
  return lines.join("\n");
}

// A chapter that opens a volume: a volume entry of an imported EPUB, or the
// words a TXT has between a volume title and its first chapter.
function opens(chapter: Chapter, next: Chapter | undefined) {
  const path = volumePath(chapter);
  const own = [...path, chapter.title];
  const following = next ? volumePath(next) : [];
  if (following.length >= own.length && own.every((v, i) => following[i] === v))
    return own;
  return chapter.title === "卷首" && path.length ? path : null;
}

export interface TypesetBook {
  design: Design;
  pages: Page[];
}

// Synthetic volumes have no UUID. Keep their EPUB paths short and independent
// of the first chapter, even for deeply nested volumes.
function volumeId(path: string[], occurrences: Map<string, number>) {
  const key = JSON.stringify(path);
  let hash = 0xcbf29ce484222325n;
  for (let i = 0; i < key.length; i++)
    hash = BigInt.asUintN(
      64,
      (hash ^ BigInt(key.charCodeAt(i))) * 0x100000001b3n,
    );
  const id = "v-" + hash.toString(36);
  const count = (occurrences.get(id) || 0) + 1;
  occurrences.set(id, count);
  return count === 1 ? id : `${id}-${count}`;
}

const figuresByChapter = (project: Project) => {
  const map = new Map<string, Figure[]>();
  for (const figure of project.figures)
    map.set(figure.chapterId, [...(map.get(figure.chapterId) || []), figure]);
  return map;
};

export function typeset(project: Project, design: Design): TypesetBook {
  const pages: Page[] = [];
  const figures = figuresByChapter(project);
  const book: SlotValues = { book: project.title, author: project.author };
  const setting: Setting = {
    project,
    design,
    fields: titlePageFields(project, design),
  };
  const single = (at: "start" | "end") => {
    for (const page of design.pages)
      if (page.at === at)
        pages.push({
          id: `p-${page.file.replace(/\.html$/, "")}`,
          kind: "page",
          body: `page-${page.file.replace(/\.html$/, "")}`,
          title: page.name,
          path: [],
          toc: page.toc,
          front: at === "start",
          size: 20,
          html: (links) => linkArt(fillTemplate(page.template, book), links),
        });
  };
  const volumeValues = (path: string[]): SlotValues => {
    const parts = splitTitle(path.at(-1) || "", design.titles.volume);
    return {
      volume: parts.title,
      "volume.label": parts.label,
      "volume.name": parts.name,
      "volume.number": parts.number,
    };
  };
  const withPicture = (template: Template, values: SlotValues): string =>
    fillTemplate(
      template,
      template.slots.has("picture") || !values.picture
        ? values
        : { ...values, content: `${values.picture}\n${values.content || ""}` },
    );
  const pictures = (chapter: Chapter, slots: Figure["slot"][], links: Links) =>
    (figures.get(chapter.id) || [])
      .filter((figure) => slots.includes(figure.slot))
      .map((figure) => figureHtml(project, figure, links))
      .join("\n");

  single("start");
  const occurrences = new Map<string, number>();
  let front = true;
  let open: string[] = [];
  project.chapters.forEach((chapter, index) => {
    const section = design.sections.find((item) =>
      matchesChapter(item.when, chapter, index, project.chapters.length),
    );
    front = front && !!section;
    const opening = opens(chapter, project.chapters[index + 1]);
    const path = opening || volumePath(chapter);
    const from = path.findIndex((part, i) => open[i] !== part);
    const opener = opening && from >= 0;
    if (design.volume && from >= 0)
      for (let level = from; level < path.length; level++) {
        front = false;
        const last = level === path.length - 1;
        const own = last && opener ? chapter : undefined;
        const parents = path.slice(0, level + 1);
        const values = volumeValues(parents);
        pages.push({
          id: own ? `c-${chapter.id}` : volumeId(parents, occurrences),
          kind: "volume",
          body: `page-volume page-level-${level + 1}`,
          title: path[level],
          path: parents,
          ...(own && { chapterId: own.id }),
          toc: true,
          front: false,
          size: 20 + (own ? chapterSize(own) : 0),
          html: (links) =>
            linkArt(
              withPicture(design.volume!, {
                ...book,
                ...values,
                picture: last
                  ? pictures(
                      chapter,
                      own ? ["volume", "opening"] : ["volume"],
                      links,
                    )
                  : "",
                content: own
                  ? contentHtml(
                      setting,
                      own,
                      index,
                      section,
                      figures.get(own.id) || [],
                      links,
                    )
                  : "",
              }),
              links,
            ),
        });
      }
    open = path;
    if (opener && design.volume) return;
    if (!index && section && saysNothingNew(setting, chapter, section)) return;
    const heading =
      section?.heading && unnamed(project, chapter.title)
        ? section.heading
        : opener
          ? path.at(-1)!
          : chapter.title;
    pages.push({
      id: `c-${chapter.id}`,
      kind: opener ? "volume" : "chapter",
      body: `page-chapter${section ? ` page-${section.name}` : ""}`,
      title: heading,
      path,
      chapterId: chapter.id,
      toc: section?.toc ?? true,
      front,
      size: 20 + chapterSize(chapter),
      html: (links) =>
        linkArt(
          withPicture(section?.template || design.chapter, {
            ...book,
            ...splitTitle(heading, design.titles.chapter),
            ...volumeValues(path),
            picture: pictures(
              chapter,
              design.volume ? ["opening"] : ["volume", "opening"],
              links,
            ),
            content: contentHtml(
              setting,
              chapter,
              index,
              section,
              figures.get(chapter.id) || [],
              links,
            ),
          }),
          links,
        ),
    });
  });
  single("end");
  return { design, pages };
}
// An opening that only repeats the title page would leave an empty page.
function saysNothingNew(
  { project, design, fields }: Setting,
  chapter: Chapter,
  section: ReadySection,
) {
  const entries = entriesOf(chapter);
  if (
    (!fields.title && !fields.author) ||
    project.figures.some((f) => f.chapterId === chapter.id)
  )
    return false;
  const omitted = new Set(
    design.rules.flatMap((rule) =>
      rule.do.omit &&
      (!rule.when.section || rule.when.section === section.name) &&
      matchesChapter(rule.when.chapter, chapter, 0, project.chapters.length)
        ? matchRule(rule.when, entries)
        : [],
    ),
  );
  return entries.every(
    ({ text }, i) =>
      omitted.has(i) && mayOmit(fields, chapter, 0, i, text, true),
  );
}
const sizes = new WeakMap<Chapter, number>();
function chapterSize(chapter: Chapter) {
  let size = sizes.get(chapter);
  if (size === undefined) {
    size = chapter.blocks.reduce((sum, block) => sum + block.text.length, 0);
    sizes.set(chapter, size);
  }
  return size;
}
const linkArt = (html: string, links: Links) =>
  html.replace(
    /src="(art\/[a-z0-9-]+\.svg)"/g,
    (_, path: string) => `src="${escapeXml(links.art(path))}"`,
  );
export const designCss = (design: Design, art: (path: string) => string) =>
  design.css.replace(
    /url\(\s*["']?(art\/[a-z0-9-]+\.svg)["']?\s*\)/gi,
    (_, path: string) => `url("${art(path)}")`,
  );
export const inlineArt = (design: Design) => (path: string) =>
  design.art[path] ? artUrl(design.art[path]) : "data:,";

// The files a book is set from: its own, or the plain look.
export const designFiles = (project: Project): DesignFiles =>
  project.design || plainLook.files;
export const designFor = (project: Project) => designOf(designFiles(project));

export interface NavEntry {
  title: string;
  page?: string;
  children: NavEntry[];
}
// Volumes hold their chapters; one without a page of its own leads to its
// first chapter.
export function contents(pages: Page[]): NavEntry[] {
  const root: NavEntry = { title: "", children: [] };
  const open: NavEntry[] = [];
  const volume = (path: string[]): NavEntry => {
    let parent = root;
    for (const [i, title] of path.entries()) {
      if (open[i]?.title !== title) {
        open.length = i;
        const node = { title, children: [] };
        parent.children.push(node);
        open.push(node);
      }
      parent = open[i];
    }
    open.length = path.length;
    return parent;
  };
  for (const page of pages) {
    if (page.kind === "volume") volume(page.path).page ||= page.id;
    else if (page.toc)
      volume(page.path).children.push({
        title: page.title,
        page: page.id,
        children: [],
      });
  }
  const fill = (node: NavEntry): string | undefined => {
    for (const child of node.children) {
      const first = fill(child);
      node.page ||= first;
    }
    return node.page;
  };
  root.children.forEach(fill);
  return root.children;
}
