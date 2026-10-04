import { expect, test, type Page } from "@playwright/test";

const source =
  "第一章 初见\n林舟穿着灰色旧外套。\n林舟走进旧码头。\n第二章 回溯\n十年前，林舟曾是隐秘组织的首领。";
async function desktopFixture(
  page: Page,
  mode: "complete" | "unknown" = "complete",
) {
  await page.addInitScript(
    ({ mode }) => {
      const host = window as unknown as {
        isTauri: boolean;
        __TAURI_INTERNALS__: unknown;
        fixtureCalls: { command: string; args: Record<string, unknown> }[];
      };
      host.isTauri = true;
      host.fixtureCalls = [];
      let interrupt: ((reason: unknown) => void) | undefined;
      host.__TAURI_INTERNALS__ = {
        invoke: async (command: string, args: Record<string, unknown> = {}) => {
          host.fixtureCalls.push({ command, args });
          if (command === "codex_connect")
            return {
              executable: "/fixture/codex",
              accountType: "chatgpt",
              models: [
                {
                  id: "fixture-model",
                  name: "Fixture model",
                  isDefault: true,
                  efforts: [],
                },
              ],
              advertisedImageGeneration: true,
              rateLimits: null,
            };
          if (command === "codex_analyse") {
            if (mode === "unknown")
              return new Promise((_resolve, reject) => {
                interrupt = reject;
              });
            const content = JSON.parse(
              String(args.prompt).slice(String(args.prompt).indexOf("\n") + 1),
            );
            return {
              threadId: "fixture-thread",
              turnId: "fixture-turn",
              usage: null,
              output: {
                facts: [
                  {
                    subject: "林舟",
                    entityKind: "character",
                    kind: "state",
                    value: "穿着灰色旧外套",
                    certainty: "explicit",
                    storyTime: null,
                    evidence: [
                      {
                        blockId: content.blocks[0].blockId,
                        quote: content.blocks[0].text,
                      },
                    ],
                  },
                ],
              },
            };
          }
          if (command === "codex_cancel_analysis") {
            interrupt?.({
              code: "unknown",
              message: "raw provider detail must not be shown",
            });
            return;
          }
          throw new Error("Unexpected fixture command");
        },
      };
    },
    { mode },
  );
}
async function importAndConnect(page: Page) {
  await page.goto("/");
  await page.getByLabel("选择小说文件").setInputFiles({
    name: "雨舟.txt",
    mimeType: "text/plain",
    buffer: Buffer.from(source),
  });
  await expect(
    page.getByRole("heading", { name: "第一章 初见", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "账户与模型", exact: true }).click();
  await page.getByRole("button", { name: "连接 Codex", exact: true }).click();
  await expect(
    page.getByText("已连接 ChatGPT 订阅账户。", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("待验证", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "完成", exact: true }).click();
  await page.getByRole("button", { name: "小说设定", exact: true }).click();
  await page.getByLabel("分析截止位置").selectOption({ index: 0 });
}
test("grounded candidates are reviewed, corrected and saved separately from art choices", async ({
  page,
}, testInfo) => {
  await desktopFixture(page);
  await importAndConnect(page);
  await page.getByRole("button", { name: "分析当前范围", exact: true }).click();
  const fact = page.locator(".fact-row");
  await expect(fact).toContainText("候选");
  await expect(fact.getByText("穿着灰色旧外套", { exact: true })).toBeVisible();
  const sent = await page.evaluate(() =>
    (
      window as unknown as {
        fixtureCalls: { command: string; args: { prompt?: string } }[];
      }
    ).fixtureCalls.filter((c) => c.command === "codex_analyse"),
  );
  expect(sent).toHaveLength(1);
  expect(sent[0].args.prompt).not.toContain("首领");
  await fact.getByRole("button", { name: "修正", exact: true }).click();
  await page.getByLabel("设定内容").fill("外套为灰色，略显陈旧。");
  await page.getByLabel("故事时间", { exact: true }).fill("初见时");
  await page.getByRole("button", { name: "保存并确认", exact: true }).click();
  await expect(fact).toContainText("已确认");
  await expect(fact).toContainText("初见时");
  await page.getByRole("button", { name: "添加艺术选择", exact: true }).click();
  await page.getByLabel("艺术选择名称").fill("林舟的发色");
  await page.getByLabel("艺术选择内容").fill("深棕色");
  await page.getByRole("button", { name: "确认艺术选择", exact: true }).click();
  await expect(page.locator(".art-choice-row")).toContainText("用户确认");
  await page.setViewportSize({ width: 1200, height: 820 });
  await page.screenshot({
    path: testInfo.outputPath("analysis-reviewed.png"),
    fullPage: true,
  });
  await expect(page.getByText("草稿已保存", { exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "小说设定", exact: true }).click();
  await expect(page.locator(".fact-row")).toContainText(
    "外套为灰色，略显陈旧。",
  );
  await expect(page.locator(".art-choice-row")).toContainText("深棕色");
  await page.getByText("制作设置与记录", { exact: true }).click();
  await expect(page.locator(".analysis-task-list")).toContainText("用量未知");
});
test("unknown cancellation stays recorded, does not reveal raw errors and is never retried automatically", async ({
  page,
}) => {
  await desktopFixture(page, "unknown");
  await importAndConnect(page);
  await page.getByRole("button", { name: "分析当前范围", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "取消分析", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "打开项目", exact: true }).click();
  await expect(
    page.getByText("请等待或取消当前分析后再切换书籍。", { exact: true }),
  ).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (
            window as unknown as { fixtureCalls: { command: string }[] }
          ).fixtureCalls.filter((c) => c.command === "codex_analyse").length,
      ),
    )
    .toBe(1);
  await page.getByRole("button", { name: "取消分析", exact: true }).click();
  await page.getByText("制作设置与记录", { exact: true }).click();
  await expect(page.locator(".analysis-task-list")).toContainText("结果未知");
  await expect(page.locator("body")).not.toContainText("raw provider detail");
  expect(
    await page.evaluate(
      () =>
        (
          window as unknown as { fixtureCalls: { command: string }[] }
        ).fixtureCalls.filter((c) => c.command === "codex_analyse").length,
    ),
  ).toBe(1);
  await expect(
    page.getByRole("button", { name: "撤销上一步", exact: true }),
  ).toBeDisabled();
  await expect(page.getByText("草稿已保存", { exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "小说设定", exact: true }).click();
  await page.getByText("制作设置与记录", { exact: true }).click();
  await expect(page.locator(".analysis-task-list")).toContainText("结果未知");
  expect(
    await page.evaluate(
      () =>
        (
          window as unknown as { fixtureCalls: { command: string }[] }
        ).fixtureCalls.filter((c) => c.command === "codex_analyse").length,
    ),
  ).toBe(0);
});
test("browser account screen reports desktop connection requirement without inventing login or capabilities", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "账户与模型", exact: true }).click();
  await expect(
    page.getByText("请在 Bookloom 桌面版连接订阅账户。", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("未登录", { exact: true })).toBeVisible();
  await expect(page.getByText("订阅额度未知", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "登录 ChatGPT", exact: true }),
  ).toHaveCount(0);
});

test("a failed login cancellation reports a safe error and releases the dialog controls", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => {
    const host = window as unknown as {
      isTauri: boolean;
      __TAURI_INTERNALS__: unknown;
    };
    host.isTauri = true;
    host.__TAURI_INTERNALS__ = {
      invoke: async (command: string) => {
        if (command === "codex_connect")
          return {
            executable: "/fixture/codex",
            accountType: null,
            models: [],
            advertisedImageGeneration: null,
            rateLimits: null,
          };
        if (command === "codex_login") return { loginId: "fixture-login" };
        if (command === "codex_cancel_login")
          throw { code: "rpcFailed", message: "private credential fixture" };
        throw new Error("unexpected fixture command");
      },
    };
  });
  await page.goto("/");
  await page.getByRole("button", { name: "账户与模型", exact: true }).click();
  await page.getByRole("button", { name: "连接 Codex", exact: true }).click();
  await page.getByRole("button", { name: "登录 ChatGPT", exact: true }).click();
  await page.getByRole("button", { name: "取消登录", exact: true }).click();
  await expect(
    page.getByText("Codex 连接中断，请重新连接。", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "刷新连接", exact: true }),
  ).toBeEnabled();
  await expect(page.locator("body")).not.toContainText(
    "private credential fixture",
  );
  expect(errors).toEqual([]);
});
