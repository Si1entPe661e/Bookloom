import { beforeEach, expect, it, vi } from "vitest";
import { importBook } from "../../src/book/import";

vi.mock("../../src/book/storage", () => ({
  createShelf: () => ({ save: async () => {} }),
}));
const { changeBook, changeProject, library, redo, undo } =
  await import("../../src/app/library");

const titled = (title: string) =>
  changeProject((project) => ({ ...project, title }));
const project = () => library.get().book!.project;
beforeEach(async () => {
  const { book } = await importBook(
    "旧书名.txt",
    new TextEncoder().encode("第一章 渡口\n船来了。\n第二章 归船\n船走了。"),
  );
  library.set({ book, undo: [], redo: [] });
});

it("takes steps back and forth, and forgets the way forward after a new one", () => {
  titled("甲");
  titled("乙");
  undo();
  expect(project().title).toBe("甲");
  redo();
  expect(project().title).toBe("乙");
  undo();
  titled("丙");
  redo();
  expect(project().title).toBe("丙");
});

it("counts a slider's movement as one step", () => {
  const { title } = project();
  for (const next of ["甲", "乙", "丙"])
    changeProject((p) => ({ ...p, title: next }), { step: "size" });
  undo();
  expect(project().title).toBe(title);
});

it("keeps a picture that arrived in the meantime when steps before it are taken back", () => {
  titled("甲");
  titled("乙");
  undo();
  const note = { id: "n" } as never;
  changeBook(
    (book) => ({
      ...book,
      project: {
        ...book.project,
        storyNotes: [...book.project.storyNotes, note],
      },
    }),
    { silent: true },
  );
  undo();
  expect(project().storyNotes).toEqual([note]);
  redo();
  redo();
  expect(project()).toMatchObject({ title: "乙", storyNotes: [note] });
});
