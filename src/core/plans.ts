import {
  analysisInput,
  beginAnalysis,
  analysisTaskCurrent,
  knowledgeContext,
  sourceBlocksIndex,
} from "./analysis";
import {
  BudgetError,
  RepeatAttemptError,
  requestCount,
  reservedRequests,
} from "./budget";
import { retainCreationOnUndo } from "./creation";
import { revise } from "./edit";
import { assetAllowedAt, resolvePosition } from "./media";
import { newId, type Project, type Workspace } from "./model";
import { planSchema, type PlanItem, type ProductionPlan } from "./plan-schema";
import {
  beginImage,
  imageInput,
  imageTaskCurrent,
  type ImageRequest,
} from "./visuals";
import type { AnalysisTask } from "./knowledge-schema";

export { analysisTaskCurrent } from "./analysis";
function planById(p: Project, id: string) {
  const plan = p.production.plans.find((plan) => plan.id === id);
  if (!plan) throw new Error("制作计划已不存在。");
  return plan;
}
export function createPlan(p: Project, name = "制作计划") {
  if (p.production.plans.length >= 100)
    throw new Error("本书最多保存 100 个计划。");
  const plan = planSchema.parse({
    id: newId(),
    name: name.trim(),
    status: "draft",
    chapterOrder: [],
    items: [],
    attemptLimit: 10,
    createdAt: new Date().toISOString(),
    approvedAt: null,
    message: null,
  });
  return {
    plan,
    project: revise(p, "新建制作计划", (d) => d.production.plans.push(plan)),
  };
}
function ensureDraft(p: Project, id: string) {
  const plan = planById(p, id);
  if (plan.status !== "draft")
    throw new Error("此计划已确认，请新建计划或核对剩余任务后调整。");
  return plan;
}
function base(label: string, model: string, inputHash: string) {
  return {
    id: newId(),
    label: label.slice(0, 500),
    model,
    inputHash,
    status: "queued" as const,
    taskId: null as string | null,
    attemptIds: [] as string[],
    message: null as string | null,
    repeatApproved: false,
  };
}
function cacheAnalysis(
  p: Project,
  hash: string,
  model: string,
  context = knowledgeContext(p),
) {
  return [...p.production.tasks]
    .reverse()
    .find(
      (t) =>
        t.inputHash === hash &&
        t.model === model &&
        t.status === "completed" &&
        analysisTaskCurrent(p, t, context),
    );
}
function cachedAnalysisStatus(
  p: Project,
  t: AnalysisTask,
): "review" | "completed" {
  return p.knowledge.facts
    .filter((f) => f.taskId === t.id)
    .every((f) => f.review === "confirmed" || f.review === "rejected")
    ? "completed"
    : "review";
}
export async function addAnalysisToPlan(
  p: Project,
  id: string,
  chapterIds: string[],
  model: string,
) {
  const plan = ensureDraft(p, id);
  const context = knowledgeContext(p);
  if (
    !model ||
    model.length > 150 ||
    !chapterIds.length ||
    new Set(chapterIds).size !== chapterIds.length
  )
    throw new Error("请选择章节和分析模型。");
  const ordered = p.chapters.filter((c) => chapterIds.includes(c.id));
  if (ordered.length !== chapterIds.length)
    throw new Error("计划章节已改变，请重新选择。");
  const items: PlanItem[] = [];
  for (const c of ordered) {
    const chunks: { start: number; end: number }[] = [];
    let start = -1,
      end = -1,
      characters = 0,
      count = 0;
    for (let i = 0; i < c.blocks.length; i++) {
      const b = c.blocks[i];
      if (b.kind === "scene-break" || !b.text.trim()) continue;
      if (b.text.length > 14_000)
        throw new Error(
          `${c.title}第 ${i + 1} 段超过 14,000 字符，请拆分正文后再规划。`,
        );
      if (
        start >= 0 &&
        (characters + b.text.length > 14_000 || count >= 1000)
      ) {
        chunks.push({ start, end });
        start = -1;
        characters = 0;
        count = 0;
      }
      if (start < 0) start = i;
      end = i;
      characters += b.text.length;
      count++;
    }
    if (start >= 0) chunks.push({ start, end });
    for (const chunk of chunks) {
      const fromBlockId = c.blocks[chunk.start].id,
        toBlockId = c.blocks[chunk.end].id;
      const input = await analysisInput(
        p,
        c.id,
        toBlockId,
        fromBlockId,
        context,
      );
      if (
        plan.items.some(
          (item) =>
            item.kind === "analysis" &&
            item.chapterId === c.id &&
            item.fromBlockId === fromBlockId &&
            item.toBlockId === toBlockId &&
            item.sourceHash === input.sourceHash &&
            item.model === model,
        )
      )
        continue;
      const item: PlanItem = {
        ...base(
          `${c.title}${chunks.length > 1 ? ` · 第 ${chunk.start + 1}–${chunk.end + 1} 段` : ""}`,
          model,
          input.inputHash,
        ),
        kind: "analysis",
        chapterId: c.id,
        fromBlockId,
        toBlockId,
        sourceHash: input.sourceHash,
        characters: input.blocks.reduce((n, b) => n + b.text.length, 0),
      };
      const cached = cacheAnalysis(p, input.inputHash, model, context);
      if (cached) {
        item.status = cachedAnalysisStatus(p, cached);
        item.taskId = cached.id;
      } else if (
        p.production.tasks.some(
          (t) =>
            t.inputHash === input.inputHash &&
            t.model === model &&
            t.status === "unknown",
        )
      ) {
        item.status = "unknown";
        item.message = "相同输入已有结果未知的请求，请核对记录。";
      }
      items.push(item);
    }
  }
  if (plan.items.length + items.length > 10_000)
    throw new Error("计划超过 10,000 项，请缩小范围。");
  return revise(p, "加入章节分析计划", (d) => {
    const target = planById(d, id);
    target.items.push(...items);
    sortAnalysisItems(d, target);
    const selected = new Set([...target.chapterOrder, ...chapterIds]);
    target.chapterOrder = d.chapters
      .filter((c) => selected.has(c.id))
      .map((c) => c.id);
  });
}
function currentChapterOrder(p: Project, plan: ProductionPlan) {
  const selected = new Set(plan.chapterOrder);
  return p.chapters.filter((c) => selected.has(c.id)).map((c) => c.id);
}
function sortAnalysisItems(p: Project, plan: ProductionPlan) {
  const blocks = sourceBlocksIndex(p);
  const analyses = plan.items
    .filter((i) => i.kind === "analysis")
    .sort(
      (a, b) =>
        (blocks.get(a.fromBlockId)?.at ?? Infinity) -
        (blocks.get(b.fromBlockId)?.at ?? Infinity),
    );
  let index = 0;
  plan.items = plan.items.map((i) =>
    i.kind === "analysis" ? analyses[index++] : i,
  );
}
export async function addImageToPlan(
  w: Workspace,
  id: string,
  request: ImageRequest,
) {
  const plan = ensureDraft(w.project, id);
  const input = await imageInput(w, request);
  if (
    plan.items.some(
      (item) => item.kind !== "analysis" && item.inputHash === input.inputHash,
    )
  )
    throw new Error("相同图片已在计划中。");
  const c = w.project.chapters.find(
    (c) => c.id === resolvePosition(w.project, request.boundary)?.chapterId,
  )!;
  const labels = {
    reference: "人物参考",
    illustration: "场景插图",
    cover: "封面",
    revision: "插图修订",
  };
  const item: PlanItem = {
    ...base(
      `${labels[request.kind]} · ${c.title}`,
      request.model,
      input.inputHash,
    ),
    ...request,
    repeatApproved: request.repeatApproved || false,
  };
  const cached = [...w.project.production.imageTasks]
    .reverse()
    .find(
      (t) =>
        t.inputHash === input.inputHash &&
        t.status === "completed" &&
        imageTaskCurrent(w.project, t),
    );
  if (cached && !item.repeatApproved) {
    item.taskId = cached.id;
    item.status =
      cached.review &&
      w.project.assets.some(
        (a) =>
          a.id === cached.resultAssetId &&
          a.review === "confirmed" &&
          assetAllowedAt(w.project, a, request.boundary),
      )
        ? "completed"
        : "review";
  } else if (
    !item.repeatApproved &&
    w.project.production.imageTasks.some(
      (t) => t.inputHash === input.inputHash && t.status === "unknown",
    )
  ) {
    item.status = "unknown";
    item.message = "相同输入已有结果未知的请求，请核对记录。";
  }
  return revise(w.project, "加入图片制作计划", (d) => {
    const target = planById(d, id);
    target.items.push(item);
    const selected = new Set([...target.chapterOrder, c.id]);
    target.chapterOrder = d.chapters
      .filter((c) => selected.has(c.id))
      .map((c) => c.id);
  });
}
export const planAttempts = (plan: ProductionPlan) =>
  plan.items.reduce((n, item) => n + item.attemptIds.length, 0);
export const planQueued = (plan: ProductionPlan) =>
  plan.items.filter((item) => item.status === "queued").length;
export function approvePlan(p: Project, id: string, attemptLimit: number) {
  const plan = planById(p, id);
  if (plan.status === "running" || plan.status === "cancelled")
    throw new Error("当前计划不能确认执行。");
  if (!plan.items.length) throw new Error("请先加入分析或图片任务。");
  if (plan.items.some((i) => ["unknown", "failed", "stale"].includes(i.status)))
    throw new Error("请先核对未知、失败或已变化的任务，选择跳过或重新尝试。");
  if (
    !Number.isInteger(attemptLimit) ||
    attemptLimit < 1 ||
    attemptLimit > 10_000 ||
    planAttempts(plan) + planQueued(plan) > attemptLimit
  )
    throw new Error("计划请求上限不足，请调整上限或减少任务。");
  if (
    requestCount(p) + reservedRequests(p, id) + planQueued(plan) >
    p.production.requestLimit
  )
    throw new Error("本书请求上限不足以预留此计划，请调整上限或减少任务。");
  return revise(p, "确认制作计划", (d) => {
    const plan = planById(d, id);
    sortAnalysisItems(d, plan);
    plan.chapterOrder = currentChapterOrder(d, plan);
    plan.attemptLimit = attemptLimit;
    plan.approvedAt = new Date().toISOString();
    plan.status = planQueued(plan) ? "ready" : "review";
    plan.message = null;
  });
}
export function startPlan(p: Project, id: string) {
  const plan = planById(p, id);
  if (!plan.approvedAt || !["ready", "paused"].includes(plan.status))
    throw new Error("请先确认制作计划。");
  if (
    p.production.plans.some((plan) => plan.status === "running") ||
    [...p.production.tasks, ...p.production.imageTasks].some(
      (t) => t.status === "running",
    )
  )
    throw new Error("已有制作任务正在运行。");
  const checked = approvePlan(p, id, plan.attemptLimit);
  return revise(checked, "开始制作计划", (d) => {
    const plan = planById(d, id);
    plan.status = "running";
    plan.runStartedAt = new Date().toISOString();
  });
}
export function pausePlan(
  p: Project,
  id: string,
  message = "已暂停后续任务，当前请求完成后停止。",
) {
  const plan = planById(p, id);
  if (!plan.approvedAt) return p;
  return revise(p, "暂停制作计划", (d) => {
    const plan = planById(d, id);
    plan.status = "paused";
    plan.message = message;
  });
}
export function cancelPlan(p: Project, id: string) {
  const plan = planById(p, id);
  if (plan.items.some((i) => i.status === "running"))
    throw new Error("请先暂停并等待当前请求结束。");
  return revise(p, "释放制作计划预留", (d) => {
    const plan = planById(d, id);
    plan.status = "cancelled";
    plan.message = "计划已停止，剩余请求预留已释放。";
  });
}
export function changePlanItem(
  p: Project,
  id: string,
  itemId: string,
  action: "skip" | "retry",
) {
  const plan = planById(p, id),
    item = plan.items.find((i) => i.id === itemId);
  if (
    !item ||
    item.status === "running" ||
    plan.status === "running" ||
    plan.status === "cancelled"
  )
    throw new Error("当前任务不能调整。");
  if (action === "retry" && item.status === "stale")
    throw new Error("此任务依据已变化，请更新范围或重新加入图片计划。");
  return revise(
    p,
    action === "skip" ? "跳过计划任务" : "确认新的制作尝试",
    (d) => {
      const plan = planById(d, id),
        item = plan.items.find((i) => i.id === itemId)!;
      item.status = action === "skip" ? "skipped" : "queued";
      item.repeatApproved = action === "retry";
      item.message = null;
      if (plan.approvedAt) {
        plan.status = "paused";
        plan.message = "任务已调整，请重新确认请求预留。";
      }
    },
  );
}
export async function beginPlanItem(w: Workspace, id: string) {
  const p = w.project,
    plan = planById(p, id);
  if (plan.status !== "running")
    return { kind: "stopped" as const, project: p };
  const item = plan.items.find((i) => i.status === "queued");
  if (!item) return { kind: "stopped" as const, project: refreshPlans(p) };
  // Reordering affects the whole plan; confirming it again records the new order.
  if (
    JSON.stringify(currentChapterOrder(p, plan)) !==
    JSON.stringify(plan.chapterOrder)
  )
    return {
      kind: "stopped" as const,
      project: pausePlan(p, id, "章节顺序已改变，请核对后继续计划。"),
    };
  try {
    if (planAttempts(plan) >= plan.attemptLimit)
      throw new BudgetError("计划请求上限已用完，请核对后调整。");
    if (item.attemptIds.length >= 100)
      throw new BudgetError("此任务的尝试记录已达到上限，请新建计划。");
    if (item.kind === "analysis") {
      const input = await analysisInput(
        p,
        item.chapterId,
        item.toBlockId,
        item.fromBlockId,
      );
      if (input.sourceHash !== item.sourceHash)
        throw new Error("计划正文已变化，请更新此范围。");
      const cached =
        !item.repeatApproved && cacheAnalysis(p, input.inputHash, item.model);
      if (cached)
        return {
          kind: "cached" as const,
          project: revise(p, "复用已有分析成果", (d) => {
            const target = planById(d, id).items.find((i) => i.id === item.id)!;
            target.status = cachedAnalysisStatus(d, cached);
            target.taskId = cached.id;
            target.inputHash = input.inputHash;
          }),
        };
      const unknown =
        !item.repeatApproved &&
        p.production.tasks.find(
          (t) =>
            t.inputHash === input.inputHash &&
            t.model === item.model &&
            t.status === "unknown",
        );
      if (unknown) return unknownItem(p, id, item.id, unknown.id);
      const reserving = revise(p, "预留计划分析", (d) => {
        planById(d, id).items.find((i) => i.id === item.id)!.status = "running";
      });
      // Current results and unknown attempts were handled above. A completed
      // result that is no longer current does not make this a duplicate request.
      const started = await beginAnalysis(
        reserving,
        item.chapterId,
        item.model,
        item.toBlockId,
        true,
        { fromBlockId: item.fromBlockId, planId: id },
      );
      const project = linkAttempt(
        started.project,
        id,
        item.id,
        started.task.id,
        started.input.inputHash,
      );
      return {
        kind: "analysis" as const,
        project,
        task: started.task,
        input: started.input,
      };
    }
    const input = await imageInput(w, item);
    if (input.inputHash !== item.inputHash)
      throw new Error("图片的设定、参考或范围已变化，请重新确认制作输入。");
    const cached =
      !item.repeatApproved &&
      [...p.production.imageTasks]
        .reverse()
        .find(
          (t) =>
            t.inputHash === input.inputHash &&
            t.status === "completed" &&
            imageTaskCurrent(p, t),
        );
    if (cached)
      return {
        kind: "cached" as const,
        project: refreshPlans(
          revise(p, "复用已有图片成果", (d) => {
            const target = planById(d, id).items.find((i) => i.id === item.id)!;
            target.taskId = cached.id;
            target.status = "review";
          }),
        ),
      };
    const unknown =
      !item.repeatApproved &&
      p.production.imageTasks.find(
        (t) => t.inputHash === input.inputHash && t.status === "unknown",
      );
    if (unknown) return unknownItem(p, id, item.id, unknown.id);
    const reserving = revise(p, "预留计划图片", (d) => {
      planById(d, id).items.find((i) => i.id === item.id)!.status = "running";
    });
    const started = await beginImage({ ...w, project: reserving }, item, id);
    const project = linkAttempt(
      started.project,
      id,
      item.id,
      started.task.id,
      started.input.inputHash,
    );
    return {
      kind: "image" as const,
      project,
      task: started.task,
      input: started.input,
    };
  } catch (error) {
    return {
      kind: "stopped" as const,
      project: revise(p, "暂停变化的制作计划", (d) => {
        const plan = planById(d, id);
        const target = plan.items.find((i) => i.id === item.id)!;
        target.status =
          error instanceof BudgetError
            ? "queued"
            : error instanceof RepeatAttemptError
              ? "failed"
              : "stale";
        target.message =
          error instanceof Error ? error.message : "计划无法执行，请核对范围。";
        plan.status = "paused";
        plan.message = target.message;
      }),
    };
  }
}
function unknownItem(p: Project, id: string, itemId: string, taskId: string) {
  return {
    kind: "stopped" as const,
    project: revise(p, "核对未知制作请求", (d) => {
      const plan = planById(d, id),
        item = plan.items.find((i) => i.id === itemId)!;
      item.status = "unknown";
      item.taskId = taskId;
      item.message = "相同输入已有结果未知的请求，请核对记录。";
      plan.status = "paused";
      plan.message = item.message;
    }),
  };
}
export async function updateAnalysisPlanItem(
  p: Project,
  id: string,
  itemId: string,
) {
  const plan = planById(p, id),
    item = plan.items.find((i) => i.id === itemId);
  if (
    !item ||
    item.kind !== "analysis" ||
    plan.status === "running" ||
    plan.status === "cancelled" ||
    item.status === "running"
  )
    throw new Error("当前分析范围不能调整。");
  const input = await analysisInput(
    p,
    item.chapterId,
    item.toBlockId,
    item.fromBlockId,
  );
  return revise(p, "更新计划分析范围", (d) => {
    const target = planById(d, id).items.find((i) => i.id === itemId)!;
    if (target.kind !== "analysis") return;
    target.sourceHash = input.sourceHash;
    target.inputHash = input.inputHash;
    target.characters = input.blocks.reduce((n, b) => n + b.text.length, 0);
    target.status = "queued";
    target.taskId = null;
    target.repeatApproved = false;
    target.message = null;
    const plan = planById(d, id);
    sortAnalysisItems(d, plan);
    plan.chapterOrder = currentChapterOrder(d, plan);
    if (plan.approvedAt) {
      plan.status = "paused";
      plan.message = "范围已更新，请重新确认请求预留。";
    }
  });
}
function linkAttempt(
  p: Project,
  id: string,
  itemId: string,
  taskId: string,
  hash: string,
) {
  return revise(p, "保存计划尝试标识", (d) => {
    const target = planById(d, id).items.find((i) => i.id === itemId)!;
    target.taskId = taskId;
    target.attemptIds.push(taskId);
    target.inputHash = hash;
  });
}
export function refreshPlans(p: Project) {
  if (!p.production.plans.length) return p;
  const d = {
    ...p,
    production: { ...p.production, plans: structuredClone(p.production.plans) },
  };
  const context = knowledgeContext(p);
  const tasks = new Map(
    [...p.production.tasks, ...p.production.imageTasks].map((t) => [t.id, t]),
  );
  for (const plan of d.production.plans) {
    for (const item of plan.items) {
      if (!item.taskId || ["queued", "skipped", "stale"].includes(item.status))
        continue;
      const t = tasks.get(item.taskId);
      if (!t) {
        item.status = "unknown";
        item.message = "对应制作记录缺失，请核对项目。";
        continue;
      }
      if (t.status === "running") {
        item.status = "running";
        continue;
      }
      if (t.status !== "completed") {
        item.status = t.status === "unknown" ? "unknown" : "failed";
        item.message = t.message;
        continue;
      }
      const current =
        t.kind === "analysis"
          ? analysisTaskCurrent(d, t, context)
          : imageTaskCurrent(d, t, new Set(), context);
      if (!current) {
        item.status = "stale";
        item.message = "制作依据已变化，旧成果保留。";
        continue;
      }
      item.status =
        t.kind === "analysis"
          ? cachedAnalysisStatus(d, t)
          : t.review &&
              d.assets.some(
                (a) =>
                  a.id === t.resultAssetId &&
                  a.review === "confirmed" &&
                  assetAllowedAt(d, a, t.boundary),
              )
            ? "completed"
            : "review";
      item.message = null;
    }
    if (plan.status === "draft" || plan.status === "cancelled") continue;
    if (
      plan.items.some((i) => ["unknown", "failed", "stale"].includes(i.status))
    ) {
      plan.status = "paused";
      plan.message =
        plan.items.find((i) =>
          ["unknown", "failed", "stale"].includes(i.status),
        )?.message || "请核对需要处理的任务。";
    } else if (
      plan.items.every(
        (i) => i.status === "completed" || i.status === "skipped",
      )
    ) {
      plan.status = "completed";
      plan.message = null;
    } else if (
      !plan.items.some((i) => i.status === "queued" || i.status === "running")
    ) {
      plan.status = "review";
      plan.message = null;
    }
  }
  return JSON.stringify(d.production.plans) ===
    JSON.stringify(p.production.plans)
    ? p
    : d;
}
export function recoverPlans(p: Project) {
  const d = refreshPlans(p);
  if (
    !d.production.plans.some(
      (plan) => plan.status === "running" || plan.status === "ready",
    )
  )
    return d;
  return revise(d, "恢复制作计划", (draft) => {
    for (const plan of draft.production.plans)
      if (plan.status === "running" || plan.status === "ready") {
        plan.status = "paused";
        plan.message = "上次计划已停止，请核对记录后继续。";
      }
  });
}
export function retainPlansOnUndo(previous: Project, current: Project) {
  const retained = current.production.plans.filter(
    (plan) => plan.approvedAt || plan.items.some((i) => i.attemptIds.length),
  );
  const ids = new Set(retained.map((plan) => plan.id));
  return [
    ...previous.production.plans.filter((plan) => !ids.has(plan.id)),
    ...retained,
  ];
}
// Restores the snapshot taken before the last edit while keeping results that
// arrived without their own undo step: requests, analysis candidates, returned
// images, diagrams and imported character references.
export function undoProject(snapshot: Project, current: Project): Project {
  const previous = retainCreationOnUndo(snapshot, current);
  const at = new Date().toISOString();
  const completed = new Set(
    previous.production.tasks
      .filter((t) => t.status === "completed")
      .map((t) => t.id),
  );
  const facts = current.knowledge.facts.filter(
    (f) =>
      f.taskId &&
      !completed.has(f.taskId) &&
      !previous.knowledge.facts.some((old) => old.id === f.id),
  );
  const entities = current.knowledge.entities.filter(
    (e) =>
      facts.some((f) => f.entityId === e.id) &&
      !previous.knowledge.entities.some((old) => old.id === e.id),
  );
  return {
    ...previous,
    exports: current.exports,
    sourceHistory: current.sourceHistory,
    assets: [
      ...previous.assets,
      ...current.assets.filter(
        (a) =>
          !previous.assets.some((old) => old.id === a.id) &&
          (!!a.diagram ||
            !!a.reference ||
            current.production.imageTasks.some(
              (t) => t.resultAssetId === a.id,
            )),
      ),
    ],
    knowledge: {
      ...previous.knowledge,
      entities: [...previous.knowledge.entities, ...entities],
      facts: [...previous.knowledge.facts, ...facts],
    },
    production: {
      ...previous.production,
      tasks: current.production.tasks,
      imageTasks: current.production.imageTasks,
      plans: retainPlansOnUndo(previous, current),
    },
    creation: current.creation,
    updatedAt: at,
    revisions: [...current.revisions, { id: newId(), at, label: "撤销上一步" }],
  };
}
export function planUsage(p: Project, plan: ProductionPlan) {
  const ids = new Set(plan.items.flatMap((i) => i.attemptIds));
  const tasks = [...p.production.tasks, ...p.production.imageTasks].filter(
    (t) => ids.has(t.id),
  );
  const known = tasks.filter((t) => t.usage?.totalTokens != null);
  return {
    requests: tasks.length,
    knownTokens: known.reduce((n, t) => n + t.usage!.totalTokens!, 0),
    unknownRequests: tasks.length - known.length,
  };
}
