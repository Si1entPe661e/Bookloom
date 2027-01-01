import { expect, it } from "vitest";
import {
  defaultTitles,
  groupNames,
  numberIn,
  readPattern,
  splitTitle,
} from "../../src/typeset/patterns";
import { readDesign } from "../../src/typeset/design";

it.each([
  ["第一百零三章", "第一百零三章", "", "103"],
  ["第10章：雨", "第10章", "雨", "10"],
  ["第三章（上）北归", "第三章", "（上）北归", "3"],
  ["正文 第五章 归来", "正文 第五章", "归来", "5"],
  ["楔子", "", "楔子", ""],
  ["番外一 月夜", "", "番外一 月夜", ""],
  [
    "第一回 灵根育孕源流出 心性修持大道生",
    "第一回",
    "灵根育孕源流出 心性修持大道生",
    "1",
  ],
  ["壹佰零贰", "壹佰零贰", "", "102"],
  ["００３", "００３", "", "3"],
  ["12", "12", "", "12"],
  ["12、破晓", "12", "破晓", "12"],
  ["Chapter 27 — Dusk", "Chapter 27", "Dusk", "27"],
  ["第壹仟叁佰零伍章 归", "第壹仟叁佰零伍章", "归", "1305"],
])("splits %s without losing its name", (title, label, name, number) => {
  expect(splitTitle(title, defaultTitles.chapter)).toEqual({
    title,
    label,
    name,
    number,
  });
});

it.each([
  ["零", "0"],
  ["十二", "12"],
  ["二〇二四", "2024"],
  ["两千零一十", "2010"],
  ["一万零三", "10003"],
  ["十万零八百", "100800"],
  ["玖拾玖", "99"],
  ["第００７卷", "7"],
  ["序章", ""],
])("reads %s", (label, value) => expect(numberIn(label)).toBe(value));

it("keeps titles whole if a custom split would discard words", () => {
  const title = "甲 中 乙";
  expect(splitTitle(title, [/(?<label>甲).*?(?<name>乙)/u])).toMatchObject({
    label: "",
    name: title,
  });
  expect(splitTitle("卷一 南海", defaultTitles.volume)).toMatchObject({
    number: "1",
    name: "南海",
  });
});

it.each([
  ["^(?<label>第.+?章)\\s*(?<name>.*)$", "第十二章 归来"],
  ["^(?:正文\\s*)?第[零一二三四五六七八九十百千\\d]+[章回]", "正文 第三回"],
  ["^(?:卷|部)\\s*[0-9一二三四]+", "卷 2"],
  ["^(父亲|母亲)大人膝下", "父亲大人膝下："],
  ["(?:敬上|叩首)\\s*$", "小儿敬上"],
  ["^【叮！[^】]*】$", "【叮！任务完成】"],
  ["【(?<name>[^：】]+)：(?<value>.*?)】", "【灵力：12】"],
  ["^\\s*(?:PS|P\\.S\\.)[:：]", " PS："],
  ["「[^」]*」", "「前路漫漫」"],
  ["[“「](?<对白>[^”」]+)[”」]", "“好！”"],
  ["^(?:[＊*] ){2,}[*＊]$", "* * *"],
  ["^(?:\\p{Script=Han}){2,4}：", "林木："],
  ["^(?:叮咚)+！$", "叮咚叮咚！"],
  ["(?<=说：)“[^”]*”", "他说：“好。”"],
  ["^(?:[（(]上[）)])?序", "（上）序"],
])("allows %s", (source, sample) =>
  expect(readPattern(source).test(sample)).toBe(true),
);

it.each([
  "(a+)+$",
  "(.*)*$",
  "(?:a|aa)+$",
  "(?:.*(x))*$",
  "(?:(?:a+))+$",
  "(?<word>a?a)*b",
  "(?:a{1,3}b?){20}$",
  "(?:(a|aa)b?)*$",
  "(?:a|a){1,1000}$",
  "(a?){99999}b",
  "(a+)+?b",
  "(a+|b)+$",
])("refuses ambiguous repetition before running %s", (pattern) => {
  expect(() => readPattern(pattern)).toThrow();
});

it("extracts actual capture names, ignoring lookarounds and character classes", () => {
  expect(groupNames("(?<=甲)[(?<fake>](?<对白>乙)(?<tail>丙)")).toEqual([
    "对白",
    "tail",
  ]);
});

it.each([
  { text: "[" },
  { from: "[" },
  { from: "甲", until: "[" },
  { previous: "[" },
  { next: "[" },
  { chapter: { volume: "[" } },
])("disables a rule with a broken condition %j", (when) => {
  const rules = [{ id: "bad", when, do: { omit: true } }];
  const { design, issues } = readDesign({
    "layout.json": JSON.stringify({ rules }),
  });
  expect(issues).toContainEqual({
    file: "layout.json",
    level: "error",
    message: expect.any(String),
  });
  expect(design.rules).toHaveLength(0);
});

it("does not let a broken section pattern take every chapter", () => {
  const sections = [{ name: "bad", when: { title: "[" }, toc: false }];
  const { design, issues } = readDesign({
    "layout.json": JSON.stringify({ sections }),
  });
  expect(
    issues.some(
      (issue) => issue.level === "error" && issue.file === "layout.json",
    ),
  ).toBe(true);
  expect(design.sections).toHaveLength(0);
});
