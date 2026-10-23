import { expect, test } from "@playwright/test";
import { join } from "node:path";
import { bookShown, runningHead } from "./reader-helpers";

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
    await page.goto("/");
    await expect(
      page.getByRole("button", { name: "导入小说", exact: true }).first(),
    ).toBeEnabled();
    const started = Date.now();
    await page
      .getByLabel("选择小说文件", { exact: true })
      .setInputFiles(join(directory!, name));
    await bookShown(page, 90_000);
    const firstOpen = Date.now() - started;
    const contents = page.getByRole("navigation", { name: "阅读目录" });
    await expect(contents).toContainText(/\S/);
    await page.getByLabel("筛选目录").fill("");
    const last = await page.evaluate(() => {
      const labels = [...document.querySelectorAll(".reader-toc-label")];
      return labels.at(-1)!.textContent!.trim();
    });
    await page.getByLabel("筛选目录").fill(last);
    await contents
      .getByRole("button", { name: last, exact: true })
      .first()
      .click();
    await expect(runningHead(page)).toHaveText(last);
    await page.getByRole("button", { name: "添加书签", exact: true }).click();
    const reload = Date.now();
    await page.reload();
    await bookShown(page, 90_000);
    const reopen = Date.now() - reload;
    await expect(runningHead(page)).toHaveText(last);
    await expect(
      page.getByRole("button", { name: "移除当前书签", exact: true }),
    ).toBeVisible();
    const tocSize = await page.evaluate(
      () => document.querySelectorAll(".reader-toc-label").length,
    );
    await page.getByLabel("筛选目录").fill("");
    expect(tocSize).toBeGreaterThan(0);
    await page.screenshot({ path: info.outputPath("last-page.png") });
    await info.attach("timing", {
      body: JSON.stringify({ name, entries, firstOpen, reopen }),
      contentType: "application/json",
    });
    console.log(
      JSON.stringify({ name, firstOpenMs: firstOpen, reopenMs: reopen }),
    );
    await page.getByRole("button", { name: "返回书架" }).click();
    await expect(page.locator(".shelf-book")).toHaveCount(1);
    expect(errors).toEqual([]);
  });
}
