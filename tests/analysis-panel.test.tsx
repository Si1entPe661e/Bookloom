import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import AnalysisPanel from "../src/components/AnalysisPanel";
import {
  assertCanRequest,
  BudgetError,
  requestCount,
} from "../src/core/budget";
import { importNovel } from "../src/core/import";
import type { Project } from "../src/core/model";
import { refused } from "./support/rules";

const load = () =>
  importNovel(
    "雨舟.txt",
    new TextEncoder().encode("第一章 初见\n林舟穿着灰色旧外套。"),
  );
// Only the count matters here; the records stand in for creation requests.
const withCreationRequests = (p: Project, n: number): Project => ({
  ...p,
  creation: {
    ...p.creation,
    records: Array.from({ length: n }, () => ({
      status: "completed",
    })) as unknown as Project["creation"]["records"],
  },
});

async function renderPanel(project: Project, onChange = vi.fn()) {
  const w = await load();
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const noop = () => undefined;
  const later = async () => undefined;
  await act(async () =>
    root.render(
      <AnalysisPanel
        workspace={{ ...w, project }}
        project={project}
        chapter={project.chapters[0]}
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
        onChange={onChange}
        onEvidence={noop}
      />,
    ),
  );
  return {
    container,
    async unmount() {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

it("自动创作请求计入本书请求上限", async () => {
  const { project } = await load();
  const limit = project.production.requestLimit;
  expect(requestCount(withCreationRequests(project, 2))).toBe(
    requestCount(project) + 2,
  );
  expect(() =>
    assertCanRequest(withCreationRequests(project, limit - 1)),
  ).not.toThrow();
  const error = await refused(() =>
    assertCanRequest(withCreationRequests(project, limit)),
  );
  expect(error).toBeInstanceOf(BudgetError);
});

it("设定面板显示的已用请求包含自动创作请求", async () => {
  const project = withCreationRequests((await load()).project, 2);
  const used = requestCount(project),
    limit = project.production.requestLimit;
  const panel = await renderPanel(project);
  try {
    expect(panel.container.textContent).toMatch(
      new RegExp(`\\b${used}\\s*/\\s*${limit}\\b`),
    );
  } finally {
    await panel.unmount();
  }
});

it("修改本书请求上限只接受 1 到 10000 的整数", async () => {
  const { project } = await load();
  const onChange = vi.fn<(change: (p: Project) => Project) => void>();
  const panel = await renderPanel(project, onChange);
  try {
    const input = panel.container.querySelector<HTMLInputElement>(
      `input[type="number"][value="${project.production.requestLimit}"]`,
    )!;
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!;
    for (const value of ["0", "10001", "2.5", "25"])
      await act(async () => {
        setter.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    expect(onChange).toHaveBeenCalledOnce();
    const changed = onChange.mock.calls[0][0](project);
    expect(changed.production.requestLimit).toBe(25);
    expect(changed.chapters).toEqual(project.chapters);
  } finally {
    await panel.unmount();
  }
});
