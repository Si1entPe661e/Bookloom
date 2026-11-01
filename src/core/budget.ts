import type { Project } from "./model";

export class BudgetError extends Error {}
// The same input was already attempted. It needs the user's decision, not a source update.
export class RepeatAttemptError extends Error {}

export const requestCount = (p: Project) =>
  p.production.tasks.length +
  p.production.imageTasks.length +
  p.creation.records.length;
export const reservedRequests = (p: Project, except?: string) =>
  p.production.plans
    .filter(
      (plan) =>
        plan.id !== except &&
        ["ready", "running", "paused"].includes(plan.status),
    )
    .reduce(
      (n, plan) =>
        n + plan.items.filter((item) => item.status === "queued").length,
      0,
    );
export function assertCanRequest(p: Project, planId?: string) {
  if (
    [...p.production.tasks, ...p.production.imageTasks].some(
      (t) => t.status === "running",
    ) ||
    p.creation.records.some((r) => r.status === "running") ||
    p.production.plans.some(
      (plan) => plan.status === "running" && plan.id !== planId,
    )
  )
    throw new BudgetError("已有制作任务正在运行。");
  if (requestCount(p) >= p.production.requestLimit)
    throw new BudgetError("已达到本书请求上限，请在制作设置中调整。");
  if (requestCount(p) + reservedRequests(p) >= p.production.requestLimit)
    throw new BudgetError(
      "本书剩余请求次数已用完或已留给计划，请提高上限或停止计划。",
    );
}
