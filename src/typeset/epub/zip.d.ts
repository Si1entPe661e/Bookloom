declare module "foliate-js/vendor/zip.js" {
  export class BlobReader {
    constructor(blob: Blob);
  }
  export class BlobWriter {}
  export interface Entry {
    filename: string;
    directory: boolean;
    uncompressedSize: number;
    getData(writer: BlobWriter): Promise<Blob>;
  }
  export class ZipReader {
    constructor(
      reader: BlobReader,
      options: { useWebWorkers: boolean; checkSignature: boolean },
    );
    getEntriesGenerator(): AsyncGenerator<Entry>;
    close(): Promise<void>;
  }
}
