import { createStore } from "../../app/store";
import type { Book, DesignFiles, Point, Project } from "../../book/model";
import { readable, searchBook } from "../../codex/book-tools";
import { liveLinks } from "../../reading/live-book";
import { fontFaces } from "../../reading/look";
import type { SearchGroup, TocEntry } from "../../reading/reader";
import type { Selection } from "../../typeset/agent/turn";
import {
  contents,
  designCss,
  typeset,
  type NavEntry,
  type Page,
} from "../../typeset/compile";
import { artUrl } from "../../typeset/art";
import { designOf, type Design } from "../../typeset/design";

// The book as sheets of paper. One frame stays open the whole time: a change of
// colours or type only replaces its style, a change of text only its body, so
// nothing blinks and the place on the page is kept.
export const WIDTH = 480;
export const HEIGHT = 680;
const PADDING = 34;
const SIZE = 17;

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}
export type PickKind = "text" | "title" | "figure" | "volume" | "part";
export interface Picked extends Selection {
  kind: PickKind;
  figureId?: string;
  // How to find the element again after the page changed.
  path: string;
  rect: Rect | null;
}
interface SheetState {
  page?: Page;
  toc: TocEntry[];
  // Sheet on the left, and how many the page has.
  at: number;
  total: number;
  // One or two sheets side by side.
  shown: number;
  scale: number;
  hover: Rect | null;
  picked: Picked | null;
}

const flatten = (entries: NavEntry[], depth = 0): TocEntry[] =>
  entries.flatMap((entry) => [
    {
      label: entry.title,
      href: entry.page || "",
      depth,
      subitems: entry.children.length ? [] : null,
    } as TocEntry,
    ...flatten(entry.children, depth + 1),
  ]);
const parts = "h1, h2, h3, h4, p, li, blockquote, img, .made, header, footer";

export class Sheet {
  readonly state = createStore<SheetState>({
    toc: [],
    at: 0,
    total: 1,
    shown: 1,
    scale: 1,
    hover: null,
    picked: null,
  });
  private stage?: HTMLElement;
  private frame?: HTMLIFrameElement;
  private ready?: Promise<Document>;
  private observer?: ResizeObserver;
  private room = { width: 0, height: 0 };
  private wanted?: { book: Book; files: DesignFiles };
  private pages: Page[] = [];
  private tocKey?: unknown;
  private html = "";
  private css = "";
  private drawing = 0;
  private place: Point | null = null;

  mount(stage: HTMLElement, frame: HTMLIFrameElement) {
    this.stage = stage;
    this.frame = frame;
    this.html = this.css = "";
    this.ready = new Promise((resolve) => {
      frame.addEventListener("load", () => resolve(frame.contentDocument!), {
        once: true,
      });
      frame.srcdoc =
        '<!doctype html><html lang="zh"><head><meta charset="utf-8"><style></style></head><body></body></html>';
    });
    this.observer = new ResizeObserver(([entry]) => {
      this.room = entry.contentRect;
      this.fit();
    });
    this.observer.observe(stage);
    void this.draw();
  }
  unmount() {
    this.observer?.disconnect();
    this.stage = this.frame = this.ready = undefined;
  }

  show(book: Book, files: DesignFiles) {
    const before = this.wanted;
    this.wanted = { book, files };
    if (before?.book.project === book.project && before.files === files) return;
    const { pages } = typeset(book.project, designOf(files));
    this.pages = pages;
    const key = pages.map((page) => page.id + page.title).join();
    if (key !== this.tocKey) {
      this.tocKey = key;
      this.state.set({ toc: flatten(contents(pages)) });
    }
    const page = this.state.get().page;
    const place = page ? null : this.place;
    this.state.set({
      page:
        pages.find((item) => item.id === page?.id) ||
        pages.find(
          (item) => !!page?.chapterId && item.chapterId === page.chapterId,
        ) ||
        (this.place && this.pageOf(this.place)) ||
        pages[0],
    });
    void this.draw(place ? { point: place } : undefined);
  }

  private pageOf({ chapterId, blockId }: Point) {
    const { project } = this.wanted!.book;
    const index = project.chapters.findIndex(
      (chapter) =>
        (blockId && chapter.blocks.some((block) => block.id === blockId)) ||
        (!blockId && chapter.id === chapterId),
    );
    // A chapter without a page of its own is part of the next one that has one.
    for (const chapter of project.chapters.slice(Math.max(0, index))) {
      const page = this.pages.find((item) => item.chapterId === chapter.id);
      if (page) return page;
    }
    return undefined;
  }
  private style(design: Design) {
    const { theme } = design;
    return `${fontFaces(theme.bodyFont)}
${designCss(design, (path) => (design.art[path] ? artUrl(design.art[path]) : "data:,"))}
html { height: ${HEIGHT}px; overflow: hidden; background-color: ${theme.paper}; }
body {
  box-sizing: border-box; width: ${WIDTH}px; height: ${HEIGHT}px; margin: 0; padding: ${PADDING}px;
  font-size: ${SIZE * theme.size}px !important;
  column-width: ${WIDTH - PADDING * 2}px; column-gap: ${PADDING * 2}px; column-fill: auto;
  transition: transform 320ms cubic-bezier(0.32, 0.72, 0, 1);
}
img { max-height: ${HEIGHT - PADDING * 2}px; object-fit: contain; }`;
  }

  // Puts the wanted page on the sheets, touching only what differs.
  private async draw(to?: {
    point?: Point | null;
    end?: boolean;
    from?: number;
  }) {
    if (!this.ready || !this.wanted) return;
    const turn = ++this.drawing;
    const { book, files } = this.wanted;
    const { page } = this.state.get();
    if (!page) return;
    const design = designOf(files);
    const css = this.style(design);
    const html = page.html(liveLinks(book, design));
    const doc = await this.ready;
    // Pictures are read before they are shown, so the text does not jump.
    const images = [...html.matchAll(/src="([^"]+)"/g)].map(
      (match) => match[1],
    );
    if (html !== this.html && images.length)
      await Promise.race([
        Promise.all(
          images.map((src) => {
            const image = new Image();
            image.src = src.replace(/&amp;/g, "&");
            return image.decode().catch(() => {});
          }),
        ),
        new Promise((resolve) => setTimeout(resolve, 500)),
      ]);
    if (turn !== this.drawing || !this.frame) return;
    // What is on the left sheet stays there, unless a place was asked for.
    const anchor = to ? null : this.firstVisible(doc);
    if (css !== this.css) doc.head.querySelector("style")!.textContent = css;
    if (doc.body.className !== page.body) doc.body.className = page.body;
    if (html !== this.html) doc.body.innerHTML = html;
    this.css = css;
    this.html = html;
    const total = this.count(doc);
    let at = this.state.get().at;
    if (to) {
      const target =
        to.point?.blockId && doc.getElementById(`b-${to.point.blockId}`);
      at = to.end ? total - 1 : target ? this.columnOf(doc, target) : 0;
    } else if (anchor) {
      const target = doc.getElementById(anchor);
      if (target) at = this.columnOf(doc, target);
    }
    this.state.set({ total });
    this.fit(at, !!to);
    if (to?.from)
      this.frame.animate(
        [
          { opacity: 0, translate: `${to.from * 24}px 0` },
          { opacity: 1, translate: "0 0" },
        ],
        { duration: 260, easing: "cubic-bezier(0.32, 0.72, 0, 1)" },
      );
    this.findAgain(doc);
  }
  private offset(doc: Document) {
    return doc.body.getBoundingClientRect().left;
  }
  private count(doc: Document) {
    const range = doc.createRange();
    range.selectNodeContents(doc.body);
    const { right } = range.getBoundingClientRect();
    return Math.max(1, Math.ceil((right - this.offset(doc) - PADDING) / WIDTH));
  }
  private columnOf(doc: Document, element: Element) {
    const box = element.getClientRects()[0] || element.getBoundingClientRect();
    return Math.max(0, Math.floor((box.left - this.offset(doc) + 1) / WIDTH));
  }
  private firstVisible(doc: Document) {
    const left = this.state.get().at * WIDTH + this.offset(doc);
    if (!this.state.get().at) return null;
    for (const element of Array.from(doc.querySelectorAll('[id^="b-"]')))
      if (element.getBoundingClientRect().right > left + 2) return element.id;
    return null;
  }

  // Sizes the sheets to the room there is and shows the one asked for.
  private fit(at = this.state.get().at, still = false) {
    const { width, height } = this.room;
    if (!this.frame || !width || !height) return;
    const { total } = this.state.get();
    const tall = height - 24;
    const two = total > 1 && width > tall * (WIDTH / HEIGHT) * 1.75;
    const shown = two ? 2 : 1;
    at = Math.min(Math.max(0, at), total - 1);
    if (two) at -= at % 2;
    const scale = Math.min(1.7, tall / HEIGHT, (width - 48) / (WIDTH * shown));
    const { style } = this.frame;
    style.width = `${WIDTH * shown}px`;
    style.height = `${HEIGHT}px`;
    style.transform = `scale(${scale})`;
    const doc = this.frame.contentDocument;
    if (doc?.body) {
      doc.body.style.transitionDuration = still ? "0s" : "";
      doc.body.style.transform = `translateX(${-at * WIDTH}px)`;
    }
    this.state.set({ at, shown, scale, hover: null });
    this.remember();
    if (this.state.get().picked && doc) this.findAgain(doc, at);
  }
  private remember() {
    const { page } = this.state.get();
    const doc = this.frame?.contentDocument;
    const id = doc && this.firstVisible(doc)?.slice(2);
    if (page?.chapterId)
      this.place = { chapterId: page.chapterId, ...(id && { blockId: id }) };
    else if (page) {
      const next = this.pages
        .slice(this.pages.indexOf(page))
        .find((item) => item.chapterId);
      if (next) this.place = { chapterId: next.chapterId! };
    }
  }
  get point() {
    return this.place;
  }

  // A page id, a place in the text, or a found passage written as "b-…".
  go = (target: string | Point, from = 0) => {
    if (typeof target === "object") this.place = target;
    if (!this.wanted) return;
    const point =
      typeof target === "object"
        ? target
        : target.startsWith("b-")
          ? { chapterId: "", blockId: target.slice(2) }
          : null;
    const page = point
      ? this.pageOf(point)
      : this.pages.find((item) => item.id === target);
    if (!page) return;
    this.state.set({ page, picked: null, hover: null });
    void this.draw({ point, from });
  };
  next = () => this.turn(1);
  prev = () => this.turn(-1);
  private turn(step: 1 | -1) {
    const { at, total, shown, page } = this.state.get();
    const to = at + step * shown;
    this.state.set({ picked: null, hover: null });
    if (to >= 0 && to < total) return this.fit(to);
    const next = page && this.pages[this.pages.indexOf(page) + step];
    if (!next) return;
    this.state.set({ page: next, at: 0 });
    void this.draw({ end: step < 0, from: step });
  }
  private wheeled = 0;
  wheel = (event: WheelEvent) => {
    const distance =
      Math.abs(event.deltaY) > Math.abs(event.deltaX)
        ? event.deltaY
        : event.deltaX;
    const now = Date.now();
    if (now - this.wheeled < 380 || Math.abs(distance) < 8) return;
    this.wheeled = now;
    this.turn(distance > 0 ? 1 : -1);
  };

  // What is under the pointer, given in window coordinates.
  private elementAt(x: number, y: number) {
    const doc = this.frame?.contentDocument;
    const box = this.frame?.getBoundingClientRect();
    if (!doc || !box) return null;
    const { scale, page } = this.state.get();
    const element = doc.elementFromPoint(
      (x - box.left) / scale,
      (y - box.top) / scale,
    );
    if (!element || element === doc.body || element === doc.documentElement)
      return null;
    const own = element.closest('[id^="b-"], [id^="f-"]');
    if (own) return own;
    if (page?.kind !== "page") {
      const head = element.closest("header, .chapter-head, .volume-head");
      if (head) return head;
    }
    return element.closest(parts);
  }
  private rectOf(element: Element, at = this.state.get().at): Rect | null {
    const { shown } = this.state.get();
    const doc = element.ownerDocument;
    const left = this.offset(doc);
    // The part of the element on the sheets shown; a paragraph can go on over
    // the page.
    const boxes = Array.from(element.getClientRects())
      .map((box) => ({
        left: box.left - left - at * WIDTH,
        top: box.top,
        right: box.right - left - at * WIDTH,
        bottom: box.bottom,
      }))
      .filter((box) => box.right > 1 && box.left < shown * WIDTH - 1);
    if (!boxes.length) return null;
    const first = Math.floor(boxes[0].left / WIDTH);
    const same = boxes.filter((box) => Math.floor(box.left / WIDTH) === first);
    const x = Math.min(...same.map((box) => box.left));
    const y = Math.min(...same.map((box) => box.top));
    return {
      left: x,
      top: y,
      width: Math.max(...same.map((box) => box.right)) - x,
      height: Math.max(...same.map((box) => box.bottom)) - y,
    };
  }
  hover(x: number, y: number) {
    const element = this.elementAt(x, y);
    this.state.set({ hover: element && this.rectOf(element) });
  }
  leave() {
    this.state.set({ hover: null });
  }
  pick(x: number, y: number) {
    const element = this.elementAt(x, y);
    const { page } = this.state.get();
    if (!element || !page) return this.state.set({ picked: null });
    const id = element.id;
    const kind: PickKind = id.startsWith("f-")
      ? "figure"
      : id.startsWith("b-")
        ? "text"
        : page.kind === "chapter"
          ? "title"
          : page.kind === "volume"
            ? "volume"
            : "part";
    const text = (element.textContent || "").trim();
    this.state.set({
      hover: null,
      picked: {
        kind,
        what:
          kind === "figure"
            ? "插图"
            : kind === "title"
              ? "章节标题"
              : kind === "volume"
                ? "卷首页"
                : kind === "part"
                  ? page.title
                  : element.localName === "p"
                    ? "段落"
                    : "小标题",
        chapterId: page.chapterId,
        ...(kind === "text" && { blockId: id.slice(2) }),
        ...(kind === "figure" && { figureId: id.slice(2) }),
        text,
        html: element.outerHTML.slice(0, 4000),
        page: page.title,
        path: id ? `#${CSS.escape(id)}` : this.pathOf(element),
        rect: this.rectOf(element),
      },
    });
  }
  clear() {
    this.state.set({ picked: null, hover: null });
  }
  private pathOf(element: Element) {
    const steps: string[] = [];
    for (
      let at: Element | null = element;
      at && at.localName !== "body";
      at = at.parentElement
    ) {
      const index = Array.from(at.parentElement!.children).indexOf(at) + 1;
      steps.unshift(`:nth-child(${index})`);
    }
    return `body > ${steps.join(" > ")}`;
  }
  private findAgain(doc: Document, at = this.state.get().at) {
    const { picked } = this.state.get();
    if (!picked) return;
    const element = doc.querySelector(picked.path);
    this.state.set({
      picked: element ? { ...picked, rect: this.rectOf(element, at) } : null,
    });
  }

  async *search(query: string): AsyncGenerator<SearchGroup> {
    const project: Project | undefined = this.wanted?.book.project;
    if (!project) return;
    const { found } = await searchBook(readable(project), [query], {
      limit: 500,
    });
    let group: SearchGroup | undefined;
    for (const passage of found) {
      const at = passage.text.indexOf(query);
      if (at < 0) continue;
      if (group?.index !== passage.chapter) {
        if (group) yield group;
        group = { index: passage.chapter, label: passage.title, subitems: [] };
      }
      group.subitems.push({
        cfi: `b-${passage.blockId}`,
        excerpt: {
          pre: `${at > 24 ? "…" : ""}${passage.text.slice(Math.max(0, at - 24), at)}`,
          match: query,
          post: passage.text.slice(at + query.length, at + query.length + 40),
        },
      });
    }
    if (group) yield group;
  }
}
