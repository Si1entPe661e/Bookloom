import { newId, type Chapter } from "./model";

const numeral =
  "〇零一二三四五六七八九十百千万两\\d０-９壹贰叁肆伍陆柒捌玖拾佰仟";
const heading = new RegExp(
  `^(?:第[${numeral}]+[章回节](?:\\s*.*)?|(?:序章|序言|前言|楔子|引子|尾声|后记|番外)(?:[\\s：:·].*)?|chapter\\s+\\d+(?:[\\s.:—-].*)?)$`,
  "i",
);
const volumeHeading = new RegExp(`^第[${numeral}]+[卷部篇集](\\s|$)?`);
const separatedChapterHeading = new RegExp(`^第[${numeral}]+[章回节]\\s+\\S`);
const volumeAndChapter = new RegExp(
  `^(第[${numeral}]+[卷部篇集].*?)\\s*(第[${numeral}]+[章回节].*)$`,
);
// Numbered chapter headings, with the unit the book counts in.
export const numberedChapter = new RegExp(
  `^(?:正文(?:\\s+|[：:]\\s*))?(?:第[${numeral}]+([章回节])|chapter\\s+\\d+)`,
  "i",
);
const sentenceEnd = /[。！？!?.…”」』，,、；;]$/;
export const sceneBreak = /^(?:\*\s*){3,}$|^[—─－-]{3,}$|^[·•＊]{3,}$/;
// Prose and quotations end with punctuation; headings do not.
const proseEnd = /[。！？!?.…，,、；;：:”」』"']$/;
// "作者：…" and "PS：…" lines label a value rather than name a part of the book.
const labelLine = /^[^：:]{1,8}[：:]\s*\S/;

// A heading line without a separator after its number must not read like a sentence.
const sentenceLike = (line: string) =>
  sentenceEnd.test(line) || line.includes("，");
const volumeLike = (line: string) => {
  const match = volumeHeading.exec(line);
  return (
    !!match &&
    line.length <= 70 &&
    !/[。！？!?]$/.test(line) &&
    (match[1] !== undefined || !sentenceLike(line))
  );
};
const chapterLike = (title: string, prefixed: boolean) =>
  title.length <= 70 &&
  heading.test(title) &&
  (prefixed ||
    separatedChapterHeading.test(title) ||
    /^chapter\s+\d+\W*$/i.test(title) ||
    !sentenceLike(title));
export const headingShaped = (text: string, maxLength = 30) =>
  text.length <= maxLength &&
  /\p{L}/u.test(text) &&
  !proseEnd.test(text) &&
  !sceneBreak.test(text);
export const indented = (line: string) => /^\s/.test(line);

type Line = {
  text: string;
  trimmed: string;
  title: string;
  start: number;
  indented: boolean;
  blankBefore: boolean;
  kind: "combined" | "volume" | "chapter" | "text";
  combined: RegExpExecArray | null;
};

function readLines(text: string): Line[] {
  const lines: Line[] = [];
  let blank = true;
  // Offsets refer to the unchanged decoded source, including its original CRLF line lengths.
  for (const match of text.matchAll(/([^\r\n]*)(\r\n|\r|\n|$)/g)) {
    const line = match[1];
    const trimmed = line.trim();
    if (!trimmed) {
      blank = true;
      continue;
    }
    const title = trimmed.replace(/^正文(?:\s+|[：:]\s*)/, "");
    const prefixed = title !== trimmed;
    const combined = volumeAndChapter.exec(title);
    const kind =
      trimmed.length <= 70 &&
      combined &&
      volumeLike(combined[1].trim()) &&
      chapterLike(combined[2], prefixed)
        ? "combined"
        : volumeLike(trimmed)
          ? "volume"
          : trimmed.length <= 70 && chapterLike(title, prefixed)
            ? "chapter"
            : "text";
    lines.push({
      text: line,
      trimmed,
      title,
      start: match.index!,
      indented: indented(line),
      blankBefore: blank,
      kind,
      combined: kind === "combined" ? combined : null,
    });
    blank = false;
  }
  return lines;
}

const share = <T>(items: T[], test: (item: T) => boolean) =>
  items.length ? items.filter(test).length / items.length : 0;

// Learns how this file sets headings apart (flush-left lines among indented
// prose, blank lines before headings, the unit chapters are counted in) and
// finds unnumbered headings and in-chapter headings that follow the same layout.
function layoutRoles(lines: Line[]) {
  const roles = new Map<number, "heading" | "section">();
  const unitOf = (line: Line) => numberedChapter.exec(line.title)?.[1];
  const units = new Map<string, number>();
  for (const line of lines)
    if (line.kind === "chapter" && !line.indented && unitOf(line))
      units.set(unitOf(line)!, (units.get(unitOf(line)!) || 0) + 1);
  const [mainUnit, count] = [...units].sort((a, b) => b[1] - a[1])[0] || [];
  // An indented heading counted in another unit (节 among 章) belongs inside a chapter.
  if (mainUnit && (count ?? 0) >= 3)
    lines.forEach((line, i) => {
      if (
        line.kind === "chapter" &&
        line.indented &&
        unitOf(line) &&
        unitOf(line) !== mainUnit
      )
        roles.set(i, "section");
    });
  const headings = lines.filter(
    (line, i) => line.kind !== "text" && !roles.has(i),
  );
  const prose = lines.filter(
    (line) => line.kind === "text" && !headingShaped(line.trimmed),
  );
  if (
    prose.length < 20 ||
    share(prose, (line) => line.indented) < 0.9 ||
    (headings.length >= 3 && share(headings, (line) => !line.indented) < 0.9)
  )
    return roles;
  const spaced =
    headings.length >= 3 && share(headings, (line) => line.blankBefore) >= 0.8;
  // The title and author lines at the top of the file stay with the opening text.
  let header = 0;
  while (
    header < lines.length &&
    lines[header].kind === "text" &&
    !lines[header].indented &&
    !(header > 0 && lines[header].blankBefore)
  )
    header++;
  if (header > 4) header = 0;
  const shaped = (i: number) =>
    i >= header &&
    lines[i].kind === "text" &&
    !lines[i].indented &&
    headingShaped(lines[i].trimmed) &&
    !labelLine.test(lines[i].trimmed);
  const ruleHeading = (i: number) => lines[i].kind !== "text" && !roles.has(i);
  const candidate = (i: number) =>
    shaped(i) &&
    (!spaced ||
      lines[i].blankBefore ||
      (i > 0 && (ruleHeading(i - 1) || shaped(i - 1))));
  // A heading is followed by indented prose, another heading or its own second line.
  const confident: boolean[] = [];
  for (let i = lines.length - 1; i >= 0; i--) {
    const next = lines[i + 1];
    confident[i] =
      candidate(i) &&
      !!next &&
      (next.indented || ruleHeading(i + 1) || confident[i + 1]);
    if (confident[i]) roles.set(i, "heading");
  }
  return roles;
}

export function parseTxt(text: string): Chapter[] {
  const lines = readLines(text);
  const roles = layoutRoles(lines);
  const chapters: Chapter[] = [];
  let current: Chapter | undefined;
  let partOpening: Chapter | undefined;
  let part = "";
  let volume = "";
  // The kind of heading on the previous line, while no text has followed it.
  let open: "part" | "volume" | "chapter" | null = null;
  const path = () => [part, volume].filter(Boolean).join(" · ");
  const createChapter = (title: string, originalTitle = title) => {
    current = { id: newId(), title, originalTitle, volume: path(), blocks: [] };
    chapters.push(current);
  };
  const dropEmptyOpening = () => {
    if (current?.title === "卷首" && current.blocks.length === 0)
      chapters.pop();
  };
  lines.forEach((line, i) => {
    const role = roles.get(i);
    let j = i + 1;
    while (roles.get(j) === "heading") j++;
    const next = lines[j];
    const nextHeading = !!next && next.kind !== "text" && !roles.has(j);
    // A volume's name comes before its chapters; a line followed by prose is a chapter.
    if (role === "heading" && open && (open === "chapter" || nextHeading)) {
      // The second line of the heading above it.
      if (open === "chapter") {
        current!.title += ` ${line.trimmed}`;
        current!.originalTitle += ` ${line.trimmed}`;
      } else {
        if (open === "part") part += ` ${line.trimmed}`;
        else volume += ` ${line.trimmed}`;
        current!.volume = path();
      }
    } else if (role === "heading") {
      if (nextHeading && next.kind !== "chapter") {
        // Followed by volumes: a part of the book above them.
        part = line.trimmed;
        volume = "";
        createChapter("卷首");
        partOpening = current;
        open = "part";
      } else if (nextHeading) {
        volume = line.trimmed;
        createChapter("卷首");
        open = "volume";
      } else {
        dropEmptyOpening();
        createChapter(line.trimmed);
        open = "chapter";
      }
    } else if (line.kind === "combined") {
      // 第一卷 第一章 风起: the volume applies to this and the following chapters.
      dropEmptyOpening();
      volume = line.combined![1].trim();
      createChapter(line.combined![2], line.trimmed);
      open = "chapter";
    } else if (line.kind === "volume") {
      if (current === partOpening && current?.blocks.length === 0)
        chapters.pop();
      volume = line.trimmed;
      createChapter("卷首");
      open = "volume";
    } else if (line.kind === "chapter" && role !== "section") {
      dropEmptyOpening();
      createChapter(line.title, line.trimmed);
      open = "chapter";
    } else {
      if (!current)
        createChapter(
          chapters.length ? `${path() || "未分章"} · 卷首` : "正文",
        );
      current!.blocks.push({
        id: newId(),
        kind:
          role === "section"
            ? "heading"
            : sceneBreak.test(line.trimmed)
              ? "scene-break"
              : "paragraph",
        text: line.text,
        sourceText: line.text,
        source: {
          path: "source/original",
          start: line.start,
          end: line.start + line.text.length,
        },
      });
      open = null;
    }
  });
  return chapters;
}
