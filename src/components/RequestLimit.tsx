import { useState } from "react";
import type { App } from "../app/useApp";
import {
  DEFAULT_REQUEST_LIMIT,
  remainingRequests,
  requestCount,
  reservedRequests,
} from "../core/budget";
import type { Project } from "../core/model";
import type { CreationOptions } from "../platform/creation";

// Shown once a book has used all its requests, with a way to allow more.
export default function RequestLimit({
  app,
  project,
  stoppedRun,
}: {
  app: Pick<App, "running" | "applyProject" | "createIllustrations">;
  project: Project;
  // The run the limit stopped, continued after raising it.
  stoppedRun?: CreationOptions;
}) {
  const [raised, setRaised] = useState<number>();
  const limit = project.production.requestLimit,
    used = requestCount(project),
    reserved = reservedRequests(project);
  if (remainingRequests(project) > 0 || app.running) return null;
  const next =
    raised ??
    Math.min(10000, Math.max(limit, used + reserved) + DEFAULT_REQUEST_LIMIT);
  return (
    <div className="request-limit">
      <p>
        本书已用 {used} 次请求
        {reserved ? `，${reserved} 次留给计划` : ""}，达到上限 {limit} 次。
      </p>
      <label className="row">
        <span>新的上限</span>
        <input
          type="number"
          aria-label="新的上限"
          min="1"
          max="10000"
          value={next}
          onChange={(e) => setRaised(Number(e.target.value))}
        />
      </label>
      <button
        type="button"
        className="secondary-button"
        disabled={
          !Number.isInteger(next) || next <= used + reserved || next > 10000
        }
        onClick={() => {
          app.applyProject((p) => ({
            ...p,
            production: { ...p.production, requestLimit: next },
          }));
          setRaised(undefined);
          if (stoppedRun) void app.createIllustrations(stoppedRun);
        }}
      >
        {stoppedRun ? "提高上限并继续" : "提高上限"}
      </button>
    </div>
  );
}
