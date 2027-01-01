import JSZip from "jszip";
import { readZipEntry } from "./import/zip-entry";
import { migrateProject, type DesignFrom } from "./migrate";
import { parseProject, sha256, type Book } from "./model";
import { checkResources, pictureInfo } from "./pictures";

export const MAX_PROJECT_BYTES = 256 * 1024 * 1024;
const MAX_DATA_BYTES = 512 * 1024 * 1024;
const tooLarge = "项目超过 256 MB，请减少图片数量或大小。";
const damaged = "项目文件不完整，请重新选择文件。";

export async function verifyBook({ project, source, pictures }: Book) {
  checkResources(project);
  if (
    !source ||
    source.length !== project.source.byteLength ||
    (await sha256(source)) !== project.source.sha256
  )
    throw new Error("原始文件缺失或已损坏，请重新导入。");
  for (const asset of project.assets) {
    const bytes = pictures[asset.id];
    if (
      !bytes ||
      bytes.length !== asset.byteLength ||
      (await sha256(bytes)) !== asset.sha256 ||
      pictureInfo(bytes).mime !== asset.mime
    )
      throw new Error("图片缺失或已损坏，请检查项目文件。");
  }
}

export async function packBook(book: Book): Promise<Uint8Array> {
  const project = parseProject(book.project);
  await verifyBook(book);
  const zip = new JSZip();
  const data = new TextEncoder().encode(JSON.stringify(project));
  if (data.length > MAX_DATA_BYTES)
    throw new Error("书籍数据超过 512 MB，请先拆分书籍。");
  zip.file("project.json", data, { compression: "DEFLATE" });
  zip.file("source/original", book.source, {
    compression: project.source.format === "txt" ? "DEFLATE" : "STORE",
  });
  for (const asset of project.assets)
    zip.file("assets/" + asset.id, book.pictures[asset.id]);
  const bytes = await zip.generateAsync({ type: "uint8array" });
  if (bytes.length > MAX_PROJECT_BYTES) throw new Error(tooLarge);
  return bytes;
}

export async function unpackBook(
  bytes: Uint8Array,
  designFrom?: DesignFrom,
): Promise<Book> {
  if (bytes.length > MAX_PROJECT_BYTES) throw new Error(tooLarge);
  const zip = await JSZip.loadAsync(bytes).catch(() => {
    throw new Error(damaged);
  });
  async function read(path: string, max: number) {
    const file = zip.file(path);
    if (!file) throw new Error(damaged);
    return readZipEntry(file, max, damaged).catch(() => {
      throw new Error(damaged);
    });
  }
  const data = await read("project.json", MAX_DATA_BYTES);
  let input: unknown;
  try {
    input = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data));
  } catch {
    throw new Error(damaged);
  }
  const project = migrateProject(input, designFrom);
  checkResources(project);
  const source = await read("source/original", project.source.byteLength);
  const pictures: Book["pictures"] = {};
  for (const asset of project.assets)
    pictures[asset.id] = await read("assets/" + asset.id, asset.byteLength);
  const book = { project, source, pictures };
  await verifyBook(book);
  return book;
}
