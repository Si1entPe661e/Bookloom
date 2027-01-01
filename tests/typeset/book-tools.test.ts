import { expect, it } from "vitest";
import { assemble } from "../../src/book/import/base";
import {
  newId,
  type Chapter,
  type Point,
  type Project,
} from "../../src/book/model";
import { bookTools, readable, searchBook } from "../../src/codex/book-tools";

function chapter(title: string, ...lines: string[]): Chapter {
  return {
    id: newId(),
    title,
    volume: title + "卷",
    blocks: lines.map((text) => ({ id: newId(), text, kind: "paragraph" })),
  };
}
const first = chapter("序", "遇见风", "等风");
const second = chapter("求索", "风起", "风中密信", "密信的下落");
const third = chapter("终局", "密信里的风");
const chapters = [first, second, third];
const {
  book: { project },
} = await assemble(
  "风.txt",
  new Uint8Array([1]),
  "txt",
  "UTF-8",
  { chapters },
  [],
);

async function replies(book: Project, point?: Point) {
  const tools = bookTools(book, point);
  const run = async (name: string, args: Record<string, unknown>) => {
    const tool = tools.find((tool) => tool.name === name)!;
    try {
      return await tool.run(args, new AbortController().signal);
    } catch (error) {
      return { error: (error as Error).message };
    }
  };
  return Promise.all([
    run("list_chapters", {}),
    run("list_chapters", { from: 3 }),
    run("search_book", { words: ["风"], limit: 1 }),
    run("search_book", { words: ["密信"] }),
    run("search_book", { words: ["风|密信"], regex: true, newest_first: true }),
    run("read_chapter", { chapter: 1 }),
    run("read_chapter", { chapter: 2 }),
    run("read_chapter", { chapter: 2, from: 3 }),
    run("read_chapter", { chapter: 3 }),
    run("read_chapter", { chapter: 999 }),
  ]);
}

it.each([0, 1, 2, 3])(
  "exposes only the readable prefix through paragraph %i",
  async (count) => {
    const point = {
      chapterId: second.id,
      blockId: second.blocks[count - 1]?.id,
    };
    const prefix = [
      first,
      { ...second, blocks: second.blocks.slice(0, count) },
    ];
    expect(readable(project, point)).toEqual(prefix);
    const visible = await replies(project, point);
    expect(visible).toEqual(
      await replies({ ...project, chapters: prefix }, point),
    );
    expect(visible[0]).toContain(second.title);
    expect(visible[5]).toContain(first.blocks[1].text);
    expect(JSON.stringify(visible)).not.toContain(third.title);
    expect(
      (await searchBook(readable(project, point), ["风"], { limit: 1 })).total,
    ).toBe(2 + Math.min(count, 2));
  },
);

it("keeps a moved block as the limit, falling back to the title if the block is gone", () => {
  expect(
    readable(project, { chapterId: third.id, blockId: first.blocks[0].id }),
  ).toEqual([{ ...first, blocks: first.blocks.slice(0, 1) }]);
  expect(readable(project, { chapterId: second.id, blockId: newId() })).toEqual(
    [first, { ...second, blocks: [] }],
  );
});

it("refuses access on a stale limit and reads the whole book without one", async () => {
  const stale = { chapterId: newId(), blockId: newId() };
  expect(readable(project, stale)).toEqual([]);
  expect(JSON.stringify(await replies(project, stale))).not.toContain(
    first.title + "卷",
  );
  expect(readable(project)).toEqual(chapters);
  const all = await replies(project);
  expect(all[0]).toContain(third.title);
  expect(all[8]).toContain(third.blocks[0].text);
});

it("counts matching paragraphs independently of result order and limit", async () => {
  const result = await searchBook(chapters, ["风", "密信"], {
    newest: true,
    limit: 1,
  });
  expect(result.total).toBe(2);
  expect(result.found.map((passage) => passage.blockId)).toEqual([
    third.blocks[0].id,
  ]);
  await expect(searchBook(chapters, ["["], { regex: true })).rejects.toThrow();
});

it("keeps whole code points when clipping search results", async () => {
  const prefix = "风".repeat(259) + "😀";
  const book = { ...project, chapters: [chapter("东", prefix + "西")] };
  const search = bookTools(book).find((tool) => tool.name === "search_book")!;
  const result = await search.run(
    { words: ["风"] },
    new AbortController().signal,
  );
  expect(result).toContain(prefix);
});
