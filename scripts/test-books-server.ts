import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";

// Serves the gitignored local test_books folder to the dev server only, so
// real novels can be opened from the app without being bundled or committed.
export const testBooksRoute = "/__test-books";
const bookPattern = /\.(txt|epub)$/i;

export async function listTestBooks(directory: string): Promise<string[]> {
  const names = await readdir(directory).catch(() => []);
  return names
    .filter((name) => bookPattern.test(name))
    .sort((a, b) => a.localeCompare(b, "zh-CN"));
}

export function testBooksHandler(directory: string) {
  return async (request: IncomingMessage, response: ServerResponse) => {
    const books = await listTestBooks(directory);
    const path = (request.url ?? "/").split("?")[0];
    if (path === "/" || path === "") {
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify(books));
      return;
    }
    let name = "";
    try {
      name = decodeURIComponent(path.slice(1));
    } catch {}
    // Only exact names from the listing are served, which rules out traversal.
    if (!books.includes(name)) {
      response.statusCode = 404;
      response.end();
      return;
    }
    response.setHeader("Content-Type", "application/octet-stream");
    response.end(await readFile(join(directory, name)));
  };
}

export function testBooks(directory: string): Plugin {
  return {
    name: "bookloom-test-books",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use(testBooksRoute, testBooksHandler(directory));
    },
  };
}
