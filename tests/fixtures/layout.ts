import { newId, type Project } from "../../src/core/model";
import type { LayoutPlan } from "../../src/core/layout-schema";

// A plan shaped like a model's answer, used where no model is available.
export function layoutPlan(
  project: Project,
  change: Partial<LayoutPlan> = {},
): LayoutPlan {
  const front = project.chapters[0];
  return {
    summary: "古典雅致：宋体正文，楷体章名，深红强调色。",
    author: project.author,
    stylesheet: `body { font-family: "Songti SC", STSong, SimSun, serif; line-height: 1.8; color: #2b2b2b; }
p { text-indent: 2em; text-align: justify; margin: 0 0 .3em; }
.bl-title-page { margin-top: 30%; text-align: center; }
.bl-book-title { font-family: "Kaiti SC", STKaiti, KaiTi, serif; font-size: 2em; color: #7a1f1f; }
.bl-book-author { text-indent: 0; text-align: center; color: #666; }
.bl-volume-page { margin-top: 30%; text-align: center; }
.bl-volume-label { font-size: .8em; letter-spacing: .3em; color: #888; }
.bl-volume-name { font-size: 1.5em; color: #7a1f1f; }
.bl-chapter-title { text-align: center; margin: 2.5em 0 1.5em; font-family: "Kaiti SC", STKaiti, KaiTi, serif; }
.bl-chapter-label { font-size: .75em; color: #888; letter-spacing: .2em; }
.bl-chapter-name { font-size: 1.4em; color: #7a1f1f; }
.bl-ornament { color: #b08a8a; }
.bl-ornament::after { content: ""; }
.bl-end { margin-top: 2em; color: #7a1f1f; }`,
    leadingSpaces: "remove",
    titlePage: { include: true, authorLine: `${project.author} 著` },
    intro: { chapterId: null, heading: "内容简介", omitBlockIds: [] },
    headings: {
      twoLine: true,
      pattern:
        "^(?<label>第[〇零一二三四五六七八九十百千万两\\d]+[章回节])\\s*(?<name>.*)$",
    },
    volumes: {
      pages: true,
      pattern:
        "^(?<label>第[〇零一二三四五六七八九十百千万两\\d]+[卷部集])\\s*(?<name>.*)$",
    },
    ornament: "❦",
    ending: {
      include: true,
      chapterId: project.chapters.at(-1)!.id,
      text: "完",
    },
    ...change,
    ...(change.intro === undefined && front.title === "正文"
      ? {
          intro: { chapterId: front.id, heading: "内容简介", omitBlockIds: [] },
        }
      : {}),
  };
}

export function withLayout(project: Project, plan: LayoutPlan): Project {
  const id = newId();
  return {
    ...project,
    creation: {
      records: [
        ...project.creation.records,
        {
          id,
          requestId: newId(),
          role: "layout",
          key: "0".repeat(64),
          model: "fixture",
          status: "completed",
          label: "生成排版方案",
          createdAt: new Date().toISOString(),
          dependencies: [],
          slices: [],
          structure: [],
          boundary: null,
          result: plan,
          message: "",
          threadId: null,
          turnId: null,
          usage: null,
        },
      ],
    },
    layout: {
      ...project.layout,
      active: { recordId: id, lastChapterId: project.chapters.at(-1)!.id },
    },
  };
}
