import { expect, it, vi } from "vitest";
import { importNovel } from "../src/core/import";
import { beginAnalysis } from "../src/core/analysis";
import { beginImage } from "../src/core/visuals";
import { executeAttempt, type AttemptHooks } from "../src/platform/production";
import { ModelError } from "../src/platform/codex";
import { png } from "./fixtures/image";

async function fixture() {
  let current = await importNovel(
    "雨舟.txt",
    new TextEncoder().encode("第一章 初见\n林舟穿着灰色旧外套。"),
  );
  const initial = current;
  const hooks: AttemptHooks = {
    get: () => current,
    set: (w) => {
      current = w;
    },
    persist: vi.fn(async () => {}),
    registered: vi.fn(),
    cancelled: () => false,
    verified: vi.fn(),
    analyse: vi.fn(async () => ({
      output: { facts: [] },
      threadId: "fixture",
      turnId: "turn",
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
    })),
  };
  const started = await beginAnalysis(
    current.project,
    current.project.chapters[0].id,
    "fixture",
  );
  return { initial, hooks, attempt: { kind: "analysis" as const, ...started } };
}
it("does not submit if the reservation cannot be saved", async () => {
  const { initial, hooks, attempt } = await fixture();
  hooks.persist = vi.fn(async () => {
    throw new Error("disk failed");
  });
  const outcome = await executeAttempt(initial, attempt, hooks);
  expect(outcome.ok).toBe(false);
  expect(hooks.analyse).not.toHaveBeenCalled();
  expect(hooks.get()!.project.production.tasks[0].status).toBe("failed");
});
it("persists reservation before a single provider call and persists result before returning", async () => {
  const { initial, hooks, attempt } = await fixture();
  const events: string[] = [];
  hooks.persist = async (w) => {
    events.push(w.project.production.tasks[0].status);
  };
  hooks.analyse = vi.fn(async () => {
    events.push("provider");
    return {
      output: { facts: [] },
      threadId: "fixture",
      turnId: "turn",
      usage: null,
    };
  });
  expect((await executeAttempt(initial, attempt, hooks)).ok).toBe(true);
  expect(events).toEqual(["running", "provider", "completed"]);
  expect(hooks.analyse).toHaveBeenCalledTimes(1);
});
it("preserves returned results and recorded use when final persistence fails", async () => {
  const { initial, hooks, attempt } = await fixture();
  hooks.persist = async (w) => {
    if (w.project.production.tasks[0].status === "completed")
      throw new Error("disk failed");
  };
  expect((await executeAttempt(initial, attempt, hooks)).ok).toBe(false);
  const t = hooks.get()!.project.production.tasks[0];
  expect(t.status).toBe("completed");
  expect(t.usage?.totalTokens).toBe(15);
  expect(hooks.analyse).toHaveBeenCalledTimes(1);
});
it("unknown provider results stay recorded without an automatic retry", async () => {
  const { initial, hooks, attempt } = await fixture();
  hooks.analyse = vi.fn(async () => {
    throw new ModelError("unknown", "请求结果未知");
  });
  expect((await executeAttempt(initial, attempt, hooks)).ok).toBe(false);
  expect(hooks.get()!.project.production.tasks[0].status).toBe("unknown");
  expect(hooks.analyse).toHaveBeenCalledTimes(1);
});
it("records actual returned usage even when source changes make the candidate invalid", async () => {
  const { initial, hooks, attempt } = await fixture();
  hooks.analyse = vi.fn(async () => {
    const current = hooks.get()!;
    const p = structuredClone(current.project);
    p.chapters[0].blocks[0].text = "原文已校正";
    hooks.set({ ...current, project: p });
    return {
      output: { facts: [] },
      threadId: "fixture",
      turnId: "turn",
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
    };
  });
  expect((await executeAttempt(initial, attempt, hooks)).ok).toBe(false);
  const t = hooks.get()!.project.production.tasks[0];
  expect(t.status).toBe("failed");
  expect(t.usage?.totalTokens).toBe(15);
});
it("reapplies returned image bytes to concurrent local edits without repeating the provider", async () => {
  const { initial, hooks } = await fixture();
  const begun = await beginImage(initial, {
    kind: "cover",
    boundary: {
      chapterId: initial.project.chapters[0].id,
      blockId: initial.project.chapters[0].blocks[0].id,
      edge: "before",
    },
    model: "fixture",
    referenceIds: [],
    composition: "船",
  });
  hooks.image = vi.fn(async () => ({
    bytes: png,
    threadId: "fixture",
    turnId: "turn",
    usage: null,
    imageCalls: 1,
  }));
  hooks.dimensions = async () => {
    const w = hooks.get()!;
    hooks.set({ ...w, project: { ...w.project, author: "保留的修改" } });
    return { width: 1, height: 1 };
  };
  expect(
    (await executeAttempt(initial, { kind: "image", ...begun }, hooks)).ok,
  ).toBe(true);
  const w = hooks.get()!;
  expect(w.project.author).toBe("保留的修改");
  expect(w.project.assets).toHaveLength(1);
  expect(w.assetBytes?.[w.project.assets[0].id]).toEqual(png);
  expect(hooks.image).toHaveBeenCalledTimes(1);
});
