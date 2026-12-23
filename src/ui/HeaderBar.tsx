import type { ReactNode } from "react";
import { dragWindow, zoomWindow } from "../platform/window";

const controls =
  "button, input, select, textarea, a, label, [role=menu], [role=dialog]";

// The top row of a pane. Its free space moves the window, as in a title bar.
export default function HeaderBar({
  start,
  title,
  end,
  className = "",
  label,
}: {
  start?: ReactNode;
  title?: ReactNode;
  end?: ReactNode;
  className?: string;
  label?: string;
}) {
  return (
    <header
      className={`header-bar ${className}`}
      aria-label={label}
      onMouseDown={(event) => {
        if (event.button || (event.target as Element).closest(controls)) return;
        event.preventDefault();
        (document.activeElement as HTMLElement | null)?.blur();
        if (event.detail === 2) zoomWindow();
        else dragWindow();
      }}
    >
      <div className="header-start">{start}</div>
      <div className="header-title">{title}</div>
      <div className="header-end">{end}</div>
    </header>
  );
}
