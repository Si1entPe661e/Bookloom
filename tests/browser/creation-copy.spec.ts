import { test, expect } from "@playwright/test";

test("书架和创作只显示任务文案，默认收起编辑工具", async ({ page }) => {
  await page.goto("/");
  await expect(
    page.getByText(/你的书，|把喜欢的故事|接着上次的地方/),
  ).toHaveCount(0);
  await page.getByLabel("选择小说文件").setInputFiles({
    name: "雨舟.txt",
    mimeType: "text/plain",
    buffer: Buffer.from(
      "第一章 初见\n林舟穿着灰色旧外套，沿着码头向前走。\n第二章 夜雨\n雨水落在窗前。",
    ),
  });
  await page.getByRole("button", { name: "创作", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "创作", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(/工作室|从一部小说开始|整理章节，选好排版/),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "制作样章", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "小说设定", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "连接 ChatGPT", exact: true }),
  ).toBeVisible();
  await page.screenshot({ path: "output/playwright/creation-default.png" });
  await page.getByLabel("更多操作").click();
  await page.getByRole("button", { name: "编辑", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "正文编辑", exact: true }),
  ).toBeVisible();
});
