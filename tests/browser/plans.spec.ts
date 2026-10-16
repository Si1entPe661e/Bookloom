import { expect, test, type Page } from "@playwright/test";

async function setup(
  page: Page,
  mode: "auto" | "deferred" | "unknown" = "auto",
) {
  await page.addInitScript(
    ({ mode }) => {
      const host = window as unknown as {
        isTauri: boolean;
        __TAURI_INTERNALS__: unknown;
        calls: { command: string; args: Record<string, unknown> }[];
        finishBatch: () => void;
      };
      host.isTauri = true;
      host.calls = [];
      let finish: () => void;
      host.finishBatch = () => finish?.();
      host.__TAURI_INTERNALS__ = {
        invoke: async (command: string, args: Record<string, unknown> = {}) => {
          host.calls.push({ command, args });
          if (command === "codex_connect")
            return {
              executable: "/fixture/codex",
              accountType: "chatgpt",
              models: [
                {
                  id: "fixture",
                  name: "Fixture model",
                  isDefault: true,
                  efforts: [],
                },
              ],
              advertisedImageGeneration: true,
              rateLimits: null,
            };
          if (command === "codex_analyse") {
            const content = JSON.parse(
              String(args.prompt).split("\n").slice(1).join("\n"),
            );
            const result = {
              threadId: "fixture-thread",
              turnId: "fixture-turn",
              usage: null,
              output: {
                facts: [
                  {
                    subject: "林舟",
                    entityKind: "character",
                    kind: "state",
                    value: content.blocks[0].text,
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
            if (mode === "unknown") throw { code: "unknown" };
            if (mode === "deferred")
              return new Promise((resolve) => {
                finish = () => resolve(result);
              });
            return result;
          }
          if (command === "codex_generate")
            return {
              imageBase64:
                "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=",
              threadId: "fixture-image",
              turnId: "fixture-turn",
              usage: null,
              imageCalls: 1,
            };
          throw new Error("Unexpected fixture command");
        },
      };
    },
    { mode },
  );
  await page.goto("/");
  await page.getByLabel("选择小说文件").setInputFiles({
    name: "雨舟.txt",
    mimeType: "text/plain",
    buffer: Buffer.from(
      "第一章 初见\n林舟穿着灰色旧外套。\n林舟走进码头。\n第二章 后来\n林舟是组织首领。",
    ),
  });
  await expect(
    page.getByRole("heading", { name: "第一章 初见", exact: true }),
  ).toBeVisible();
  await connect(page);
  await page.getByRole("button", { name: "小说设定", exact: true }).click();
}
async function connect(page: Page) {
  await page.getByRole("button", { name: "账户与模型", exact: true }).click();
  await page.getByRole("button", { name: "连接 ChatGPT", exact: true }).click();
  await expect(
    page.getByText("已连接 ChatGPT 订阅账户。", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "完成", exact: true }).click();
}
async function plan(page: Page) {
  await page.getByRole("tab", { name: "制作计划", exact: true }).click();
  await page.getByRole("button", { name: "新建计划", exact: true }).click();
  await page.getByRole("button", { name: "加入章节分析", exact: true }).click();
  await expect(page.locator(".plan-items > li")).toHaveCount(2);
  await page.getByLabel("计划制作尝试上限").fill("2");
  await page
    .getByRole("button", { name: "确认计划与预留", exact: true })
    .click();
}
async function calls(page: Page, command = "codex_analyse") {
  return page.evaluate(
    (command) =>
      (window as unknown as { calls: { command: string }[] }).calls.filter(
        (c) => c.command === command,
      ).length,
    command,
  );
}

test("serial analysis reserves requests, reviews every range and completes only after review", async ({
  page,
}, info) => {
  await setup(page);
  await plan(page);
  await expect(
    page.getByText("已提交 0 次 · 已预留 2 次", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "执行计划", exact: true }).click();
  await expect(page.locator(".plan-heading")).toContainText("等待审阅");
  expect(await calls(page)).toBe(2);
  const prompts = await page.evaluate(() =>
    (
      window as unknown as {
        calls: { command: string; args: { prompt: string } }[];
      }
    ).calls
      .filter((c) => c.command === "codex_analyse")
      .map((c) => c.args.prompt),
  );
  expect(prompts[0]).not.toContain("组织首领");
  const timeBox = await page.getByLabel("计划执行时间上限").boundingBox();
  const limitBox = await page.getByLabel("计划制作尝试上限").boundingBox();
  expect(
    Math.abs(timeBox!.y + timeBox!.height - limitBox!.y - limitBox!.height),
  ).toBeLessThan(1);
  await page.evaluate(() =>
    (document.activeElement as HTMLElement | null)?.blur(),
  );
  await page.locator(".workspace-scroll").evaluate((el) => {
    (el as HTMLElement).style.scrollBehavior = "auto";
    el.scrollTop = 0;
  });
  await page.screenshot({
    path: info.outputPath("plan-review.png"),
    fullPage: true,
  });
  await page
    .getByRole("button", { name: "查看设定", exact: true })
    .first()
    .click();
  await page.getByRole("button", { name: "确认", exact: true }).first().click();
  await page.getByRole("tab", { name: "制作计划", exact: true }).click();
  await page
    .getByRole("button", { name: "查看设定", exact: true })
    .nth(1)
    .click();
  await expect(page.locator(".analysis-heading")).toContainText("第二章 后来");
  await expect(page.locator(".fact-row")).toHaveCount(1);
  await page.getByRole("button", { name: "确认", exact: true }).last().click();
  await page.getByRole("tab", { name: "制作计划", exact: true }).click();
  await expect(page.locator(".plan-heading")).toContainText("已完成");
  expect(await calls(page)).toBe(2);
});
test("pause lets the current request finish and holds the next request until continued", async ({
  page,
}) => {
  await setup(page, "deferred");
  await plan(page);
  await page.getByRole("button", { name: "执行计划", exact: true }).click();
  await expect.poll(() => calls(page)).toBe(1);
  await page.getByRole("button", { name: "暂停后续任务", exact: true }).click();
  await page.evaluate(() =>
    (window as unknown as { finishBatch: () => void }).finishBatch(),
  );
  await expect(
    page.getByRole("button", { name: "继续计划", exact: true }),
  ).toBeEnabled();
  expect(await calls(page)).toBe(1);
  await expect(page.locator(".plan-items > li").nth(1)).toContainText("待执行");
  await page.getByRole("button", { name: "继续计划", exact: true }).click();
  await expect.poll(() => calls(page)).toBe(2);
  await page.evaluate(() =>
    (window as unknown as { finishBatch: () => void }).finishBatch(),
  );
  await expect(page.locator(".plan-heading")).toContainText("等待审阅");
});
test("unknown outcomes stop the plan, survive reload, and require an explicit new attempt", async ({
  page,
}, info) => {
  await setup(page, "unknown");
  await plan(page);
  await page.getByRole("button", { name: "执行计划", exact: true }).click();
  await expect(page.locator(".plan-items > li").first()).toContainText(
    "结果未知",
  );
  expect(await calls(page)).toBe(1);
  await expect(page.getByText("草稿已保存", { exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "小说设定", exact: true }).click();
  await page.getByRole("tab", { name: "制作计划", exact: true }).click();
  await expect(page.locator(".plan-heading")).toContainText("已暂停");
  await expect(page.locator(".plan-items > li").first()).toContainText(
    "结果未知",
  );
  expect(await calls(page)).toBe(0);
  await connect(page);
  await page.getByRole("button", { name: "继续计划", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("未知");
  expect(await calls(page)).toBe(0);
  await page.getByRole("button", { name: "重新尝试", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("将增加一次请求");
  await page.screenshot({
    path: info.outputPath("plan-retry.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "确认新的尝试", exact: true }).click();
  await page
    .getByRole("button", { name: "确认计划与预留", exact: true })
    .click();
  await expect(page.locator(".plan-panel [role=alert]")).toContainText(
    "上限不足",
  );
  expect(await calls(page)).toBe(0);
});
test("execution time limit pauses after the current request without submitting the next range", async ({
  page,
}) => {
  await setup(page, "deferred");
  await plan(page);
  await page.getByLabel("计划执行时间上限").fill("1");
  await page.getByRole("button", { name: "执行计划", exact: true }).click();
  await expect.poll(() => calls(page)).toBe(1);
  await page.clock.setFixedTime(new Date(Date.now() + 65000));
  await page.evaluate(() =>
    (window as unknown as { finishBatch: () => void }).finishBatch(),
  );
  await expect(page.locator(".plan-message")).toContainText("1 分钟上限");
  expect(await calls(page)).toBe(1);
  await expect(page.locator(".plan-items > li").nth(1)).toContainText("待执行");
});
test("image plans wait for a verified sample and retain candidates for review", async ({
  page,
}) => {
  await setup(page);
  await page.getByRole("tab", { name: "人物与插图", exact: true }).click();
  await page.getByLabel("图片制作内容").selectOption("cover");
  await page.getByLabel("图片构图").fill("雨中的船");
  await page.getByRole("button", { name: "加入制作计划", exact: true }).click();
  await page
    .getByRole("button", { name: "确认计划与预留", exact: true })
    .click();
  await page.getByRole("button", { name: "执行计划", exact: true }).click();
  await expect(page.locator(".plan-message")).toContainText("尚未验证");
  expect(await calls(page, "codex_generate")).toBe(0);
  await page.getByRole("button", { name: "释放剩余预留", exact: true }).click();
  await page.getByRole("tab", { name: "人物与插图", exact: true }).click();
  await page.getByLabel("图片制作内容").selectOption("cover");
  await page.getByLabel("图片构图").fill("雨中的船");
  await page.getByRole("button", { name: "生成一张候选", exact: true }).click();
  await expect(page.locator(".visual-result")).toContainText("等待审阅");
  await page.getByLabel("图片构图").fill("渡口旁的孤舟");
  await page.getByRole("button", { name: "加入制作计划", exact: true }).click();
  await page
    .getByRole("button", { name: "确认计划与预留", exact: true })
    .click();
  await page.getByRole("button", { name: "执行计划", exact: true }).click();
  await expect(page.locator(".plan-message")).toContainText("请先审阅");
  expect(await calls(page, "codex_generate")).toBe(1);
  await page.getByRole("tab", { name: "人物与插图", exact: true }).click();
  await page.getByRole("button", { name: "审阅图片", exact: true }).click();
  for (const box of await page
    .getByRole("dialog")
    .locator("input[type=checkbox]")
    .all())
    await box.check();
  await page.getByRole("button", { name: "确认图片", exact: true }).click();
  await page.getByRole("tab", { name: "制作计划", exact: true }).click();
  await page.getByRole("button", { name: "继续计划", exact: true }).click();
  await expect(page.locator(".plan-heading")).toContainText("等待审阅");
  expect(await calls(page, "codex_generate")).toBe(2);
});

// Existing workflow checks explicitly exercise the production workspace.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("bookloom-surface", "studio");
    localStorage.setItem("bookloom-creation-editor", "true");
  });
});

test("the shelf retains a book with an in-flight production request until that request finishes", async ({
  page,
}) => {
  await setup(page, "deferred");
  await plan(page);
  await page.getByRole("button", { name: "执行计划", exact: true }).click();
  await expect.poll(() => calls(page)).toBe(1);
  await page.getByRole("button", { name: "书架", exact: true }).click();
  await page.getByRole("button", { name: "移除《雨舟》", exact: true }).click();
  await page.getByRole("button", { name: "移除书籍", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText(
    "请等待或暂停制作后再移除这本书。",
  );
  await expect(page.locator(".shelf-book")).toHaveCount(1);
  await page.getByRole("button", { name: "取消", exact: true }).click();
  await page.getByRole("button", { name: "阅读《雨舟》", exact: true }).click();
  await page.getByRole("button", { name: "创作", exact: true }).click();
  await page.getByLabel("更多操作").click();
  await page.getByRole("button", { name: "编辑", exact: true }).click();
  await page.getByRole("button", { name: "小说设定", exact: true }).click();
  await page.getByRole("tab", { name: "制作计划", exact: true }).click();
  await page.getByRole("button", { name: "暂停后续任务", exact: true }).click();
  await page.evaluate(() =>
    (window as unknown as { finishBatch: () => void }).finishBatch(),
  );
  await expect(
    page.getByRole("button", { name: "继续计划", exact: true }),
  ).toBeEnabled();
  expect(await calls(page)).toBe(1);
});
