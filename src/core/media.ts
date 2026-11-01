import {
  newId,
  sha256,
  sourceFilesSize,
  type Project,
  type Workspace,
} from "./model";
import { revise } from "./edit";
import { generatedAssetCurrent, generatedAssetReviewed } from "./visuals";
import { creationAssetCurrent } from "./creation-validity";
import {
  assetSchema,
  type ContentPosition,
  type ImageAsset,
  type Illustration,
} from "./media-schema";

export function imageMime(bytes: Uint8Array): ImageAsset["mime"] {
  if (
    bytes.length >= 24 &&
    [137, 80, 78, 71, 13, 10, 26, 10].every((value, i) => bytes[i] === value)
  )
    return "image/png";
  if (
    bytes.length >= 4 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  )
    return "image/jpeg";
  throw new Error("请选择 PNG 或 JPEG 图片。");
}

export async function imageDimensions(bytes: Uint8Array) {
  const mime = imageMime(bytes);
  if (bytes.byteLength > 20 * 1024 * 1024)
    throw new Error("图片超过 20 MB，请先缩小图片。");
  const url = URL.createObjectURL(
    new Blob([new Uint8Array(bytes)], { type: mime }),
  );
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return { width: image.naturalWidth, height: image.naturalHeight };
  } catch {
    throw new Error("图片无法解码，请检查文件是否完整。");
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function addImageAsset(
  workspace: Workspace,
  name: string,
  bytes: Uint8Array,
  dimensions: { width: number; height: number },
  role: ImageAsset["role"],
): Promise<Workspace> {
  if (bytes.byteLength > 20 * 1024 * 1024)
    throw new Error("图片超过 20 MB，请先缩小图片。");
  const size =
    sourceFilesSize(workspace.project) +
    resourceAssets(workspace.project).reduce(
      (sum, asset) => sum + asset.byteLength,
      0,
    ) +
    bytes.length;
  if (size > 160 * 1024 * 1024)
    throw new Error("项目原文和图片超过 160 MB，请减少图片大小。");
  const asset = assetSchema.parse({
    id: newId(),
    name,
    mime: imageMime(bytes),
    sha256: await sha256(bytes),
    byteLength: bytes.byteLength,
    ...dimensions,
    role,
    review: "candidate",
    knowledge: "unreviewed",
    revealedAt: null,
    createdAt: new Date().toISOString(),
    source: "用户导入",
    license: "",
  });
  return {
    ...workspace,
    project: revise(
      workspace.project,
      `导入${role === "cover" ? "封面" : "图片"}`,
      (draft) => {
        draft.assets.push(asset);
        if (role === "cover") draft.coverAssetId = asset.id;
      },
    ),
    assetBytes: { ...workspace.assetBytes, [asset.id]: new Uint8Array(bytes) },
  };
}

export function resolvePosition(project: Project, position: ContentPosition) {
  // Stable block IDs survive splits and merges; a historical chapter ID may no longer do so.
  let offset = 0;
  for (const chapter of project.chapters) {
    if (position.blockId) {
      const index = chapter.blocks.findIndex(
        (block) => block.id === position.blockId,
      );
      if (index >= 0)
        return {
          chapterId: chapter.id,
          block: chapter.blocks[index],
          ordinal: offset + index * 2 + (position.edge === "after" ? 1 : 0),
        };
    } else if (chapter.id === position.chapterId) {
      return {
        chapterId: chapter.id,
        block: undefined,
        ordinal:
          offset + (position.edge === "after" ? chapter.blocks.length * 2 : -1),
      };
    }
    offset += chapter.blocks.length * 2 + 2;
  }
  return undefined;
}

export function assetAllowedAt(
  project: Project,
  asset: ImageAsset,
  position: ContentPosition | null,
): boolean {
  if (
    asset.knowledge === "unreviewed" ||
    !creationAssetCurrent(project, asset.id) ||
    !generatedAssetCurrent(project, asset) ||
    !generatedAssetReviewed(project, asset)
  )
    return false;
  if (asset.knowledge === "no-spoilers" || project.spoilerMode === "full")
    return true;
  if (!position || !asset.revealedAt) return false;
  const source = resolvePosition(project, asset.revealedAt);
  const destination = resolvePosition(project, position);
  return !!source && !!destination && source.ordinal <= destination.ordinal;
}

export function chapterIllustrations(project: Project, chapterId: string) {
  return project.illustrations.filter(
    (item) =>
      (resolvePosition(project, item.position)?.chapterId ||
        item.position.chapterId) === chapterId,
  );
}

export function illustrationReady(project: Project, item: Illustration) {
  const asset = project.assets.find((asset) => asset.id === item.assetId);
  const location = resolvePosition(project, item.position);
  return (
    !!asset &&
    !!location &&
    asset.review === "confirmed" &&
    item.review === "confirmed" &&
    item.anchorText === location.block?.text &&
    assetAllowedAt(project, asset, item.position)
  );
}

// The illustrations and cover the reader shows: reviewed, allowed where they
// stand, and with their image at hand.
export function readerMedia(
  project: Project,
  assetBytes: Workspace["assetBytes"],
) {
  return {
    illustrations: project.illustrations.filter(
      (item) =>
        illustrationReady(project, item) && !!assetBytes?.[item.assetId],
    ),
    cover: project.assets.find(
      (asset) =>
        asset.id === project.coverAssetId &&
        asset.review === "confirmed" &&
        assetAllowedAt(project, asset, null) &&
        !!assetBytes?.[asset.id],
    ),
  };
}

export function attachIllustration(
  project: Project,
  assetId: string,
  position: ContentPosition,
) {
  const location = resolvePosition(project, position);
  if (!location) throw new Error("插入位置已不存在，请重新选择段落。");
  if (!project.assets.some((asset) => asset.id === assetId))
    throw new Error("图片资源缺失。");
  return revise(project, "插入图片", (draft) => {
    draft.illustrations.push({
      id: newId(),
      assetId,
      position: { ...position, chapterId: location.chapterId },
      caption: "",
      alt: "",
      review: "candidate",
      anchorText: location.block?.text,
    });
  });
}

export function moveIllustration(
  project: Project,
  id: string,
  position: ContentPosition,
) {
  const location = resolvePosition(project, position);
  if (!location) throw new Error("插入位置已不存在，请重新选择段落。");
  return revise(project, "移动图片，待复查", (draft) => {
    const item = draft.illustrations.find((item) => item.id === id);
    if (!item) throw new Error("插图已不存在。");
    item.position = { ...position, chapterId: location.chapterId };
    item.anchorText = location.block?.text;
    item.review = "needs-review";
  });
}

export function resourceAssets(project: Project) {
  const assets = new Map(project.assets.map((asset) => [asset.id, asset]));
  for (const snapshot of project.exports)
    for (const asset of snapshot.assetSnapshot) {
      if (assets.has(asset.id) && assets.get(asset.id)!.sha256 !== asset.sha256)
        throw new Error("图片版本与导出记录不一致。");
      assets.set(asset.id, asset);
    }
  return [...assets.values()];
}

export async function validateAssets(
  project: Project,
  bytes: Workspace["assetBytes"],
) {
  assertResourceSize(project);
  for (const asset of resourceAssets(project)) {
    const source = bytes?.[asset.id];
    if (
      !source ||
      source.byteLength !== asset.byteLength ||
      (await sha256(source)) !== asset.sha256
    )
      throw new Error(`图片「${asset.name}」缺失或已损坏。`);
    if (imageMime(source) !== asset.mime)
      throw new Error(`图片「${asset.name}」格式不一致。`);
  }
}

export function assertResourceSize(project: Project) {
  const size =
    sourceFilesSize(project) +
    resourceAssets(project).reduce((sum, asset) => sum + asset.byteLength, 0);
  if (size > 160 * 1024 * 1024)
    throw new Error("项目原文和图片超过 160 MB，请减少图片大小。");
}
