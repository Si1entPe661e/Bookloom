import {
  assetSchema,
  newId,
  sha256,
  type Asset,
  type Book,
  type Project,
} from "./model";

export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
export const MAX_RESOURCE_BYTES = 160 * 1024 * 1024;

export function pictureInfo(
  bytes: Uint8Array,
): Pick<Asset, "mime" | "width" | "height"> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (at: number, n = 4) =>
    String.fromCharCode(...bytes.subarray(at, at + n));
  const size = (mime: Asset["mime"], width: number, height: number) => {
    if (!width || !height || width > 30000 || height > 30000)
      throw new Error("图片尺寸无效，请选择长宽在 3 万像素内的图片。");
    return { mime, width, height };
  };
  if (
    bytes.length >= 24 &&
    tag(0, 8) === "\x89PNG\r\n\x1a\n" &&
    tag(12) === "IHDR"
  )
    return size("image/png", view.getUint32(16), view.getUint32(20));
  if (bytes.length >= 10 && /^GIF8[79]a$/.test(tag(0, 6)))
    return size("image/gif", view.getUint16(6, true), view.getUint16(8, true));
  if (tag(0) === "RIFF" && tag(8) === "WEBP") {
    const type = tag(12);
    if (type === "VP8X" && bytes.length >= 30)
      return size(
        "image/webp",
        1 + (view.getUint32(23, true) >>> 8),
        1 + (view.getUint32(26, true) >>> 8),
      );
    if (type === "VP8L" && bytes.length >= 25 && bytes[20] === 0x2f) {
      const bits = view.getUint32(21, true);
      return size(
        "image/webp",
        1 + (bits & 0x3fff),
        1 + ((bits >>> 14) & 0x3fff),
      );
    }
    if (type === "VP8 " && bytes.length >= 30 && tag(23, 3) === "\x9d\x01\x2a")
      return size(
        "image/webp",
        view.getUint16(26, true) & 0x3fff,
        view.getUint16(28, true) & 0x3fff,
      );
  }
  if (bytes[0] === 255 && bytes[1] === 216) {
    // Metadata segments can precede the JPEG start-of-frame marker.
    let i = 2;
    while (bytes[i] === 255) {
      while (bytes[i] === 255) i++;
      const marker = bytes[i++];
      if (marker === 0xda || marker === 0xd9 || i + 2 > bytes.length) break;
      if (marker === 1 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      const length = view.getUint16(i);
      if (length < 2) break;
      if (
        marker >= 0xc0 &&
        marker <= 0xcf &&
        ![0xc4, 0xc8, 0xcc].includes(marker) &&
        length >= 7 &&
        i + 7 <= bytes.length
      )
        return size("image/jpeg", view.getUint16(i + 5), view.getUint16(i + 3));
      i += length;
    }
  }
  throw new Error("无法读取图片，请选择完整的 PNG、JPEG、GIF 或 WebP 文件。");
}

export function checkResources(project: Pick<Project, "source" | "assets">) {
  if (project.assets.some((a) => a.byteLength > MAX_IMAGE_BYTES))
    throw new Error("图片超过 20 MB，请先缩小图片。");
  if (
    project.assets.length > 5000 ||
    project.assets.reduce(
      (sum, a) => sum + a.byteLength,
      project.source.byteLength,
    ) > MAX_RESOURCE_BYTES
  )
    throw new Error("原文和图片过多，请减少图片数量或大小。");
}

type PictureInput = { name: string; bytes: Uint8Array } & Partial<
  Pick<Asset, "origin" | "kind" | "request" | "note" | "upTo" | "spec">
>;
export async function addPicture(
  book: Book,
  { bytes, ...metadata }: PictureInput,
): Promise<{ book: Book; asset: Asset }> {
  if (bytes.length > MAX_IMAGE_BYTES)
    throw new Error("图片超过 20 MB，请先缩小图片。");
  const createdAt = new Date().toISOString();
  const parsed = assetSchema.safeParse({
    ...metadata,
    ...pictureInfo(bytes),
    id: newId(),
    createdAt,
    sha256: await sha256(bytes),
    byteLength: bytes.length,
  });
  if (!parsed.success) throw new Error("图片信息不完整，请检查文件名和说明。");
  const asset = parsed.data;
  const project = {
    ...book.project,
    updatedAt: createdAt,
    assets: [...book.project.assets, asset],
  };
  checkResources(project);
  return {
    asset,
    book: {
      ...book,
      project,
      pictures: { ...book.pictures, [asset.id]: new Uint8Array(bytes) },
    },
  };
}
