import { newId, type DesignFiles } from "../book/model";
import {
  runDesignTurn,
  type DesignStep,
  type Selection,
} from "../typeset/agent/turn";
import { designFiles } from "../typeset/compile";
import { account, chosenModel, connect } from "./codex";
import { changeProject, library } from "./library";
import { notify, reason } from "./notify";
import { createStore } from "./store";

// One request about the look of the open book at a time. The pages follow the
// files while Codex is still writing them; the book takes them at the end.
export interface DesignTask {
  bookId: string;
  request: string;
  selection?: Selection;
  chapterId?: string;
  status: "running" | "failed";
  step?: DesignStep;
  files?: DesignFiles;
  message: string;
}
export const designTask = createStore<{ task: DesignTask | null }>({
  task: null,
});
let controller: AbortController | undefined;

const change = (part: Partial<DesignTask>) =>
  designTask.set(({ task }) => ({ task: task && { ...task, ...part } }));

export async function askDesign(
  request: string,
  selection?: Selection,
  chapterId?: string,
) {
  const { book } = library.get();
  if (!book || designTask.get().task?.status === "running") return;
  const bookId = book.project.id;
  controller?.abort();
  const own = new AbortController();
  controller = own;
  designTask.set({
    task: {
      bookId,
      request,
      selection,
      chapterId,
      status: "running",
      message: "",
    },
  });
  try {
    if (account.get().status !== "ready" && !(await connect()))
      throw new Error(
        account.get().message || "登录 ChatGPT 后就可以让 Codex 排版。",
      );
    const { files, reply } = await runDesignTurn({
      project: book.project,
      pictures: book.pictures,
      files: designFiles(book.project),
      request,
      selection,
      chapterId,
      ...chosenModel(),
      signal: own.signal,
      onFiles: (files) => controller === own && change({ files }),
      onStep: (step) => controller === own && change({ step }),
    });
    if (controller !== own || library.get().book?.project.id !== bookId) return;
    changeProject((project) => ({
      ...project,
      design: files,
      designLog: [
        ...project.designLog.slice(-99),
        {
          id: newId(),
          at: new Date().toISOString(),
          request: request.slice(0, 4000),
          reply: reply.slice(0, 8000),
          files,
        },
      ],
      updatedAt: new Date().toISOString(),
    }));
    designTask.set({ task: null });
    if (library.get().mode === "read") notify("排版好了。");
  } catch (error) {
    if (controller !== own || own.signal.aborted) return;
    change({
      status: "failed",
      files: undefined,
      message: reason(error, "这次没有完成，请再试一次。"),
    });
  }
}
// Returns the words of the request, to be put back where they were written.
export function stopDesign() {
  const { task } = designTask.get();
  controller?.abort();
  controller = undefined;
  designTask.set({ task: null });
  return task?.request || "";
}
library.subscribe(() => {
  const { task } = designTask.get();
  if (task && library.get().book?.project.id !== task.bookId) stopDesign();
});
export const needsAccount = () =>
  ["signedOut", "signingIn", "missing", "failed"].includes(
    account.get().status,
  );

export const setDesign = (files: DesignFiles | null, step = "") =>
  changeProject(
    (project) => ({
      ...project,
      design: files,
      updatedAt: new Date().toISOString(),
    }),
    { step },
  );
