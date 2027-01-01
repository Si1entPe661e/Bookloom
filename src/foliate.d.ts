// The parts of foliate-js (Readest's EPUB renderer) that Bookloom uses.
declare module "foliate-js/epubcfi.js" {
  export const isCFI: RegExp;
  export function parse(cfi: string): unknown;
  export function fromRange(range: Range): string;
  export function toRange(doc: Document, parts: unknown): Range | null;
  export function joinIndir(...cfis: string[]): string;
  export function compare(a: string, b: string): number;
  export function collapse(cfi: string, toEnd?: boolean): string;
}

declare module "foliate-js/overlayer.js" {
  type Draw = (
    rects: DOMRectList,
    options?: Record<string, unknown>,
  ) => SVGElement;
  export class Overlayer {
    static highlight: Draw;
    static underline: Draw;
    static squiggly: Draw;
    static outline: Draw;
  }
}

declare module "foliate-js/footnotes.js" {
  export class FootnoteHandler extends EventTarget {
    detectFootnotes: boolean;
    handle(book: FoliateBook, event: Event): Promise<void> | undefined;
  }
}

declare module "foliate-js/view.js" {
  export function makeBook(file: File): Promise<FoliateBook>;
}

interface FoliateTOCItem {
  // Assigned by foliate-js when the book opens; unique within the contents.
  id?: number;
  label: string;
  href: string;
  subitems?: FoliateTOCItem[] | null;
}
interface FoliateSection {
  id: string;
  cfi?: string;
  linear?: string;
  size: number;
  load?(): Promise<string>;
  loadContent?(): Promise<string>;
  unload?(): void;
  resolveHref?(href: string): string;
  createDocument(): Promise<Document>;
}
interface FoliateBook {
  metadata?: {
    title?: string | Record<string, string>;
    author?: unknown;
    language?: string | string[];
  };
  toc?: FoliateTOCItem[];
  sections: FoliateSection[];
  dir?: string;
  getCover?(): Promise<Blob | null>;
  resolveHref(
    href: string,
  ): { index: number; anchor: (doc: Document) => unknown } | null;
  resolveCFI?(cfi: string): {
    index: number;
    anchor: (doc: Document) => Range | null;
  };
  splitTOCHref?(href: string): string[];
  getTOCFragment?(doc: Document, id: string): Element | null;
  isExternal?(href: string): boolean;
  destroy?(): void;
}
interface FoliateRelocate {
  fraction: number;
  cfi: string;
  range?: Range;
  tocItem?: { label: string; href: string; id?: number };
  section?: { current: number; total: number };
  location?: { current: number; next: number; total: number };
}
interface FoliateRenderer extends HTMLElement {
  setStyles(css: string): void;
  getContents(): { doc: Document; index: number }[];
  next(): Promise<void>;
  prev(): Promise<void>;
  scrolled: boolean;
  atStart: boolean;
  atEnd: boolean;
}
interface FoliateView extends HTMLElement {
  book: FoliateBook;
  renderer: FoliateRenderer;
  lastLocation?: FoliateRelocate;
  open(book: FoliateBook | File): Promise<void>;
  close(): void;
  init(options: {
    lastLocation?: string;
    showTextStart?: boolean;
  }): Promise<void>;
  goTo(target: string | number): Promise<unknown>;
  goToFraction(fraction: number): Promise<void>;
  next(): Promise<void>;
  prev(): Promise<void>;
  goLeft(): Promise<void>;
  goRight(): Promise<void>;
  getCFI(index: number, range?: Range): string;
  resolveCFI(cfi: string): {
    index: number;
    anchor: (doc: Document) => Range | null;
  };
  addAnnotation(
    annotation: { value: string } & Record<string, unknown>,
    remove?: boolean,
  ): Promise<unknown>;
  deleteAnnotation(annotation: { value: string }): Promise<unknown>;
  search(options: {
    query: string;
    matchCase?: boolean;
    matchWholeWords?: boolean;
  }): AsyncGenerator<
    | "done"
    | { progress: number }
    | {
        index: number;
        label: string;
        subitems: {
          cfi: string;
          excerpt: { pre: string; match: string; post: string };
        }[];
      }
  >;
  clearSearch(): void;
  deselect(): void;
  getSectionFractions(): number[];
}
