import { expect, test } from "@playwright/test";
import { join } from "node:path";
import {
  backToLibrary,
  bookmarkedHere,
  chooseNovel,
  contentsLabels,
  openContents,
  readerReady,
  runningHead,
  shelfTitles,
  toggleBookmark,
} from "./support/reader";

const directory = process.env.BOOKLOOM_READER_BOOKS;
for (const [name, entries] of [
  ["斗破苍穹.txt", 1649],
  ["无限恐怖 (zhttty).epub", 818],
  ["晚明.epub", 583],
] as const) {
  test(`real reader opens, navigates, and restores ${name}`, async ({
    page,
  }, info) => {
    test.skip(!directory, "Requires the user's local test_books directory.");
    test.setTimeout(120_000);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const started = Date.now();
    await chooseNovel(page, join(directory!, name));
    await readerReady(page, 90_000);
    const firstOpen = Date.now() - started;
    const labels = await contentsLabels(page);
    expect(labels.length).toBeGreaterThan(0);
    const last = labels.at(-1)!;
    await openContents(page, last, true);
    await expect(runningHead(page)).toHaveText(last);
    await toggleBookmark(page);
    await expect.poll(() => bookmarkedHere(page)).toBe(true);
    const reload = Date.now();
    await page.reload();
    await readerReady(page, 90_000);
    const reopen = Date.now() - reload;
    await expect(runningHead(page)).toHaveText(last);
    await expect.poll(() => bookmarkedHere(page)).toBe(true);
    await info.attach("timing", {
      body: JSON.stringify({ name, entries, firstOpen, reopen }),
      contentType: "application/json",
    });
    console.log(
      JSON.stringify({ name, firstOpenMs: firstOpen, reopenMs: reopen }),
    );
    await backToLibrary(page);
    await expect.poll(async () => (await shelfTitles(page)).length).toBe(1);
    expect(errors).toEqual([]);
  });
}
