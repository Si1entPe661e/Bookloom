import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import AnalysisPanel from "../src/components/AnalysisPanel";
import { importNovel } from "../src/core/import";
import type { Project } from "../src/core/model";

it("counts automatic creation requests against the book request limit", async () => {
  const w = await importNovel(
    "雨舟.txt",
    new TextEncoder().encode("第一章 初见\n林舟穿着灰色旧外套。"),
  );
  // Only the count matters to the panel; the records stand in for two creation requests.
  w.project.creation.records = [
    {},
    {},
  ] as unknown as Project["creation"]["records"];
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const noop = () => undefined;
  const later = async () => undefined;
  try {
    await act(async () =>
      root.render(
        <AnalysisPanel
          workspace={w}
          project={w.project}
          chapter={w.project.chapters[0]}
          running={false}
          onSaveDiagram={later}
          onImage={noop}
          onPlanImage={later}
          onRunPlan={noop}
          onPausePlan={noop}
          onPlanEvidence={noop}
          onImportReference={later}
          onRebindReference={later}
          onAccount={noop}
          onRun={noop}
          onCancel={noop}
          onChange={noop}
          onEvidence={noop}
        />,
      ),
    );
    expect(container.querySelector(".analysis-meta")?.textContent).toContain(
      "已用 2 / 10 次请求",
    );
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});
