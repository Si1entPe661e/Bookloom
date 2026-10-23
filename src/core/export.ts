import JSZip from "jszip";
import { newId, sha256, type Project, type Workspace } from "./model";
import { bookCss, chapterHtml, designFor } from "./templates";
import { assetAllowedAt, resolvePosition, validateAssets } from "./media";
import {
  activeLayout,
  layoutCss,
  layoutDocuments,
  layoutTextIssue,
  navigationTree,
  type LayoutDocument,
  type NavNode,
} from "./layout";

export interface ExportOptions {
  chapterIds?: string[];
  assetBytes?: Record<string, Uint8Array>;
}
export interface ExportIssue {
  level: "error" | "warning";
  message: string;
  chapterId?: string;
}

export function exportMedia(project: Project, options: ExportOptions = {}) {
  const chapterIds = new Set(
    options.chapterIds || project.chapters.map((chapter) => chapter.id),
  );
  const illustrations = project.illustrations.filter((item) =>
    chapterIds.has(
      resolvePosition(project, item.position)?.chapterId ||
        item.position.chapterId,
    ),
  );
  const ids = new Set(illustrations.map((item) => item.assetId));
  if (project.coverAssetId) ids.add(project.coverAssetId);
  return {
    illustrations,
    assets: project.assets.filter((asset) => ids.has(asset.id)),
  };
}
// Characters XML 1.0 cannot carry, unpaired surrogates, and U+FFFD from a failed decode.
const invalidCharacters =
  /[\x00-\x08\x0b\x0c\x0e-\x1f\uFFFD\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
export function checkExport(
  project: Project,
  options: ExportOptions = {},
): ExportIssue[] {
  const chapters = options.chapterIds
    ? project.chapters.filter((chapter) =>
        options.chapterIds!.includes(chapter.id),
      )
    : project.chapters;
  const issues: ExportIssue[] = [];
  if (!project.title.trim())
    issues.push({ level: "error", message: "请填写书名。" });
  if (!chapters.length)
    issues.push({ level: "error", message: "请选择至少一个章节。" });
  if (!project.author.trim())
    issues.push({
      level: "warning",
      message: "尚未填写作者，成品将不包含作者信息。",
    });
  for (const chapter of chapters) {
    if (!chapter.title.trim())
      issues.push({
        level: "error",
        message: "章节标题为空。",
        chapterId: chapter.id,
      });
    if (!chapter.blocks.some((block) => block.text.trim()))
      issues.push({
        level: "warning",
        message: `「${chapter.title}」没有正文，请检查是否需要合并章节。`,
        chapterId: chapter.id,
      });
    if (
      [
        chapter.title,
        chapter.volume,
        ...chapter.blocks.map((b) => b.text),
      ].some((text) => invalidCharacters.test(text))
    )
      issues.push({
        level: "error",
        message: `「${chapter.title}」含乱码或无效字符，请检查原文编码。`,
        chapterId: chapter.id,
      });
  }
  if (
    invalidCharacters.test(project.title) ||
    invalidCharacters.test(project.author)
  )
    issues.push({
      level: "error",
      message: "书名或作者含无效字符，请修改后导出。",
    });
  if (
    !chapters.some((chapter) =>
      chapter.blocks.some((block) => block.text.trim()),
    )
  )
    issues.push({ level: "error", message: "导出范围没有正文。" });
  issues.push(
    ...project.importWarnings.map((message) => ({
      level: "warning" as const,
      message,
    })),
  );
  const media = exportMedia(project, options);
  for (const asset of media.assets) {
    if (asset.review !== "confirmed" || asset.knowledge === "unreviewed")
      issues.push({
        level: "error",
        message: `图片「${asset.name}」尚未确认使用和剧情范围。`,
      });
    if (
      asset.id === project.coverAssetId &&
      !assetAllowedAt(project, asset, null)
    )
      issues.push({
        level: "error",
        message: "封面包含阅读前尚未揭示的信息，请更换封面或选择完整设定模式。",
      });
  }
  if (
    project.coverAssetId &&
    !media.assets.some((asset) => asset.id === project.coverAssetId)
  )
    issues.push({ level: "error", message: "封面资源缺失。" });
  if (project.layout.active && !activeLayout(project))
    issues.push({
      level: "warning",
      message: "排版方案无法使用，将按默认样式导出。",
    });
  for (const item of media.illustrations) {
    const asset = project.assets.find((asset) => asset.id === item.assetId);
    const location = resolvePosition(project, item.position);
    if (
      invalidCharacters.test(item.caption) ||
      invalidCharacters.test(item.alt)
    )
      issues.push({
        level: "error",
        message: "插图说明或替代文字含无效字符，请修改后导出。",
        chapterId: location?.chapterId || item.position.chapterId,
      });
    if (!asset || !location)
      issues.push({
        level: "error",
        message: "插图资源或插入位置缺失，请检查插图。",
        chapterId: item.position.chapterId,
      });
    else {
      if (!assetAllowedAt(project, asset, item.position))
        issues.push({
          level: "error",
          message: "插图的位置早于其剧情范围，请移动图片或重新审阅。",
          chapterId: location.chapterId,
        });
      if (
        item.review !== "confirmed" ||
        item.anchorText !== location.block?.text
      )
        issues.push({
          level: "error",
          message: "插图或其依据的正文需要复查，请确认后导出。",
          chapterId: location.chapterId,
        });
    }
  }
  return issues;
}

export async function generateEpub(
  project: Project,
  options: ExportOptions = {},
): Promise<Uint8Array> {
  const errors = checkExport(project, options).filter(
    (issue) => issue.level === "error",
  );
  if (errors.length)
    throw new Error(errors.map((issue) => issue.message).join("\n"));
  const media = exportMedia(project, options);
  await validateAssets(
    { ...project, assets: media.assets, exports: [] },
    options.assetBytes,
  );
  const { default: imported } = await import("epub-gen-memory/bundle");
  // This UMD bundle exposes a nested default in browser bundlers, while Node unwraps it.
  const epub =
    typeof imported === "function"
      ? imported
      : (imported as unknown as { default: typeof imported }).default;
  const chapters = options.chapterIds
    ? project.chapters.filter((chapter) =>
        options.chapterIds!.includes(chapter.id),
      )
    : project.chapters;
  const layout = activeLayout(project);
  // With a layout plan, the model's decisions add title, introduction and
  // volume pages around the chapters; without one, each chapter is one page.
  const pages = layout
    ? layoutDocuments(project, layout.plan, chapters, layout.lastChapterId)
    : undefined;
  const documents: Pick<
    LayoutDocument,
    "title" | "html" | "chapterId" | "filename" | "beforeToc" | "excludeFromToc"
  >[] =
    pages ||
    chapters.map((chapter) => ({
      title: chapter.title,
      html: chapterHtml(chapter, designFor(project)),
      chapterId: chapter.id,
      filename: "",
    }));
  const blob = await epub(
    {
      title: project.title,
      author: project.author || [],
      lang: project.language,
      version: 3,
      tocTitle: "目录",
      numberChaptersInTOC: false,
      prependChapterTitles: false,
      css: layout ? layoutCss(layout.plan) : bookCss(project),
      verbose: false,
      publisher: "",
      date: project.createdAt.slice(0, 10),
    },
    documents.map((document) => ({
      title: document.title,
      content: document.html,
      ...(document.filename && { filename: document.filename }),
      ...(document.beforeToc && { beforeToc: true }),
      ...(document.excludeFromToc && { excludeFromToc: true }),
    })),
  );
  // The upstream template inserts a copyright assertion even when none was supplied.
  // Remove that assertion and empty author metadata; Bookloom cannot infer source rights.
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  const opfPath = Object.keys(zip.files).find((path) => path.endsWith(".opf"))!;
  const opf = new DOMParser().parseFromString(
    await zip.file(opfPath)!.async("string"),
    "application/xml",
  );
  if (opf.querySelector("parsererror") || !opf.querySelector("metadata"))
    throw new Error(
      "EPUB 书籍信息生成失败，请检查书名、作者和语言中的特殊字符。",
    );
  // The upstream template declares English on the package element.
  opf.documentElement.setAttributeNS(
    "http://www.w3.org/XML/1998/namespace",
    "xml:lang",
    project.language,
  );
  for (const element of Array.from(
    opf.getElementsByTagNameNS("http://purl.org/dc/elements/1.1/", "rights"),
  ))
    element.remove();
  opf
    .querySelectorAll('meta[property="dcterms:rights"]')
    .forEach((element) => element.remove());
  if (!project.author.trim()) {
    Array.from(
      opf.getElementsByTagNameNS("http://purl.org/dc/elements/1.1/", "creator"),
    ).forEach((element) => element.remove());
    opf
      .querySelectorAll('meta[refines="#creator"]')
      .forEach((element) => element.remove());
  }
  for (const element of Array.from(opf.querySelector("metadata")!.children)) {
    if (!element.textContent?.trim()) element.remove();
  }
  const directory = opfPath.slice(0, opfPath.lastIndexOf("/") + 1);
  const imageHref = (id: string) =>
    `images/bookloom-${id}.${project.assets.find((asset) => asset.id === id)!.mime === "image/png" ? "png" : "jpg"}`;
  const manifest = opf.querySelector("manifest")!;
  for (const asset of media.assets) {
    const href = imageHref(asset.id);
    zip.file(directory + href, options.assetBytes![asset.id]);
    const item = opf.createElementNS("http://www.idpf.org/2007/opf", "item");
    item.setAttribute("id", `bookloom-image-${asset.id}`);
    item.setAttribute("href", href);
    item.setAttribute("media-type", asset.mime);
    if (asset.id === project.coverAssetId)
      item.setAttribute("properties", "cover-image");
    manifest.append(item);
  }
  const manifestItems = new Map(
    Array.from(manifest.children, (item) => [item.getAttribute("id"), item]),
  );
  const contentItems =
    media.illustrations.length || layout
      ? [...opf.querySelectorAll("spine > itemref")]
          .map((item) => manifestItems.get(item.getAttribute("idref"))!)
          .filter(
            (item) =>
              !item.getAttribute("properties")?.split(" ").includes("nav"),
          )
      : [];
  const illustrationsByChapter = new Map<string, typeof media.illustrations>();
  for (const item of media.illustrations) {
    const chapterId = resolvePosition(project, item.position)!.chapterId;
    const list = illustrationsByChapter.get(chapterId) || [];
    list.push(item);
    illustrationsByChapter.set(chapterId, list);
  }
  for (let i = 0; i < documents.length; i++) {
    const illustrations =
      illustrationsByChapter.get(documents[i].chapterId || "") || [];
    if (!illustrations.length) continue;
    const path = directory + contentItems[i].getAttribute("href");
    const document = new DOMParser().parseFromString(
      await zip.file(path)!.async("string"),
      "application/xhtml+xml",
    );
    const body = document.querySelector("body")!;
    const previousAtAnchor = new Map<string, Element>();
    for (const item of illustrations) {
      const figure = document.createElementNS(
        "http://www.w3.org/1999/xhtml",
        "figure",
      );
      figure.setAttribute("id", `illustration-${item.id}`);
      const image = document.createElementNS(
        "http://www.w3.org/1999/xhtml",
        "img",
      );
      image.setAttribute(
        "src",
        relativeHref(path, directory + imageHref(item.assetId)),
      );
      image.setAttribute("alt", item.alt || "插图");
      figure.append(image);
      if (item.caption) {
        const caption = document.createElementNS(
          "http://www.w3.org/1999/xhtml",
          "figcaption",
        );
        caption.textContent = item.caption;
        figure.append(caption);
      }
      if (item.position.blockId) {
        const anchor = document.querySelector(
          `[id="b-${item.position.blockId}"]`,
        );
        if (!anchor) throw new Error("插图位置未进入成品，请检查章节结构。");
        const key = `${item.position.blockId}:${item.position.edge}`;
        const previous = previousAtAnchor.get(key);
        if (previous) previous.after(figure);
        else if (item.position.edge === "before") anchor.before(figure);
        else anchor.after(figure);
        previousAtAnchor.set(key, figure);
      } else if (item.position.edge === "before") {
        const previous = previousAtAnchor.get("start");
        if (previous) previous.after(figure);
        else body.prepend(figure);
        previousAtAnchor.set("start", figure);
      } else body.append(figure);
    }
    zip.file(path, new XMLSerializer().serializeToString(document));
  }
  if (pages) {
    for (let i = 0; i < pages.length; i++) {
      if (pages[i].kind === "title") continue;
      const path = directory + contentItems[i].getAttribute("href");
      const issue = layoutTextIssue(
        new DOMParser().parseFromString(
          await zip.file(path)!.async("string"),
          "application/xhtml+xml",
        ),
        pages[i],
      );
      if (issue) throw new Error(`排版校验未通过：${issue}`);
    }
    await nestNavigation(zip, opf, directory, pages);
  }
  zip.file(opfPath, new XMLSerializer().serializeToString(opf));
  zip.file("mimetype", "application/epub+zip", { compression: "STORE" });
  const bytes = await zip.generateAsync({
    type: "uint8array",
    compression: "DEFLATE",
  });
  await validateEpub(bytes, documents.length);
  return bytes;
}

const XHTML = "http://www.w3.org/1999/xhtml",
  NCX = "http://www.daisy.org/z3986/2005/ncx/";
// The upstream navigation is flat; volumes become parent entries in both the
// EPUB 3 navigation document and the NCX that older readers use.
async function nestNavigation(
  zip: JSZip,
  opf: Document,
  directory: string,
  pages: LayoutDocument[],
) {
  const tree = navigationTree(pages);
  const item = (predicate: (item: Element) => boolean) =>
    [...opf.querySelectorAll("manifest > item")].find(predicate);
  const navItem = item(
    (i) => !!i.getAttribute("properties")?.split(" ").includes("nav"),
  );
  const ncxItem = item(
    (i) => i.getAttribute("media-type") === "application/x-dtbncx+xml",
  );
  if (navItem) {
    const path = directory + navItem.getAttribute("href");
    const document = new DOMParser().parseFromString(
      await zip.file(path)!.async("string"),
      "application/xhtml+xml",
    );
    const list = document
      .getElementsByTagNameNS(XHTML, "nav")[0]
      ?.getElementsByTagNameNS(XHTML, "ol")[0];
    if (list) {
      const build = (nodes: NavNode[]) => {
        const ol = document.createElementNS(XHTML, "ol");
        for (const node of nodes) {
          const li = document.createElementNS(XHTML, "li");
          const a = document.createElementNS(XHTML, "a");
          a.setAttribute("href", node.href || "");
          a.textContent = node.title;
          li.append(a);
          if (node.children.length) li.append(build(node.children));
          ol.append(li);
        }
        return ol;
      };
      list.replaceWith(build(tree));
      zip.file(path, new XMLSerializer().serializeToString(document));
    }
  }
  if (ncxItem) {
    const path = directory + ncxItem.getAttribute("href");
    const document = new DOMParser().parseFromString(
      await zip.file(path)!.async("string"),
      "application/xml",
    );
    const map = document.getElementsByTagNameNS(NCX, "navMap")[0];
    if (map) {
      const tocPoint = [...map.getElementsByTagNameNS(NCX, "navPoint")].find(
        (point) =>
          point
            .getElementsByTagNameNS(NCX, "content")[0]
            ?.getAttribute("src") === navItem?.getAttribute("href"),
      );
      const before = new Set(
        pages.filter((p) => p.beforeToc).map((p) => p.filename),
      );
      // Entries for the same file share a play order, as the NCX format requires.
      const orders = new Map<string, number>();
      let id = 0,
        depth = 0;
      const point = (title: string, href: string, level: number) => {
        depth = Math.max(depth, level);
        if (!orders.has(href)) orders.set(href, orders.size + 1);
        const element = document.createElementNS(NCX, "navPoint");
        element.setAttribute("id", `bl-nav-${++id}`);
        element.setAttribute("playOrder", String(orders.get(href)));
        const label = document.createElementNS(NCX, "navLabel");
        const text = document.createElementNS(NCX, "text");
        text.textContent = title;
        label.append(text);
        const content = document.createElementNS(NCX, "content");
        content.setAttribute("src", href);
        element.append(label, content);
        return element;
      };
      const build = (parent: Element, nodes: NavNode[], level: number) => {
        for (const node of nodes) {
          const element = point(node.title, node.href || "", level);
          build(element, node.children, level + 1);
          parent.append(element);
        }
      };
      while (map.firstChild) map.firstChild.remove();
      const leading = tree.filter((node) => before.has(node.href || ""));
      build(map, leading, 1);
      if (tocPoint)
        map.append(
          point(
            tocPoint.getElementsByTagNameNS(NCX, "text")[0]?.textContent ||
              "目录",
            tocPoint
              .getElementsByTagNameNS(NCX, "content")[0]
              .getAttribute("src")!,
            1,
          ),
        );
      build(
        map,
        tree.filter((node) => !leading.includes(node)),
        1,
      );
      document
        .querySelector('meta[name="dtb:depth"]')
        ?.setAttribute("content", String(depth));
      zip.file(path, new XMLSerializer().serializeToString(document));
    }
  }
}

function relativeHref(from: string, to: string) {
  const base = from.split("/").slice(0, -1);
  const destination = to.split("/");
  while (base.length && destination.length && base[0] === destination[0]) {
    base.shift();
    destination.shift();
  }
  return "../".repeat(base.length) + destination.join("/");
}

// A fast structural check. EPUBCheck is still the independent release/CI validator.
export async function validateEpub(
  bytes: Uint8Array,
  expectedChapters: number,
): Promise<void> {
  const zip = await JSZip.loadAsync(bytes);
  if ((await zip.file("mimetype")?.async("string")) !== "application/epub+zip")
    throw new Error("EPUB 类型校验失败。");
  const containerText = await zip
    .file("META-INF/container.xml")
    ?.async("string");
  if (!containerText) throw new Error("EPUB 缺少容器信息。");
  const parse = (text: string) => {
    const document = new DOMParser().parseFromString(text, "application/xml");
    if (document.querySelector("parsererror"))
      throw new Error("EPUB XML 结构校验失败。");
    return document;
  };
  const container = parse(containerText);
  const path = container.querySelector("rootfile")?.getAttribute("full-path");
  const opfText = path ? await zip.file(path)?.async("string") : undefined;
  if (!opfText || !path) throw new Error("EPUB 缺少书籍清单。");
  const opf = parse(opfText);
  const items = Array.from(opf.querySelectorAll("manifest > item"));
  const spine = Array.from(opf.querySelectorAll("spine > itemref"));
  const contentIds = new Set(
    items
      .filter(
        (item) =>
          item.getAttribute("media-type") === "application/xhtml+xml" &&
          !item.getAttribute("properties")?.split(" ").includes("nav"),
      )
      .map((item) => item.getAttribute("id")),
  );
  if (
    spine.filter((item) => contentIds.has(item.getAttribute("idref")))
      .length !== expectedChapters
  )
    throw new Error("EPUB 章节数量校验失败。");
  if (
    spine.some(
      (item) =>
        !items.some(
          (resource) =>
            resource.getAttribute("id") === item.getAttribute("idref"),
        ),
    )
  )
    throw new Error("EPUB 阅读顺序引用了缺失章节。");
  if (
    !items.some((item) =>
      item.getAttribute("properties")?.split(" ").includes("nav"),
    )
  )
    throw new Error("EPUB 缺少导航目录。");
  const directory = path.includes("/")
    ? path.slice(0, path.lastIndexOf("/") + 1)
    : "";
  for (const item of items) {
    const href = item.getAttribute("href");
    const resource = href && zip.file(directory + decodeURIComponent(href));
    if (!resource) throw new Error(`EPUB 资源缺失：${href}`);
    if (item.getAttribute("media-type") === "application/xhtml+xml") {
      const document = parse(await resource.async("string"));
      for (const image of document.querySelectorAll("img")) {
        const url = new URL(
          image.getAttribute("src") || "",
          `https://bookloom.invalid/${directory + href}`,
        );
        if (
          url.origin !== "https://bookloom.invalid" ||
          !zip.file(decodeURIComponent(url.pathname.slice(1)))
        )
          throw new Error("EPUB 插图资源缺失。");
      }
    }
  }
}

export async function exportSnapshot(
  project: Project,
  fileName: string,
  options: ExportOptions = {},
) {
  const chapters = project.chapters.filter(
    (chapter) => !options.chapterIds || options.chapterIds.includes(chapter.id),
  );
  const media = exportMedia(project, options);
  return {
    id: newId(),
    at: new Date().toISOString(),
    fileName,
    chapterIds: chapters.map((chapter) => chapter.id),
    title: project.title,
    author: project.author,
    templateId: project.templateId,
    typography: { ...project.typography },
    stylePack: project.stylePack
      ? structuredClone(project.stylePack)
      : undefined,
    assetSnapshot: structuredClone(media.assets),
    illustrationSnapshot: structuredClone(media.illustrations),
    coverAssetId: project.coverAssetId,
    spoilerMode: project.spoilerMode,
    layoutRecordId: activeLayout(project)?.record.id,
    contentHash: await sha256(
      new TextEncoder().encode(
        JSON.stringify({
          chapters,
          typography: project.typography,
          templateId: project.templateId,
          spoilerMode: project.spoilerMode,
          stylePack: project.stylePack,
          assets: media.assets.map((asset) => ({
            id: asset.id,
            sha256: asset.sha256,
          })),
          illustrations: media.illustrations,
          layout: activeLayout(project)?.plan,
        }),
      ),
    ),
    contentSnapshot: structuredClone(chapters),
  };
}
// Records a finished export on the workspace that is current after saving.
export function recordExport(
  latest: Workspace | undefined,
  exported: Workspace,
  snapshot: Project["exports"][number],
): Workspace | undefined {
  if (latest?.project.id !== exported.project.id) return undefined;
  return {
    ...latest,
    project: {
      ...latest.project,
      updatedAt: snapshot.at,
      exports: [...latest.project.exports, snapshot],
    },
  };
}
