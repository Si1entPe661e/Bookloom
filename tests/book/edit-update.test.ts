import { it, expect } from "vitest";
import { importBook } from "../../src/book/import";
import { newId, figureSchema } from "../../src/book/model";
import {
  editText,
  tidySpaces,
  renameChapter,
  splitChapter,
  moveChapter,
  mergeWithPrevious,
  setVolume,
  addFigure,
  removeFigure,
  updateFigure,
} from "../../src/book/edit";
import { compareSource, applySource } from "../../src/book/update";

const read = async (text = "第一章 风\n　　甲  乙 \n雨\n第二章 雪\n冰") =>
  (await importBook("a.txt", new TextEncoder().encode(text))).book;

it("tidies, edits and restores without copying untouched chapters or blocks", async () => {
  const { project: p } = await read();
  const [a, b] = p.chapters;
  const first = a.blocks[0];
  const clean = tidySpaces(p);
  expect(clean.chapters[1]).toBe(b);
  expect(clean.chapters[0].blocks[0]).toMatchObject({
    text: "甲 乙",
    original: first.text,
  });
  expect(clean.chapters[0].blocks[1]).toBe(a.blocks[1]);
  const edited = editText(clean, first.id, "丙");
  expect(edited.chapters[0].blocks[0].original).toBe(first.text);
  expect(editText(edited, first.id, first.text).chapters[0]).toStrictEqual(a);
  const renamed = renameChapter(renameChapter(edited, a.id, "一"), a.id, "二");
  expect(renamed.chapters[0].originalTitle).toBe(a.title);
  expect(renameChapter(renamed, a.id, a.title).chapters[0]).toStrictEqual(
    edited.chapters[0],
  );
});

it("keeps figures anchored through structural edits, including merged opening pictures", async () => {
  const { project: p } = await read();
  const [a, b] = p.chapters;
  const block = a.blocks[1];
  const figure = figureSchema.parse({
    id: newId(),
    assetId: newId(),
    slot: "text",
    chapterId: a.id,
    blockId: block.id,
  });
  const split = splitChapter(addFigure(p, figure), block.id, "雨夜");
  const next = split.chapters[1];
  expect(split.figures[0].chapterId).toBe(next.id);
  expect(split.chapters[2]).toBe(b);
  const opening = {
    ...figure,
    id: newId(),
    chapterId: next.id,
    slot: "opening" as const,
    blockId: undefined,
  };
  const moved = moveChapter(addFigure(split, opening), next.id, 2);
  expect(moved.chapters[2].blocks).toBe(next.blocks);
  const merged = mergeWithPrevious(moved, next.id);
  expect(merged.chapters[1].blocks[1]).toMatchObject({
    kind: "heading",
    text: "雨夜",
  });
  expect(merged.chapters[1].blocks[2]).toBe(block);
  expect(merged.figures[0]).toMatchObject({
    chapterId: b.id,
    blockId: block.id,
  });
  expect(merged.figures[1]).toMatchObject({
    chapterId: b.id,
    blockId: merged.chapters[1].blocks[1].id,
    slot: "text",
  });
  const final = removeFigure(
    updateFigure(merged, figure.id, { size: "page" }),
    opening.id,
  );
  expect(final.figures.map((f) => f.size)).toEqual(["page"]);
  expect(figure.size).toBe("large");
  expect(() => splitChapter(p, a.blocks[0].id, "章")).toThrow();
  expect(() => splitChapter(p, block.id, " ")).toThrow();
  expect(() => mergeWithPrevious(p, a.id)).toThrow();
});

it("aligns added and revised chapters while preserving edits, renamed titles, volumes and paragraph IDs", async () => {
  const book = await read("第一章 风\n甲\n乙\n丙\n第二章 雪\n冰");
  const [a, b] = book.project.chapters;
  const p = setVolume(
    renameChapter(editText(book.project, a.blocks[1].id, "本地"), a.id, "自定"),
    [a.id],
    "我的卷",
  );
  const fresh = await read(
    "序章\n前\n第一章 风\n插入\n乙\n丙\n末尾\n第一章 新\n新\n第二章 雪\n冰\n尾声\n后",
  );
  const changes = compareSource(p, fresh.project);
  expect(changes).toMatchObject({
    added: 3,
    changed: 1,
    missing: 0,
    edited: 1,
  });
  const result = applySource({ ...book, project: p }, fresh, changes);
  const chapters = result.project.chapters;
  expect(chapters.map((c) => c.title)).toEqual([
    "序章",
    "自定",
    "第一章 新",
    "第二章 雪",
    "尾声",
  ]);
  expect(chapters[1]).toMatchObject({ id: a.id, volume: "我的卷" });
  expect(chapters[1].blocks.map((b) => b.text)).toEqual([
    "插入",
    "本地",
    "丙",
    "末尾",
  ]);
  expect(chapters[1].blocks[1]).toBe(p.chapters[0].blocks[1]);
  expect(chapters[1].blocks[2]).toBe(a.blocks[2]);
  expect(chapters[3]).toBe(b);
  expect(result.source).toBe(fresh.source);
  expect(result.project.id).toBe(book.project.id);
  expect(compareSource(result.project, fresh.project)).toMatchObject({
    added: 0,
    changed: 0,
    missing: 0,
  });
});

it("matches identical content before repeated headings and keeps missing chapters unless removed", async () => {
  const book = await read("第一章\n甲\n第二章\n旧\n第一章\n乙\n第二章\n丙");
  const fresh = await read("第一章\n新甲\n第一章\n乙\n第三章\n丙");
  const changes = compareSource(book.project, fresh.project);
  expect(changes).toMatchObject({ added: 0, missing: 1, changed: 2 });
  const kept = applySource(book, fresh, changes);
  expect(kept.project.chapters.map((c) => c.id)).toEqual(
    book.project.chapters.map((c) => c.id),
  );
  const removed = applySource(book, fresh, { ...changes, removeMissing: true });
  expect(removed.project.chapters.map((c) => c.blocks[0].text)).toEqual([
    "新甲",
    "乙",
    "丙",
  ]);
  expect(compareSource(kept.project, book.project).added).toBe(0);
});

it("appends a file containing only the latest installment after retained chapters", async () => {
  const book = await read();
  const more = await read("第三章 春\n花开了。");
  const changes = compareSource(book.project, more.project);
  expect(changes).toMatchObject({ added: 1, missing: 2, changed: 0 });
  expect(
    applySource(book, more, changes).project.chapters.map((c) => c.title),
  ).toEqual(["第一章 风", "第二章 雪", "第三章 春"]);
});

it("never uses a changed chapter twice when surrounding chapters swap places", async () => {
  const book = await read("第一章\n甲\n第二章\n乙\n第三章\n丙");
  const next = await read("第二章\n新乙\n第三章\n丙\n第一章\n甲\n第二章\n新章");
  const changes = compareSource(book.project, next.project);
  expect(changes).toMatchObject({ added: 1, changed: 1, missing: 0 });
  const updated = applySource(book, next, changes);
  expect(new Set(updated.project.chapters.map((c) => c.id)).size).toBe(4);
});

it("does not replace a newer local edit with an out-of-date comparison", async () => {
  const book = await read(),
    next = await read("第一章 风\n雨\n第三章\n新增");
  const changes = compareSource(book.project, next.project);
  const project = editText(
    book.project,
    book.project.chapters[0].blocks[1].id,
    "刚改过",
  );
  expect(() => applySource({ ...book, project }, next, changes)).toThrow();
});
