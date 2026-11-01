import type { Workspace } from "../core/model";
import type { CreationRecord } from "../core/creation-schema";
import { creationKey, CreationStop, reserveCreation } from "../core/creation";
import {
  bindStructureOutput,
  MAX_STRUCTURE_CANDIDATES,
  pendingCandidates,
  structureOutputJsonSchema,
  structurePrompt,
  structureRequestData,
} from "../core/structure-review";
import {
  structureOutputSchema,
  structureReviewSchema,
} from "../core/structure-schema";
import { ModelError, runCodexAnalysis } from "./codex";
import { failedStatus, safeError } from "./creation";

export type StructureHooks = {
  get: () => Workspace | undefined;
  set: (w: Workspace) => void;
  persist: (w: Workspace) => Promise<void>;
  registered: (record: CreationRecord) => void;
  cancelled: () => boolean;
  analyse?: typeof runCodexAnalysis;
  verified?: (model: string) => void;
};
const PROMPT_BYTES = 190000;

// One request for up to 150 lines no review has judged yet. The result is
// saved as decisions the user reviews; nothing changes until they apply them.
export async function runStructureReview(
  model: string,
  hooks: StructureHooks,
): Promise<CreationRecord | null> {
  const initial = hooks.get();
  if (!initial) throw new Error("请先导入小说。");
  const candidates = pendingCandidates(initial.project).slice(
    0,
    MAX_STRUCTURE_CANDIDATES,
  );
  if (!candidates.length) return null;
  const projectId = initial.project.id;
  const current = () => {
    const w = hooks.get();
    if (!w || w.project.id !== projectId)
      throw new CreationStop("已切换到其他书，检查已停止。");
    return w;
  };
  const publish = async (w: Workspace) => {
    hooks.set(w);
    await hooks.persist(w);
  };
  const recordUpdate = async (id: string, change: Partial<CreationRecord>) => {
    const w = current();
    await publish({
      ...w,
      project: {
        ...w.project,
        creation: {
          records: w.project.creation.records.map((r) =>
            r.id === id ? { ...r, ...change } : r,
          ),
        },
      },
    });
  };
  const data = structureRequestData(initial.project, candidates);
  const prompt = structurePrompt(data);
  if (new TextEncoder().encode(prompt).length > PROMPT_BYTES)
    throw new Error("待检查的内容过长，无法检查章节结构。");
  const key = await creationKey("structure", model, {
    data,
    ids: candidates.map((c) => c.id),
  });
  const cached = initial.project.creation.records.find(
    (r) =>
      r.key === key &&
      r.role === "structure" &&
      r.status === "completed" &&
      structureReviewSchema.safeParse(r.result).success,
  );
  if (cached) return cached;
  const record = reserveCreation(initial.project, {
    role: "structure",
    model,
    key,
    label: "检查章节结构",
    dependencies: [],
    boundary: null,
    slices: [],
    structure: [],
  });
  try {
    await publish({
      ...initial,
      project: {
        ...initial.project,
        creation: { records: [...initial.project.creation.records, record] },
      },
    });
  } catch {
    hooks.set({
      ...initial,
      project: {
        ...initial.project,
        creation: {
          records: [
            ...initial.project.creation.records,
            { ...record, status: "failed", message: "保存失败，请求未发出。" },
          ],
        },
      },
    });
    throw new CreationStop("保存失败，本次请求尚未发出。");
  }
  hooks.registered(record);
  try {
    if (hooks.cancelled()) throw new ModelError("cancelled", "已取消检查。");
    const result = await (hooks.analyse || runCodexAnalysis)(
      record.requestId,
      model,
      prompt,
      structureOutputJsonSchema(),
    );
    const parsed = structureOutputSchema.safeParse(result.output);
    if (!parsed.success)
      throw new ModelError("invalidOutput", "检查结果格式不完整，请重试。");
    hooks.verified?.(model);
    await recordUpdate(record.id, {
      status: "completed",
      result: bindStructureOutput(candidates, parsed.data),
      message: "",
      threadId: result.threadId,
      turnId: result.turnId,
      usage: result.usage,
    });
    return current().project.creation.records.find((r) => r.id === record.id)!;
  } catch (rawError) {
    const error = safeError(rawError);
    const saved = current().project.creation.records.find(
      (r) => r.id === record.id,
    );
    if (saved?.status === "running")
      await recordUpdate(record.id, {
        status: failedStatus(error),
        message:
          error instanceof Error ? error.message : "章节结构未检查完成。",
      });
    throw error;
  }
}
