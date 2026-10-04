import JSZip from "jszip";
import { get, set } from "idb-keyval";
import { sha256, validateProject, type Workspace } from "./model";
import { MAX_FILE_BYTES } from "./import";

const DRAFT_KEY = "bookloom-workspace-v1";
export async function serializeWorkspace(
  workspace: Workspace,
): Promise<Uint8Array> {
  validateProject(workspace.project);
  const zip = new JSZip();
  zip.file("project.json", JSON.stringify(workspace.project, null, 2));
  zip.file("source/original", workspace.sourceBytes);
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}
export async function openWorkspace(bytes: Uint8Array): Promise<Workspace> {
  if (bytes.byteLength > MAX_FILE_BYTES * 2)
    throw new Error("项目文件超过 160 MB。");
  const zip = await JSZip.loadAsync(bytes);
  const manifest = zip.file("project.json");
  const original = zip.file("source/original");
  if (!manifest || !original) throw new Error("项目缺少书籍数据或原始文件。");
  const project = validateProject(JSON.parse(await manifest.async("string")));
  const sourceBytes = await original.async("uint8array");
  if (
    sourceBytes.byteLength !== project.source.byteLength ||
    (await sha256(sourceBytes)) !== project.source.sha256
  ) {
    throw new Error("原始文件与项目指纹不一致，文件可能已损坏。");
  }
  return { project, sourceBytes };
}
export async function saveDraft(workspace: Workspace) {
  await set(DRAFT_KEY, workspace);
}
export async function loadDraft(): Promise<Workspace | undefined> {
  const draft = await get<Workspace>(DRAFT_KEY);
  if (!draft) return undefined;
  return {
    project: validateProject(draft.project),
    sourceBytes: new Uint8Array(draft.sourceBytes),
  };
}
