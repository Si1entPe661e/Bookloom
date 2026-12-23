import { expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { JSDOM } from "jsdom";
import type { Project } from "../../../src/core/model";
import { readEpub } from "../../support/epub";

// The parsers in tests/support use DOMParser; Playwright tests run in Node.
globalThis.DOMParser ??= new JSDOM().window.DOMParser;
export { readEpub };

// A stored value from the app's idb-keyval store, read the way the app
// stores it. Byte arrays come back as their lengths.
async function stored<T>(page: Page, key: string): Promise<T | undefined> {
  return page.evaluate(
    (key) =>
      new Promise<unknown>((resolve, reject) => {
        const open = indexedDB.open("keyval-store");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains("keyval"))
            return resolve(undefined);
          const request = db
            .transaction("keyval")
            .objectStore("keyval")
            .get(key);
          request.onerror = () => reject(request.error);
          request.onsuccess = () =>
            resolve(
              JSON.parse(
                JSON.stringify(request.result ?? null, (_, value) =>
                  value instanceof Uint8Array ? value.length : value,
                ),
              ) ?? undefined,
            );
        };
      }),
    key,
  ) as Promise<T | undefined>;
}

// The project of the saved draft, as it would reopen after a reload.
export const draft = async (page: Page) =>
  (await stored<{ project: Project }>(page, "bookloom-workspace-v1"))?.project;

// Waits until the saved draft satisfies the check and returns it.
export async function savedDraft(
  page: Page,
  check: (project: Project) => boolean = () => true,
) {
  let found: Project | undefined;
  await expect
    .poll(
      async () => {
        const project = await draft(page);
        return !!project && check((found = project));
      },
      { timeout: 15_000 },
    )
    .toBe(true);
  return found!;
}

export const library = (page: Page) =>
  stored<{ id: string; title: string; chapters: number }[]>(
    page,
    "bookloom-library-v1",
  ).then((books) => books || []);

// Saves a download and reads it as an EPUB.
export async function downloadedEpub(download: {
  path(): Promise<string | null>;
}) {
  return readEpub(await readFile((await download.path())!));
}
