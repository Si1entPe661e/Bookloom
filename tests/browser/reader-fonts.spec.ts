import { expect, test, type Page } from "@playwright/test";
import { novelText } from "../fixtures/novel";

async function openNovel(page: Page) {
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "导入小说", exact: true }),
  ).toBeEnabled();
  await page.getByLabel("选择小说文件", { exact: true }).setInputFiles({
    name: "潮汐来信.txt",
    mimeType: "text/plain",
    buffer: Buffer.from(novelText),
  });
  await expect(page.locator(".reader-document h2")).toBeVisible();
}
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
test("reading text and all interface surfaces use readable local fonts, with weight settings surviving reload", async ({
  page,
}) => {
  await openNovel(page);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: "output/playwright/reader-fonts.png" });
  expect(await fontStyle(page, ".reader-document")).toMatchObject({
    family: expect.stringContaining("LXGW WenKai GB Screen"),
    size: 22,
    weight: 400,
  });
  expect(await fontStyle(page, ".reader-toc button")).toMatchObject({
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
  await page.getByRole("button", { name: "关闭", exact: true }).click();
  expect((await fontStyle(page, ".reader-document")).weight).toBe(700);
  await page.reload();
  await expect(page.locator(".reader-document")).toBeVisible();
  expect((await fontStyle(page, ".reader-document")).weight).toBe(700);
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
test("reading and Latin interface glyphs come from bundled fonts and keep working without external network access", async ({
  page,
  context,
}) => {
  const external: string[] = [];
  await context.route("**/*", async (route) => {
    if (
      !new URL(route.request().url()).hostname.match(
        /^(127\.0\.0\.1|localhost)$/,
      )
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
  await openNovel(page);
  await page.evaluate(() => document.fonts.ready);
  const { root } = await client.send("DOM.getDocument");
  const actualFonts = async (selector: string) => {
    const { nodeId } = await client.send("DOM.querySelector", {
      nodeId: root.nodeId,
      selector,
    });
    return (await client.send("CSS.getPlatformFontsForNode", { nodeId })).fonts;
  };
  expect(await actualFonts(".reader-document p.paragraph span")).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        isCustomFont: true,
        familyName: expect.stringMatching(/WenKai/i),
      }),
    ]),
  );
  // Like Readest, Chinese interface text uses the platform UI font and falls
  // back to the bundled Noto Sans SC where no such font exists.
  expect(
    (await actualFonts(".reader-toc button span")).some(
      (font) =>
        (font.isCustomFont && /Noto Sans SC/i.test(font.familyName)) ||
        /PingFang|Hiragino Sans|Microsoft YaHei/i.test(font.familyName),
    ),
  ).toBe(true);
  await page.getByRole("button", { name: "返回书架" }).click();
  await expect(page.locator(".shelf-progress span").first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  expect(
    (await actualFonts(".shelf-progress span")).some(
      (font) => font.isCustomFont && /Inter/i.test(font.familyName),
    ),
  ).toBe(true);
  expect(external).toEqual([]);
});
