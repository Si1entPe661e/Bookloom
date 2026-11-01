import { expect, test, type Page } from "@playwright/test";
import { novelText } from "../fixtures/novel";
import { defaultReaderSettings, readerFonts } from "../../src/core/reader";
import { bookShown, frameWith, importBook } from "./reader-helpers";
import { changeReaderSettings, readerSettings } from "./support/reader";
import { savedDraft } from "./support/state";

const clause = (text: string) => text.trim().split(/[，。]/)[0];
const firstFamily = (stack: string) => stack.split(",")[0].replace(/"/g, "");

// The font of a paragraph on the book page and the page's root size.
async function bookFont(page: Page, text: string) {
  const frame = await frameWith(page, text);
  return frame
    .locator("p")
    .filter({ hasText: text })
    .evaluate((p) => {
      const css = getComputedStyle(p);
      return {
        family: css.fontFamily,
        root: parseFloat(
          getComputedStyle(p.ownerDocument.documentElement).fontSize,
        ),
        weight: Number(css.fontWeight),
      };
    });
}

test("the chosen reading size, weight and font reach the book page and survive reload", async ({
  page,
}) => {
  await importBook(page, "潮汐来信.txt", novelText);
  const text = clause((await savedDraft(page)).chapters[0].blocks[0].text);
  // The reader's size sets the page's root size; the book's own font applies.
  expect(await bookFont(page, text)).toMatchObject({
    root: defaultReaderSettings.fontSize,
    weight: defaultReaderSettings.fontWeight,
  });
  await changeReaderSettings(page, { weight: 700, overrideFont: true });
  expect(await readerSettings(page)).toMatchObject({
    fontWeight: 700,
    overrideFont: true,
    font: "wenkai",
  });
  const chosen = {
    family: expect.stringContaining(firstFamily(readerFonts.wenkai.value)),
    weight: 700,
  };
  await expect.poll(() => bookFont(page, text)).toMatchObject(chosen);
  await page.reload();
  await bookShown(page);
  await expect.poll(() => bookFont(page, text)).toMatchObject(chosen);
});

type DomNode = {
  nodeId: number;
  nodeName: string;
  documentURL?: string;
  children?: DomNode[];
  shadowRoots?: DomNode[];
  contentDocument?: DomNode;
};
test("book pages use the bundled reading font and need no external network access", async ({
  page,
  context,
}) => {
  const external: string[] = [];
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (
      url.protocol !== "blob:" &&
      !url.hostname.match(/^(127\.0\.0\.1|localhost)$/)
    ) {
      external.push(route.request().url());
      await route.abort();
    } else await route.continue();
  });
  const client = await context.newCDPSession(page);
  await client.send("DOM.enable");
  await client.send("CSS.enable");
  // Exercise the bundled fallback even on Macs that already have WenKai installed.
  await client.send("CSS.setLocalFontsEnabled", { enabled: false });
  await page.addInitScript(() =>
    localStorage.setItem(
      "bookloom-reader-settings",
      JSON.stringify({ overrideFont: true }),
    ),
  );
  await importBook(page, "潮汐来信.txt", novelText);
  const book = await savedDraft(page);
  await frameWith(page, clause(book.chapters[0].blocks[0].text));
  await page.evaluate(() => document.fonts.ready);
  const { root } = (await client.send("DOM.getDocument", {
    depth: -1,
    pierce: true,
  })) as { root: DomNode };
  const documents: DomNode[] = [];
  const walk = (node: DomNode) => {
    if (node.contentDocument) {
      // foliate-js writes each book page into an srcdoc frame.
      if (node.contentDocument.documentURL === "about:srcdoc")
        documents.push(node.contentDocument);
      walk(node.contentDocument);
    }
    for (const child of [...(node.children || []), ...(node.shadowRoots || [])])
      walk(child);
  };
  walk(root);
  const fonts: { familyName: string; isCustomFont: boolean }[] = [];
  for (const doc of documents) {
    const { nodeIds } = await client.send("DOM.querySelectorAll", {
      nodeId: doc.nodeId,
      selector: "p[id^='b-']",
    });
    for (const nodeId of nodeIds.slice(0, 3))
      fonts.push(
        ...(await client.send("CSS.getPlatformFontsForNode", { nodeId })).fonts,
      );
  }
  expect(fonts).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        isCustomFont: true,
        familyName: expect.stringMatching(
          new RegExp(firstFamily(readerFonts.wenkai.value), "i"),
        ),
      }),
    ]),
  );
  expect(external).toEqual([]);
});
