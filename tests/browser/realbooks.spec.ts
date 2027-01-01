import { existsSync, readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import {
  contents,
  openBook,
  readerReady,
  shows,
  studio,
  switchTo,
  visibleText,
} from "./app";

// Long real novels, where slowness and lost places show first. They are not
// part of the repository.
// Recording the page is itself slow enough to show in the numbers.
test.use({ trace: "off" });

const books = ["晚明.txt", "斗破苍穹.txt"];

// The longest time the window went without drawing during an action.
async function longestGap(page: Page, run: () => Promise<unknown>, wait = 600) {
  await page.evaluate(() => {
    const state = { last: performance.now(), longest: 0, on: true };
    Object.assign(window, { gaps: state });
    const tick = (now: number) => {
      state.longest = Math.max(state.longest, now - state.last);
      state.last = now;
      if (state.on) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await run();
  await page.waitForTimeout(wait);
  return page.evaluate(() => {
    const { gaps } = window as unknown as {
      gaps: { longest: number; on: boolean };
    };
    gaps.on = false;
    return Math.round(gaps.longest);
  });
}

for (const name of books) {
  const path = `test_books/${name}`;
  test(`${name} stays smooth to read and to style`, async ({ page }) => {
    test.skip(!existsSync(path), "test_books is not here");
    await openBook(page, name, readFileSync(path));
    await page.waitForTimeout(2500);
    const size = () =>
      page.evaluate(() => {
        const { width, height } = document
          .querySelector(".stage foliate-view")!
          .getBoundingClientRect();
        return [width, height];
      });
    const before = await size();
    const gaps: Record<string, number> = {};
    const key = (name: string) => () => page.keyboard.press(name);
    gaps["open contents"] = await longestGap(page, key("t"));
    gaps["close contents"] = await longestGap(page, key("Escape"));
    gaps["open pictures"] = await longestGap(page, key("m"));
    gaps["close pictures"] = await longestGap(page, key("Escape"));
    // A panel lies over the page, which is never laid out again for it.
    expect(await size()).toEqual(before);
    gaps["turn pages"] = await longestGap(page, async () => {
      for (let i = 0; i < 6; i++) {
        await page.keyboard.press("ArrowRight");
        await page.waitForTimeout(350);
      }
    });
    await switchTo(page, "排版");
    await page.waitForTimeout(800);
    // Looking an element up runs in the page too, so that is done beforehand.
    const look = await page
      .getByRole("radio", { name: "竹青" })
      .elementHandle();
    gaps["change look"] = await longestGap(page, () =>
      look!.evaluate((element) => (element as HTMLElement).click()),
    );
    gaps["to reading"] = await longestGap(page, key("Meta+e"), 1200);
    gaps["to studio"] = await longestGap(page, key("Meta+e"), 1200);
    console.log(name, JSON.stringify(gaps));
    for (const [action, gap] of Object.entries(gaps))
      expect(gap, action).toBeLessThan(200);
  });
}

test("a published novel keeps its pictures when it is styled", async ({
  page,
}) => {
  const path = "test_books/晚明.epub";
  test.skip(!existsSync(path), "test_books is not here");
  await openBook(page, "晚明.epub", readFileSync(path));
  await page.keyboard.press("t");
  await contents(page)
    .getByRole("button", { name: "第一卷", exact: true })
    .click();
  await page.keyboard.press("Escape");
  await shows(page, "沧海横流");
  await switchTo(page, "排版");
  await expect(studio(page).getByText("沧海横流")).toBeVisible();
  await expect(studio(page).locator("img")).toBeVisible();
  await switchTo(page, "阅读");
  await readerReady(page);
  expect(await visibleText(page)).toContain("沧海横流");
});
