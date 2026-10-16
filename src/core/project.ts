import JSZip from "jszip";
import { del, get, set } from "idb-keyval";
import {
  sha256,
  validateProject,
  sourceFilesMetadata,
  type Workspace,
} from "./model";
import { assertResourceSize, resourceAssets, validateAssets } from "./media";
import { readZipEntry } from "./zip-entry";

const DRAFT_KEY = "bookloom-workspace-v1";
// Source files and images are limited to 160 MB and may not compress; the rest of the
// limit leaves room for compressed book data. Saving checks the same limits.
export const MAX_PROJECT_BYTES = 256 * 1024 * 1024;
const MAX_PROJECT_DATA_BYTES = 512 * 1024 * 1024;
export async function clearDraft() {
  await del(DRAFT_KEY);
}
export async function validateSourceFiles(workspace: Workspace) {
  for (const source of sourceFilesMetadata(workspace.project)) {
    const bytes =
      source.sha256 === workspace.project.source.sha256
        ? workspace.sourceBytes
        : workspace.sourceFiles?.[source.sha256];
    if (
      !bytes ||
      bytes.byteLength !== source.byteLength ||
      (await sha256(bytes)) !== source.sha256
    )
      throw new Error("原始文件与项目指纹不一致，来源版本可能缺失或损坏。");
  }
}
export async function serializeWorkspace(
  workspace: Workspace,
): Promise<Uint8Array> {
  const project = validateProject(workspace.project);
  assertResourceSize(project);
  await validateSourceFiles(workspace);
  await validateAssets(project, workspace.assetBytes);
  const zip = new JSZip();
  const data = new TextEncoder().encode(JSON.stringify(project, null, 2));
  if (data.byteLength > MAX_PROJECT_DATA_BYTES)
    throw new Error("书籍数据超过 512 MB，无法保存为项目文件。");
  zip.file("project.json", data);
  zip.file("source/original", workspace.sourceBytes);
  for (const source of sourceFilesMetadata(project))
    if (source.sha256 !== project.source.sha256)
      zip.file(
        `source/versions/${source.sha256}`,
        workspace.sourceFiles![source.sha256],
      );
  for (const asset of resourceAssets(project))
    zip.file(`assets/${asset.id}`, workspace.assetBytes![asset.id]);
  const bytes = await zip.generateAsync({
    type: "uint8array",
    compression: "DEFLATE",
  });
  if (bytes.byteLength > MAX_PROJECT_BYTES)
    throw new Error(
      "项目文件超过 256 MB，无法保存。请减少图片数量或大小后重试。",
    );
  return bytes;
}
export async function openWorkspace(bytes: Uint8Array): Promise<Workspace> {
  if (bytes.byteLength > MAX_PROJECT_BYTES)
    throw new Error("项目文件超过 256 MB。");
  const zip = await JSZip.loadAsync(bytes);
  const manifest = zip.file("project.json");
  const original = zip.file("source/original");
  if (!manifest || !original) throw new Error("项目缺少书籍数据或原始文件。");
  // Each entry is read up to its recorded size, so a damaged archive cannot inflate without bound.
  const project = validateProject(
    JSON.parse(
      new TextDecoder().decode(
        await readZipEntry(
          manifest,
          MAX_PROJECT_DATA_BYTES,
          "书籍数据超过 512 MB，文件可能已损坏。",
        ),
      ),
    ),
  );
  assertResourceSize(project);
  const sourceBytes = await readZipEntry(
    original,
    project.source.byteLength,
    "原始文件与项目指纹不一致，文件可能已损坏。",
  );
  if (
    sourceBytes.byteLength !== project.source.byteLength ||
    (await sha256(sourceBytes)) !== project.source.sha256
  ) {
    throw new Error("原始文件与项目指纹不一致，文件可能已损坏。");
  }
  const assetBytes: Record<string, Uint8Array> = {};
  for (const asset of resourceAssets(project)) {
    const file = zip.file(`assets/${asset.id}`);
    if (!file) throw new Error(`图片「${asset.name}」缺失。`);
    assetBytes[asset.id] = await readZipEntry(
      file,
      asset.byteLength,
      `图片「${asset.name}」缺失或与项目指纹不一致。`,
    );
  }
  await validateAssets(project, assetBytes);
  const sourceFiles: Record<string, Uint8Array> = {};
  for (const source of sourceFilesMetadata(project))
    if (source.sha256 !== project.source.sha256) {
      const file = zip.file(`source/versions/${source.sha256}`);
      if (!file) throw new Error("来源版本文件缺失。");
      sourceFiles[source.sha256] = await readZipEntry(
        file,
        source.byteLength,
        "原始文件与项目指纹不一致，来源版本可能缺失或损坏。",
      );
    }
  const workspace = { project, sourceBytes, assetBytes, sourceFiles };
  await validateSourceFiles(workspace);
  return workspace;
}
export async function saveDraft(workspace: Workspace) {
  await set(DRAFT_KEY, workspace);
}
export async function loadDraft(): Promise<Workspace | undefined> {
  const draft = await get<Workspace>(DRAFT_KEY);
  if (!draft) return undefined;
  const workspace = {
    project: validateProject(draft.project),
    sourceBytes: new Uint8Array(draft.sourceBytes),
    assetBytes: Object.fromEntries(
      Object.entries(draft.assetBytes || {}).map(([id, bytes]) => [
        id,
        new Uint8Array(bytes),
      ]),
    ),
    sourceFiles: Object.fromEntries(
      Object.entries(draft.sourceFiles || {}).map(([hash, bytes]) => [
        hash,
        new Uint8Array(bytes),
      ]),
    ),
  };
  assertResourceSize(workspace.project);
  await validateSourceFiles(workspace);
  await validateAssets(workspace.project, workspace.assetBytes);
  return workspace;
}
