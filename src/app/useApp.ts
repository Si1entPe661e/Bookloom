import { useCallback, useEffect, useRef, useState } from "react";
import { pendingCandidates } from "../core/structure-review";
import { MAX_STRUCTURE_CANDIDATES } from "../core/structure-review";
import {
  applySourceComparison,
  compareSource,
  sourceAnalysisPlan,
  type SourceComparison,
} from "../core/source-update";
import { beginAnalysis, recoverAnalysis } from "../core/analysis";
import { recoverCreation } from "../core/creation";
import { RequestLimitError } from "../core/budget";
import { besideShelf, openLibraryBook, saveLibraryBook } from "../core/library";
import { importNovel } from "../core/import";
import { revise } from "../core/edit";
import { fileName, type Project, type Workspace } from "../core/model";
import {
  clearDraft,
  loadDraft,
  openWorkspace,
  saveDraft,
  serializeWorkspace,
} from "../core/project";
import { exportSnapshot, generateEpub, recordExport } from "../core/export";
import {
  beginImage,
  importCharacterReference,
  rebindCharacterReference,
  recoverImages,
  type ImageRequest,
} from "../core/visuals";
import {
  addImageToPlan,
  beginPlanItem,
  createPlan,
  pausePlan,
  recoverPlans,
  refreshPlans,
  startPlan,
  undoProject,
} from "../core/plans";
import type { ContentPosition } from "../core/media-schema";
import type { LayoutChoices } from "../core/layout-schema";
import { imageDimensions } from "../core/media";
import { runCreation, type CreationOptions } from "../platform/creation";
import { runLayout } from "../platform/layout";
import { runStructureReview } from "../platform/structure";
import { cancelCodexAnalysis, type CodexConnection } from "../platform/codex";
import {
  executeAttempt,
  imagePlanReadiness,
  type PreparedAttempt,
} from "../platform/production";
import { isTauri, pickDesktopFile, saveFile } from "../platform/files";
import { listTestBooks, readTestBook } from "../platform/test-books";
import { saveBeforeWindowCloses } from "../platform/window";
import type { BookMode } from "../book/useBook";
import { readPreference, writePreference } from "./preferences";

export type Surface = "shelf" | "book";
export type Modal =
  | "account"
  | "clean"
  | "export"
  | "history"
  | "info"
  | "split"
  | "structure"
  | null;

// Where the window was left, including places saved by earlier versions.
function startingPlace(): { surface: Surface; mode: BookMode } {
  const surface = readPreference("bookloom-surface");
  if (surface === "studio")
    return {
      surface: "book",
      mode:
        readPreference("bookloom-creation-editor") === "true"
          ? "text"
          : readPreference("bookloom-creation-tab") === "illustrations"
            ? "pictures"
            : "design",
    };
  const mode = readPreference("bookloom-mode");
  return {
    surface: surface === "book" || surface === "reader" ? "book" : "shelf",
    mode:
      (["design", "pictures", "text", "facts"] as const).find(
        (known) => surface === "book" && known === mode,
      ) || "read",
  };
}

// The open book and everything done to it: files, drafts, undo and requests.
export function useApp() {
  const [start] = useState(startingPlace);
  const [surface, setSurfaceState] = useState<Surface>(start.surface);
  const [mode, setModeState] = useState<BookMode>(start.mode);
  const [shelfRevision, setShelfRevision] = useState(0);
  const setSurface = (next: Surface) => {
    setSurfaceState(next);
    if (next === "shelf") setShelfRevision((n) => n + 1);
    writePreference("bookloom-surface", next);
  };
  const setMode = (next: BookMode) => {
    setModeState(next);
    writePreference("bookloom-mode", next);
  };
  const [connection, setConnection] = useState<CodexConnection>();
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState("");
  // The illustration run the book's request limit stopped, per book.
  const [stoppedRun, setStoppedRun] = useState<{
    projectId: string;
    options: CreationOptions;
  } | null>(null);
  const [structureMessage, setStructureMessage] = useState("");
  const [structureRunning, setStructureRunning] = useState(false);
  const creationPaused = useRef(false);
  const activeAnalysis = useRef<{
    taskId: string;
    requestId: string;
    cancel: boolean;
  } | null>(null);
  const analysisStarting = useRef(false);
  const [workspace, setWorkspace] = useState<Workspace>();
  const workspaceRef = useRef<Workspace | undefined>(undefined);
  const [loaded, setLoaded] = useState(false);
  const [chapterId, setChapterId] = useState("");
  const [encoding, setEncoding] = useState("auto");
  const [busy, setBusy] = useState("");
  const [feedback, setFeedback] = useState<{
    message: string;
    error: boolean;
  }>();
  const [draftStatus, setDraftStatus] = useState("");
  const [modal, setModal] = useState<Modal>(null);
  const [history, setHistory] = useState<Project[]>([]);
  const [sourceUpdate, setSourceUpdate] = useState<SourceComparison>();
  const [splitBlockId, setSplitBlockId] = useState("");
  const [testBooks, setTestBooks] = useState<string[]>([]);
  const importInput = useRef<HTMLInputElement>(null);
  const projectInput = useRef<HTMLInputElement>(null);
  const sourceInput = useRef<HTMLInputElement>(null);
  const draftQueue = useRef(Promise.resolve());

  const notify = useCallback(
    (message: string, error = false) => setFeedback({ message, error }),
    [],
  );
  const showError = useCallback(
    (message: string) => notify(message, true),
    [notify],
  );
  const verified = (kind: "text" | "image", model: string) =>
    setConnection((c) => {
      if (!c) return c;
      const key =
        kind === "text" ? "verifiedTextModels" : "verifiedImageModels";
      return { ...c, [key]: [...new Set([...(c[key] || []), model])] };
    });
  const assignWorkspace = useCallback((next: Workspace) => {
    const refreshed = { ...next, project: refreshPlans(next.project) };
    workspaceRef.current = refreshed;
    setWorkspace(refreshed);
    try {
      localStorage.setItem("bookloom-active-book", next.project.id);
    } catch {
      /* The workspace still stays available in memory. */
    }
  }, []);
  useEffect(() => {
    let active = true;
    void listTestBooks().then((names) => {
      if (active && names.length) setTestBooks(names);
    });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    let active = true;
    loadDraft()
      .then(async (draft) => {
        let activeId: string | null = null;
        try {
          activeId = localStorage.getItem("bookloom-active-book");
        } catch {
          /* Use the draft when preferences are unavailable. */
        }
        if (activeId && draft?.project.id !== activeId) {
          try {
            draft = await openLibraryBook(activeId);
          } catch {
            /* A removed or unavailable book falls back to the saved draft. */
          }
        }
        if (!active) return;
        // A book opened while the draft was loading stays open; the draft
        // remains on the shelf.
        const opened = workspaceRef.current;
        if (draft && opened) {
          if (draft.project.id !== opened.project.id)
            void saveLibraryBook(draft)
              .then(() => setShelfRevision((n) => n + 1))
              .catch(() => notify("书架保存失败，请保存项目文件。", true));
        } else if (draft) {
          assignWorkspace({
            ...draft,
            project: recoverPlans(
              recoverCreation(recoverImages(recoverAnalysis(draft.project))),
            ),
          });
          setChapterId(draft.project.chapters[0].id);
          setDraftStatus("草稿已恢复");
          void saveLibraryBook(draft)
            .then(() => setShelfRevision((n) => n + 1))
            .catch(() => notify("书架保存失败，请保存项目文件。", true));
        }
      })
      .catch(() => {
        if (active) notify("自动草稿无法恢复，请打开已保存的项目文件。", true);
      })
      .finally(() => {
        if (active) setLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [assignWorkspace, notify]);
  useEffect(() => {
    if (!workspace || !loaded) return;
    setDraftStatus("正在保存草稿…");
    const currentId = workspace.project.id;
    // Serialize writes so an older large draft can never overwrite a newer one.
    const timer = setTimeout(() => {
      draftQueue.current = draftQueue.current
        .catch(() => {})
        .then(() => saveDraft(workspace))
        .then(() => saveLibraryBook(workspace))
        .then(() => {
          setShelfRevision((n) => n + 1);
          if (workspaceRef.current === workspace) setDraftStatus("草稿已保存");
        })
        .catch(() => {
          if (workspaceRef.current?.project.id === currentId) {
            setDraftStatus("草稿保存失败");
            notify("自动保存失败，请使用「保存项目」保留改动。", true);
          }
        });
    }, 350);
    return () => clearTimeout(timer);
  }, [workspace, loaded, notify]);
  useEffect(() => {
    if (!loaded) return;
    // Paragraph text is committed on blur and saved after a delay. Commit and
    // save it right away when the window is hidden or closed; the desktop
    // window waits for that save before it closes.
    let refocus: HTMLElement | null = null;
    const save = async () => {
      (document.activeElement as HTMLElement | null)?.blur();
      const current = workspaceRef.current;
      if (current) await persistAttempt(current);
    };
    const flush = () => void save().catch(() => {});
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        const active = document.activeElement;
        refocus =
          active instanceof HTMLElement && active !== document.body
            ? active
            : null;
        flush();
      } else if (refocus?.isConnected) {
        refocus.focus();
        refocus = null;
      }
    };
    window.addEventListener("pagehide", flush);
    window.addEventListener("beforeunload", flush);
    document.addEventListener("visibilitychange", onVisibility);
    const stopSavingOnClose = saveBeforeWindowCloses(save);
    return () => {
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("beforeunload", flush);
      document.removeEventListener("visibilitychange", onVisibility);
      stopSavingOnClose();
    };
  }, [loaded]);
  useEffect(() => {
    if (!feedback || feedback.error) return;
    const timer = setTimeout(() => setFeedback(undefined), 6500);
    return () => clearTimeout(timer);
  }, [feedback]);
  const remember = (project: Project) =>
    setHistory((previous) => [...previous.slice(-19), project]);
  const commit = useCallback(
    (label: string, change: (draft: Project) => void) => {
      const current = workspaceRef.current;
      if (!current) return;
      setHistory((previous) => [...previous.slice(-19), current.project]);
      assignWorkspace({
        ...current,
        project: revise(current.project, label, change),
      });
    },
    [assignWorkspace],
  );
  const applyProject = (change: (project: Project) => Project) => {
    const current = workspaceRef.current;
    if (!current) return;
    const next = change(current.project);
    if (next === current.project) return;
    setHistory((previous) => [...previous.slice(-19), current.project]);
    assignWorkspace({ ...current, project: next });
  };
  const undo = useCallback(() => {
    if (!history.length || !workspaceRef.current) return;
    const current = workspaceRef.current;
    const previous = undoProject(history[history.length - 1], current.project);
    assignWorkspace({ ...current, project: previous });
    setHistory(history.slice(0, -1));
    if (!previous.chapters.some((item) => item.id === chapterId))
      setChapterId(previous.chapters[0].id);
  }, [history, assignWorkspace, chapterId]);
  // Dragging a slider or picking a colour is one change: every step starts again
  // from the book as it was before the drag, and undo returns to it.
  const gesture = useRef<
    { key: string; before: Project; after: Project; at: number } | undefined
  >(undefined);
  const adjust = useCallback(
    (key: string, change: (project: Project) => Project) => {
      const current = workspaceRef.current;
      if (!current) return;
      const last = gesture.current;
      const same =
        last?.key === key &&
        last.after === current.project &&
        Date.now() - last.at < 1500;
      const before = same ? last.before : current.project;
      if (!same)
        setHistory((previous) => [...previous.slice(-19), current.project]);
      assignWorkspace({ ...current, project: change(before) });
      gesture.current = {
        key,
        before,
        after: workspaceRef.current!.project,
        at: Date.now(),
      };
    },
    [assignWorkspace],
  );

  // Saves what is open now, including text still being typed.
  async function saveNow() {
    (document.activeElement as HTMLElement | null)?.blur();
    if (workspaceRef.current) await persistAttempt(workspaceRef.current);
  }
  function persistAttempt(w: Workspace) {
    draftQueue.current = draftQueue.current
      .catch(() => {})
      .then(() => saveDraft(w))
      .then(() => saveLibraryBook(w));
    return draftQueue.current;
  }
  async function createIllustrations(options: CreationOptions) {
    if (
      analysisStarting.current ||
      !workspaceRef.current ||
      connection?.accountType !== "chatgpt"
    )
      return;
    analysisStarting.current = true;
    setRunning(true);
    setStoppedRun(null);
    creationPaused.current = false;
    let cancelled = false;
    const projectId = workspaceRef.current.project.id;
    try {
      await runCreation(options, {
        get: () => workspaceRef.current,
        set: assignWorkspace,
        persist: persistAttempt,
        registered: (record) => {
          cancelled ||= activeAnalysis.current?.cancel || false;
          activeAnalysis.current = {
            taskId: record.id,
            requestId: record.requestId,
            cancel: cancelled,
          };
        },
        cancelled: () =>
          creationPaused.current ||
          cancelled ||
          activeAnalysis.current?.cancel ||
          false,
        progress: setProgress,
        verified: (kind, model) => verified(kind, model),
      });
    } catch (error) {
      // The panel shows the reached limit with a way to raise it.
      if (error instanceof RequestLimitError) {
        setStoppedRun({ projectId, options });
        setProgress("");
      } else
        setProgress(
          error instanceof Error ? error.message : "插图生成未完成。",
        );
    } finally {
      activeAnalysis.current = null;
      analysisStarting.current = false;
      setRunning(false);
    }
  }
  async function designLayout(
    choices: LayoutChoices,
    revise: boolean,
    model: string,
  ) {
    if (
      analysisStarting.current ||
      !workspaceRef.current ||
      connection?.accountType !== "chatgpt"
    )
      return;
    analysisStarting.current = true;
    setRunning(true);
    setProgress("");
    let cancelled = false;
    try {
      await runLayout(choices, model, revise, {
        get: () => workspaceRef.current,
        set: assignWorkspace,
        persist: persistAttempt,
        registered: (record) => {
          cancelled ||= activeAnalysis.current?.cancel || false;
          activeAnalysis.current = {
            taskId: record.id,
            requestId: record.requestId,
            cancel: cancelled,
          };
        },
        cancelled: () => cancelled || activeAnalysis.current?.cancel || false,
        verified: (model) => verified("text", model),
      });
      setProgress("");
    } catch (error) {
      setProgress(
        error instanceof RequestLimitError
          ? ""
          : error instanceof Error
            ? error.message
            : "排版未完成，请重试。",
      );
    } finally {
      activeAnalysis.current = null;
      analysisStarting.current = false;
      setRunning(false);
    }
  }
  async function checkStructure() {
    const model =
      connection?.models.find((m) => m.isDefault)?.id ||
      connection?.models[0]?.id;
    const current = workspaceRef.current;
    if (
      analysisStarting.current ||
      !current ||
      connection?.accountType !== "chatgpt" ||
      !model
    )
      return;
    analysisStarting.current = true;
    setRunning(true);
    setStructureRunning(true);
    setStructureMessage(
      `正在检查 ${Math.min(pendingCandidates(current.project).length, MAX_STRUCTURE_CANDIDATES)} 处…`,
    );
    let cancelled = false;
    try {
      await runStructureReview(model, {
        get: () => workspaceRef.current,
        set: assignWorkspace,
        persist: persistAttempt,
        registered: (record) => {
          cancelled ||= activeAnalysis.current?.cancel || false;
          activeAnalysis.current = {
            taskId: record.id,
            requestId: record.requestId,
            cancel: cancelled,
          };
        },
        cancelled: () => cancelled || activeAnalysis.current?.cancel || false,
        verified: (model) => verified("text", model),
      });
      setStructureMessage("");
    } catch (error) {
      setStructureMessage(
        error instanceof Error ? error.message : "章节结构未检查完成。",
      );
    } finally {
      activeAnalysis.current = null;
      analysisStarting.current = false;
      setRunning(false);
      setStructureRunning(false);
    }
  }
  function performAttempt(initial: Workspace, attempt: PreparedAttempt) {
    return executeAttempt(initial, attempt, {
      get: () => workspaceRef.current,
      set: assignWorkspace,
      persist: persistAttempt,
      registered: (task) => {
        activeAnalysis.current = {
          taskId: task.id,
          requestId: task.requestId,
          cancel: false,
        };
      },
      cancelled: () => activeAnalysis.current?.cancel || false,
      verified: (kind, model) =>
        verified(kind === "analysis" ? "text" : "image", model),
    });
  }
  async function singleAttempt(
    prepare: (w: Workspace) => Promise<PreparedAttempt>,
  ) {
    if (
      analysisStarting.current ||
      !workspaceRef.current ||
      connection?.accountType !== "chatgpt"
    )
      return;
    analysisStarting.current = true;
    setRunning(true);
    const initial = workspaceRef.current;
    try {
      const outcome = await performAttempt(initial, await prepare(initial));
      notify(outcome.message, !outcome.ok);
    } catch (error) {
      notify(error instanceof Error ? error.message : "制作未完成。", true);
    } finally {
      activeAnalysis.current = null;
      analysisStarting.current = false;
      setRunning(false);
    }
  }
  async function analyseChapter(
    model: string,
    blockId: string,
    repeat: boolean,
  ) {
    await singleAttempt(async (initial) => ({
      kind: "analysis",
      ...(await beginAnalysis(
        initial.project,
        chapterId,
        model,
        blockId,
        repeat,
      )),
    }));
  }
  async function runPlan(id: string) {
    if (
      analysisStarting.current ||
      !workspaceRef.current ||
      connection?.accountType !== "chatgpt"
    )
      return;
    analysisStarting.current = true;
    setRunning(true);
    try {
      assignWorkspace({
        ...workspaceRef.current,
        project: startPlan(workspaceRef.current.project, id),
      });
      await persistAttempt(workspaceRef.current!);
      for (;;) {
        const initial: Workspace = workspaceRef.current!;
        const plan = initial.project.production.plans.find((p) => p.id === id);
        if (plan?.status !== "running") break;
        if (
          plan.runStartedAt &&
          Date.now() - Date.parse(plan.runStartedAt) >=
            plan.durationMinutes * 60000
        ) {
          assignWorkspace({
            ...initial,
            project: pausePlan(
              initial.project,
              id,
              `本次执行已达到 ${plan.durationMinutes} 分钟上限，请核对后继续。`,
            ),
          });
          await persistAttempt(workspaceRef.current!);
          break;
        }
        const prepared = await beginPlanItem(initial, id);
        if (prepared.kind === "cached" || prepared.kind === "stopped") {
          if (workspaceRef.current !== initial)
            throw new Error("计划准备期间项目已改变，请核对后继续。");
          assignWorkspace({ ...initial, project: prepared.project });
          await persistAttempt(workspaceRef.current!);
          if (prepared.kind === "stopped") break;
          continue;
        }
        const unavailable =
          prepared.kind === "image" &&
          imagePlanReadiness(
            initial.project,
            prepared.task.model,
            connection.verifiedImageModels,
          );
        if (unavailable) {
          if (workspaceRef.current !== initial)
            throw new Error("制作范围已改变，请核对后继续。");
          assignWorkspace({
            ...initial,
            project: pausePlan(initial.project, id, unavailable),
          });
          await persistAttempt(workspaceRef.current!);
          break;
        }
        const outcome = await performAttempt(initial, prepared);
        activeAnalysis.current = null;
        if (!outcome.ok) throw new Error(outcome.message);
      }
      const final = workspaceRef.current?.project.production.plans.find(
        (p) => p.id === id,
      );
      notify(
        final?.message ||
          (final?.status === "completed"
            ? "计划已完成。"
            : final?.status === "review"
              ? "制作已完成，请审阅候选。"
              : "计划已暂停。"),
      );
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "计划未完成，请在「制作计划」中查看。";
      const current = workspaceRef.current;
      if (
        current?.project.production.plans.some(
          (p) => p.id === id && p.approvedAt,
        )
      ) {
        assignWorkspace({
          ...current,
          project: pausePlan(current.project, id, message),
        });
        try {
          await persistAttempt(workspaceRef.current!);
        } catch {
          /* The completed result stays in memory for manual project saving. */
        }
      }
      notify(message, true);
    } finally {
      activeAnalysis.current = null;
      analysisStarting.current = false;
      setRunning(false);
    }
  }
  async function queueImage(request: ImageRequest) {
    const initial = workspaceRef.current;
    if (!initial || analysisStarting.current)
      throw new Error("请等待当前制作结束。");
    let p = initial.project,
      plan = [...p.production.plans]
        .reverse()
        .find((p) => p.status === "draft");
    if (!plan) {
      const created = createPlan(p);
      p = created.project;
      plan = created.plan;
    }
    const project = await addImageToPlan(
      { ...initial, project: p },
      plan.id,
      request,
    );
    if (workspaceRef.current !== initial)
      throw new Error("制作范围已改变，请重新选择。");
    setHistory((previous) => [...previous.slice(-19), initial.project]);
    assignWorkspace({ ...initial, project });
  }
  async function importReference(
    name: string,
    bytes: Uint8Array,
    entityId: string,
    stateId: string,
    earliest: ContentPosition,
  ) {
    await run("正在导入人物参考…", async () => {
      const initial = workspaceRef.current;
      if (!initial) return;
      const dimensions = await imageDimensions(bytes);
      const next = await importCharacterReference(
        initial,
        name,
        bytes,
        dimensions,
        entityId,
        stateId,
        earliest,
      );
      if (workspaceRef.current !== initial)
        throw new Error("项目已改变，请重新导入参考图。");
      assignWorkspace(next);
      notify("已保存参考候选，请审阅后确认。");
    });
  }
  async function rebindReference(
    assetId: string,
    entityId: string,
    stateId: string,
    earliest: ContentPosition,
  ) {
    await run("正在保存参考复查…", async () => {
      const initial = workspaceRef.current;
      if (!initial) return;
      const next = await rebindCharacterReference(
        initial,
        assetId,
        entityId,
        stateId,
        earliest,
      );
      if (workspaceRef.current !== initial)
        throw new Error("项目已改变，请重新选择复查图片。");
      assignWorkspace(next);
      notify("已保存参考复查候选，请逐项审阅。");
    });
  }
  async function generateImage(request: ImageRequest) {
    await singleAttempt(async (initial) => ({
      kind: "image",
      ...(await beginImage(initial, request)),
    }));
  }
  async function cancelAnalysis() {
    const task = activeAnalysis.current;
    if (!task) return;
    task.cancel = true;
    try {
      await cancelCodexAnalysis(task.requestId);
      notify("正在取消…");
    } catch (error) {
      notify(
        error instanceof Error
          ? error.message
          : "取消未完成，请求可能已计入订阅用量。",
        true,
      );
    }
  }
  async function run(message: string, action: () => Promise<void>) {
    setBusy(message);
    setFeedback(undefined);
    try {
      await action();
    } catch (error) {
      notify(
        error instanceof Error ? error.message : "操作未完成，请重试。",
        true,
      );
    } finally {
      setBusy("");
    }
  }
  function installWorkspace(next: Workspace, openIn: BookMode = "read") {
    assignWorkspace({
      ...next,
      project: recoverPlans(
        recoverCreation(recoverImages(recoverAnalysis(next.project))),
      ),
    });
    setChapterId(next.project.chapters[0].id);
    setHistory([]);
    setProgress("");
    setSourceUpdate(undefined);
    setModal(null);
    setMode(openIn);
    setSurface("book");
  }
  async function prepareSourceUpdate(name: string, bytes: Uint8Array) {
    (document.activeElement as HTMLElement | null)?.blur();
    if (analysisStarting.current) {
      notify("请等待或暂停制作后再更新正文。", true);
      return;
    }
    const initial = workspaceRef.current;
    if (!initial) return;
    await run("正在比较新版原文…", async () => {
      const incoming = await importNovel(name, bytes, encoding, setBusy);
      const comparison = await compareSource(initial, incoming);
      if (workspaceRef.current !== initial || analysisStarting.current)
        throw new Error("项目有改动，请重新选择新版原文。");
      setSourceUpdate(comparison);
    });
  }
  async function chooseSourceUpdate() {
    if (isTauri()) {
      await run("正在选择新版小说…", async () => {
        const file = await pickDesktopFile(["txt", "epub"]);
        if (file) await prepareSourceUpdate(file.name, file.bytes);
      });
    } else sourceInput.current?.click();
  }
  async function applySourceUpdate(
    comparison: SourceComparison,
    ids: string[],
    placement: string,
    model?: string,
  ) {
    if (workspaceRef.current !== comparison.initial || analysisStarting.current)
      throw new Error("项目已改变，请关闭对照并重新选择新版原文。");
    const applied = applySourceComparison(comparison, ids, placement);
    const next = model
      ? await sourceAnalysisPlan(applied, model)
      : applied.workspace;
    if (workspaceRef.current !== comparison.initial || analysisStarting.current)
      throw new Error("项目已改变，请重新比较新版原文。");
    setHistory((previous) => [
      ...previous.slice(-19),
      comparison.initial.project,
    ]);
    assignWorkspace(next);
    if (!next.project.chapters.some((c) => c.id === chapterId))
      setChapterId(next.project.chapters[0].id);
    setSourceUpdate(undefined);
    notify(
      model
        ? "原文已更新，请在「制作计划」中确认新的分析计划。"
        : "原文已更新，来源版本已保存。",
    );
  }
  async function acceptFile(name: string, bytes: Uint8Array) {
    if (analysisStarting.current) {
      notify("请等待或暂停制作后再切换书籍。", true);
      return;
    }
    const isProject = name.toLowerCase().endsWith(".bookloom");
    await run(isProject ? "正在打开项目…" : "正在导入小说…", async () => {
      // The open book stays on the shelf with everything done to it.
      const previous = workspaceRef.current;
      if (previous) {
        await draftQueue.current.catch(() => {});
        await saveLibraryBook(previous);
      }
      const next = isProject
        ? await besideShelf(await openWorkspace(bytes))
        : await importNovel(name, bytes, encoding, setBusy);
      await saveLibraryBook(next);
      installWorkspace(next);
    });
  }
  async function openTestBook(name: string) {
    await run("正在读取测试书籍…", async () =>
      acceptFile(name, await readTestBook(name)),
    );
  }
  async function openBook(id: string, openIn: BookMode = "read") {
    if (workspaceRef.current?.project.id === id) {
      setMode(openIn);
      setSurface("book");
      return;
    }
    if (analysisStarting.current) {
      notify("请暂停制作后再切换书籍。", true);
      return;
    }
    await run("正在打开书籍…", async () => {
      await draftQueue.current.catch(() => {});
      if (workspaceRef.current) await saveLibraryBook(workspaceRef.current);
      installWorkspace(await openLibraryBook(id), openIn);
    });
  }
  // Lets go of a book that is being removed from the shelf.
  async function releaseBook(id: string) {
    if (workspaceRef.current?.project.id !== id) return;
    if (analysisStarting.current)
      throw new Error("请等待或暂停制作后再移除这本书。");
    workspaceRef.current = undefined;
    setWorkspace(undefined);
    setProgress("");
    await draftQueue.current.catch(() => {});
    await clearDraft();
    writePreference("bookloom-active-book", null);
  }
  function readInput(
    input: HTMLInputElement,
    accept: (name: string, bytes: Uint8Array) => Promise<void>,
  ) {
    const file = input.files?.[0];
    input.value = "";
    if (file) readDropped(file, accept);
  }
  function readDropped(
    file: File,
    accept: (name: string, bytes: Uint8Array) => Promise<void> = acceptFile,
  ) {
    void file
      .arrayBuffer()
      .then((buffer) => accept(file.name, new Uint8Array(buffer)))
      .catch(() => notify("无法读取文件。", true));
  }
  async function chooseFile(kind: "novel" | "project") {
    if (isTauri()) {
      await run("正在选择文件…", async () => {
        const file = await pickDesktopFile(
          kind === "novel" ? ["txt", "epub"] : ["bookloom"],
        );
        if (file) await acceptFile(file.name, file.bytes);
      });
    } else (kind === "novel" ? importInput : projectInput).current?.click();
  }
  async function saveProject(): Promise<boolean> {
    (document.activeElement as HTMLElement | null)?.blur();
    const current = workspaceRef.current;
    if (!current) return false;
    let saved = false;
    await run("正在保存项目…", async () => {
      saved = await saveFile(
        `${fileName(current.project.title)}.bookloom`,
        await serializeWorkspace(current),
        "bookloom",
      );
      if (saved) notify(isTauri() ? "项目已保存" : "项目文件已交给浏览器下载");
    });
    return saved;
  }
  async function exportBook(chapterIds?: string[]) {
    const current = workspaceRef.current;
    if (!current) return;
    const options = { chapterIds, assetBytes: current.assetBytes };
    await run("正在导出 EPUB…", async () => {
      const name = `${fileName(current.project.title)}${chapterIds ? "（节选）" : ""}.epub`;
      const bytes = await generateEpub(current.project, options);
      if (!(await saveFile(name, bytes, "epub"))) return;
      const snapshot = await exportSnapshot(current.project, name, options);
      // Results may have arrived while the file was written; keep them.
      const recorded = recordExport(workspaceRef.current, current, snapshot);
      if (recorded) assignWorkspace(recorded);
      setModal(null);
      notify(isTauri() ? "EPUB 已导出" : "EPUB 已交给浏览器下载");
    });
  }
  async function saveDiagram(
    id: string,
    version: number,
    png: { bytes: Uint8Array; width: number; height: number },
  ) {
    const initial = workspaceRef.current;
    if (initial?.project.diagrams.find((d) => d.id === id)?.version !== version)
      throw new Error("图已变化，请重新核对后出图。");
    const { saveDiagramImage } = await import("../core/diagrams");
    const next = await saveDiagramImage(initial, id, png, true);
    if (workspaceRef.current !== initial)
      throw new Error("项目已变化，请重新核对后出图。");
    remember(initial.project);
    assignWorkspace(next);
    notify("图已插入正文，可在「插图」中调整位置。");
  }
  // Requests cut off by a restart may have been counted; the user confirms
  // before they are sent again.
  const allowRetry = (role?: "structure") =>
    applyProject((p) => ({
      ...p,
      creation: {
        records: p.creation.records.map((r) =>
          r.status === "unknown" && (!role || r.role === role)
            ? { ...r, status: "cancelled", message: "已确认，可以重试。" }
            : r,
        ),
      },
    }));
  function replaceWorkspace(next: Workspace) {
    const current = workspaceRef.current;
    if (current) remember(current.project);
    assignWorkspace(next);
  }
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || busy) return;
      const key = event.key.toLowerCase();
      if (key === "s") {
        event.preventDefault();
        void saveProject();
      }
      if (key === "o") {
        event.preventDefault();
        void chooseFile("project");
      }
      if (
        key === "z" &&
        !event.shiftKey &&
        surface === "book" &&
        mode !== "read" &&
        !document.querySelector("dialog[open]") &&
        !(event.target as Element).matches?.(
          "input:not([type=range], [type=color], [type=checkbox]), textarea",
        )
      ) {
        event.preventDefault();
        undo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return {
    surface,
    setSurface,
    mode,
    setMode,
    shelfRevision,
    connection,
    setConnection,
    running,
    progress,
    stoppedRun:
      stoppedRun?.projectId === workspace?.project.id
        ? stoppedRun?.options
        : undefined,
    structureMessage,
    setStructureMessage,
    structureRunning,
    workspace,
    workspaceRef,
    loaded,
    chapterId,
    setChapterId,
    encoding,
    setEncoding,
    busy,
    feedback,
    setFeedback,
    draftStatus,
    modal,
    setModal,
    canUndo: history.length > 0,
    undo,
    sourceUpdate,
    setSourceUpdate,
    splitBlockId,
    setSplitBlockId,
    testBooks,
    importInput,
    projectInput,
    sourceInput,
    notify,
    showError,
    commit,
    applyProject,
    adjust,
    saveNow,
    replaceWorkspace,
    run,
    createIllustrations,
    designLayout,
    checkStructure,
    analyseChapter,
    runPlan,
    queueImage,
    importReference,
    rebindReference,
    generateImage,
    cancelAnalysis,
    pauseCreation: () => {
      creationPaused.current = true;
      void cancelAnalysis();
    },
    prepareSourceUpdate,
    chooseSourceUpdate,
    applySourceUpdate,
    acceptFile,
    openTestBook,
    openBook,
    releaseBook,
    readInput,
    readDropped,
    chooseFile,
    saveProject,
    exportBook,
    saveDiagram,
    allowRetry,
  };
}
export type App = ReturnType<typeof useApp>;
