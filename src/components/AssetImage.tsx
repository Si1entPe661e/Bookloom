import { useEffect, useState } from "react";
import type { ImageAsset } from "../core/media-schema";

export default function AssetImage({
  asset,
  bytes,
  alt = "",
}: {
  asset: ImageAsset;
  bytes?: Uint8Array;
  alt?: string;
}) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!bytes) {
      setUrl("");
      return;
    }
    const next = URL.createObjectURL(
      new Blob([new Uint8Array(bytes)], { type: asset.mime }),
    );
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [bytes, asset.mime]);
  return url ? (
    <img src={url} alt={alt} width={asset.width} height={asset.height} />
  ) : (
    <span className="asset-missing">图片资源未找到</span>
  );
}
