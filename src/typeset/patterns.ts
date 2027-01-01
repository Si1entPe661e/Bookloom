// Regular expressions written by Codex run over the whole book, so forms that
// can take exponential time are refused.
// Skip escaped characters, Unicode properties and classes. Only repeat a
// group if its contents have a single path, including in nested groups.
const tokens =
  /\\(?:[pPu]\{[^}]*\}|.)|\[(?:\\.|[^\]\\])*\]|\((?:\?(?:[:=!]|<[=!]|<[^>]+>))?|\)|[|+*?]|\{\d+,?\d*\}/gu;

function ambiguousRepeat(source: string) {
  const groups = [false];
  for (const match of source.matchAll(tokens)) {
    const token = match[0];
    if (token.startsWith("(")) groups.push(false);
    else if (token === ")") {
      if (!groups.pop()) continue;
      if (/^[+*{]/.test(source.slice(match.index + 1))) return true;
      groups[groups.length - 1] = true;
    } else if (!token.startsWith("\\") && !token.startsWith("["))
      groups[groups.length - 1] = true;
  }
  return false;
}

export function readPattern(source: string): RegExp {
  if (source.length > 600) throw new Error("正则太长（最多 600 字符）");
  if (ambiguousRepeat(source))
    throw new Error("重复的分组里又有重复，匹配会很慢，请改写");
  try {
    return new RegExp(source, "u");
  } catch (error) {
    throw new Error(`正则无法解析：${(error as Error).message}`);
  }
}
// The empty first alternative exposes all capture names without running the pattern.
export const groupNames = (source: string) =>
  Object.keys(new RegExp("|" + source, "u").exec("")?.groups ?? {});

const digits =
  "0-9０-９〇零一二三四五六七八九十百千万两壹贰叁肆伍陆柒捌玖拾佰仟";
// 第三章 风起 · 第3回：… · 卷一 … · Chapter 3 … · 12、… · 012 …
const numbered = [
  `^(?<label>[${digits}]+)(?<name>)$`,
  `^(?<label>(?:正文\\s*)?第\\s*[${digits}]+\\s*[章回节節话話幕集折篇])[\\s:：、.．·—-]*(?<name>.*)$`,
  `^(?<label>(?:Chapter|CHAPTER|chapter|Chap\\.|Ch\\.)\\s*[0-9IVXLC]+)[\\s:：.\\-—]*(?<name>.*)$`,
  `^(?<label>[0-9]{1,5})[\\s、.．:：]+(?<name>\\S.*)$`,
];
const volumes = [
  `^(?<label>第\\s*[${digits}]+\\s*[卷部集篇册冊编編])[\\s:：、.．·—-]*(?<name>.*)$`,
  `^(?<label>[卷部]\\s*[${digits}]+)[\\s:：、.．·—-]*(?<name>.*)$`,
  `^(?<label>(?:Volume|VOLUME|Vol\\.|Part|PART|Book)\\s*[0-9IVXLC]+)[\\s:：.\\-—]*(?<name>.*)$`,
];
export const defaultTitles = {
  chapter: numbered.map((source) => new RegExp(source, "u")),
  volume: volumes.map((source) => new RegExp(source, "u")),
};

export interface TitleParts {
  title: string;
  // "第三章" of 第三章 风起; empty when the title has no number.
  label: string;
  // The rest of the title, or all of it without a label.
  name: string;
  number: string;
}
const compact = (text: string) =>
  text.replace(/[\s:：、.．·—-]/g, "").toLowerCase();
export function splitTitle(title: string, patterns: RegExp[]): TitleParts {
  for (const pattern of patterns) {
    const groups = title.length <= 500 ? pattern.exec(title)?.groups : null;
    const label = groups?.label?.trim() || "";
    const name = groups?.name?.trim() || "";
    // Nothing of the title may be lost between the two parts.
    if (label && compact(label + name) === compact(title))
      return { title, label, name, number: numberIn(label) };
  }
  return { title, label: "", name: title, number: "" };
}

const values: Record<string, number> = {};
[..."零一二三四五六七八九"].forEach((c, i) => (values[c] = i));
[..."〇壹贰叁肆伍陆柒捌玖"].forEach((c, i) => (values[c] = i));
values["两"] = 2;
const units: Record<string, number> = {
  十: 10,
  拾: 10,
  百: 100,
  佰: 100,
  千: 1000,
  仟: 1000,
};
export function numberIn(label: string): string {
  const plain = label
    .replace(/[０-９]/g, (c) => String(c.charCodeAt(0) - 0xff10))
    .match(/\d+/);
  if (plain) return String(Number(plain[0]));
  const text = label.match(
    /[〇零一二三四五六七八九十百千万两壹贰叁肆伍陆柒捌玖拾佰仟]+/,
  )?.[0];
  if (!text) return "";
  // 一二三 as well as 一百二十三.
  if (!/[十拾百佰千仟万]/.test(text))
    return String(Number([...text].map((c) => values[c]).join("")));
  let total = 0,
    section = 0,
    digit = 0;
  for (const c of text) {
    if (c === "万") {
      total += (section + digit) * 10000;
      section = digit = 0;
    } else if (units[c]) {
      section += (digit || 1) * units[c];
      digit = 0;
    } else digit = values[c];
  }
  return String(total + section + digit);
}
