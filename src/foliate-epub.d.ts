declare module "foliate-js/epub.js" {
  interface Resource {
    id: string;
    href: string;
    mediaType: string;
    properties?: string[];
  }
  export class EPUB {
    constructor(loader: {
      entries: { filename: string }[];
      getSize(path: string): number;
      loadText(path: string): Promise<string | null>;
      loadBlob(path: string): Promise<Blob | null>;
    });
    init(): Promise<this>;
    sections: (FoliateSection & { resolveHref(href: string): string })[];
    resources: {
      opf: Document;
      navPath?: string;
      ncxPath?: string;
      manifest: Resource[];
      spine: unknown[];
      guide?: { type: string[]; href: string }[];
      cover?: Resource;
    };
    toc?: FoliateTOCItem[];
    destroy(): void;
  }
}
