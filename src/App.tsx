import { useEffect, useRef, useState } from "react";
import { FileUp, LoaderCircle, X } from "lucide-react";
import AboutDialog from "./app/AboutDialog";
import {
  CleanDialog,
  ExportDialog,
  HistoryDialog,
  SplitDialog,
} from "./app/dialogs";
import { useAppearance } from "./app/appearance";
import { useApp } from "./app/useApp";
import { useUpdate } from "./app/useUpdate";
import BookWindow from "./book/BookWindow";
import AccountDialog from "./components/AccountDialog";
import SourceUpdateDialog from "./components/SourceUpdateDialog";
import StructureDialog from "./components/StructureDialog";
import { applyStructureChanges } from "./core/structure-review";
import { onMenu, trackWindowButtons } from "./platform/window";
import Shelf from "./shelf/Shelf";
import HeaderBar from "./ui/HeaderBar";
import { IconButton } from "./ui/controls";

// Dialogs that report a failed action themselves.
const showsErrors = ["clean", "export", "split"];

export default function App() {
  const app = useApp();
  const look = useAppearance();
  const update = useUpdate(app.saveNow, app.showError);
  const [dragging, setDragging] = useState(false);
  const [about, setAbout] = useState(false);
  const { workspace, modal, setModal, feedback, busy } = app;
  const project = workspace?.project;
  useEffect(trackWindowButtons, []);
  const check = useRef(update.check);
  check.current = update.check;
  useEffect(
    () =>
      onMenu((id) => {
        if (document.querySelector("dialog[open]")) return;
        setAbout(true);
        if (id === "check-update") void check.current();
      }),
    [],
  );
  const inBook = app.surface === "book";
  return (
    <div
      className="app"
      onDragOver={(event) => {
        event.preventDefault();
        if (!busy && event.dataTransfer.types.includes("Files"))
          setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null))
          setDragging(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        const file = event.dataTransfer.files[0];
        if (file && !busy) app.readDropped(file);
      }}
    >
      {inBook && workspace ? (
        <BookWindow
          key={workspace.project.id}
          app={app}
          workspace={workspace}
          darkApp={look.dark}
        />
      ) : inBook && !app.loaded ? (
        // The book that was open last time is on its way.
        <div className="window">
          <div className="pane content">
            <HeaderBar />
          </div>
        </div>
      ) : (
        <Shelf
          app={app}
          update={update}
          look={look}
          onAbout={() => setAbout(true)}
        />
      )}
      <input
        ref={app.importInput}
        className="file-input"
        type="file"
        accept=".txt,.epub"
        aria-label="选择小说文件"
        onChange={(event) => app.readInput(event.target, app.acceptFile)}
      />
      <input
        ref={app.projectInput}
        className="file-input"
        type="file"
        accept=".bookloom"
        aria-label="选择项目文件"
        onChange={(event) => app.readInput(event.target, app.acceptFile)}
      />
      <input
        ref={app.sourceInput}
        className="file-input"
        type="file"
        accept=".txt,.epub"
        aria-label="选择新版小说"
        onChange={(event) =>
          app.readInput(event.target, app.prepareSourceUpdate)
        }
      />
      {project && modal === "export" && (
        <ExportDialog app={app} project={project} />
      )}
      {project && modal === "split" && (
        <SplitDialog app={app} project={project} />
      )}
      {project && modal === "clean" && (
        <CleanDialog app={app} project={project} />
      )}
      {project && modal === "history" && (
        <HistoryDialog app={app} project={project} />
      )}
      {project && modal === "structure" && (
        <StructureDialog
          project={project}
          connected={app.connection?.accountType === "chatgpt"}
          running={app.structureRunning}
          message={app.structureMessage}
          onCheck={() => void app.checkStructure()}
          onCancel={() => void app.cancelAnalysis()}
          onRetry={() => app.allowRetry("structure")}
          onConnect={() => setModal("account")}
          onApply={(decisions) => {
            app.applyProject((p) => applyStructureChanges(p, decisions));
            const next = app.workspaceRef.current!.project;
            if (!next.chapters.some((c) => c.id === app.chapterId))
              app.setChapterId(next.chapters[0].id);
            setModal(null);
            app.notify("章节结构已调整，可以撤销");
          }}
          onClose={() => setModal(null)}
        />
      )}
      {app.sourceUpdate && (
        <SourceUpdateDialog
          initial={app.sourceUpdate}
          connection={app.connection}
          onClose={() => app.setSourceUpdate(undefined)}
          onApply={app.applySourceUpdate}
        />
      )}
      {modal === "account" && (
        <AccountDialog
          connection={app.connection}
          onConnection={app.setConnection}
          onClose={() => setModal(null)}
        />
      )}
      {about && <AboutDialog update={update} onClose={() => setAbout(false)} />}
      <div className="toasts">
        {busy && (
          <div className="toast" role="status">
            <LoaderCircle size={16} className="spinner" />
            {busy}
          </div>
        )}
        {feedback && !(feedback.error && showsErrors.includes(modal || "")) && (
          <div
            className={`toast ${feedback.error ? "error" : ""}`}
            role={feedback.error ? "alert" : "status"}
          >
            {feedback.message}
            <IconButton
              label="关闭消息"
              onClick={() => app.setFeedback(undefined)}
            >
              <X size={15} />
            </IconButton>
          </div>
        )}
      </div>
      {dragging && (
        <div className="drop-overlay">
          <FileUp size={36} strokeWidth={1.5} />
          <span>松开即可打开小说或项目</span>
        </div>
      )}
    </div>
  );
}
