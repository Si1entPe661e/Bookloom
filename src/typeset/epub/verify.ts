import { sha256, type Book, type Project } from "../../book/model";
import {
  blockElementId,
  designFor,
  entriesOf,
  isSymbols,
  matchesChapter,
  matchRule,
  mayOmit,
  titlePageFields,
  typeset,
  type TypesetBook,
} from "../compile";
import { batches, type Checkpoint } from "./batch";
import { openArchive, readManifest } from "./manifest";
import {
  brokenLink,
  cssLinks,
  Problem,
  scanDocument,
  type Paragraph,
} from "./scan";

const compact = (text: string) => text.replace(/\s/g, "");

function checkChapter(
  project: Project,
  { design }: TypesetBook,
  index: number,
  actual: Paragraph[],
) {
  const chapter = project.chapters[index];
  const entries = entriesOf(chapter);
  const count = project.chapters.length;
  const matches = (when: Parameters<typeof matchesChapter>[0]) =>
    matchesChapter(when, chapter, index, count);
  const section = design.sections.find((item) => matches(item.when));
  const omitted = new Set<number>();
  const replaced = new Set<number>();
  for (const rule of design.rules) {
    const { when, do: effect } = rule;
    if (
      (!effect.omit && !effect.replace) ||
      (when.section && section?.name !== when.section) ||
      !matches(when.chapter)
    )
      continue;
    for (const i of matchRule(when, entries)) {
      const { text } = entries[i];
      if (effect.replace && isSymbols(text)) replaced.add(i);
      if (effect.omit && mayOmit(project, chapter, index, i, text, true))
        omitted.add(i);
    }
  }
  let cursor = 0;
  for (const [i, { block, text }] of entries.entries()) {
    const paragraph = actual[cursor];
    if (paragraph?.id !== blockElementId(block.id)) {
      if (omitted.has(i) && !replaced.has(i)) continue;
      throw new Problem(
        `「${chapter.title}」第 ${i + 1} 段缺失或顺序有误，请检查排版。`,
      );
    }
    if (!replaced.has(i) && compact(paragraph.text) !== compact(text))
      throw new Problem(
        `「${chapter.title}」第 ${i + 1} 段与原文不符，请检查排版。`,
      );
    cursor++;
  }
  if (cursor !== actual.length)
    throw new Problem(`「${chapter.title}」有多余段落，请检查排版。`);
}

async function inspect(
  archive: ReturnType<typeof openArchive>,
  { project }: Book,
  set: TypesetBook,
  checkpoint: Checkpoint,
  progress: (done: number) => void,
) {
  const {
    items,
    spine,
    guide,
    nav,
    ncx,
    cover,
    coverMeta,
    read,
    binary,
    link,
    fragments,
  } = await readManifest(archive, checkpoint);
  async function scan(id: string, root: string) {
    const { path, ids } = items.get(id)!;
    return scanDocument(await read(path), checkpoint, root, ids, (url) =>
      link(path, url),
    );
  }
  const navPage = await scan(nav, "html");
  if (navPage.paragraphs.length)
    throw new Problem("目录中出现了正文，请检查排版后重新导出。");
  const navTitles = navPage.titles;
  const ncxTitles = (await scan(ncx, "ncx")).titles;
  for (const { id, mime, path } of items.values()) {
    if (mime === "image/svg+xml") await scan(id, "svg");
    if (mime === "text/css") {
      for (const url of cssLinks(await read(path))) link(path, url);
    }
  }
  let at = 0;
  if (project.coverId) {
    const asset = project.assets.find((a) => a.id === project.coverId);
    const image = items.get(cover);
    const page = spine[at++];
    const coverPage = await scan(page, "html");
    if (
      !asset ||
      !image ||
      coverMeta !== cover ||
      image.mime !== asset.mime ||
      items.get(page)?.path !== guide.get("cover") ||
      coverPage.paragraphs.length ||
      !coverPage.images.has(image.path) ||
      (await sha256(await binary(image.path))) !== asset.sha256
    )
      throw new Problem("封面缺失或已损坏，请重新选择封面。");
  }
  const orderProblem = "章节缺失或顺序有误，请检查目录后重新导出。";
  const fields = titlePageFields(project, set.design);
  let chapter = 0;
  let done = 0;
  const pages = [
    ...set.pages.filter((p) => p.front),
    null,
    ...set.pages.filter((p) => !p.front),
  ];
  for (const page of pages) {
    const id = spine[at++];
    if (!page) {
      if (id !== nav) throw new Problem(orderProblem);
      continue;
    }
    if (id !== page.id) throw new Problem(orderProblem);
    const path = items.get(id)!.path;
    if (
      page.toc &&
      [navTitles, ncxTitles].some(
        (titles) => !titles.get(path)?.has(page.title.trim()),
      )
    )
      throw new Problem(
        `目录中找不到「${page.title}」，请检查章节标题和排版。`,
      );

    const { paragraphs } = await scan(id, "html");
    let part = 2;
    while (spine[at] === `${id}.${part}`) {
      const next = await scan(spine[at++], "html");
      for (const paragraph of next.paragraphs) paragraphs.push(paragraph);
      part++;
    }
    if (page.chapterId) {
      // The compiler can drop a front section which only repeats a title page.
      while (
        chapter < project.chapters.length &&
        project.chapters[chapter].id !== page.chapterId
      )
        checkChapter(fields, set, chapter++, []);
      if (chapter === project.chapters.length) throw new Problem(orderProblem);
      checkChapter(fields, set, chapter++, paragraphs);
    } else if (paragraphs.length) throw new Problem(orderProblem);
    progress(++done);
    await checkpoint();
  }
  if (at !== spine.length) throw new Problem(orderProblem);
  while (chapter < project.chapters.length)
    checkChapter(fields, set, chapter++, []);
  if (fragments.some(({ item, fragment }) => !item.ids.has(fragment)))
    throw new Problem(brokenLink);
}

export async function checkPackage(
  bytes: Uint8Array,
  book: Book,
  set: TypesetBook,
  checkpoint: Checkpoint,
  progress: (done: number) => void,
): Promise<string[]> {
  const reader = openArchive(bytes);
  try {
    await inspect(reader, book, set, checkpoint, progress);
    return [];
  } catch (error) {
    return [
      error instanceof Problem ? error.message : "无法读取 EPUB，请重新导出。",
    ];
  } finally {
    await reader.close();
  }
}

export function verifyEpub(bytes: Uint8Array, book: Book): Promise<string[]> {
  return checkPackage(
    bytes,
    book,
    typeset(book.project, designFor(book.project)),
    batches(),
    () => {},
  );
}
