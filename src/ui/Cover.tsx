import { pictureUrl } from "../reading/live-book";

// The cover of a book, or a plain cloth one with its name.
export default function Cover({
  title,
  author,
  cover,
}: {
  title: string;
  author?: string;
  cover?: { mime: string; bytes: Uint8Array };
}) {
  if (cover)
    return (
      <span className="cover">
        <img src={pictureUrl(cover.bytes, cover.mime)} alt="" />
      </span>
    );
  // The name on the label leaves out brackets and what follows them, such as
  // 「（校对版全本）作者：…」 in a file name.
  const name = title
    .replace(/^[《「]/, "")
    .split(/[（(》」【[]/)[0]
    .trim();
  const tone = [...title].reduce((sum, c) => sum + c.codePointAt(0)!, 0) % 5;
  return (
    <span className={`cover cloth tone-${tone}`}>
      <span className="cover-name">{name || title || "未命名"}</span>
      {author && <span className="cover-author">{author}</span>}
    </span>
  );
}
