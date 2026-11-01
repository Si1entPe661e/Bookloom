import { expect, test, type Page } from "@playwright/test";
import { previewPage } from "./reader-helpers";

const source =
  "第一章 初见\n林舟穿着灰色旧外套。\n林舟走进旧码头。\n第二章 回溯\n十年前，林舟曾是隐秘组织的首领。";
async function desktopFixture(
  page: Page,
  mode: "complete" | "unknown" | "identities" = "complete",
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
                facts:
                  mode === "identities"
                    ? content.blocks.map(
                        (b: { blockId: string; text: string }) => ({
                          subject: "林舟",
                          entityKind: "character",
                          kind: "state",
                          value: b.text,
                          certainty: "explicit",
                          storyTime: null,
                          evidence: [{ blockId: b.blockId, quote: b.text }],
                        }),
                      )
                    : [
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
          if (command === "codex_generate")
            return {
              imageBase64:
                "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=",
              threadId: "fixture-image-thread",
              turnId: "fixture-image-turn",
              imageCalls: 1,
              usage: null,
            };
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
  await previewPage(page, "第一章 初见");
  await page.getByRole("button", { name: "账户与模型", exact: true }).click();
  await page.getByRole("button", { name: "连接 ChatGPT", exact: true }).click();
  await expect(
    page.getByText("已连接 ChatGPT 订阅账户。", { exact: true }),
  ).toBeVisible();
  await expect(
    page
      .locator(".account-capabilities > div", { hasText: "文本分析" })
      .getByText("尚未使用", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "完成", exact: true }).click();
  await page.getByRole("button", { name: "小说设定", exact: true }).click();
  await page.getByLabel("分析到").selectOption({ index: 0 });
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
  await page.getByRole("button", { name: "添加美术设定", exact: true }).click();
  await page.getByLabel("美术设定名称").fill("林舟的发色");
  await page.getByLabel("美术设定内容").fill("深棕色");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "添加", exact: true })
    .click();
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
    page.getByRole("button", { name: "取消制作", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "打开项目", exact: true }).click();
  await expect(
    page.getByText("请等待或暂停制作后再切换书籍。", { exact: true }),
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
  await page.getByRole("button", { name: "取消制作", exact: true }).click();
  await page.getByText("制作设置与记录", { exact: true }).click();
  await expect(page.locator(".analysis-task-list")).toContainText("已中断");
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
  await expect(page.locator(".analysis-task-list")).toContainText("已中断");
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
  await page.getByRole("button", { name: "连接 ChatGPT", exact: true }).click();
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

async function prepareCharacter(page: Page) {
  await desktopFixture(page);
  await importAndConnect(page);
  await page.getByRole("button", { name: "分析当前范围", exact: true }).click();
  await page
    .locator(".fact-row")
    .getByRole("button", { name: "确认", exact: true })
    .click();
  await page.getByRole("tab", { name: "人物与插图", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "原文设定", exact: true }),
  ).toHaveCount(0);
  await page.getByText("美术设定与别名", { exact: true }).click();
  await page.getByLabel("人物美术设定名称").fill("脸型");
  await page.getByLabel("人物美术设定内容").fill("椭圆脸");
  await page.getByRole("button", { name: "添加美术设定", exact: true }).click();
  await page.getByRole("button", { name: "添加人物状态", exact: true }).click();
  await page.getByLabel("人物状态名称").fill("初见的灰色外套");
  await page.getByLabel("人物状态故事时间").fill("初见时");
  await page.getByRole("button", { name: "保存人物状态", exact: true }).click();
}
async function reviewCandidate(page: Page, button = "审阅图片") {
  await page.getByRole("button", { name: button, exact: true }).first().click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("button", { name: "确认图片", exact: true }),
  ).toBeDisabled();
  const checks = dialog.getByRole("checkbox");
  for (let i = 0; i < (await checks.count()); i++) await checks.nth(i).check();
  await dialog.getByRole("button", { name: "确认图片", exact: true }).click();
}
test("empty character view settles without repeated updates before any facts are confirmed", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await page.getByLabel("选择小说文件").setInputFiles({
    name: "测试.txt",
    mimeType: "text/plain",
    buffer: Buffer.from(source),
  });
  await page.getByRole("button", { name: "小说设定", exact: true }).click();
  await page.getByRole("tab", { name: "人物与插图", exact: true }).click();
  await expect(page.getByLabel("制作人物")).toHaveValue("");
  await expect(
    page.getByRole("button", { name: "添加人物状态", exact: true }),
  ).toBeDisabled();
  await expect(page.getByText("草稿已保存", { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});
test("character state and reviewed reference are reused in a bounded illustration request", async ({
  page,
}, testInfo) => {
  await prepareCharacter(page);
  await page.getByLabel("图片构图").fill("半身正面，背景留白");
  await page.getByRole("button", { name: "生成一张候选", exact: true }).click();
  await expect(page.locator(".visual-result")).toContainText("等待审阅");
  await reviewCandidate(page);
  await expect(page.locator(".visual-result")).toContainText("已确认");
  await page.getByLabel("图片类型").selectOption("illustration");
  await page.locator(".visual-reference-list input").check();
  await page.getByLabel("图片构图").fill("侧面中景，人物在左侧");
  await page.getByRole("button", { name: "生成一张候选", exact: true }).click();
  await expect(page.locator(".visual-result")).toHaveCount(2);
  // A result is saved before its request is sent, so wait for the request.
  const generated = () =>
    page.evaluate(() =>
      (
        window as unknown as {
          fixtureCalls: {
            command: string;
            args: { prompt: string; references: string[] };
          }[];
        }
      ).fixtureCalls.filter((c) => c.command === "codex_generate"),
    );
  await expect.poll(async () => (await generated()).length).toBe(2);
  const calls = await generated();
  expect(calls[0].args.references).toHaveLength(0);
  expect(calls[1].args.references).toHaveLength(1);
  expect(calls[1].args.prompt).toContain("椭圆脸");
  expect(calls[1].args.prompt).not.toContain("首领");
  await reviewCandidate(page);
  await expect(page.locator(".visual-result")).toContainText([
    "已确认",
    "已确认",
  ]);
  await expect(page.getByText("草稿已保存", { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 1200, height: 850 });
  await page.evaluate(() =>
    (document.activeElement as HTMLElement | null)?.blur(),
  );
  await page.locator(".workspace-scroll").evaluate((el) => {
    (el as HTMLElement).style.scrollBehavior = "auto";
    el.scrollTop = 0;
  });
  await page.screenshot({
    path: testInfo.outputPath("characters-and-illustrations.png"),
    fullPage: true,
  });
  await expect(page.getByText("草稿已保存", { exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "小说设定", exact: true }).click();
  await page.getByRole("tab", { name: "人物与插图", exact: true }).click();
  await expect(page.locator(".visual-result")).toHaveCount(2);
  await expect(page.getByLabel("人物剧情状态")).toContainText("初见的灰色外套");
});
test("a manually imported reference is reviewed without sending a model request", async ({
  page,
}) => {
  await prepareCharacter(page);
  await page.getByLabel("选择人物参考图片").setInputFiles({
    name: "人物主参考.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=",
      "base64",
    ),
  });
  await expect(page.locator(".visual-result")).toContainText("用户导入");
  await reviewCandidate(page, "审阅参考图");
  await expect(page.locator(".visual-reference-list input")).toHaveCount(1);
  const count = await page.evaluate(
    () =>
      (
        window as unknown as { fixtureCalls: { command: string }[] }
      ).fixtureCalls.filter((c) => c.command === "codex_generate").length,
  );
  expect(count).toBe(0);
});

test("cover requests begin before the story and omit selected character settings", async ({
  page,
}, testInfo) => {
  await prepareCharacter(page);
  await page.getByLabel("图片类型").selectOption("cover");
  await expect(page.getByLabel("制作人物")).toHaveCount(0);
  await expect(page.getByLabel("图片阅读边界")).toBeDisabled();
  await expect(page.getByLabel("图片阅读边界")).toHaveValue("before");
  await page.getByLabel("图片构图").fill("雨滴与留白");
  await page.getByRole("button", { name: "生成一张候选", exact: true }).click();
  await expect(page.locator(".visual-result")).toContainText("封面");
  const prompt = await page.evaluate(
    () =>
      (
        window as unknown as {
          fixtureCalls: { command: string; args: { prompt: string } }[];
        }
      ).fixtureCalls.find((c) => c.command === "codex_generate")!.args.prompt,
  );
  const input = JSON.parse(prompt.slice(prompt.indexOf("\n") + 1));
  expect(input.source).toEqual([]);
  expect(input.facts).toEqual([]);
  expect(input.person).toBeNull();
  await reviewCandidate(page);
  await expect(page.locator(".visual-result")).toContainText("已确认");
  await page.setViewportSize({ width: 1200, height: 850 });
  await page.screenshot({
    path: testInfo.outputPath("cover-request.png"),
    fullPage: true,
  });
});

test("undoing a state edit preserves already returned image bytes and the charged attempt record", async ({
  page,
}) => {
  await prepareCharacter(page);
  await page.getByRole("button", { name: "生成一张候选", exact: true }).click();
  await expect(page.locator(".visual-result img")).toHaveCount(1);
  await page.getByRole("button", { name: "撤销上一步", exact: true }).click();
  await expect(page.locator(".visual-result img")).toHaveCount(1);
  await expect(page.locator(".visual-result")).toContainText(
    "设定变更，待复查",
  );
  await expect(page.getByText("草稿已保存", { exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "小说设定", exact: true }).click();
  await page.getByRole("tab", { name: "人物与插图", exact: true }).click();
  await expect(page.locator(".visual-result img")).toHaveCount(1);
  await expect(page.locator(".analysis-meta")).toContainText("2 / 10");
});

test("visual state bounds are editable and expire independently of story time", async ({
  page,
}, testInfo) => {
  await prepareCharacter(page);
  await page.getByLabel("修改人物状态").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("人物状态故事时间").fill("十年前");
  await dialog.getByLabel("限制状态最晚位置").check();
  await dialog.getByLabel("最晚使用位置段落").selectOption({ index: 0 });
  await page.setViewportSize({ width: 1200, height: 850 });
  await page.screenshot({
    path: testInfo.outputPath("visual-state-range.png"),
    fullPage: true,
  });
  await dialog
    .getByRole("button", { name: "保存人物状态", exact: true })
    .click();
  await expect(page.getByLabel("人物剧情状态")).toContainText("v2");
  await page.getByLabel("分析到").selectOption({ index: 1 });
  await expect(page.getByLabel("人物剧情状态")).toHaveValue("");
  await page.getByText("人物状态与版本", { exact: true }).click();
  await expect(page.locator(".state-version-row")).toContainText(
    "超出适用范围",
  );
  await page.getByLabel("编辑状态 初见的灰色外套").click();
  await page
    .getByRole("dialog")
    .getByText("已保存 1 个旧版本", { exact: true })
    .click();
  await expect(page.getByRole("dialog")).toContainText("v1");
});

test("splitting mixed identity facts retains images for review, can repair the state and merge the identities again", async ({
  page,
}, testInfo) => {
  await desktopFixture(page, "identities");
  await importAndConnect(page);
  await page.getByLabel("分析到").selectOption({ index: 1 });
  await page.getByRole("button", { name: "分析当前范围", exact: true }).click();
  await expect(page.locator(".fact-row")).toHaveCount(2);
  for (let i = 0; i < 2; i++)
    await page
      .locator(".fact-row")
      .nth(i)
      .getByRole("button", { name: "确认", exact: true })
      .click();
  await page.getByRole("tab", { name: "人物与插图", exact: true }).click();
  await page.getByRole("button", { name: "添加人物状态", exact: true }).click();
  await page.getByLabel("人物状态名称").fill("码头状态");
  await page.getByRole("button", { name: "保存人物状态", exact: true }).click();
  await page.getByRole("button", { name: "生成一张候选", exact: true }).click();
  await reviewCandidate(page);
  await page
    .getByRole("button", { name: "合并或拆分人物", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("人物校正方式").selectOption("split");
  await dialog.getByLabel("拆分后人物名称").fill("林舟（码头）");
  await dialog.getByRole("checkbox").nth(1).check();
  await expect(dialog).toContainText("1 张图片需要复查");
  await page.setViewportSize({ width: 1200, height: 850 });
  await page.screenshot({
    path: testInfo.outputPath("identity-correction.png"),
    fullPage: true,
  });
  await dialog
    .getByRole("button", { name: "确认人物校正", exact: true })
    .click();
  await expect(page.getByLabel("制作人物").locator("option")).toHaveCount(2);
  await expect(page.locator(".visual-result img")).toHaveCount(1);
  await expect(page.locator(".visual-result")).toContainText(
    "设定变更，待复查",
  );
  await page.getByText("人物状态与版本", { exact: true }).click();
  await expect(page.locator(".state-version-row")).toContainText("待确认");
  await page.getByLabel("编辑状态 码头状态").click();
  const state = page.getByRole("dialog");
  await expect(state).toContainText("此位置或人物不可用");
  await state.getByRole("checkbox").last().uncheck();
  await state
    .getByRole("button", { name: "保存人物状态", exact: true })
    .click();
  await expect(page.getByLabel("人物剧情状态")).toContainText("码头状态 · v3");
  await page.getByLabel("制作人物").selectOption({ index: 1 });
  await page
    .getByRole("button", { name: "合并或拆分人物", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByLabel("合并到人物")
    .selectOption({ index: 1 });
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "确认人物校正", exact: true })
    .click();
  await expect(page.getByLabel("制作人物").locator("option")).toHaveCount(1);
  await expect(page.getByText("草稿已保存", { exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "小说设定", exact: true }).click();
  await page.getByRole("tab", { name: "人物与插图", exact: true }).click();
  await expect(page.getByLabel("制作人物").locator("option")).toHaveCount(1);
  await expect(page.locator(".visual-result img")).toHaveCount(1);
});

test("editing an artistic choice preserves the old candidate and requests a fresh review", async ({
  page,
}) => {
  await prepareCharacter(page);
  await page.getByRole("button", { name: "生成一张候选", exact: true }).click();
  await reviewCandidate(page);
  await page.getByLabel("修改美术设定 脸型").click();
  await page.getByLabel("修改美术设定内容").fill("圆脸");
  await page.getByRole("button", { name: "保存修改", exact: true }).click();
  await expect(page.locator(".visual-result img")).toHaveCount(1);
  await expect(page.locator(".visual-result")).toContainText(
    "设定变更，待复查",
  );
  await expect(page.locator(".art-choice-line")).toContainText("圆脸");
});

test("an old generated image can be reviewed for the current state without a new model call", async ({
  page,
}, testInfo) => {
  await prepareCharacter(page);
  await page.getByRole("button", { name: "生成一张候选", exact: true }).click();
  await reviewCandidate(page);
  await page.getByLabel("修改美术设定 脸型").click();
  await page.getByLabel("修改美术设定内容").fill("圆脸");
  await page.getByRole("button", { name: "保存修改", exact: true }).click();
  await page
    .getByRole("button", {
      name: "用作当前状态的参考图 人物参考候选",
      exact: true,
    })
    .click();
  await expect(page.locator(".visual-result")).toHaveCount(2);
  await expect(page.locator(".visual-result").first()).toContainText(
    "旧图复查",
  );
  await reviewCandidate(page, "审阅参考图");
  await expect(page.locator(".visual-reference-list input")).toHaveCount(1);
  expect(
    await page.evaluate(
      () =>
        (
          window as unknown as { fixtureCalls: { command: string }[] }
        ).fixtureCalls.filter((c) => c.command === "codex_generate").length,
    ),
  ).toBe(1);
  await expect(page.getByText("草稿已保存", { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 1200, height: 850 });
  await page.locator(".workspace-scroll").evaluate((el) => {
    (el as HTMLElement).style.scrollBehavior = "auto";
    el.scrollTop = el.scrollHeight;
  });
  await page.screenshot({
    path: testInfo.outputPath("reference-rebind.png"),
    fullPage: true,
  });
  await page.reload();
  await page.getByRole("button", { name: "小说设定", exact: true }).click();
  await page.getByRole("tab", { name: "人物与插图", exact: true }).click();
  await expect(page.locator(".visual-result img")).toHaveCount(2);
  await expect(page.locator(".visual-reference-list input")).toHaveCount(1);
});

test("an imported reference remains reachable after its state moves to a split identity", async ({
  page,
}) => {
  await prepareCharacter(page);
  await page.getByLabel("选择人物参考图片").setInputFiles({
    name: "原人物.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=",
      "base64",
    ),
  });
  await reviewCandidate(page, "审阅参考图");
  await page
    .getByRole("button", { name: "合并或拆分人物", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("人物校正方式").selectOption("split");
  await dialog.getByLabel("拆分后人物名称").fill("码头人物");
  const checks = dialog.getByRole("checkbox");
  for (let i = 0; i < (await checks.count()); i++) await checks.nth(i).check();
  await dialog
    .getByRole("button", { name: "确认人物校正", exact: true })
    .click();
  await expect(page.getByLabel("人物剧情状态")).toContainText("v2");
  await expect(page.locator(".visual-result img")).toHaveCount(1);
  await page
    .getByRole("button", { name: "改用于当前状态", exact: true })
    .click();
  await expect(page.locator(".visual-result")).toHaveCount(2);
  await page
    .locator(".visual-result")
    .last()
    .getByRole("button", { name: "审阅参考图", exact: true })
    .click();
  const review = page.getByRole("dialog");
  for (let i = 0; i < (await review.getByRole("checkbox").count()); i++)
    await review.getByRole("checkbox").nth(i).check();
  await review.getByRole("button", { name: "确认图片", exact: true }).click();
  await expect(page.locator(".visual-reference-list input")).toHaveCount(1);
  expect(
    await page.evaluate(
      () =>
        (
          window as unknown as { fixtureCalls: { command: string }[] }
        ).fixtureCalls.filter((c) => c.command === "codex_generate").length,
    ),
  ).toBe(0);
});

// Existing workflow checks explicitly exercise the production workspace.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("bookloom-surface", "studio");
    localStorage.setItem("bookloom-creation-editor", "true");
  });
});
