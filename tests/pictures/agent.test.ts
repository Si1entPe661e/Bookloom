import { beforeEach, expect, it, vi } from "vitest";
import { importBook } from "../../src/book/import";
import type { Book } from "../../src/book/model";
import type { TurnRequest } from "../../src/codex/client";

const turns: TurnRequest[] = [];
vi.mock("../../src/codex/client", () => ({
  runTurn: async (turn: TurnRequest) => {
    turns.push(turn);
    return { text: "渡口\n船刚到。", images: [new Uint8Array([1])] };
  },
}));
const { drawPicture, readReply } = await import("../../src/pictures/agent");

let book: Book;
beforeEach(async () => {
  turns.length = 0;
  ({ book } = await importBook(
    "渡口.txt",
    new TextEncoder().encode(
      "第一章 渡口\n林遥在岸上等船。\n第二章 归船\n船上的人是她的祖父。",
    ),
  ));
});
const ask = (upTo?: { chapterId: string }) =>
  drawPicture({
    book,
    request: "画现在的情形",
    upTo,
    model: "model",
    signal: new AbortController().signal,
    onStep: () => {},
  });
const said = (turn: TurnRequest) =>
  JSON.stringify(turn.input) + turn.instructions;

it("says nothing of what is made from later chapters while reading", async () => {
  const [first, second] = book.project.chapters;
  const at = (chapterId: string) => ({ chapterId });
  book.project.storyNotes = [
    {
      id: "1",
      subject: "林遥",
      detail: "穿蓝布衣",
      quote: "",
      at: at(first.id),
    },
    {
      id: "2",
      subject: "祖父",
      detail: "船上的人",
      quote: "",
      at: at(second.id),
    },
  ];
  await ask({ chapterId: first.id });
  expect(said(turns[0])).toContain("穿蓝布衣");
  expect(said(turns[0])).not.toContain("祖父");
  await ask();
  expect(said(turns[1])).toContain("祖父");
});

it("refuses a reading place the book no longer has instead of opening all of it", async () => {
  await expect(ask({ chapterId: "gone" })).rejects.toThrow();
  expect(turns).toEqual([]);
});

it("names a picture by the first line, unless that is a sentence", () => {
  expect(readReply("**渡口**\n\n船刚到。")).toEqual({
    name: "渡口",
    note: "船刚到。",
  });
  const sentence = "这张图画的是".padEnd(60, "船");
  expect(readReply(sentence)).toEqual({ name: "", note: sentence });
});
