import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Check } from "lucide-react";

// Closes on a click elsewhere, on Escape, and when focus moves to a book page,
// which is a document of its own.
function useDismiss(open: boolean, close: (refocus: boolean) => void) {
  const root = useRef<HTMLDivElement>(null);
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node))
        closeRef.current(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      closeRef.current(true);
    };
    const away = () => {
      if (document.activeElement?.tagName !== "BODY") closeRef.current(false);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", key, true);
    window.addEventListener("blur", away);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", key, true);
      window.removeEventListener("blur", away);
    };
  }, [open]);
  return root;
}

export function Menu({
  label,
  icon,
  className = "icon-button",
  align = "end",
  disabled = false,
  children,
}: {
  label: string;
  icon: ReactNode;
  className?: string;
  align?: "start" | "end";
  disabled?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const root = useDismiss(open, (refocus) => {
    setOpen(false);
    if (refocus) root.current?.querySelector<HTMLElement>("button")?.focus();
  });
  useEffect(() => {
    if (open)
      root.current
        ?.querySelector<HTMLElement>('[role="menu"] button:not(:disabled)')
        ?.focus();
  }, [open, root]);
  return (
    <div className="menu" ref={root}>
      <button
        type="button"
        className={`${className} ${open ? "checked" : ""}`}
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        disabled={disabled}
        onClick={() => setOpen(!open)}
      >
        {icon}
      </button>
      {open && (
        <div
          id={id}
          role="menu"
          aria-label={label}
          className={`popover menu-popover popover-${align}`}
          onClick={(event) => {
            if ((event.target as Element).closest('[role^="menuitem"]'))
              setOpen(false);
          }}
          onKeyDown={(event) => {
            if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
            event.preventDefault();
            const items = Array.from(
              event.currentTarget.querySelectorAll<HTMLElement>(
                "button:not(:disabled)",
              ),
            );
            const index = items.indexOf(document.activeElement as HTMLElement);
            const step = event.key === "ArrowDown" ? 1 : -1;
            items[(index + step + items.length) % items.length]?.focus();
          }}
        >
          {children}
        </div>
      )}
    </div>
  );
}

export function MenuItem({
  checked,
  disabled,
  shortcut,
  onSelect,
  children,
}: {
  checked?: boolean;
  disabled?: boolean;
  shortcut?: string;
  onSelect: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role={checked === undefined ? "menuitem" : "menuitemradio"}
      aria-checked={checked}
      disabled={disabled}
      className="menu-item"
      onClick={onSelect}
    >
      <span className="menu-label">{children}</span>
      {shortcut && <kbd aria-hidden="true">{shortcut}</kbd>}
      {checked && <Check size={15} />}
    </button>
  );
}

export function MenuSection({ children }: { children: ReactNode }) {
  return (
    <div className="menu-section" role="presentation">
      {children}
    </div>
  );
}

export function MenuDivider() {
  return <hr className="menu-divider" />;
}

// A panel of controls opened from a header button; it stays open while they
// are used.
export function Popover({
  label,
  icon,
  className = "",
  disabled = false,
  children,
}: {
  label: string;
  icon: ReactNode;
  className?: string;
  disabled?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const root = useDismiss(open, (refocus) => {
    setOpen(false);
    if (refocus) root.current?.querySelector<HTMLElement>("button")?.focus();
  });
  return (
    <div className="menu" ref={root}>
      <button
        type="button"
        className={`icon-button ${open ? "checked" : ""}`}
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        disabled={disabled}
        onClick={() => setOpen(!open)}
      >
        {icon}
      </button>
      {open && (
        <div
          id={id}
          role="dialog"
          aria-label={label}
          className={`popover popover-end ${className}`}
        >
          {children}
        </div>
      )}
    </div>
  );
}
