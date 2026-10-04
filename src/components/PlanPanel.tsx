import { useState } from "react";
import { LoaderCircle } from "lucide-react";
import type { Project, Workspace } from "../core/model";
import type { PlanItem } from "../core/plan-schema";
import { revise } from "../core/edit";
import { requestCount, reservedRequests } from "../core/budget";
import {
  createPlan,
  addAnalysisToPlan,
  approvePlan,
  cancelPlan,
  changePlanItem,
  updateAnalysisPlanItem,
  planAttempts,
  planQueued,
  planUsage,
} from "../core/plans";
import { usageLabel, type CodexConnection } from "../platform/codex";
import Dialog from "./Dialog";

const planLabels = {
  draft: "待确认",
  ready: "可执行",
  running: "正在制作",
  paused: "已暂停",
  review: "等待审阅",
  completed: "已完成",
  cancelled: "已停止",
};
const itemLabels = {
  queued: "待执行",
  running: "正在制作",
  review: "等待审阅",
  completed: "已完成",
  failed: "未完成",
  unknown: "结果未知",
  stale: "依据已变化",
  skipped: "已跳过",
};
export default function PlanPanel({
  workspace,
  connection,
  running,
  onChange,
  onRun,
  onPause,
  onCancel,
  onReview,
}: {
  workspace: Workspace;
  connection?: CodexConnection;
  running: boolean;
  onChange: (fn: (p: Project) => Project) => void;
  onRun: (id: string) => void;
  onPause: (id: string) => void;
  onCancel: () => void;
  onReview: (item: PlanItem) => void;
}) {
  const p = workspace.project;
  const [selected, setSelected] = useState("");
  const [start, setStart] = useState(0),
    [end, setEnd] = useState(p.chapters.length - 1);
  const [model, setModel] = useState("");
  const [limit, setLimit] = useState<number>();
  const [preparing, setPreparing] = useState(false),
    [error, setError] = useState("");
  const [retry, setRetry] = useState<PlanItem>(),
    [visible, setVisible] = useState(100);
  const plan =
    p.production.plans.find((plan) => plan.id === selected) ||
    p.production.plans.at(-1);
  const chosenModel =
    model ||
    connection?.models.find((m) => m.isDefault)?.id ||
    connection?.models[0]?.id ||
    "";
  const usage = plan && planUsage(p, plan);
  function change(fn: (p: Project) => Project) {
    try {
      onChange(fn);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "无法调整计划。");
    }
  }
  async function prepare(fn: (p: Project) => Promise<Project>) {
    setPreparing(true);
    setError("");
    try {
      const project = await fn(p);
      onChange((current) => {
        if (current !== p)
          throw new Error("计划准备期间项目已改变，请重新选择。");
        return project;
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "无法准备计划。");
    } finally {
      setPreparing(false);
    }
  }
  const editable = plan?.status === "draft" && !running && !preparing;
  return (
    <div className="plan-panel">
      <div className="plan-toolbar">
        <label className="field-label">
          制作计划
          <select
            aria-label="选择制作计划"
            value={plan?.id || ""}
            disabled={preparing}
            onChange={(e) => {
              setSelected(e.target.value);
              setLimit(undefined);
              setVisible(100);
              setError("");
            }}
          >
            {!plan && <option value="">尚无计划</option>}
            {p.production.plans.map((plan) => (
              <option key={plan.id} value={plan.id}>
                {plan.name} · {planLabels[plan.status]}
              </option>
            ))}
          </select>
        </label>
        <button
          className="secondary-button"
          disabled={running || preparing}
          onClick={() =>
            change((current) => {
              const created = createPlan(
                current,
                `制作计划 ${current.production.plans.length + 1}`,
              );
              setSelected(created.plan.id);
              setLimit(undefined);
              return created.project;
            })
          }
        >
          新建计划
        </button>
      </div>
      <div className="analysis-meta">
        <span>
          已提交 {requestCount(p)} 次 · 已预留 {reservedRequests(p)} 次
        </span>
        <span>{usageLabel(connection)}</span>
      </div>
      <label className="field-label plan-book-limit">
        本书制作尝试上限
        <input
          aria-label="本书制作尝试上限"
          type="number"
          min="1"
          max="10000"
          value={p.production.requestLimit}
          disabled={running || preparing}
          onChange={(e) => {
            const n = Number(e.target.value);
            if (Number.isInteger(n) && n >= 1 && n <= 10000)
              change((p) =>
                revise(p, "调整本书请求上限", (d) => {
                  d.production.requestLimit = n;
                }),
              );
          }}
        />
      </label>
      {!plan ? (
        <p className="muted analysis-empty">新建计划，选择需要制作的章节。</p>
      ) : (
        <>
          <div className="plan-heading">
            <h3>{plan.name}</h3>
            <span role="status">{planLabels[plan.status]}</span>
          </div>
          {plan.status === "draft" && (
            <>
              <label className="field-label">
                计划名称
                <input
                  aria-label="计划名称"
                  key={plan.id}
                  maxLength={150}
                  defaultValue={plan.name}
                  disabled={!editable}
                  onBlur={(e) => {
                    const name = e.target.value.trim();
                    if (name && name !== plan.name)
                      change((p) =>
                        revise(p, "修改计划名称", (d) => {
                          d.production.plans.find(
                            (v) => v.id === plan.id,
                          )!.name = name;
                        }),
                      );
                  }}
                />
              </label>
              <div className="plan-range">
                <label className="field-label">
                  起始章节
                  <select
                    aria-label="计划起始章节"
                    disabled={!editable}
                    value={Math.min(start, p.chapters.length - 1)}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      setStart(n);
                      if (n > end) setEnd(n);
                    }}
                  >
                    {p.chapters.map((c, i) => (
                      <option value={i} key={c.id}>
                        {c.title}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field-label">
                  结束章节
                  <select
                    aria-label="计划结束章节"
                    disabled={!editable}
                    value={Math.min(end, p.chapters.length - 1)}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      setEnd(n);
                      if (n < start) setStart(n);
                    }}
                  >
                    {p.chapters.map((c, i) => (
                      <option value={i} key={c.id}>
                        {c.title}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field-label">
                  分析模型
                  <select
                    aria-label="计划分析模型"
                    disabled={!editable || !connection}
                    value={chosenModel}
                    onChange={(e) => setModel(e.target.value)}
                  >
                    {!connection && <option value="">连接账户后选择</option>}
                    {connection?.models.map((m) => (
                      <option value={m.id} key={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <button
                className="secondary-button"
                disabled={!editable || !chosenModel}
                onClick={() =>
                  void prepare((p) =>
                    addAnalysisToPlan(
                      p,
                      plan.id,
                      p.chapters.slice(start, end + 1).map((c) => c.id),
                      chosenModel,
                    ),
                  )
                }
              >
                {preparing && <LoaderCircle size={15} className="spin" />}
                加入章节分析
              </button>
              <p className="muted plan-hint">
                长章节按正文段落分批分析。图片在「人物与插图」选择范围和构图后加入。
              </p>
            </>
          )}
          <div className="plan-summary">
            <span>
              {plan.items.length} 项 · 待提交 {planQueued(plan)} 次
            </span>
            <span>本计划已提交 {planAttempts(plan)} 次</span>
            {usage && (
              <span>
                {!usage.requests
                  ? "尚无本计划用量"
                  : usage.unknownRequests === usage.requests
                    ? `${usage.unknownRequests} 次用量未知`
                    : `${usage.knownTokens.toLocaleString()} tokens 已记录${usage.unknownRequests ? ` · ${usage.unknownRequests} 次用量未知` : ""}`}
              </span>
            )}
          </div>
          <ol className="plan-items">
            {plan.items.slice(0, visible).map((item) => (
              <li key={item.id}>
                <div className="plan-item-main">
                  <strong>{item.label}</strong>
                  <span>{itemLabels[item.status]}</span>
                </div>
                <div className="plan-item-meta">
                  <span>
                    {connection?.models.find((m) => m.id === item.model)
                      ?.name || item.model}
                  </span>
                  <span>
                    {item.kind === "analysis"
                      ? `${item.characters.toLocaleString()} 字符`
                      : `${item.referenceIds.length} 张参考`}
                  </span>
                  {!item.attemptIds.length && item.taskId && (
                    <span>复用已有成果</span>
                  )}
                </div>
                {item.message && <p>{item.message}</p>}
                <div className="fact-actions">
                  {["review", "completed"].includes(item.status) && (
                    <button
                      className="quiet-button"
                      onClick={() => onReview(item)}
                    >
                      查看{item.kind === "analysis" ? "设定" : "图片"}
                    </button>
                  )}
                  {!["running", "completed", "skipped"].includes(
                    item.status,
                  ) && (
                    <button
                      className="quiet-button"
                      disabled={
                        running || preparing || plan.status === "cancelled"
                      }
                      onClick={() =>
                        change((p) =>
                          changePlanItem(p, plan.id, item.id, "skip"),
                        )
                      }
                    >
                      跳过
                    </button>
                  )}
                  {["failed", "unknown"].includes(item.status) && (
                    <button
                      className="quiet-button"
                      disabled={
                        running || preparing || plan.status === "cancelled"
                      }
                      onClick={() => setRetry(item)}
                    >
                      重新尝试
                    </button>
                  )}
                  {item.status === "stale" && item.kind === "analysis" && (
                    <button
                      className="quiet-button"
                      disabled={
                        running || preparing || plan.status === "cancelled"
                      }
                      onClick={() =>
                        void prepare((p) =>
                          updateAnalysisPlanItem(p, plan.id, item.id),
                        )
                      }
                    >
                      更新分析范围
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ol>
          {plan.items.length > visible && (
            <button
              className="quiet-button"
              onClick={() => setVisible((n) => n + 100)}
            >
              显示更多任务
            </button>
          )}
          {plan.message && (
            <p className="plan-message" role="status">
              {plan.message}
            </p>
          )}
          {plan.status !== "cancelled" && (
            <div className="plan-execution">
              <label className="field-label">
                每次执行时间上限（分钟）
                <input
                  aria-label="计划执行时间上限"
                  type="number"
                  min="1"
                  max="1440"
                  value={plan.durationMinutes}
                  disabled={running || preparing}
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    if (Number.isInteger(n) && n >= 1 && n <= 1440)
                      change((p) =>
                        revise(p, "调整计划执行时间", (d) => {
                          d.production.plans.find(
                            (v) => v.id === plan.id,
                          )!.durationMinutes = n;
                        }),
                      );
                  }}
                />
              </label>
              <label className="field-label">
                计划制作尝试上限
                <input
                  aria-label="计划制作尝试上限"
                  type="number"
                  min="1"
                  max="10000"
                  value={limit ?? plan.attemptLimit}
                  disabled={running || preparing}
                  onChange={(e) => setLimit(Number(e.target.value))}
                />
              </label>
              {!running &&
                ["draft", "ready", "paused"].includes(plan.status) && (
                  <button
                    className="secondary-button"
                    disabled={preparing || !plan.items.length}
                    onClick={() =>
                      change((p) =>
                        approvePlan(p, plan.id, limit ?? plan.attemptLimit),
                      )
                    }
                  >
                    确认计划与预留
                  </button>
                )}
              {["ready", "paused"].includes(plan.status) && (
                <button
                  className="primary-button"
                  disabled={
                    running ||
                    preparing ||
                    connection?.accountType !== "chatgpt"
                  }
                  onClick={() => onRun(plan.id)}
                >
                  {plan.status === "paused" ? "继续计划" : "执行计划"}
                </button>
              )}
              {plan.status === "running" && (
                <button
                  className="secondary-button"
                  onClick={() => onPause(plan.id)}
                >
                  暂停后续任务
                </button>
              )}
              {running && plan.items.some((i) => i.status === "running") && (
                <button className="secondary-button" onClick={onCancel}>
                  取消当前请求
                </button>
              )}
              {!running && ["ready", "paused"].includes(plan.status) && (
                <button
                  className="quiet-button"
                  disabled={preparing}
                  onClick={() => change((p) => cancelPlan(p, plan.id))}
                >
                  释放剩余预留
                </button>
              )}
            </div>
          )}
        </>
      )}
      {error && (
        <p className="panel-error" role="alert">
          {error}
        </p>
      )}
      {retry && plan && (
        <Dialog title="重新尝试制作" onClose={() => setRetry(undefined)}>
          <div className="dialog-body">
            <p>{retry.label}</p>
            <p>
              将增加一次请求。结果未知的旧请求仍可能计入订阅用量，请先核对记录。
            </p>
          </div>
          <footer className="dialog-actions">
            <button
              className="secondary-button"
              onClick={() => setRetry(undefined)}
            >
              返回
            </button>
            <button
              className="primary-button"
              onClick={() => {
                change((p) => changePlanItem(p, plan.id, retry.id, "retry"));
                setRetry(undefined);
              }}
            >
              确认新的尝试
            </button>
          </footer>
        </Dialog>
      )}
    </div>
  );
}
