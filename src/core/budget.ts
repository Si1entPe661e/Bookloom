import type { Project } from "./model";

// A new book's shared request limit: about ten illustrations, each of which
// takes around six requests. Saved books keep their own value.
export const DEFAULT_REQUEST_LIMIT = 60;

export class BudgetError extends Error {}
// The book's request limit stopped the request. Raising it lets work continue.
export class RequestLimitError extends BudgetError {
  constructor(
    readonly used: number,
    readonly reserved: number,
    readonly limit: number,
  ) {
    super(
      reserved
        ? `本书已用 ${used} 次请求，另有 ${reserved} 次留给计划，达到上限 ${limit} 次。提高上限或停止计划后可继续。`
        : `本书已用 ${used} 次请求，达到上限 ${limit} 次。提高上限后可继续。`,
    );
  }
}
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
export const remainingRequests = (p: Project) =>
  Math.max(
    0,
    p.production.requestLimit - requestCount(p) - reservedRequests(p),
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
  const used = requestCount(p),
    limit = p.production.requestLimit;
  if (used >= limit) throw new RequestLimitError(used, 0, limit);
  const reserved = reservedRequests(p);
  if (used + reserved >= limit)
    throw new RequestLimitError(used, reserved, limit);
}
