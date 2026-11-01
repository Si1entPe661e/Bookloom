import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import Creation from "../src/components/Creation";
import { importNovel } from "../src/core/import";
import type { CreationRecord } from "../src/core/creation-schema";
import type { ImageAsset } from "../src/core/media-schema";
import type { CodexConnection } from "../src/platform/codex";

it("检查未完成的候选图片点击重新生成时继续检查，不请求新图片", async () => {
  const w = await importNovel(
    "雨舟.txt",
    new TextEncoder().encode("第一章 初见\n林舟穿着灰色旧外套。"),
  );
  const chapter = w.project.chapters[0];
  const boundary = {
    chapterId: chapter.id,
    blockId: chapter.blocks[0].id,
    edge: "after" as const,
  };
  const candidate = (criticId: string | null) => {
    const paint = {
      id: crypto.randomUUID(),
      role: "paint",
      model: "image-a",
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
      byteLength: 100,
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
    return { paint, asset };
  };
  const checked = candidate(crypto.randomUUID()),
    unchecked = candidate(null);
  w.project.creation.records = [checked.paint, unchecked.paint];
  w.project.assets = [checked.asset, unchecked.asset];
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const onRun = vi.fn();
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
    const buttons = [...container.querySelectorAll("button")].filter(
      (b) => b.textContent === "重新生成",
    );
    expect(buttons).toHaveLength(2);
    await act(async () => {
      buttons[0].click();
      buttons[1].click();
    });
    expect(onRun.mock.calls[0][0]).toMatchObject({
      boundaries: [boundary],
      redoAssetId: checked.asset.id,
    });
    expect(onRun.mock.calls[1][0].redoAssetId).toBeUndefined();
    expect(onRun.mock.calls[1][0]).toMatchObject({
      boundaries: [boundary],
      imageModel: "image-a",
    });
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
