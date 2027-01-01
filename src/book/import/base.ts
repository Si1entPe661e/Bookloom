import {
  PROJECT_VERSION,
  newId,
  parseProject,
  sha256,
  type Book,
  type Project,
} from "../model";

export interface ImportResult {
  book: Book;
  notices: string[];
}

export async function assemble(
  name: string,
  bytes: Uint8Array,
  format: "txt" | "epub",
  encoding: string,
  data: Pick<Project, "chapters"> &
    Partial<
      Pick<
        Project,
        "assets" | "coverId" | "figures" | "title" | "language" | "author"
      >
    >,
  notices: string[],
  pictures: Book["pictures"] = {},
): Promise<ImportResult> {
  if (!data.chapters.some((c) => c.blocks.some((b) => b.text.trim())))
    throw new Error("没有找到可导入的正文，请检查文件格式或编码。");
  const now = new Date().toISOString();
  const project = parseProject({
    version: PROJECT_VERSION,
    id: newId(),
    author: "",
    language: "zh-CN",
    createdAt: now,
    updatedAt: now,
    source: {
      name,
      format,
      encoding,
      sha256: await sha256(bytes),
      byteLength: bytes.byteLength,
    },
    ...data,
    title: data.title || name.replace(/\.(txt|epub)$/i, ""),
  });
  return { book: { project, source: bytes, pictures }, notices };
}
