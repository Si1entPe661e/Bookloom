import { expect, test, type Page } from "@playwright/test";
import { novelText } from "../fixtures/novel";
import { bookShown, frameWith, importBook } from "./reader-helpers";

async function fontStyle(page: Page, selector: string) {
  return page
    .locator(selector)
    .first()
    .evaluate((element) => {
      const css = getComputedStyle(element);
      return {
        family: css.fontFamily,
        size: parseFloat(css.fontSize),
        weight: Number(css.fontWeight),
        smoothing: css.getPropertyValue("-webkit-font-smoothing"),
      };
    });
}
async function bookFont(page: Page) {
  const frame = await frameWith(page, "林遥在旧码头");
  return frame
    .locator("p")
    .filter({ hasText: "林遥在旧码头" })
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

test("book pages and interface surfaces use readable local fonts, with weight settings surviving reload", async ({
  page,
}) => {
  await importBook(page, "潮汐来信.txt", novelText);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: "output/playwright/reader-fonts.png" });
  // The reader's size sets the page's root size; the book's own font applies.
  expect(await bookFont(page)).toMatchObject({ root: 22, weight: 400 });
  expect(await fontStyle(page, ".reader-toc-label")).toMatchObject({
    family: expect.stringContaining("Inter"),
    size: 16,
  });
  expect(
    (await fontStyle(page, ".reader-topbar-title")).size,
  ).toBeGreaterThanOrEqual(14);
  expect(
    (await fontStyle(page, ".reader-position-label")).size,
  ).toBeGreaterThanOrEqual(12);
  expect((await fontStyle(page, "html")).smoothing).not.toBe("antialiased");
  await page.getByRole("button", { name: "阅读设置", exact: true }).click();
  await page.screenshot({ path: "output/playwright/reader-font-settings.png" });
  await page.getByRole("slider", { name: "阅读字重", exact: true }).fill("700");
  await expect(page.getByLabel("当前字重")).toHaveText("700");
  await page.getByRole("switch", { name: "覆盖书籍字体" }).check();
  await page.getByRole("button", { name: "关闭", exact: true }).click();
  await expect
    .poll(() => bookFont(page))
    .toMatchObject({
      family: expect.stringContaining("LXGW WenKai GB Screen"),
      weight: 700,
    });
  await page.reload();
  await bookShown(page);
  await expect
    .poll(() => bookFont(page))
    .toMatchObject({
      family: expect.stringContaining("LXGW WenKai GB Screen"),
      weight: 700,
    });
  await page.getByRole("button", { name: "返回书架" }).click();
  await expect(page.locator(".shelf-book")).toHaveCount(1);
  expect(
    (await fontStyle(page, ".shelf-book-info h2")).size,
  ).toBeGreaterThanOrEqual(16);
  expect(
    (await fontStyle(page, ".library-filters button")).size,
  ).toBeGreaterThanOrEqual(14);
  await page.screenshot({ path: "output/playwright/library-fonts.png" });
  await page
    .getByRole("button", { name: "阅读《潮汐来信》", exact: true })
    .click();
  await page.getByRole("button", { name: "创作", exact: true }).click();
  await page.getByLabel("更多操作").click();
  await page.getByRole("button", { name: "编辑", exact: true }).click();
  expect(
    (await fontStyle(page, ".view-tabs button")).size,
  ).toBeGreaterThanOrEqual(14);
  expect((await fontStyle(page, ".chapter-item-text strong")).family).toContain(
    "Inter",
  );
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

type DomNode = {
  nodeId: number;
  nodeName: string;
  documentURL?: string;
  children?: DomNode[];
  shadowRoots?: DomNode[];
  contentDocument?: DomNode;
};
test("book pages and Latin interface glyphs come from bundled fonts and keep working without external network access", async ({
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
  await frameWith(page, "林遥在旧码头");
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
        familyName: expect.stringMatching(/WenKai/i),
      }),
    ]),
  );
  const actualFonts = async (selector: string) => {
    const { nodeId } = await client.send("DOM.querySelector", {
      nodeId: root.nodeId,
      selector,
    });
    return (await client.send("CSS.getPlatformFontsForNode", { nodeId })).fonts;
  };
  // Like Readest, Chinese interface text uses the platform UI font and falls
  // back to the bundled Noto Sans SC where no such font exists.
  expect(
    (await actualFonts(".reader-toc-label")).some(
      (font) =>
        (font.isCustomFont && /Noto Sans SC/i.test(font.familyName)) ||
        /PingFang|Hiragino Sans|Microsoft YaHei/i.test(font.familyName),
    ),
  ).toBe(true);
  expect(external).toEqual([]);
});
