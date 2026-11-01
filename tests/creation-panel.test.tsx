import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import Creation from "../src/components/Creation";
import { importNovel } from "../src/core/import";
import type { CreationRecord } from "../src/core/creation-schema";
import type { ContentPosition, ImageAsset } from "../src/core/media-schema";
import type { CodexConnection } from "../src/platform/codex";
import type { CreationOptions } from "../src/platform/creation";

// The redo action of each waiting candidate, found by its visible label.
const redoButtons = (container: HTMLElement) =>
  [...container.querySelectorAll("button")].filter(
    (b) => b.textContent === "重新生成",
  );

it("检查未完成的候选图片点击重新生成时继续检查，不请求新图片", async () => {
  const w = await importNovel(
    "雨舟.txt",
    new TextEncoder().encode(
      "第一章 初见\n林舟穿着灰色旧外套。\n林舟走进码头。\n码头上下着雨。",
    ),
  );
  const chapter = w.project.chapters[0];
  const at = (i: number): ContentPosition => ({
    chapterId: chapter.id,
    blockId: chapter.blocks[i].id,
    edge: "after",
  });
  // Each candidate sits at its own boundary so a run can be traced back to it.
  const candidate = (
    boundary: ContentPosition,
    model: string,
    criticId: string | null,
    byteLength = 100,
  ) => {
    const paint = {
      id: crypto.randomUUID(),
      role: "paint",
      model,
      status: "completed",
      boundary,
      label: "",
      message: "",
    } as CreationRecord;
    const asset = {
      id: crypto.randomUUID(),
      name: "插图",
      mime: "image/png",
      sha256: "a".repeat(64),
      byteLength,
      width: 1,
      height: 1,
      role: "illustration",
      review: criticId ? "needs-review" : "candidate",
      knowledge: "unreviewed",
      revealedAt: null,
      createdAt: new Date().toISOString(),
      source: "ChatGPT",
      license: "",
      creation: { recordId: paint.id, criticId },
    } as ImageAsset;
    return { paint, asset, boundary };
  };
  const checked = candidate(at(0), "image-a", crypto.randomUUID()),
    unchecked = candidate(at(1), "image-b", null),
    // Too large to send back for checking, so it is generated again.
    oversized = candidate(at(2), "image-c", null, 7 * 1024 * 1024);
  const all = [checked, unchecked, oversized];
  w.project.creation.records = all.map((c) => c.paint);
  w.project.assets = all.map((c) => c.asset);
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const onRun = vi.fn<(options: CreationOptions) => void>();
  const noop = () => undefined;
  localStorage.setItem("bookloom-creation-tab", "illustrations");
  try {
    await act(async () =>
      root.render(
        <Creation
          workspace={w}
          chapterId={chapter.id}
          onChapter={noop}
          connection={
            {
              accountType: "chatgpt",
              models: [
                { id: "main", name: "Main", isDefault: true, efforts: [] },
              ],
            } as unknown as CodexConnection
          }
          running={false}
          progress=""
          onRun={onRun}
          onRequestLimit={noop}
          onLayout={noop}
          onLayoutUse={noop}
          onPause={noop}
          onAccount={noop}
          onLibrary={noop}
          onRead={noop}
          onEdit={noop}
          onSave={noop}
          onExport={noop}
          onRetry={noop}
        />,
      ),
    );
    const buttons = redoButtons(container);
    expect(buttons).toHaveLength(all.length);
    await act(async () => buttons.forEach((b) => b.click()));
    expect(onRun).toHaveBeenCalledTimes(all.length);
    const runFor = (c: (typeof all)[number]) => {
      const found = onRun.mock.calls.filter(
        ([o]) => o.boundaries[0]?.blockId === c.boundary.blockId,
      );
      expect(found).toHaveLength(1);
      expect(found[0][0].boundaries).toEqual([c.boundary]);
      return found[0][0];
    };
    // A checked image is replaced: the redo names the asset to replace.
    expect(runFor(checked).redoAssetId).toBe(checked.asset.id);
    // An image whose check never ran goes back through the same image model
    // without redo, so the run checks it instead of requesting another one.
    expect(runFor(unchecked).redoAssetId).toBeUndefined();
    expect(runFor(unchecked).imageModel).toBe(unchecked.paint.model);
    expect(runFor(oversized).redoAssetId).toBe(oversized.asset.id);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

it("本书请求用完后，提高上限会写入本书并继续被停下的那次生成", async () => {
  const w = await importNovel(
    "雨舟.txt",
    new TextEncoder().encode("第一章 初见\n林舟穿着灰色旧外套。"),
  );
  const chapter = w.project.chapters[0];
  w.project.creation.records = Array.from(
    { length: w.project.production.requestLimit },
    () => ({ id: crypto.randomUUID(), status: "completed" }) as CreationRecord,
  );
  const stopped = {
    boundaries: [
      { chapterId: chapter.id, blockId: chapter.blocks[0].id, edge: "after" },
    ],
  } as CreationOptions;
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const onRun = vi.fn(),
    onRequestLimit = vi.fn();
  const noop = () => undefined;
  localStorage.setItem("bookloom-creation-tab", "illustrations");
  try {
    await act(async () =>
      root.render(
        <Creation
          workspace={w}
          chapterId={chapter.id}
          onChapter={noop}
          connection={
            {
              accountType: "chatgpt",
              models: [
                { id: "main", name: "Main", isDefault: true, efforts: [] },
              ],
            } as unknown as CodexConnection
          }
          running={false}
          progress=""
          stoppedRun={stopped}
          onRun={onRun}
          onRequestLimit={onRequestLimit}
          onLayout={noop}
          onLayoutUse={noop}
          onPause={noop}
          onAccount={noop}
          onLibrary={noop}
          onRead={noop}
          onEdit={noop}
          onSave={noop}
          onExport={noop}
          onRetry={noop}
        />,
      ),
    );
    const raise = [...container.querySelectorAll("button")].find(
      (b) => b.textContent === "提高上限并继续",
    )!;
    await act(async () => raise.click());
    const [limit] = onRequestLimit.mock.calls[0];
    expect(limit).toBeGreaterThan(w.project.creation.records.length);
    expect(onRun).toHaveBeenCalledWith(stopped);
    expect(onRequestLimit.mock.invocationCallOrder[0]).toBeLessThan(
      onRun.mock.invocationCallOrder[0],
    );
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
