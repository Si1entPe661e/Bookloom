import type { Workspace } from "../core/model";
import type { CreationRecord } from "../core/creation-schema";
import { creationKey, CreationStop, reserveCreation } from "../core/creation";
import { layoutPlanSchema, type LayoutChoices } from "../core/layout-schema";
import {
  activeLayout,
  layoutOutputSchema,
  layoutPrompt,
  layoutRequestData,
  bindLayoutRefs,
  bookAuthor,
  resolveLayout,
} from "../core/layout";
import { ModelError, runCodexAnalysis } from "./codex";
import { failedStatus, safeError } from "./creation";

export type LayoutHooks = {
  get: () => Workspace | undefined;
  set: (w: Workspace) => void;
  persist: (w: Workspace) => Promise<void>;
  registered: (record: CreationRecord) => void;
  cancelled: () => boolean;
  analyse?: typeof runCodexAnalysis;
  verified?: (model: string) => void;
};
const PROMPT_BYTES = 190000;

// One request: the model returns a plan, Bookloom checks it against the book
// and makes it the active layout. A revision sends the active plan along.
export async function runLayout(
  choices: LayoutChoices,
  model: string,
  revise: boolean,
  hooks: LayoutHooks,
) {
  const initial = hooks.get();
  if (!initial) throw new Error("请先导入小说。");
  const projectId = initial.project.id;
  const current = () => {
    const w = hooks.get();
    if (!w || w.project.id !== projectId)
      throw new CreationStop("书籍已改变，排版已停止。");
    return w;
  };
  const publish = async (w: Workspace) => {
    hooks.set(w);
    await hooks.persist(w);
  };
  const activate = async (record: CreationRecord) => {
    const w = current();
    const plan = layoutPlanSchema.parse(record.result);
    await publish({
      ...w,
      project: {
        ...w.project,
        // An empty author is filled from the book's own opening lines.
        author: w.project.author.trim() || bookAuthor(w.project, plan),
        layout: {
          choices,
          active: {
            recordId: record.id,
            lastChapterId: w.project.chapters.at(-1)!.id,
          },
        },
      },
    });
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
  const previous = revise ? activeLayout(initial.project)?.plan || null : null;
  const data = layoutRequestData(initial.project, choices, previous);
  const prompt = layoutPrompt(data);
  if (new TextEncoder().encode(prompt).length > PROMPT_BYTES)
    throw new Error("书籍信息过长，无法生成排版方案。");
  const key = await creationKey("layout", model, data);
  const cached = initial.project.creation.records.find(
    (r) =>
      r.key === key &&
      r.role === "layout" &&
      r.status === "completed" &&
      layoutPlanSchema.safeParse(r.result).success,
  );
  if (cached) return activate(cached);
  const record = reserveCreation(initial.project, {
    role: "layout",
    model,
    key,
    label: previous ? "更新排版" : "生成排版方案",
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
        layout: { ...initial.project.layout, choices },
        creation: {
          records: [...initial.project.creation.records, record],
        },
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
    if (hooks.cancelled()) throw new ModelError("cancelled", "已取消排版。");
    const result = await (hooks.analyse || runCodexAnalysis)(
      record.requestId,
      model,
      prompt,
      layoutOutputSchema(),
    );
    const parsed = layoutPlanSchema.safeParse(result.output);
    if (!parsed.success)
      throw new ModelError("invalidOutput", "排版方案格式不完整，请重试。");
    const plan = bindLayoutRefs(initial.project, parsed.data);
    hooks.verified?.(model);
    const { errors } = resolveLayout(current().project, plan);
    await recordUpdate(record.id, {
      status: errors.length ? "failed" : "completed",
      result: plan,
      message: errors.join(""),
      threadId: result.threadId,
      turnId: result.turnId,
      usage: result.usage,
    });
    if (errors.length)
      throw new Error(`排版方案未通过检查：${errors.join("")}`);
    await activate(
      current().project.creation.records.find((r) => r.id === record.id)!,
    );
  } catch (rawError) {
    const error = safeError(rawError);
    const saved = current().project.creation.records.find(
      (r) => r.id === record.id,
    );
    if (saved?.status === "running")
      await recordUpdate(record.id, {
        status: failedStatus(error),
        message: error instanceof Error ? error.message : "排版方案未生成。",
      });
    throw error;
  }
}
