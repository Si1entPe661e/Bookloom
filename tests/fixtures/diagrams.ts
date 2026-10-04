import { importNovel } from "../../src/core/import";
import {
  analysisCandidates,
  beginAnalysis,
  completeAnalysis,
  reviewFact,
} from "../../src/core/analysis";

export async function diagramFixture() {
  const w = await importNovel(
    "同行.txt",
    new TextEncoder().encode(
      "第一章 同行\n林舟与阿澜是同行的伙伴。\n旧码头位于石城的东侧。\n第二章 秘密\n林舟与阿澜其实是兄妹。",
    ),
  );
  const ch = w.project.chapters[0],
    at = {
      chapterId: ch.id,
      blockId: ch.blocks.at(-1)!.id,
      edge: "after" as const,
    };
  let p = w.project;
  for (const c of p.chapters) {
    const begun = await beginAnalysis(p, c.id, "fixture");
    const rows = c.blocks.flatMap((b, i) => {
      const place = c === p.chapters[0] && i === 1;
      const names = place ? ["旧码头", "石城"] : ["林舟", "阿澜"];
      return names.map((subject) => ({
        subject,
        entityKind: place ? "place" : "character",
        kind: place ? "location" : "relationship",
        value: place
          ? "旧码头在石城东侧"
          : c.title.includes("秘密")
            ? "兄妹"
            : "同行的伙伴",
        certainty: "explicit",
        storyTime: null,
        evidence: [{ blockId: b.id, quote: b.text }],
      }));
    });
    const fs = analysisCandidates(begun.project, begun.task, { facts: rows });
    p = completeAnalysis(begun.project, begun.task.id, fs, {
      threadId: "fixture",
      turnId: "fixture",
      usage: null,
    });
    for (const f of fs) p = reviewFact(p, f.id, "confirmed");
  }
  w.project = p;
  return { w, at };
}
