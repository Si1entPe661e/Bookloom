import type { Chapter, Project } from "../book/model";
import { inTurns } from "../platform/idle";
import {
  entriesOf,
  isSymbols,
  matchRule,
  matchesChapter,
  mayOmit,
  paragraphRef,
  titlePageFields,
  typeset,
} from "./compile";
import type { Design } from "./design";
import { splitTitle } from "./patterns";

// What a design does to this particular book: which chapters each section
// takes, how many paragraphs each rule finds, which titles stay whole.
export interface RuleSurvey {
  id: string;
  paragraphs: number;
  chapters: number;
  // Lines a rule wanted to leave out or replace but that say something of
  // their own, so they stay.
  kept: number;
  marks: number;
  examples: { chapter: number; ref: string; text: string }[];
}
export interface Survey {
  pages: { front: number; volume: number; chapter: number; end: number };
  titles: { split: number; whole: string[] };
  sections: { name: string; chapters: number; titles: string[] }[];
  rules: RuleSurvey[];
}
const clip = (text: string) => text.replace(/^(.{48}).+$/su, "$1…");

export async function surveyDesign(
  project: Project,
  design: Design,
  signal?: AbortSignal,
): Promise<Survey> {
  const { pages } = typeset(project, design);
  const count = project.chapters.length;
  const sections = design.sections.map(({ name }) => ({
    name,
    chapters: 0,
    titles: [] as string[],
  }));
  const rules: RuleSurvey[] = design.rules.map(({ id }) => ({
    id,
    paragraphs: 0,
    chapters: 0,
    kept: 0,
    marks: 0,
    examples: [],
  }));
  const whole: string[] = [];
  let split = 0;
  const fields = titlePageFields(project, design);
  await inTurns<Chapter>(
    project.chapters,
    (chapter, index) => {
      const at = design.sections.findIndex((section) =>
        matchesChapter(section.when, chapter, index, count),
      );
      if (at >= 0) {
        sections[at].chapters++;
        if (sections[at].titles.length < 6)
          sections[at].titles.push(clip(chapter.title));
      } else if (splitTitle(chapter.title, design.titles.chapter).label)
        split++;
      else if (whole.length < 12) whole.push(clip(chapter.title));
      if (!rules.length) return;
      const entries = entriesOf(chapter);
      design.rules.forEach((rule, i) => {
        if (
          (rule.when.section &&
            rule.when.section !== design.sections[at]?.name) ||
          !matchesChapter(rule.when.chapter, chapter, index, count)
        )
          return;
        const found = matchRule(rule.when, entries);
        if (!found.length) return;
        const survey = rules[i];
        survey.paragraphs += found.length;
        survey.chapters++;
        for (const position of found) {
          const { text, block } = entries[position];
          if (
            (rule.do.omit || rule.do.replace !== undefined) &&
            !(
              rule.do.omit &&
              mayOmit(fields, chapter, index, position, text, true)
            ) &&
            !(rule.do.replace && isSymbols(text))
          )
            survey.kept++;
          for (const mark of rule.do.mark || [])
            survey.marks += Array.from(text.matchAll(mark.pattern)).length;
          if (survey.examples.length < 4)
            survey.examples.push({
              chapter: index + 1,
              ref: paragraphRef(block.id),
              text: clip(text),
            });
        }
      });
    },
    { signal },
  );
  return {
    pages: {
      front: pages.filter((page) => page.front).length,
      volume: pages.filter((page) => page.kind === "volume").length,
      chapter: pages.filter((page) => page.kind === "chapter").length,
      end: design.pages.filter((page) => page.at === "end").length,
    },
    titles: { split, whole },
    sections,
    rules,
  };
}

export function surveyText(survey: Survey, project: Project): string {
  const { pages, titles } = survey;
  return [
    `页面：书前 ${pages.front}，卷首页 ${pages.volume}，章节 ${pages.chapter}，书末 ${pages.end}。`,
    `标题：${titles.split} 个拆出了序号${titles.whole.length ? `；没有序号的例如：${titles.whole.join(" / ")}` : ""}`,
    ...survey.sections.map(
      (section) =>
        `栏目 ${section.name}：${section.chapters} 章${section.titles.length ? `（${section.titles.join(" / ")}）` : "，没有符合的章节"}`,
    ),
    ...survey.rules.map((rule) => {
      if (!rule.paragraphs) return `规则 ${rule.id}：没有符合的段落`;
      const examples = rule.examples
        .map((e) => `第 ${e.chapter} 个章节 [${e.ref}] ${e.text}`)
        .join("\n    ");
      return `规则 ${rule.id}：${rule.paragraphs} 段，分布在 ${rule.chapters}/${project.chapters.length} 章${rule.marks ? `，标出 ${rule.marks} 处` : ""}${rule.kept ? `；其中 ${rule.kept} 段不是重复或纯符号，照原样保留` : ""}\n    ${examples}`;
    }),
  ].join("\n");
}
