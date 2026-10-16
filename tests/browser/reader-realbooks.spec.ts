import { expect, test } from "@playwright/test";
import { join } from "node:path";

const directory = process.env.BOOKLOOM_READER_BOOKS;
for (const [name, chapters] of [
  ["斗破苍穹.txt", 1649],
  ["无限恐怖 (zhttty).epub", 818],
] as const) {
  test(`real reader imports, navigates, and restores ${name}`, async ({
    page,
  }) => {
    test.skip(!directory, "Requires the user's local test_books directory.");
    test.setTimeout(90000);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto("/");
    await expect(
      page.getByRole("button", { name: "导入小说", exact: true }).first(),
    ).toBeEnabled();
    await page
      .getByLabel("选择小说文件", { exact: true })
      .setInputFiles(join(directory!, name));
    await expect(page.locator(".reader-toc button")).toHaveCount(chapters, {
      timeout: 60000,
    });
    await expect(page.locator(".reader-document h2")).toBeVisible();
    const last = (await page
      .locator(".reader-toc button")
      .last()
      .textContent())!.trim();
    await page.locator(".reader-toc button").last().click();
    await expect(page.locator(".reader-document h2")).toHaveText(last);
    await page.getByRole("button", { name: "添加书签", exact: true }).click();
    await page.reload();
    await expect(page.locator(".reader-document h2")).toHaveText(last, {
      timeout: 60000,
    });
    await expect(
      page.getByRole("button", { name: "移除当前书签", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "返回书架" }).click();
    await expect(page.locator(".shelf-book")).toHaveCount(1);
    expect(errors).toEqual([]);
  });
}
