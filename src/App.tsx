import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  UserRound,
  ArrowDown,
  ArrowUp,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  FolderOpen,
  History,
  Images,
  Info,
  ListChecks,
  LoaderCircle,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Save,
  Search,
  Settings2,
  Undo2,
  Upload,
  X,
} from "lucide-react";
import AccountDialog from "./components/AccountDialog";
import SourceUpdateDialog from "./components/SourceUpdateDialog";
import StructureDialog from "./components/StructureDialog";
import { runStructureReview } from "./platform/structure";
import {
  applyStructureChanges,
  MAX_STRUCTURE_CANDIDATES,
  pendingCandidates,
  structureSuggestions,
} from "./core/structure-review";
import {
  applySourceComparison,
  compareSource,
  sourceAnalysisPlan,
  type SourceComparison,
} from "./core/source-update";
import AnalysisPanel from "./components/AnalysisPanel";
import { beginAnalysis, recoverAnalysis } from "./core/analysis";
import {
  cancelCodexAnalysis,
  refreshConnection,
  type CodexConnection,
} from "./platform/codex";
import Dialog from "./components/Dialog";
import EpubPreview from "./components/EpubPreview";
import ParagraphEditor from "./components/ParagraphEditor";
import StylePanel from "./components/StylePanel";
import MediaPanel from "./components/MediaPanel";
import IllustratedChapterBody from "./components/IllustratedChapterBody";
import AssetImage from "./components/AssetImage";
import Library from "./components/reader/Library";
import Reader from "./components/reader/Reader";
import Creation from "./components/Creation";
import { runCreation, type CreationOptions } from "./platform/creation";
import { runLayout } from "./platform/layout";
import type { LayoutChoices } from "./core/layout-schema";
import { recoverCreation } from "./core/creation";
import { openLibraryBook, saveLibraryBook } from "./core/library";
import { importNovel } from "./core/import";
import {
  applyCleaning,
  cleaningChanges,
  continuesChange,
  mergeNext,
  moveChapter,
  revise,
  splitChapter,
} from "./core/edit";
import {
  chapterWords,
  fileName,
  newId,
  type Project,
  type Workspace,
} from "./core/model";
import {
  loadDraft,
  openWorkspace,
  saveDraft,
  clearDraft,
  serializeWorkspace,
} from "./core/project";
import {
  checkExport,
  exportSnapshot,
  generateEpub,
  recordExport,
} from "./core/export";
import { designFor, fontFor, templateFor, templates } from "./core/templates";
import { applyStylePack } from "./core/styles";
import {
  beginImage,
  importCharacterReference,
  recoverImages,
  rebindCharacterReference,
  type ImageRequest,
} from "./core/visuals";
import {
  executeAttempt,
  imagePlanReadiness,
  type PreparedAttempt,
} from "./platform/production";
import {
  createPlan,
  addImageToPlan,
  startPlan,
  beginPlanItem,
  pausePlan,
  recoverPlans,
  refreshPlans,
  undoProject,
} from "./core/plans";
import type { ContentPosition } from "./core/media-schema";
import { imageDimensions } from "./core/media";
import { assetAllowedAt } from "./core/media";
import { isTauri, pickDesktopFile, saveFile } from "./platform/files";
import { saveBeforeWindowCloses } from "./platform/window";
import { listTestBooks, readTestBook } from "./platform/test-books";
import "./styles.css";
import "./reader.css";

type View = "reading" | "editing" | "original" | "epub" | "analysis";
type Modal = "clean" | "export" | "replace" | "split" | "structure" | null;
const dateLabel = (date: string) =>
  new Date(date).toLocaleString("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
const wordsLabel = (words: number) =>
  words >= 10_000
    ? `${(words / 10_000).toFixed(1)} 万字`
    : `${words.toLocaleString("zh-CN")} 字`;

export default function App() {
  const [surface, setSurfaceState] = useState<"library" | "reader" | "studio">(
    () => {
      try {
        const saved = localStorage.getItem("bookloom-surface");
        return saved === "studio" || saved === "reader" ? saved : "library";
      } catch {
        return "library";
      }
    },
  );
  const [libraryRevision, setLibraryRevision] = useState(0);
  const setSurface = (next: "library" | "reader" | "studio") => {
    setSurfaceState(next);
    try {
      localStorage.setItem("bookloom-surface", next);
    } catch {
      /* The current view remains usable without persistence. */
    }
  };
  const [accountOpen, setAccountOpen] = useState(false);
  const [connection, setConnection] = useState<CodexConnection>();
  const [analysisRunning, setAnalysisRunning] = useState(false);
  const [creationEditor, setCreationEditor] = useState(() => {
    try {
      return localStorage.getItem("bookloom-creation-editor") === "true";
    } catch {
      return false;
    }
  });
  const [creationProgress, setCreationProgress] = useState("");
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
  const [view, setView] = useState<View>("reading");
  const [inspector, setInspector] = useState(window.innerWidth > 1100);
  const [inspectorTab, setInspectorTab] = useState<
    "design" | "media" | "book" | "history"
  >("design");
  const [search, setSearch] = useState("");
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
  const [splitTitle, setSplitTitle] = useState("");
  const [exportRange, setExportRange] = useState<"all" | "range">("all");
  const [rangeStart, setRangeStart] = useState(0);
  const [rangeEnd, setRangeEnd] = useState(0);
  const [warningsAccepted, setWarningsAccepted] = useState(false);
  const [sample, setSample] = useState<Uint8Array>();
  const [testBooks, setTestBooks] = useState<string[]>([]);
  const [visibleBlocks, setVisibleBlocks] = useState(160);
  const [dragging, setDragging] = useState(false);
  const importInput = useRef<HTMLInputElement>(null);
  const projectInput = useRef<HTMLInputElement>(null);
  const sourceInput = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const pendingSwitch = useRef<(() => void) | null>(null);
  const draftQueue = useRef(Promise.resolve());
  const project = workspace?.project;
  const chapterIndex =
    project?.chapters.findIndex((chapter) => chapter.id === chapterId) ?? -1;
  const chapter = project?.chapters[chapterIndex < 0 ? 0 : chapterIndex];
  const chapterStats = useMemo(
    () =>
      new Map(
        project?.chapters.map((item, index) => [
          item.id,
          { words: chapterWords(item), order: index + 1 },
        ]) ?? [],
      ),
    [project?.chapters],
  );
  const totalWords = [...chapterStats.values()].reduce(
    (sum, item) => sum + item.words,
    0,
  );
  const filteredChapters = useMemo(
    () =>
      project?.chapters.filter((chapter) =>
        chapter.title.toLowerCase().includes(search.toLowerCase()),
      ) ?? [],
    [project?.chapters, search],
  );
  const changes = useMemo(
    () => (project ? cleaningChanges(project) : []),
    [project],
  );
  // Lines that may be unsplit headings, and review suggestions not yet applied.
  const structureNotice = useMemo(() => {
    if (project?.source.format !== "txt") return "";
    const suggestions = structureSuggestions(project).length;
    if (suggestions) return `${suggestions} 处结构建议待确认`;
    const headings = pendingCandidates(project).filter(
      (c) => c.current === "body",
    ).length;
    return headings ? `${headings} 行可能是标题` : "";
  }, [project]);
  const selectedChapterIds =
    project && exportRange === "range"
      ? project.chapters
          .slice(rangeStart, rangeEnd + 1)
          .map((chapter) => chapter.id)
      : undefined;
  const exportIssues = project
    ? checkExport(project, { chapterIds: selectedChapterIds })
    : [];
  const errors = exportIssues.filter((issue) => issue.level === "error");
  const warnings = exportIssues.filter((issue) => issue.level === "warning");

  const notify = useCallback(
    (message: string, error = false) => setFeedback({ message, error }),
    [],
  );
  const readerError = useCallback(
    (message: string) => notify(message, true),
    [notify],
  );
  const assignWorkspace = useCallback((next: Workspace) => {
    const refreshed = { ...next, project: refreshPlans(next.project) };
    workspaceRef.current = refreshed;
    setWorkspace(refreshed);
    setSample(undefined);
    setView((view) => (view === "epub" ? "reading" : view));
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
              .then(() => setLibraryRevision((n) => n + 1))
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
            .then(() => setLibraryRevision((n) => n + 1))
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
          setLibraryRevision((n) => n + 1);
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
    scrollRef.current?.scrollTo(0, 0);
    setVisibleBlocks(160);
  }, [chapter?.id, view]);
  useEffect(() => {
    if (!feedback || feedback.error) return;
    const timer = setTimeout(() => setFeedback(undefined), 6500);
    return () => clearTimeout(timer);
  }, [feedback]);
  const commit = useCallback(
    (label: string, change: (draft: Project) => void, continuous = false) => {
      const current = workspaceRef.current;
      if (!current) return;
      // Consecutive ticks of one slider drag share a single undo step.
      if (!continuous || !continuesChange(current.project, label))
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
    setAnalysisRunning(true);
    creationPaused.current = false;
    let cancelled = false;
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
        progress: setCreationProgress,
        verified: (kind, model) =>
          setConnection((c) =>
            c
              ? {
                  ...c,
                  ...(kind === "text"
                    ? {
                        verifiedTextModels: [
                          ...new Set([...(c.verifiedTextModels || []), model]),
                        ],
                      }
                    : {
                        verifiedImageModels: [
                          ...new Set([...(c.verifiedImageModels || []), model]),
                        ],
                      }),
                }
              : c,
          ),
      });
    } catch (error) {
      setCreationProgress(
        error instanceof Error ? error.message : "创作未完成。",
      );
    } finally {
      activeAnalysis.current = null;
      analysisStarting.current = false;
      setAnalysisRunning(false);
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
    setAnalysisRunning(true);
    setCreationProgress(revise ? "正在更新排版…" : "正在生成排版方案…");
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
        verified: (model) =>
          setConnection((c) =>
            c
              ? {
                  ...c,
                  verifiedTextModels: [
                    ...new Set([...(c.verifiedTextModels || []), model]),
                  ],
                }
              : c,
          ),
      });
      setCreationProgress("");
    } catch (error) {
      setCreationProgress(
        error instanceof Error ? error.message : "排版方案未生成。",
      );
    } finally {
      activeAnalysis.current = null;
      analysisStarting.current = false;
      setAnalysisRunning(false);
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
    setAnalysisRunning(true);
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
        verified: (model) =>
          setConnection((c) =>
            c
              ? {
                  ...c,
                  verifiedTextModels: [
                    ...new Set([...(c.verifiedTextModels || []), model]),
                  ],
                }
              : c,
          ),
      });
      setStructureMessage("");
    } catch (error) {
      setStructureMessage(
        error instanceof Error ? error.message : "章节结构未检查完成。",
      );
    } finally {
      activeAnalysis.current = null;
      analysisStarting.current = false;
      setAnalysisRunning(false);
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
        setConnection((c) =>
          c
            ? {
                ...c,
                ...(kind === "analysis"
                  ? {
                      verifiedTextModels: [
                        ...new Set([...(c.verifiedTextModels || []), model]),
                      ],
                    }
                  : {
                      verifiedImageModels: [
                        ...new Set([...(c.verifiedImageModels || []), model]),
                      ],
                    }),
              }
            : c,
        ),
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
    setAnalysisRunning(true);
    const initial = workspaceRef.current;
    try {
      const outcome = await performAttempt(initial, await prepare(initial));
      notify(outcome.message, !outcome.ok);
    } catch (error) {
      notify(error instanceof Error ? error.message : "制作未完成。", true);
    } finally {
      activeAnalysis.current = null;
      analysisStarting.current = false;
      setAnalysisRunning(false);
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
    setAnalysisRunning(true);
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
        error instanceof Error ? error.message : "计划未完成，请核对记录。";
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
      setAnalysisRunning(false);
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
      notify("已请求取消，正在核实本次结果。");
    } catch (error) {
      notify(
        error instanceof Error ? error.message : "取消结果未知，请核实记录。",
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
  function installWorkspace(next: Workspace) {
    assignWorkspace({
      ...next,
      project: recoverPlans(
        recoverCreation(recoverImages(recoverAnalysis(next.project))),
      ),
    });
    setChapterId(next.project.chapters[0].id);
    setHistory([]);
    setCreationProgress("");
    setSourceUpdate(undefined);
    setView("reading");
    setSearch("");
    setInspectorTab("design");
    setModal(null);
    if (surface !== "studio") setSurface("reader");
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
        throw new Error("项目已改变，请重新选择新版原文进行比较。");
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
        ? "原文已更新，增量分析计划等待确认。"
        : "原文已更新，来源版本已保存。",
    );
  }
  async function acceptFile(name: string, bytes: Uint8Array) {
    if (analysisStarting.current) {
      notify("请等待或暂停制作后再切换书籍。", true);
      return;
    }
    await run(
      name.toLowerCase().endsWith(".bookloom")
        ? "正在打开项目…"
        : "正在导入小说…",
      async () => {
        const previous = workspaceRef.current;
        if (previous) {
          await draftQueue.current.catch(() => {});
          await saveLibraryBook(previous);
        }
        const next = name.toLowerCase().endsWith(".bookloom")
          ? await openWorkspace(bytes)
          : await importNovel(name, bytes, encoding, setBusy);
        await saveLibraryBook(next);
        setLibraryRevision((n) => n + 1);
        installWorkspace(next);
        if (surface === "studio")
          notify(
            name.toLowerCase().endsWith(".bookloom")
              ? "项目已打开"
              : `已导入 ${next.project.chapters.length} 个章节`,
          );
      },
    );
  }
  async function openTestBook(name: string) {
    await run("正在读取测试书籍…", async () =>
      acceptFile(name, await readTestBook(name)),
    );
  }
  function requestSwitch(action: () => void) {
    if (analysisStarting.current) {
      notify("请等待或取消当前制作后再切换书籍。", true);
      return;
    }
    if (workspaceRef.current) {
      pendingSwitch.current = action;
      setModal("replace");
    } else action();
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
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || busy) return;
      if (event.key.toLowerCase() === "s") {
        event.preventDefault();
        void saveProject();
      }
      if (event.key.toLowerCase() === "o") {
        event.preventDefault();
        requestSwitch(() => {
          void chooseFile("project");
        });
      }
      if (
        event.key.toLowerCase() === "z" &&
        !event.shiftKey &&
        surface === "studio" &&
        !document.querySelector("dialog[open]") &&
        !(
          event.target instanceof HTMLInputElement ||
          event.target instanceof HTMLTextAreaElement
        )
      ) {
        event.preventDefault();
        undo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  const selectChapter = (id: string) => {
    setChapterId(id);
    if (view === "epub") setView("reading");
  };
  async function makeSample() {
    (document.activeElement as HTMLElement | null)?.blur();
    const current = workspaceRef.current;
    if (!current || !chapter) return;
    await run("正在制作样章…", async () => {
      const bytes = await generateEpub(current.project, {
        chapterIds: [chapter.id],
        assetBytes: current.assetBytes,
      });
      setSample(bytes);
      setView("epub");
      if (current.project.importWarnings.length)
        notify(current.project.importWarnings.join("\n"));
    });
  }
  function showExport() {
    setWarningsAccepted(false);
    setExportRange("all");
    setRangeStart(0);
    setRangeEnd(project!.chapters.length - 1);
    setModal("export");
  }
  async function exportBook() {
    const current = workspaceRef.current;
    if (!current || errors.length || (warnings.length && !warningsAccepted))
      return;
    const options = {
      chapterIds: selectedChapterIds,
      assetBytes: current.assetBytes,
    };
    await run("正在生成并校验 EPUB…", async () => {
      const name = `${fileName(current.project.title)}${options.chapterIds ? "（节选）" : ""}.epub`;
      const bytes = await generateEpub(current.project, options);
      const saved = await saveFile(name, bytes, "epub");
      if (saved) {
        const snapshot = await exportSnapshot(current.project, name, options);
        // Results may have arrived while the file was written; keep them.
        const recorded = recordExport(workspaceRef.current, current, snapshot);
        if (recorded) assignWorkspace(recorded);
        setModal(null);
        notify(
          isTauri()
            ? "EPUB 已导出，结构校验通过"
            : "EPUB 结构校验通过，文件已交给浏览器下载",
        );
      }
    });
  }
  function changeBlock(blockId: string, text: string) {
    if (
      !chapter ||
      chapter.blocks.find((block) => block.id === blockId)?.text === text
    )
      return;
    commit("修改正文", (draft) => {
      const block = draft.chapters
        .find((item) => item.id === chapter.id)!
        .blocks.find((item) => item.id === blockId)!;
      block.text = text;
    });
  }
  const dialogError = feedback?.error ? (
    <p className="dialog-error" role="alert">
      {feedback.message}
    </p>
  ) : null;
  const design = project ? designFor(project) : undefined;
  const cover = project?.assets.find(
    (asset) => asset.id === project.coverAssetId,
  );
  const bookStyle =
    project && design
      ? ({
          "--book-font": fontFor(design.fontFamily),
          "--paper": design.paper,
          "--ink": design.ink,
          "--book-accent": design.accent,
          "--heading-ratio": design.headingSize,
          "--heading-space": `${design.headingSpace}em`,
          "--heading-align": design.headingAlign,
          "--image-width": `${design.imageWidth}%`,
          "--book-size": `${project.typography.fontSize}px`,
          "--book-leading": project.typography.lineHeight,
          "--paragraph-gap": `${project.typography.paragraphGap}em`,
          "--book-indent": project.typography.indent ? "2em" : "0",
        } as CSSProperties)
      : {};

  const isStudio = surface === "studio";
  const isReader = surface === "reader" && !!workspace;

  return (
    <div
      className={
        isStudio && (creationEditor || !workspace)
          ? `studio ${inspector && project && view !== "analysis" ? "" : "inspector-hidden"}`
          : "reading-app"
      }
      onDragOver={(event) => {
        event.preventDefault();
        if (!busy) setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null))
          setDragging(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        const file = event.dataTransfer.files[0];
        if (!file || busy) return;
        requestSwitch(() => {
          void file
            .arrayBuffer()
            .then((buffer) => acceptFile(file.name, new Uint8Array(buffer)))
            .catch(() => notify("无法读取文件。", true));
        });
      }}
    >
      <input
        ref={importInput}
        className="file-input"
        type="file"
        accept=".txt,.epub"
        aria-label="选择小说文件"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file)
            void file
              .arrayBuffer()
              .then((buffer) => acceptFile(file.name, new Uint8Array(buffer)))
              .catch(() => notify("无法读取文件。", true));
        }}
      />
      <input
        ref={sourceInput}
        className="file-input"
        type="file"
        accept=".txt,.epub"
        aria-label="选择新版小说"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file)
            void file
              .arrayBuffer()
              .then((buffer) =>
                prepareSourceUpdate(file.name, new Uint8Array(buffer)),
              )
              .catch(() => notify("无法读取新版小说。", true));
        }}
      />
      <input
        ref={projectInput}
        className="file-input"
        type="file"
        accept=".bookloom"
        aria-label="选择项目文件"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file)
            void file
              .arrayBuffer()
              .then((buffer) => acceptFile(file.name, new Uint8Array(buffer)))
              .catch(() => notify("无法读取文件。", true));
        }}
      />
      {isStudio && !creationEditor && workspace ? (
        <Creation
          workspace={workspace}
          chapterId={chapterId}
          onChapter={setChapterId}
          connection={connection}
          running={analysisRunning}
          progress={creationProgress}
          onRun={(options) => {
            void createIllustrations(options);
          }}
          onLayout={(choices, revise, model) => {
            void designLayout(choices, revise, model);
          }}
          onLayoutUse={(recordId) =>
            applyProject((p) => ({
              ...p,
              layout: {
                ...p.layout,
                active: recordId
                  ? { recordId, lastChapterId: p.chapters.at(-1)!.id }
                  : null,
              },
            }))
          }
          onPause={() => {
            creationPaused.current = true;
            void cancelAnalysis();
          }}
          onAccount={() => setAccountOpen(true)}
          onLibrary={() => setSurface("library")}
          onRead={() => setSurface("reader")}
          onEdit={() => setCreationEditor(true)}
          onSave={() => {
            void saveProject();
          }}
          onExport={showExport}
          onRetry={() =>
            applyProject((p) => ({
              ...p,
              creation: {
                records: p.creation.records.map((r) =>
                  r.status === "unknown"
                    ? {
                        ...r,
                        status: "cancelled",
                        message: "已核对，允许重新请求。",
                      }
                    : r,
                ),
              },
            }))
          }
        />
      ) : isStudio ? (
        <>
          <header className="app-header">
            <div className="project-heading">
              <button
                className="quiet-button"
                onClick={() => setCreationEditor(false)}
              >
                创作
              </button>
              {project && (
                <>
                  <span className="breadcrumb-slash">/</span>
                  <span className="project-heading-title">
                    {project.title || "未命名书籍"}
                  </span>
                </>
              )}
            </div>
            <div className="header-actions">
              <button
                className="quiet-button"
                onClick={() => {
                  setSurface("library");
                  setLibraryRevision((n) => n + 1);
                }}
              >
                <BookOpen size={16} />
                <span>书架</span>
              </button>
              {project && (
                <button
                  className="quiet-button"
                  aria-label="开始阅读"
                  onClick={() => setSurface("reader")}
                >
                  <BookOpen size={16} />
                  <span>开始阅读</span>
                </button>
              )}
              <button
                className="quiet-button"
                aria-label="账户与模型"
                onClick={() => setAccountOpen(true)}
              >
                <UserRound size={16} />
                <span>账户与模型</span>
              </button>
              <button
                className="quiet-button"
                aria-label="打开项目"
                disabled={!!busy || !loaded}
                onClick={() =>
                  requestSwitch(() => {
                    void chooseFile("project");
                  })
                }
              >
                <FolderOpen size={16} />
                <span>打开项目</span>
              </button>
              {project && (
                <>
                  <button
                    className="quiet-button"
                    aria-label="保存项目"
                    disabled={!!busy}
                    onClick={() => {
                      void saveProject();
                    }}
                  >
                    <Save size={16} />
                    <span>保存项目</span>
                  </button>
                  <button
                    className="primary-button"
                    disabled={!!busy}
                    onClick={showExport}
                  >
                    <Download size={16} />
                    导出 EPUB
                  </button>
                </>
              )}
            </div>
          </header>
          <aside
            className={`structure-panel${project?.source.format === "txt" ? " with-structure-check" : ""}`}
          >
            {project ? (
              <>
                <div className="book-identity">
                  <div className={`mini-book ${project.templateId}`}>
                    {cover &&
                    cover.review === "confirmed" &&
                    assetAllowedAt(project, cover, null) ? (
                      <AssetImage
                        asset={cover}
                        bytes={workspace?.assetBytes?.[cover.id]}
                        alt="书籍封面"
                      />
                    ) : (
                      <span>{project.title.slice(0, 6)}</span>
                    )}
                  </div>
                  <div>
                    <h1 title={project.title}>
                      {project.title || "未命名书籍"}
                    </h1>
                    <p>{project.author || "作者待填写"}</p>
                    <span>
                      {project.chapters.length} 章 · {wordsLabel(totalWords)}
                    </span>
                  </div>
                </div>
                <div className="structure-heading">
                  <h2>书籍结构</h2>
                  <div className="structure-actions">
                    {project.source.format === "txt" && (
                      <button
                        className="icon-button"
                        title="检查章节结构"
                        aria-label="检查章节结构"
                        disabled={!!busy}
                        onClick={() => {
                          setStructureMessage("");
                          setModal("structure");
                        }}
                      >
                        <ListChecks size={17} />
                      </button>
                    )}
                    <button
                      className="icon-button"
                      title="导入另一部小说"
                      aria-label="导入另一部小说"
                      disabled={!!busy}
                      onClick={() =>
                        requestSwitch(() => {
                          void chooseFile("novel");
                        })
                      }
                    >
                      <Plus size={17} />
                    </button>
                  </div>
                </div>
                <label className="chapter-search">
                  <Search size={15} />
                  <input
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="查找章节"
                    aria-label="查找章节"
                  />
                  {search && (
                    <button
                      className="icon-button"
                      aria-label="清除查找"
                      onClick={() => setSearch("")}
                    >
                      <X size={13} />
                    </button>
                  )}
                </label>
                {structureNotice && (
                  <button
                    className="structure-notice"
                    disabled={!!busy}
                    onClick={() => {
                      setStructureMessage("");
                      setModal("structure");
                    }}
                  >
                    <span>{structureNotice}</span>
                    <ChevronRight size={14} />
                  </button>
                )}
                <nav className="chapter-list" aria-label="书籍章节">
                  {filteredChapters.map((item, index) => (
                    <div key={item.id}>
                      {item.volume &&
                        (index === 0 ||
                          filteredChapters[index - 1].volume !==
                            item.volume) && (
                          <div className="volume-heading">{item.volume}</div>
                        )}
                      <button
                        className={`chapter-item ${chapter?.id === item.id ? "active" : ""}`}
                        disabled={!!busy}
                        onClick={() => selectChapter(item.id)}
                        aria-current={
                          chapter?.id === item.id ? "page" : undefined
                        }
                      >
                        <span className="chapter-order">
                          {chapterStats.get(item.id)?.order}
                        </span>
                        <span className="chapter-item-text">
                          <strong>{item.title || "未命名章节"}</strong>
                          <span>
                            {wordsLabel(chapterStats.get(item.id)?.words ?? 0)}
                          </span>
                        </span>
                        {!item.blocks.length && (
                          <span
                            title="正文为空"
                            className="empty-chapter-dot"
                          />
                        )}
                      </button>
                    </div>
                  ))}
                  {!filteredChapters.length && (
                    <p className="search-empty">没有找到章节</p>
                  )}
                </nav>
                <div className="structure-footer">
                  <FileText size={14} />
                  <span title={project.source.name}>{project.source.name}</span>
                  <button
                    className="icon-button"
                    title="查看书籍信息"
                    aria-label="查看书籍信息"
                    onClick={() => {
                      setInspector(true);
                      setInspectorTab("book");
                    }}
                  >
                    <Info size={15} />
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="structure-heading empty-structure-heading">
                  <h2>书籍结构</h2>
                </div>
                <div className="structure-placeholder">
                  <FileText size={22} strokeWidth={1.3} />
                  <p>导入后，章节会显示在这里。</p>
                </div>
              </>
            )}
          </aside>

          <main className="workspace">
            {project && chapter ? (
              <>
                <div className="workspace-toolbar">
                  <div className="view-tabs" aria-label="编辑视图">
                    {(
                      [
                        ["reading", "阅读预览"],
                        ["editing", "正文编辑"],
                        ["original", "原文对照"],
                        ["analysis", "小说设定"],
                      ] as const
                    ).map(([mode, label]) => (
                      <button
                        key={mode}
                        className={view === mode ? "active" : ""}
                        aria-pressed={view === mode}
                        onClick={() => setView(mode)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <div className="workspace-actions">
                    <button
                      className="quiet-button sample-button"
                      disabled={!!busy}
                      onClick={() => {
                        void makeSample();
                      }}
                    >
                      <BookOpen size={15} />
                      制作样章
                    </button>
                    <button
                      className="icon-button"
                      title="撤销上一步"
                      aria-label="撤销上一步"
                      disabled={!history.length || !!busy}
                      onClick={undo}
                    >
                      <Undo2 size={16} />
                    </button>
                    <button
                      className="icon-button"
                      aria-label={inspector ? "隐藏设置" : "显示设置"}
                      onClick={() => setInspector(!inspector)}
                    >
                      {inspector ? (
                        <PanelRightClose size={17} />
                      ) : (
                        <PanelRightOpen size={17} />
                      )}
                    </button>
                  </div>
                </div>
                <div className="chapter-context">
                  <div>
                    <span>
                      {view === "epub"
                        ? "EPUB 样章"
                        : `第 ${Math.max(chapterIndex, 0) + 1} / ${project.chapters.length} 章`}
                    </span>
                    <strong>{chapter.title}</strong>
                  </div>
                  <div className="chapter-navigation">
                    <button
                      className="icon-button"
                      aria-label="上一章"
                      disabled={chapterIndex <= 0}
                      onClick={() =>
                        selectChapter(project.chapters[chapterIndex - 1].id)
                      }
                    >
                      <ChevronLeft size={17} />
                    </button>
                    <button
                      className="icon-button"
                      aria-label="下一章"
                      disabled={chapterIndex >= project.chapters.length - 1}
                      onClick={() =>
                        selectChapter(project.chapters[chapterIndex + 1].id)
                      }
                    >
                      <ChevronRight size={17} />
                    </button>
                  </div>
                </div>
                <div
                  className={`workspace-scroll ${view}`}
                  ref={scrollRef}
                  style={bookStyle}
                >
                  {view === "analysis" ? (
                    <AnalysisPanel
                      workspace={workspace!}
                      onSaveDiagram={async (id, version, png) => {
                        const initial = workspaceRef.current;
                        if (
                          !initial ||
                          initial.project.diagrams.find((d) => d.id === id)
                            ?.version !== version
                        )
                          throw new Error("图已变化，请重新核对后出图。");
                        const { saveDiagramImage } =
                          await import("./core/diagrams");
                        const next = await saveDiagramImage(
                          initial,
                          id,
                          png,
                          true,
                        );
                        if (workspaceRef.current !== initial)
                          throw new Error("项目已变化，请重新核对后出图。");
                        setHistory((history) => [
                          ...history.slice(-19),
                          initial.project,
                        ]);
                        assignWorkspace(next);
                        notify("图已插入正文，可在插图面板调整位置。");
                      }}
                      project={project}
                      chapter={chapter}
                      onImportReference={importReference}
                      onRebindReference={rebindReference}
                      onPlanImage={queueImage}
                      onRunPlan={(id) => {
                        void runPlan(id);
                      }}
                      onPausePlan={(id) =>
                        applyProject((p) => pausePlan(p, id))
                      }
                      onPlanEvidence={(id) => {
                        setChapterId(id);
                      }}
                      onImage={(request) => {
                        void generateImage(request);
                      }}
                      connection={connection}
                      running={analysisRunning}
                      onAccount={() => setAccountOpen(true)}
                      onRun={(model, blockId, repeat) => {
                        void analyseChapter(model, blockId, repeat);
                      }}
                      onCancel={() => {
                        void cancelAnalysis();
                      }}
                      onChange={applyProject}
                      onEvidence={(blockId) => {
                        const sourceChapter = project.chapters.find((c) =>
                          c.blocks.some((b) => b.id === blockId),
                        );
                        if (sourceChapter) {
                          setChapterId(sourceChapter.id);
                          setView("original");
                        }
                      }}
                    />
                  ) : view === "epub" && sample ? (
                    <EpubPreview
                      bytes={sample}
                      onError={(message) => {
                        notify(message, true);
                        setView("reading");
                      }}
                    />
                  ) : view === "reading" ? (
                    <article className="book-page">
                      <div className="page-running-head">{project.title}</div>
                      {chapter.volume && (
                        <p className="book-volume">{chapter.volume}</p>
                      )}
                      <h2>{chapter.title}</h2>
                      <div className="chapter-ornament" aria-hidden="true">
                        {design?.ornament}
                      </div>
                      <IllustratedChapterBody
                        project={project}
                        chapter={chapter}
                        assetBytes={workspace?.assetBytes}
                        visibleBlocks={visibleBlocks}
                      />
                      {!chapter.blocks.length && (
                        <p className="empty-text">
                          此章节没有正文，可与下一章合并。
                        </p>
                      )}
                      {visibleBlocks < chapter.blocks.length && (
                        <button
                          className="load-more"
                          onClick={() => setVisibleBlocks(visibleBlocks + 160)}
                        >
                          继续显示正文（剩余{" "}
                          {chapter.blocks.length - visibleBlocks} 段）
                        </button>
                      )}
                      <div className="page-end">
                        · {Math.max(chapterIndex, 0) + 1} ·
                      </div>
                    </article>
                  ) : view === "editing" ? (
                    <div className="text-editor">
                      <div className="chapter-edit-heading">
                        <label>
                          章节标题
                          <input
                            key={chapter.id + ":title:" + chapter.title}
                            defaultValue={chapter.title}
                            aria-label="章节标题"
                            maxLength={500}
                            disabled={!!busy}
                            onBlur={(event) => {
                              if (event.target.value !== chapter.title)
                                commit("修改章节标题", (draft) => {
                                  draft.chapters.find(
                                    (item) => item.id === chapter.id,
                                  )!.title = event.target.value;
                                });
                            }}
                          />
                        </label>
                        <label>
                          所属卷
                          <input
                            key={chapter.id + ":volume:" + chapter.volume}
                            defaultValue={chapter.volume}
                            placeholder="未分卷"
                            aria-label="所属卷"
                            maxLength={500}
                            disabled={!!busy}
                            onBlur={(event) => {
                              if (event.target.value !== chapter.volume)
                                commit("修改所属卷", (draft) => {
                                  draft.chapters.find(
                                    (item) => item.id === chapter.id,
                                  )!.volume = event.target.value;
                                });
                            }}
                          />
                        </label>
                      </div>
                      <div className="editor-tools">
                        <button
                          className="quiet-button"
                          disabled={!!busy || chapterIndex <= 0}
                          onClick={() =>
                            applyProject((current) =>
                              moveChapter(current, chapter.id, -1),
                            )
                          }
                        >
                          <ArrowUp size={14} />
                          上移
                        </button>
                        <button
                          className="quiet-button"
                          disabled={
                            !!busy ||
                            chapterIndex >= project.chapters.length - 1
                          }
                          onClick={() =>
                            applyProject((current) =>
                              moveChapter(current, chapter.id, 1),
                            )
                          }
                        >
                          <ArrowDown size={14} />
                          下移
                        </button>
                        <button
                          className="quiet-button"
                          disabled={
                            !!busy ||
                            chapterIndex >= project.chapters.length - 1
                          }
                          onClick={() =>
                            applyProject((current) =>
                              mergeNext(current, chapter.id),
                            )
                          }
                        >
                          合并下一章
                        </button>
                        <button
                          className="quiet-button clean-button"
                          disabled={!!busy}
                          onClick={() => setModal("clean")}
                        >
                          清理空格
                          {changes.length > 0 && <span>{changes.length}</span>}
                        </button>
                      </div>
                      <p className="editor-hint">
                        编辑正文；从段落旁的剪刀按钮拆分章节。
                      </p>
                      {chapter.blocks
                        .slice(0, visibleBlocks)
                        .map((block, index) => (
                          <ParagraphEditor
                            key={block.id}
                            block={block}
                            index={index}
                            disabled={!!busy}
                            onChange={(text) => changeBlock(block.id, text)}
                            onSplit={() => {
                              setSplitBlockId(block.id);
                              setSplitTitle("新章节");
                              setModal("split");
                            }}
                          />
                        ))}
                      {visibleBlocks < chapter.blocks.length && (
                        <button
                          className="load-more"
                          onClick={() => setVisibleBlocks(visibleBlocks + 160)}
                        >
                          继续显示正文
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="source-comparison">
                      <div className="comparison-heading">
                        <span>导入原文</span>
                        <span>当前正文</span>
                      </div>
                      {chapter.blocks
                        .slice(0, visibleBlocks)
                        .map((block, index) => (
                          <div
                            className={`comparison-row ${block.text !== block.sourceText ? "changed" : ""}`}
                            key={block.id}
                          >
                            <div>
                              <small>{index + 1}</small>
                              <p>{block.sourceText}</p>
                            </div>
                            <div>
                              <p>{block.text}</p>
                              {block.text !== block.sourceText && (
                                <button
                                  className="quiet-button"
                                  disabled={!!busy}
                                  onClick={() =>
                                    changeBlock(block.id, block.sourceText)
                                  }
                                >
                                  恢复本段原文
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      {visibleBlocks < chapter.blocks.length && (
                        <button
                          className="load-more"
                          onClick={() => setVisibleBlocks(visibleBlocks + 160)}
                        >
                          继续显示正文
                        </button>
                      )}
                      <p className="comparison-note">
                        原始文件保存在项目中。EPUB
                        原文按段落提取，原有排版可从原始文件查看。
                      </p>
                      <button
                        className="quiet-button"
                        onClick={() => {
                          void run("正在导出原始文件…", async () => {
                            await saveFile(
                              project.source.name,
                              workspace!.sourceBytes,
                              project.source.format,
                            );
                          });
                        }}
                      >
                        <Download size={14} />
                        导出原始文件
                      </button>
                    </div>
                  )}
                </div>
                <footer className="workspace-footer">
                  <span>
                    {chapter.blocks.length} 段 ·{" "}
                    {wordsLabel(chapterStats.get(chapter.id)?.words ?? 0)}
                  </span>
                  <span
                    className={
                      draftStatus.includes("失败") ? "status-error" : ""
                    }
                    aria-live="polite"
                  >
                    {busy ? (
                      <>
                        <LoaderCircle size={13} className="spinner" />
                        {busy}
                      </>
                    ) : (
                      <>
                        <span className="status-dot" />
                        {draftStatus}
                      </>
                    )}
                  </span>
                </footer>
              </>
            ) : (
              <div className="welcome">
                <div className="welcome-paper" aria-hidden="true">
                  <div className="welcome-paper-title">Bookloom</div>
                  <div className="welcome-paper-rule" />
                  <div className="welcome-paper-lines">
                    {Array.from({ length: 7 }, (_, index) => (
                      <i key={index} />
                    ))}
                  </div>
                  <div className="welcome-paper-footer">✦</div>
                </div>
                <div className="welcome-content">
                  <h1>创作</h1>
                  <button
                    className="primary-button import-button"
                    disabled={!!busy || !loaded}
                    onClick={() => {
                      void chooseFile("novel");
                    }}
                  >
                    {busy ? (
                      <LoaderCircle size={17} className="spinner" />
                    ) : (
                      <Upload size={17} />
                    )}
                    导入小说
                  </button>
                  <span className="import-formats">
                    TXT / EPUB · 也可以拖入文件
                  </span>
                  <label className="encoding-select">
                    文本编码
                    <select
                      value={encoding}
                      onChange={(event) => setEncoding(event.target.value)}
                    >
                      <option value="auto">自动识别</option>
                      <option value="utf-8">UTF-8</option>
                      <option value="gb18030">GB18030 / GBK</option>
                      <option value="utf-16le">UTF-16 LE</option>
                      <option value="utf-16be">UTF-16 BE</option>
                    </select>
                  </label>
                  {testBooks.length > 0 && (
                    <div className="test-books">
                      <span>测试书籍</span>
                      {testBooks.map((name) => (
                        <button
                          key={name}
                          className="test-book-button"
                          disabled={!!busy || !loaded}
                          onClick={() => {
                            void openTestBook(name);
                          }}
                        >
                          {name}
                          <ChevronRight size={14} />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </main>

          {project && inspector && view !== "analysis" && (
            <aside className="inspector">
              <div className="inspector-tabs">
                {(
                  [
                    ["design", Settings2, "排版"],
                    ["media", Images, "插图"],
                    ["book", Info, "书籍"],
                    ["history", History, "记录"],
                  ] as const
                ).map(([tab, Icon, label]) => (
                  <button
                    key={tab}
                    className={inspectorTab === tab ? "active" : ""}
                    aria-pressed={inspectorTab === tab}
                    onClick={() => setInspectorTab(tab)}
                  >
                    <Icon size={15} />
                    {label}
                  </button>
                ))}
                <button
                  className="icon-button inspector-close"
                  aria-label="关闭设置"
                  onClick={() => setInspector(false)}
                >
                  <X size={16} />
                </button>
              </div>
              <div className="inspector-body">
                {inspectorTab === "design" ? (
                  <fieldset disabled={!!busy}>
                    {project.layout.active && (
                      <div className="inspector-section layout-note">
                        <p>导出使用排版方案，模板和书页设置暂不生效。</p>
                        <button
                          className="quiet-button"
                          onClick={() =>
                            applyProject((p) => ({
                              ...p,
                              layout: { ...p.layout, active: null },
                            }))
                          }
                        >
                          恢复默认样式
                        </button>
                      </div>
                    )}
                    <div className="inspector-section">
                      <h2>阅读模板</h2>
                      <div
                        className="template-list"
                        role="group"
                        aria-label="阅读模板"
                      >
                        {templates.map((template) => (
                          <button
                            key={template.id}
                            className={`template-choice ${template.id === project.templateId && !project.stylePack ? "selected" : ""}`}
                            aria-pressed={
                              template.id === project.templateId &&
                              !project.stylePack
                            }
                            onClick={() => {
                              if (
                                template.id !== project.templateId ||
                                project.stylePack
                              )
                                commit("更换阅读模板", (draft) => {
                                  draft.templateId = template.id;
                                  draft.stylePack = undefined;
                                });
                            }}
                          >
                            <span
                              className="template-swatch"
                              style={{
                                background: template.paper,
                                color: template.ink,
                                fontFamily: template.font,
                              }}
                            >
                              文<span />
                            </span>
                            <span>
                              <strong>{template.name}</strong>
                              <small>{template.description}</small>
                            </span>
                            {project.templateId === template.id &&
                              !project.stylePack && <Check size={15} />}
                          </button>
                        ))}
                      </div>
                    </div>
                    <StylePanel
                      project={project}
                      busy={!!busy}
                      run={run}
                      onApply={(pack) =>
                        applyProject((current) => applyStylePack(current, pack))
                      }
                    />
                    <div className="inspector-section">
                      <h2>正文排版</h2>
                      <label className="range-label">
                        字号<span>{project.typography.fontSize} px</span>
                        <input
                          type="range"
                          aria-label="字号"
                          min="14"
                          max="26"
                          value={project.typography.fontSize}
                          onChange={(event) =>
                            commit(
                              "调整字号",
                              (draft) => {
                                draft.typography.fontSize = Number(
                                  event.target.value,
                                );
                              },
                              true,
                            )
                          }
                        />
                      </label>
                      <label className="range-label">
                        行距
                        <span>{project.typography.lineHeight.toFixed(1)}</span>
                        <input
                          type="range"
                          aria-label="行距"
                          min="1.4"
                          max="2.4"
                          step="0.1"
                          value={project.typography.lineHeight}
                          onChange={(event) =>
                            commit(
                              "调整行距",
                              (draft) => {
                                draft.typography.lineHeight = Number(
                                  event.target.value,
                                );
                              },
                              true,
                            )
                          }
                        />
                      </label>
                      <label className="select-label">
                        段落间距
                        <select
                          aria-label="段落间距"
                          value={project.typography.paragraphGap}
                          onChange={(event) =>
                            commit("调整段落间距", (draft) => {
                              draft.typography.paragraphGap = Number(
                                event.target.value,
                              );
                            })
                          }
                        >
                          <option value="0">紧凑</option>
                          <option value="0.3">适中</option>
                          <option value="0.6">舒展</option>
                          <option value="1">宽松</option>
                        </select>
                      </label>
                      <label className="checkbox-label">
                        <input
                          type="checkbox"
                          checked={project.typography.indent}
                          onChange={(event) =>
                            commit("调整首行缩进", (draft) => {
                              draft.typography.indent = event.target.checked;
                            })
                          }
                        />
                        首行缩进两字
                      </label>
                    </div>
                    <div className="inspector-section sample-section">
                      <h2>先看一章</h2>
                      <p>将当前章节制作成 EPUB，检查实际阅读效果。</p>
                      <button
                        className="secondary-button"
                        onClick={() => {
                          void makeSample();
                        }}
                      >
                        <BookOpen size={15} />
                        制作样章
                      </button>
                    </div>
                  </fieldset>
                ) : inspectorTab === "media" && workspace && chapter ? (
                  <MediaPanel
                    workspace={workspace}
                    chapter={chapter}
                    busy={!!busy}
                    run={run}
                    getWorkspace={() => workspaceRef.current!}
                    onChange={commit}
                    onProject={applyProject}
                    onWorkspace={(next) => {
                      const current = workspaceRef.current;
                      if (current)
                        setHistory((previous) => [
                          ...previous.slice(-19),
                          current.project,
                        ]);
                      assignWorkspace(next);
                    }}
                  />
                ) : inspectorTab === "book" ? (
                  <fieldset disabled={!!busy}>
                    <div className="inspector-section">
                      <h2>书籍信息</h2>
                      <label className="field-label">
                        书名
                        <input
                          key={project.id + ":title:" + project.title}
                          aria-label="书名"
                          defaultValue={project.title}
                          maxLength={500}
                          onBlur={(event) => {
                            if (event.target.value !== project.title)
                              commit("修改书名", (draft) => {
                                draft.title = event.target.value;
                              });
                          }}
                        />
                      </label>
                      <label className="field-label">
                        作者
                        <input
                          key={project.id + ":author:" + project.author}
                          aria-label="作者"
                          defaultValue={project.author}
                          placeholder="待填写"
                          maxLength={500}
                          onBlur={(event) => {
                            if (event.target.value !== project.author)
                              commit("修改作者", (draft) => {
                                draft.author = event.target.value;
                              });
                          }}
                        />
                      </label>
                      <label className="field-label">
                        语言
                        <select
                          aria-label="语言"
                          value={project.language}
                          onChange={(event) =>
                            commit("修改书籍语言", (draft) => {
                              draft.language = event.target
                                .value as Project["language"];
                            })
                          }
                        >
                          <option value="zh-CN">简体中文</option>
                          <option value="zh-TW">繁体中文</option>
                          <option value="en">English</option>
                          {!["zh-CN", "zh-TW", "en"].includes(
                            project.language,
                          ) && (
                            <option value={project.language}>
                              {project.language === "und"
                                ? "语言待确认"
                                : project.language}
                            </option>
                          )}
                        </select>
                      </label>
                    </div>
                    <div className="inspector-section">
                      <h2>原始文件</h2>
                      <dl className="source-details">
                        <dt>文件</dt>
                        <dd>{project.source.name}</dd>
                        <dt>编码</dt>
                        <dd>{project.source.encoding}</dd>
                        <dt>大小</dt>
                        <dd>
                          {(project.source.byteLength / 1024).toFixed(1)} KB
                        </dd>
                        <dt>导入</dt>
                        <dd>{dateLabel(project.createdAt)}</dd>
                      </dl>
                      <details className="fingerprint">
                        <summary>来源指纹</summary>
                        <code>{project.source.sha256}</code>
                      </details>
                      <button
                        className="quiet-button original-download"
                        onClick={() => {
                          void run("正在导出原始文件…", async () => {
                            await saveFile(
                              project.source.name,
                              workspace!.sourceBytes,
                              project.source.format,
                            );
                          });
                        }}
                      >
                        <Download size={14} />
                        导出原始文件
                      </button>
                      {project.importWarnings.map((warning) => (
                        <p className="import-warning" key={warning}>
                          {warning}
                        </p>
                      ))}
                    </div>
                    <div className="inspector-section">
                      <h2>原文更新</h2>
                      <button
                        className="secondary-button"
                        disabled={!!busy || analysisRunning}
                        onClick={() => void chooseSourceUpdate()}
                      >
                        <Upload size={14} />
                        更新或追加小说
                      </button>
                      {!!project.sourceHistory.length && (
                        <ol className="activity-list">
                          {project.sourceHistory
                            .slice()
                            .reverse()
                            .map((record) => (
                              <li key={record.id}>
                                <strong>{record.source.name}</strong>
                                <span>
                                  {dateLabel(record.at)} ·{" "}
                                  {record.mode === "append"
                                    ? "局部追加"
                                    : "全书新版"}
                                  {record.id === project.sourceHeadId &&
                                    " · 当前对照来源"}
                                </span>
                                <small>
                                  新增 {record.summary.added} · 修改{" "}
                                  {record.summary.changed} · 删除{" "}
                                  {record.summary.removed}
                                </small>
                                <button
                                  className="quiet-button"
                                  aria-label={`导出来源版本 ${record.source.name}`}
                                  onClick={() =>
                                    void run("正在导出来源版本…", async () => {
                                      const bytes =
                                        record.source.sha256 ===
                                        project.source.sha256
                                          ? workspace!.sourceBytes
                                          : workspace!.sourceFiles?.[
                                              record.source.sha256
                                            ];
                                      if (!bytes)
                                        throw new Error(
                                          "来源版本文件缺失，请重新打开项目。",
                                        );
                                      await saveFile(
                                        record.source.name,
                                        bytes,
                                        record.source.format,
                                      );
                                    })
                                  }
                                >
                                  <Download size={13} />
                                  导出此版原文
                                </button>
                              </li>
                            ))}
                        </ol>
                      )}
                    </div>
                    <div className="inspector-section">
                      <h2>导入另一部小说</h2>
                      <label className="field-label">
                        TXT 编码
                        <select
                          aria-label="TXT 编码"
                          value={encoding}
                          onChange={(event) => setEncoding(event.target.value)}
                        >
                          <option value="auto">自动识别</option>
                          <option value="utf-8">UTF-8</option>
                          <option value="gb18030">GB18030 / GBK</option>
                          <option value="utf-16le">UTF-16 LE</option>
                          <option value="utf-16be">UTF-16 BE</option>
                        </select>
                      </label>
                      <button
                        className="secondary-button"
                        onClick={() =>
                          requestSwitch(() => {
                            void chooseFile("novel");
                          })
                        }
                      >
                        <Upload size={14} />
                        导入小说
                      </button>
                    </div>
                  </fieldset>
                ) : (
                  <>
                    <div className="inspector-section">
                      <h2>导出记录</h2>
                      {!project.exports.length ? (
                        <p className="inspector-empty">
                          导出的版本会记录在这里。
                        </p>
                      ) : (
                        <ol className="activity-list">
                          {project.exports
                            .slice()
                            .reverse()
                            .map((item) => (
                              <li key={item.id}>
                                <strong>{item.fileName}</strong>
                                <span>
                                  {dateLabel(item.at)} ·{" "}
                                  {item.chapterIds.length} 章
                                </span>
                                <small>
                                  {item.stylePack
                                    ? `${item.stylePack.name} ${item.stylePack.version}`
                                    : templateFor(item.templateId).name}
                                </small>
                              </li>
                            ))}
                        </ol>
                      )}
                    </div>
                    <div className="inspector-section">
                      <h2>编辑记录</h2>
                      {!project.revisions.length ? (
                        <p className="inspector-empty">尚未修改正文或排版。</p>
                      ) : (
                        <ol className="activity-list">
                          {project.revisions
                            .slice(-80)
                            .reverse()
                            .map((item) => (
                              <li key={item.id}>
                                <strong>{item.label}</strong>
                                <span>{dateLabel(item.at)}</span>
                              </li>
                            ))}
                        </ol>
                      )}
                    </div>
                  </>
                )}
              </div>
              <div className="inspector-bottom">
                {project.source.format.toUpperCase()} → EPUB 3
              </div>
            </aside>
          )}
        </>
      ) : isReader ? (
        <Reader
          key={workspace!.project.id}
          workspace={workspace!}
          initialChapterId={chapterId}
          onLibrary={() => {
            setSurface("library");
            setLibraryRevision((n) => n + 1);
          }}
          onStudio={(id) => {
            setChapterId(id);
            setCreationEditor(false);
            setSurface("studio");
          }}
          onError={readerError}
        />
      ) : (
        <Library
          currentId={project?.id}
          revision={libraryRevision}
          busy={busy}
          loaded={loaded}
          encoding={encoding}
          onEncoding={setEncoding}
          onImport={() => {
            void chooseFile("novel");
          }}
          onOpenProject={() => {
            void chooseFile("project");
          }}
          testBooks={testBooks}
          onTestBook={(name) => {
            void openTestBook(name);
          }}
          onError={readerError}
          onOpen={(id) => {
            if (project?.id === id) {
              setSurface("reader");
              return;
            }
            if (analysisStarting.current) {
              notify("请暂停制作后再切换书籍。", true);
              return;
            }
            void run("正在打开书籍…", async () => {
              await draftQueue.current.catch(() => {});
              if (workspaceRef.current)
                await saveLibraryBook(workspaceRef.current);
              installWorkspace(await openLibraryBook(id));
            });
          }}
          onRemove={async (id) => {
            if (
              workspaceRef.current?.project.id === id &&
              analysisStarting.current
            )
              throw new Error("请等待或暂停制作后再移除这本书。");
            if (workspaceRef.current?.project.id === id) {
              workspaceRef.current = undefined;
              setWorkspace(undefined);
              setCreationProgress("");
              await draftQueue.current.catch(() => {});
              await clearDraft();
              try {
                localStorage.removeItem("bookloom-active-book");
              } catch {
                /* Removal also works without preference storage. */
              }
            }
          }}
        />
      )}

      {!isStudio && busy && (
        <div className="reader-busy" role="status">
          <LoaderCircle size={14} className="spinner" />
          {busy}
        </div>
      )}
      {feedback && (
        <div
          className={`feedback ${feedback.error ? "error" : ""}`}
          role={feedback.error ? "alert" : "status"}
        >
          {feedback.error ? <Info size={17} /> : <Check size={17} />}
          <span>{feedback.message}</span>
          <button
            className="icon-button"
            aria-label="关闭提示"
            onClick={() => setFeedback(undefined)}
          >
            <X size={15} />
          </button>
        </div>
      )}
      {dragging && (
        <div className="drop-overlay">
          <Upload size={28} />
          <strong>拖入小说或 Bookloom 项目</strong>
          <span>TXT · EPUB · .bookloom</span>
        </div>
      )}
      {accountOpen && (
        <AccountDialog
          connection={connection}
          onConnection={(next) =>
            setConnection((previous) => refreshConnection(previous, next))
          }
          onClose={() => setAccountOpen(false)}
        />
      )}
      {modal === "replace" && (
        <Dialog title="切换书籍" onClose={() => setModal(null)}>
          {dialogError}
          <div className="dialog-body">
            <p>
              当前自动草稿将被新书替换。保存项目后，可以随时继续制作这本书。
            </p>
          </div>
          <footer className="dialog-actions">
            <button
              className="quiet-button"
              disabled={!!busy}
              onClick={() => {
                const action = pendingSwitch.current;
                setModal(null);
                action?.();
              }}
            >
              继续打开
            </button>
            <button
              className="primary-button"
              disabled={!!busy}
              onClick={() => {
                void saveProject().then((saved) => {
                  if (saved) {
                    const action = pendingSwitch.current;
                    setModal(null);
                    action?.();
                  }
                });
              }}
            >
              <Save size={15} />
              保存后打开
            </button>
          </footer>
        </Dialog>
      )}
      {modal === "split" && project && chapter && (
        <Dialog title="从此分章" onClose={() => setModal(null)}>
          {dialogError}
          <form
            onSubmit={(event) => {
              event.preventDefault();
              try {
                const next = splitChapter(
                  workspaceRef.current!.project,
                  chapter.id,
                  splitBlockId,
                  splitTitle,
                );
                applyProject(() => next);
                setChapterId(
                  next.chapters[
                    next.chapters.findIndex((item) => item.id === chapter.id) +
                      1
                  ].id,
                );
                setModal(null);
              } catch (error) {
                notify((error as Error).message, true);
              }
            }}
          >
            <div className="dialog-body">
              <label className="field-label">
                新章节标题
                <input
                  value={splitTitle}
                  onChange={(event) => setSplitTitle(event.target.value)}
                  autoFocus
                  maxLength={500}
                  required
                />
              </label>
              <p className="muted">选中的段落及其后正文将移动到新章节。</p>
            </div>
            <footer className="dialog-actions">
              <button
                type="button"
                className="quiet-button"
                onClick={() => setModal(null)}
              >
                取消
              </button>
              <button className="primary-button" type="submit">
                拆分章节
              </button>
            </footer>
          </form>
        </Dialog>
      )}
      {modal === "structure" && project && (
        <StructureDialog
          project={project}
          connected={connection?.accountType === "chatgpt"}
          running={structureRunning}
          message={structureMessage}
          onCheck={() => void checkStructure()}
          onCancel={() => void cancelAnalysis()}
          onRetry={() =>
            applyProject((p) => ({
              ...p,
              creation: {
                records: p.creation.records.map((r) =>
                  r.role === "structure" && r.status === "unknown"
                    ? {
                        ...r,
                        status: "cancelled",
                        message: "已核对，允许重新请求。",
                      }
                    : r,
                ),
              },
            }))
          }
          onConnect={() => setAccountOpen(true)}
          onApply={(decisions) => {
            applyProject((current) =>
              applyStructureChanges(current, decisions),
            );
            const next = workspaceRef.current!.project;
            if (!next.chapters.some((item) => item.id === chapterId))
              setChapterId(next.chapters[0].id);
            setModal(null);
            notify("章节结构已调整，可撤销");
          }}
          onClose={() => setModal(null)}
        />
      )}
      {modal === "clean" && project && (
        <Dialog title="清理空格" wide onClose={() => setModal(null)}>
          {dialogError}
          <div className="dialog-body clean-dialog-body">
            <p>
              {changes.length
                ? `共 ${changes.length} 段有首尾空格或重复空格，确认后统一清理。`
                : "没有需要清理的空格。"}
            </p>
            {changes.slice(0, 60).map((change) => (
              <div className="clean-change" key={change.blockId}>
                <small>{change.chapterTitle}</small>
                <del>
                  {change.before.replace(/ /g, "·").replace(/　/g, "□")}
                </del>
                <ins>{change.after}</ins>
              </div>
            ))}
            {changes.length > 60 && (
              <p className="muted">
                另有 {changes.length - 60} 段采用相同规则清理。
              </p>
            )}
          </div>
          <footer className="dialog-actions">
            <button className="quiet-button" onClick={() => setModal(null)}>
              取消
            </button>
            <button
              className="primary-button"
              disabled={!changes.length || !!busy}
              onClick={() => {
                applyProject(applyCleaning);
                setModal(null);
                notify("空格已清理，可撤销或在原文对照中恢复");
              }}
            >
              确认清理 {changes.length} 段
            </button>
          </footer>
        </Dialog>
      )}
      {modal === "export" && project && (
        <Dialog
          title="导出 EPUB"
          onClose={() => {
            if (!busy) setModal(null);
          }}
        >
          {dialogError}
          <div className="dialog-body">
            <div className="export-book">
              <BookOpen size={25} strokeWidth={1.4} />
              <div>
                <strong>{project.title || "未命名书籍"}</strong>
                <span>
                  {project.stylePack?.name ||
                    templateFor(project.templateId).name}{" "}
                  · EPUB 3
                </span>
              </div>
            </div>
            <fieldset disabled={!!busy}>
              <legend>导出范围</legend>
              <label className="radio-label">
                <input
                  type="radio"
                  name="scope"
                  checked={exportRange === "all"}
                  onChange={() => {
                    setExportRange("all");
                    setWarningsAccepted(false);
                  }}
                />
                全书<span>{project.chapters.length} 章</span>
              </label>
              <label className="radio-label">
                <input
                  type="radio"
                  name="scope"
                  checked={exportRange === "range"}
                  onChange={() => {
                    setExportRange("range");
                    setWarningsAccepted(false);
                  }}
                />
                指定章节
              </label>
              {exportRange === "range" && (
                <div className="export-range">
                  <select
                    aria-label="起始章节"
                    value={rangeStart}
                    onChange={(event) => {
                      const start = Number(event.target.value);
                      setRangeStart(start);
                      if (rangeEnd < start) setRangeEnd(start);
                      setWarningsAccepted(false);
                    }}
                  >
                    {project.chapters.map((item, index) => (
                      <option key={item.id} value={index}>
                        {item.title}
                      </option>
                    ))}
                  </select>
                  <span>至</span>
                  <select
                    aria-label="结束章节"
                    value={rangeEnd}
                    onChange={(event) => {
                      setRangeEnd(Number(event.target.value));
                      setWarningsAccepted(false);
                    }}
                  >
                    {project.chapters.map(
                      (item, index) =>
                        index >= rangeStart && (
                          <option key={item.id} value={index}>
                            {item.title}
                          </option>
                        ),
                    )}
                  </select>
                </div>
              )}
            </fieldset>
            <div className="export-checks">
              <h3>导出检查</h3>
              {!errors.length && (
                <p className="check-ok">
                  <Check size={15} />
                  正文与章节结构可导出
                </p>
              )}
              {errors.map((issue, index) => (
                <p className="check-error" key={index}>
                  {issue.message}
                </p>
              ))}
              {warnings.map((issue, index) => (
                <p className="check-warning" key={index}>
                  {issue.message}
                </p>
              ))}
              {warnings.length > 0 && (
                <label className="checkbox-label accept-warnings">
                  <input
                    type="checkbox"
                    checked={warningsAccepted}
                    onChange={(event) =>
                      setWarningsAccepted(event.target.checked)
                    }
                  />
                  已检查以上提示，继续导出
                </label>
              )}
              <p className="muted export-validation-note">
                生成后检查目录、章节与资源。兼容性仍需在目标阅读器中确认。
              </p>
            </div>
          </div>
          <footer className="dialog-actions">
            <button
              className="quiet-button"
              disabled={!!busy}
              onClick={() => setModal(null)}
            >
              取消
            </button>
            <button
              className="primary-button"
              disabled={
                !!busy ||
                !!errors.length ||
                (!!warnings.length && !warningsAccepted)
              }
              onClick={() => {
                void exportBook();
              }}
            >
              {busy ? (
                <LoaderCircle size={16} className="spinner" />
              ) : (
                <Download size={16} />
              )}
              {busy ? "正在导出…" : "导出 EPUB"}
            </button>
          </footer>
        </Dialog>
      )}
      {sourceUpdate && (
        <SourceUpdateDialog
          initial={sourceUpdate}
          connection={connection}
          onClose={() => setSourceUpdate(undefined)}
          onApply={applySourceUpdate}
        />
      )}
    </div>
  );
}
