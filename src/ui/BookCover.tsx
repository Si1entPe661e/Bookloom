import { useEffect, useState } from "react";

export default function BookCover({
  title,
  author,
  cover,
  small = false,
}: {
  title: string;
  author?: string;
  cover?: { mime: string; bytes: Uint8Array };
  small?: boolean;
}) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!cover) {
      setUrl("");
      return;
    }
    const next = URL.createObjectURL(
      new Blob([new Uint8Array(cover.bytes)], { type: cover.mime }),
    );
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [cover]);
  // The name on the label leaves out brackets and what follows them, such as
  // 「（校对版全本）作者：…」 in a file name.
  const name = title
    .replace(/^[《「]/, "")
    .split(/[（(》」【[]/)[0]
    .trim();
  const tone = [...title].reduce((sum, c) => sum + c.codePointAt(0)!, 0) % 5;
  return (
    <div className={`cover tone-${tone} ${small ? "cover-small" : ""}`}>
      {url ? (
        <img src={url} alt={`${title}封面`} />
      ) : (
        <>
          <span className="cover-label">{name || title || "未命名"}</span>
          {!small && <span className="cover-author">{author}</span>}
        </>
      )}
    </div>
  );
}
