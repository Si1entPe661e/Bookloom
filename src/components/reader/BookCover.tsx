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
  const tone = [...title].reduce((sum, c) => sum + c.codePointAt(0)!, 0) % 4;
  return (
    <div
      className={`shelf-cover cover-tone-${tone} ${small ? "cover-small" : ""}`}
    >
      {url ? (
        <img src={url} alt={`${title}封面`} />
      ) : (
        <>
          <span className="cover-imprint">BOOKLOOM</span>
          <span className="cover-title">{title || "未命名书籍"}</span>
          <svg
            className="cover-drawing"
            viewBox="0 0 160 120"
            fill="none"
            aria-hidden="true"
          >
            <circle cx="80" cy="45" r="31" />
            <circle cx="80" cy="45" r="24" />
            <path d="M12 80Q46 60 80 80T148 80M12 91Q46 71 80 91T148 91M12 102Q46 82 80 102T148 102M80 14V76M49 45H111" />
          </svg>
          <span className="cover-author">{author || ""}</span>
        </>
      )}
    </div>
  );
}
