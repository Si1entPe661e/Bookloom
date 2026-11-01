import {
  analysisCandidates,
  analysisJsonSchema,
  completeAnalysis,
  finishAnalysis,
} from "../core/analysis";
import { imageDimensions } from "../core/media";
import { refreshPlans } from "../core/plans";
import { completeImage, finishImage, imageTaskCurrent } from "../core/visuals";
import { assetAllowedAt } from "../core/media";
import type { Workspace } from "../core/model";
import type { AnalysisTask } from "../core/knowledge-schema";
import type { ImageTask } from "../core/visual-schema";
import type { analysisInput } from "../core/analysis";
import type { imageInput } from "../core/visuals";
import { ModelError, runCodexAnalysis, runCodexImage } from "./codex";
import { revise } from "../core/edit";

export type PreparedAttempt =
  | {
      kind: "analysis";
      project: Workspace["project"];
      task: AnalysisTask;
      input: Awaited<ReturnType<typeof analysisInput>>;
    }
  | {
      kind: "image";
      project: Workspace["project"];
      task: ImageTask;
      input: Awaited<ReturnType<typeof imageInput>>;
    };
export type AttemptHooks = {
  get: () => Workspace | undefined;
  set: (w: Workspace) => void;
  persist: (w: Workspace) => Promise<void>;
  registered: (task: AnalysisTask | ImageTask) => void;
  cancelled: () => boolean;
  verified: (kind: "analysis" | "image", model: string) => void;
  analyse?: typeof runCodexAnalysis;
  image?: typeof runCodexImage;
  dimensions?: typeof imageDimensions;
};
export function imagePlanReadiness(
  p: Workspace["project"],
  model: string,
  verifiedModels: string[] = [],
) {
  if (!verifiedModels.includes(model))
    return "这个图片模型还没有生成过图片，请先单独生成一张试试。";
  const reviewed = p.production.imageTasks.some(
    (t) =>
      t.model === model &&
      t.status === "completed" &&
      t.review &&
      imageTaskCurrent(p, t) &&
      p.assets.some(
        (a) =>
          a.id === t.resultAssetId &&
          a.review === "confirmed" &&
          assetAllowedAt(p, a, t.boundary),
      ),
  );
  return reviewed ? null : "请先确认一张样图，再批量生成。";
}

// A provider call happens exactly once, after its durable reservation. Result
// hashing may yield; only local storage is reapplied to newer book edits.
export async function executeAttempt(
  initial: Workspace,
  attempt: PreparedAttempt,
  hooks: AttemptHooks,
) {
  let registered = false;
  let returned:
    | { threadId: string; turnId: string; usage: AnalysisTask["usage"] }
    | undefined;
  try {
    if (hooks.get() !== initial)
      throw new Error("制作范围已改变，请重新选择。");
    const reserved = { ...initial, project: attempt.project };
    hooks.set(reserved);
    hooks.registered(attempt.task);
    registered = true;
    await hooks.persist(reserved);
    if (hooks.cancelled()) throw new ModelError("cancelled", "已取消制作。");
    if (attempt.kind === "analysis") {
      const result = await (hooks.analyse || runCodexAnalysis)(
        attempt.task.requestId,
        attempt.task.model,
        attempt.input.prompt,
        analysisJsonSchema,
      );
      returned = {
        threadId: result.threadId,
        turnId: result.turnId,
        usage: result.usage,
      };
      const current = hooks.get();
      if (!current || current.project.id !== initial.project.id)
        throw new Error("已切换到其他书，本次结果未保存。");
      const candidates = analysisCandidates(
        current.project,
        attempt.task,
        result.output,
      );
      hooks.set({
        ...current,
        project: refreshPlans(
          completeAnalysis(
            current.project,
            attempt.task.id,
            candidates,
            result,
          ),
        ),
      });
    } else {
      const result = await (hooks.image || runCodexImage)(
        attempt.task.requestId,
        attempt.task.model,
        attempt.input.prompt,
        attempt.input.references,
      );
      returned = {
        threadId: result.threadId,
        turnId: result.turnId,
        usage: result.usage,
      };
      const dimensions = await (hooks.dimensions || imageDimensions)(
        result.bytes,
      );
      let current = hooks.get();
      for (;;) {
        if (!current || current.project.id !== initial.project.id)
          throw new Error("书籍已改变，本次图片未覆盖当前项目。");
        const next = await completeImage(
          current,
          attempt.task.id,
          result.bytes,
          dimensions,
          result,
        );
        if (hooks.get() === current) {
          hooks.set({ ...next, project: refreshPlans(next.project) });
          break;
        }
        current = hooks.get();
      }
    }
    hooks.verified(attempt.kind, attempt.task.model);
    const completed = hooks.get();
    if (completed) await hooks.persist(completed);
    return {
      ok: true,
      message:
        attempt.kind === "analysis"
          ? "已保存设定候选，请核对正文依据。"
          : "已保存图片候选，请审阅后确认。",
    };
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "制作未完成，请在「制作计划」中查看。";
    const current = hooks.get();
    if (registered && current?.project.id === initial.project.id) {
      const existing =
        attempt.kind === "analysis"
          ? current.project.production.tasks.find(
              (t) => t.id === attempt.task.id,
            )
          : current.project.production.imageTasks.find(
              (t) => t.id === attempt.task.id,
            );
      // A failed disk write after completion never erases an already returned result.
      if (existing?.status !== "completed") {
        const status =
          error instanceof ModelError && error.code === "unknown"
            ? "unknown"
            : error instanceof ModelError && error.code === "cancelled"
              ? "cancelled"
              : "failed";
        let project =
          attempt.kind === "analysis"
            ? finishAnalysis(current.project, attempt.task.id, status, message)
            : finishImage(current.project, attempt.task.id, status, message);
        if (returned)
          project = revise(project, "保存已返回用量", (d) => {
            const t = [...d.production.tasks, ...d.production.imageTasks].find(
              (t) => t.id === attempt.task.id,
            );
            if (t) Object.assign(t, returned);
          });
        hooks.set({ ...current, project: refreshPlans(project) });
      }
    }
    return { ok: false, message };
  }
}
