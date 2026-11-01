import { describe, expect, it } from "vitest";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import JSZip from "jszip";
import { decodeText, importNovel } from "../src/core/import";
import { generateEpub } from "../src/core/export";
import { bookBefore } from "../src/core/creation";
import { sha256, type Workspace } from "../src/core/model";

const directory = process.env.BOOKLOOM_TEST_BOOKS;
const output = process.env.BOOKLOOM_REAL_BOOK_OUTPUT;
const normalized = (text: string) => text.replace(/\s+/g, " ").trim();
const textHash = (text: string) => sha256(new TextEncoder().encode(text));

async function exportAndCheck(workspace: Workspace, stem: string) {
  const { project } = workspace;
  const firstChapter = project.chapters.find((chapter) =>
    chapter.title.startsWith("第一章"),
  )!;
  for (const [scope, ids] of [
    ["sample", [firstChapter.id]],
    ["full", undefined],
  ] as const) {
    const start = performance.now();
    const bytes = await generateEpub(project, {
      chapterIds: ids ? [...ids] : undefined,
    });
    const reopened = await importNovel(`${stem}.epub`, bytes);
    const chapters = ids
      ? project.chapters.filter((chapter) => ids.includes(chapter.id))
      : project.chapters;
    expect(reopened.project.chapters.map((chapter) => chapter.title)).toEqual(
      chapters.map((chapter) => chapter.title),
    );
    const before = chapters
      .flatMap((chapter) =>
        chapter.blocks.map((block) => normalized(block.text)),
      )
      .join("\n");
    const after = reopened.project.chapters
      .flatMap((chapter) => chapter.blocks.map((block) => block.text))
      .join("\n");
    expect(await textHash(after)).toBe(await textHash(before));
    if (output) {
      await mkdir(output, { recursive: true });
      await writeFile(join(output, `${stem}-${scope}.epub`), bytes);
      await writeFile(
        join(output, `${stem}-${scope}.json`),
        JSON.stringify(
          {
            source: project.source.name,
            sourceSha256: project.source.sha256,
            chapters: chapters.length,
            blocks: chapters.reduce(
              (sum, chapter) => sum + chapter.blocks.length,
              0,
            ),
            bytes: bytes.length,
            elapsedSeconds: Number(
              ((performance.now() - start) / 1000).toFixed(2),
            ),
            contentSha256: await textHash(before),
          },
          null,
          2,
        ),
      );
    }
  }
}

describe.skipIf(!directory)("local user-supplied novels", () => {
  it("imports every TXT heading and nonblank line, then round-trips sample and full EPUB", async () => {
    const name = "斗破苍穹.txt";
    const bytes = new Uint8Array(await readFile(join(directory!, name)));
    const { text, encoding } = decodeText(bytes);
    expect(encoding).toBe("gb18030");
    const workspace = await importNovel(name, bytes);
    const { chapters } = workspace.project;
    expect(chapters).toHaveLength(1649); // 1 preface + 1,648 numbered chapters.
    expect(chapters[1].title).toBe("第一章 陨落的天才");
    expect(chapters.at(-1)?.title).toBe(
      "第一千六百四十八章 结束，也是开始！（大结局）",
    );
    const sourceLines = text
      .split(/\r\n|\r|\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const restoredLines = chapters.flatMap((chapter, i) => [
      ...(i ? [chapter.originalTitle] : []),
      ...chapter.blocks.map((block) => block.sourceText.trim()),
    ]);
    expect(restoredLines).toHaveLength(sourceLines.length);
    expect(await textHash(restoredLines.join("\n"))).toBe(
      await textHash(sourceLines.join("\n")),
    );
    expect(
      chapters
        .flatMap((chapter) => chapter.blocks)
        .every(
          (block) =>
            text.slice(block.source.start, block.source.end) ===
            block.sourceText,
        ),
    ).toBe(true);
    expect(workspace.sourceBytes.length).toBe(bytes.length);
    expect(await sha256(workspace.sourceBytes)).toBe(await sha256(bytes));
    await exportAndCheck(workspace, "txt-novel");

    // The reading agent for the last chapter may search everything before it.
    const target = chapters.at(-1)!;
    const boundary = {
      chapterId: target.id,
      blockId: target.blocks[0].id,
      edge: "after" as const,
    };
    const start = performance.now();
    const book = bookBefore(workspace.project, boundary);
    expect(performance.now() - start).toBeLessThan(2000);
    expect(book.at(-1)!.blockId).toBe(target.blocks[0].id);
    expect(book.some((b) => b.blockId === target.blocks[1].id)).toBe(false);
    expect(book[0].chapterId).toBe(chapters[0].id);
    // The desktop bridge accepts at most 64 MiB of book text per request.
    expect(new TextEncoder().encode(JSON.stringify(book)).length).toBeLessThan(
      64 * 1024 * 1024,
    );
  }, 180_000);

  it("imports every EPUB TOC entry and all source paragraphs, then round-trips sample and full EPUB", async () => {
    const name = "无限恐怖 (zhttty).epub";
    const bytes = new Uint8Array(await readFile(join(directory!, name)));
    const workspace = await importNovel(name, bytes);
    const { project } = workspace;
    expect(project.title).toBe("无限恐怖");
    expect(project.author).toBe("zhttty");
    expect(project.chapters).toHaveLength(818);
    expect(project.importWarnings).toHaveLength(1); // Original media is retained only in the project source.
    const zip = await JSZip.loadAsync(bytes);
    const ncx = new DOMParser().parseFromString(
      await zip.file("OEBPS/toc.ncx")!.async("string"),
      "application/xml",
    );
    const labels = [...ncx.querySelectorAll("navPoint > navLabel > text")].map(
      (node) => normalized(node.textContent || ""),
    );
    expect(project.chapters.map((chapter) => chapter.title)).toEqual(labels);
    const documents = [
      ...new Set(
        [...ncx.querySelectorAll("navPoint > content")].map(
          (node) => `OEBPS/${node.getAttribute("src")!.split("#")[0]}`,
        ),
      ),
    ];
    const paragraphs: string[] = [];
    let sourceParagraphs = 0;
    for (const path of documents) {
      const document = new DOMParser().parseFromString(
        await zip.file(path)!.async("string"),
        "application/xhtml+xml",
      );
      for (const node of document.querySelectorAll("body p")) {
        if (normalized(node.textContent || "")) sourceParagraphs++;
        const copy = node.cloneNode(true) as Element;
        copy
          .querySelectorAll(
            "script, style, noscript, svg, img, audio, video, object, iframe, math",
          )
          .forEach((element) => element.remove());
        // A source <br> is a paragraph boundary in Bookloom, unlike formatting newlines.
        copy
          .querySelectorAll("br")
          .forEach((element) =>
            element.replaceWith(document.createTextNode("\0")),
          );
        paragraphs.push(
          ...(copy.textContent || "")
            .split("\0")
            .map(normalized)
            .filter(Boolean),
        );
      }
    }
    expect(sourceParagraphs).toBe(24_593);
    // Decorative div text also becomes paragraphs. Check original paragraphs in order,
    // allowing those additional source text blocks between them.
    const imported = project.chapters.flatMap((chapter) =>
      chapter.blocks
        .filter((block) => block.kind === "paragraph")
        .map((block) => block.text),
    );
    let cursor = 0;
    for (const text of imported) if (text === paragraphs[cursor]) cursor++;
    expect(cursor).toBe(paragraphs.length);
    expect(workspace.sourceBytes.length).toBe(bytes.length);
    expect(await sha256(workspace.sourceBytes)).toBe(await sha256(bytes));
    await exportAndCheck(workspace, "epub-novel");
  }, 180_000);
});
