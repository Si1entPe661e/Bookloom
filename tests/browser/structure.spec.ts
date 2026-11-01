import { test, expect } from "@playwright/test";
import type { Project } from "../../src/core/model";
import {
  pendingCandidates,
  structureSuggestions,
} from "../../src/core/structure-review";
import { calls, desktop, type ModelCall } from "./support/desktop";
import { savedDraft } from "./support/state";
import {
  connectAccount,
  importNovel,
  openCreation,
  openEditor,
} from "./support/creation";
import {
  applyStructure,
  checkStructure,
  openStructureCheck,
  undoByKeyboard,
} from "./support/structure";

// Marks one line as a chapter heading and keeps the current role of every
// other candidate.
function model(call: ModelCall, heading: string) {
  if (call.kind !== "structure") return;
  return {
    decisions: call.data.candidates.map(
      (c: { id: string; line: string; current: string }) => ({
        id: c.id,
        role: c.line === heading ? "chapter" : c.current,
        reason: c.line === heading ? "后接正文，独立成章" : "",
      }),
    ),
  };
}
const heading = "港口往事";
const novel = `《雾港》
作者：周宁

第一章 开始
他走过第一座桥。
${heading}
那一年雾很大。
风里
船都停了。
第二章 归航
风停了。`;
// Every title and paragraph in reading order.
const reading = (p: Project) =>
  p.chapters.flatMap((c) => [c.title, ...c.blocks.map((b) => b.text)]);

test("possible headings are checked by the model and applied after confirmation", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await desktop(page, model, heading);
  await importNovel(page, "雾港.txt", novel);
  const imported = await savedDraft(page);
  const candidates = pendingCandidates(imported);
  expect(candidates.map((c) => c.text)).toContain(heading);
  await openCreation(page);
  await openEditor(page);
  await connectAccount(page);

  await openStructureCheck(page);
  await checkStructure(page);
  // The request carries the possible headings, not the rest of the book.
  const [request] = (await calls(page, "codex_analyse")).filter(
    (c) => c.kind === "structure",
  );
  expect(
    request.data.candidates.map((c: { line: string }) => c.line).sort(),
  ).toEqual(candidates.map((c) => c.text).sort());
  expect(JSON.stringify(request.data)).not.toContain(
    imported.chapters.at(-1)!.blocks.at(-1)!.text,
  );
  // Nothing changes until the suggestion is applied.
  const checked = await savedDraft(
    page,
    (p) => structureSuggestions(p).length > 0,
  );
  expect(structureSuggestions(checked).map((s) => s.text)).toEqual([heading]);
  expect(checked.chapters).toEqual(imported.chapters);

  await applyStructure(page);
  const applied = await savedDraft(
    page,
    (p) => p.chapters.length === imported.chapters.length + 1,
  );
  expect(applied.chapters.map((c) => c.title)).toContain(heading);
  expect(reading(applied)).toEqual(reading(imported));
  // The other line was judged as prose; no line is left to check.
  expect(
    pendingCandidates(applied).filter((c) => c.current === "body"),
  ).toEqual([]);
  expect(structureSuggestions(applied)).toEqual([]);

  // Undo restores the chapters and offers the suggestion again without a new
  // request.
  await undoByKeyboard(page);
  const undone = await savedDraft(
    page,
    (p) => p.chapters.length === imported.chapters.length,
  );
  expect(undone.chapters).toEqual(imported.chapters);
  expect(structureSuggestions(undone).map((s) => s.text)).toEqual([heading]);
  expect(
    (await calls(page, "codex_analyse")).filter((c) => c.kind === "structure"),
  ).toHaveLength(1);
  expect(errors).toEqual([]);
});
