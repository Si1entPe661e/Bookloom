import type { Asset, Project } from "../book/model";
import { entriesOf, inlineArt, designCss, typeset, type Page } from "./compile";
import type { Design } from "./design";
import { contrast } from "./theme";

// Draws a page the way a reader would see it, so that Codex can look at its
// own work. The page is laid out in a hidden frame to measure it, and drawn
// through an SVG image, which cannot run anything or load anything.

export interface Snapshot {
  title: string;
  // JPEG data URL.
  image: string;
  findings: string[];
}
const WIDTH = 480,
  HEIGHT = 680,
  PADDING = 34,
  SIZE = 17;

// Finds the page a name stands for: a page file, "volume", "chapter", a
// chapter number, a section name or part of a title.
export function findPage(
  project: Project,
  pages: Page[],
  name: string,
): Page | undefined {
  const target = name.trim().replace(/^page-/, "");
  const file = target.replace(/\.html$/, "");
  if (target === "chapter" || target === "chapter.html") {
    const plain = pages.filter(
      (page) => page.kind === "chapter" && page.body === "page-chapter",
    );
    return (
      plain.find((page) => {
        const chapter = project.chapters.find((c) => c.id === page.chapterId);
        return (
          !!chapter &&
          entriesOf(chapter).length > 7 &&
          /\s|第/.test(chapter.title)
        );
      }) ||
      plain[0] ||
      pages.find((page) => page.kind === "chapter")
    );
  }
  if (file === "volume") return pages.find((page) => page.kind === "volume");
  const number = /^(?:chapter[: ]*)?(\d+)$/.exec(target)?.[1];
  if (number) {
    const chapter = project.chapters[Number(number) - 1];
    return chapter && pages.find((page) => page.chapterId === chapter.id);
  }
  return (
    pages.find((page) => page.id === `p-${file}`) ||
    pages.find((page) => page.body.split(" ").includes(`page-${file}`)) ||
    pages.find((page) => page.title.includes(target))
  );
}

const blobUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

// A picture small enough to travel inside the drawing.
async function smallPicture(bytes: Uint8Array, mime: string) {
  const bitmap = await createImageBitmap(
    new Blob([new Uint8Array(bytes)], { type: mime }),
  );
  const scale = Math.min(1, 900 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL("image/jpeg", 0.8);
}

const hexOf = (color: string) => {
  const parts = color.match(/[\d.]+/g)?.map(Number);
  if (!parts || parts.length < 3 || parts[3] === 0) return "";
  return `#${parts
    .slice(0, 3)
    .map((value) => Math.round(value).toString(16).padStart(2, "0"))
    .join("")}`;
};
function measure(doc: Document): string[] {
  const findings: string[] = [];
  const view = doc.defaultView!;
  const limit = WIDTH - 4;
  const wide = new Set<string>();
  const faint = new Set<string>();
  for (const element of Array.from(doc.body.querySelectorAll("*"))) {
    const box = element.getBoundingClientRect();
    if (!box.width && !box.height) continue;
    const label =
      element.localName +
      (element.getAttribute("class")
        ? `.${element.getAttribute("class")!.split(/\s+/)[0]}`
        : "");
    if (box.right > limit + 2 || box.left < 2) wide.add(label);
    const own = Array.from(element.childNodes).some(
      (node) => node.nodeType === 3 && node.nodeValue?.trim(),
    );
    if (!own) continue;
    const style = view.getComputedStyle(element);
    let back = "";
    for (let el: Element | null = element; el && !back; el = el.parentElement)
      back = hexOf(view.getComputedStyle(el).backgroundColor);
    const ink = hexOf(style.color);
    if (ink && back && contrast(ink, back) < 3)
      faint.add(`${label}（${contrast(ink, back).toFixed(1)}）`);
    if (/^h[1-6]$/.test(element.localName)) {
      const lines = Math.round(box.height / parseFloat(style.lineHeight));
      if (lines > 2) findings.push(`标题 ${label} 折成了 ${lines} 行`);
    }
  }
  if (wide.size)
    findings.push(`超出页面宽度：${[...wide].slice(0, 6).join("、")}`);
  if (faint.size)
    findings.push(`文字和底色太接近：${[...faint].slice(0, 6).join("、")}`);
  return findings;
}

export async function snapshotPage(
  project: Project,
  pictures: Record<string, Uint8Array>,
  design: Design,
  name: string,
  paragraph?: string,
): Promise<Snapshot | undefined> {
  const { pages } = typeset(project, design);
  const page = findPage(project, pages, name);
  if (!page) return undefined;
  const art = inlineArt(design);
  const wanted = new Map<string, Asset>();
  page.html({ picture: (asset) => (wanted.set(asset.id, asset), ""), art });
  const urls = new Map<string, string>();
  for (const asset of [...wanted.values()].slice(0, 12))
    if (pictures[asset.id])
      urls.set(asset.id, await smallPicture(pictures[asset.id], asset.mime));
  const body = page.html({
    picture: (asset) => urls.get(asset.id) || "data:,",
    art,
  });
  const css = `${designCss(design, art)}
html { background-color: ${design.theme.paper}; }
body { box-sizing: border-box; width: ${WIDTH}px; min-height: ${HEIGHT}px; margin: 0; padding: ${PADDING}px; font-size: ${SIZE * design.theme.size}px !important; }`;
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-same-origin");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.style.cssText = `position:fixed;left:-10000px;top:0;width:${WIDTH}px;height:${HEIGHT}px;border:0;visibility:hidden`;
  const loaded = new Promise((resolve) =>
    frame.addEventListener("load", resolve, { once: true }),
  );
  frame.srcdoc = `<!doctype html><meta charset="utf-8"><style>${css.replace(/<\//g, "<\\/")}</style><body class="${page.body}">${body}</body>`;
  document.body.append(frame);
  try {
    await loaded;
    const doc = frame.contentDocument!;
    const findings = measure(doc);
    const target =
      paragraph && doc.querySelector(`[id^="b-${CSS.escape(paragraph)}"]`);
    const top = target
      ? Math.max(0, target.getBoundingClientRect().top - 160)
      : 0;
    if (paragraph && !target) findings.push(`这一页没有段落 ${paragraph}`);
    const xhtml = new XMLSerializer().serializeToString(doc.body);
    const back =
      hexOf(doc.defaultView!.getComputedStyle(doc.body).backgroundColor) ||
      design.theme.paper;
    // Inside foreignObject the page is a div, so body rules move to it.
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}"><foreignObject x="0" y="${-top}" width="${WIDTH}" height="${Math.max(HEIGHT, doc.documentElement.scrollHeight)}"><html xmlns="http://www.w3.org/1999/xhtml"><head><style>${css.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</style></head>${xhtml}</html></foreignObject></svg>`;
    const image = new Image();
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = WIDTH * 1.5;
    canvas.height = HEIGHT * 1.5;
    const context = canvas.getContext("2d")!;
    context.fillStyle = back;
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.scale(1.5, 1.5);
    context.drawImage(image, 0, 0);
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (value) => (value ? resolve(value) : reject(new Error("无法绘制页面"))),
        "image/jpeg",
        0.85,
      ),
    );
    return { title: page.title, image: await blobUrl(blob), findings };
  } finally {
    frame.remove();
  }
}
