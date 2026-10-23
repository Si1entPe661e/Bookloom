import { afterAll, describe, expect, it } from "vitest";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { listTestBooks, testBooksHandler } from "../scripts/test-books-server";

async function request(directory: string, url: string) {
  const headers: Record<string, string> = {};
  let body: Buffer = Buffer.alloc(0);
  const response = {
    statusCode: 200,
    setHeader(name: string, value: string) {
      headers[name] = value;
    },
    end(chunk?: string | Buffer) {
      if (chunk) body = Buffer.from(chunk);
    },
  };
  await testBooksHandler(directory)(
    { url } as IncomingMessage,
    response as unknown as ServerResponse,
  );
  return { status: response.statusCode, headers, body };
}

describe("local test books on the dev server", async () => {
  const root = await mkdtemp(join(tmpdir(), "bookloom-test-books-"));
  const directory = join(root, "test_books");
  await mkdir(directory);
  await writeFile(join(directory, "晚明.epub"), "epub");
  await writeFile(join(directory, "斗破苍穹.txt"), "txt");
  await writeFile(join(directory, "notes.md"), "skip");
  await writeFile(join(root, "secret.txt"), "secret");
  afterAll(() => rm(root, { recursive: true, force: true }));

  it("lists only novels, in a stable order", async () => {
    const response = await request(directory, "/");
    expect(JSON.parse(response.body.toString())).toEqual(
      await listTestBooks(directory),
    );
    expect(await listTestBooks(directory)).toEqual(
      ["斗破苍穹.txt", "晚明.epub"].sort((a, b) => a.localeCompare(b, "zh-CN")),
    );
  });

  it("serves a listed book by its encoded name", async () => {
    const response = await request(
      directory,
      `/${encodeURIComponent("斗破苍穹.txt")}?t=1`,
    );
    expect(response.status).toBe(200);
    expect(response.body.toString()).toBe("txt");
  });

  it("refuses files outside the listing", async () => {
    for (const url of [
      "/notes.md",
      "/../secret.txt",
      `/${encodeURIComponent("../secret.txt")}`,
      "/%E0%A4%A",
    ]) {
      const response = await request(directory, url);
      expect(response.status, url).toBe(404);
      expect(response.body.length, url).toBe(0);
    }
  });

  it("lists nothing when the folder is absent", async () => {
    expect(await listTestBooks(join(root, "missing"))).toEqual([]);
  });
});
