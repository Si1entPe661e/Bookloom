import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Check } from "lucide-react";

export function Menu({
  label,
  icon,
  className = "reader-icon",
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
  const root = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setOpen(false);
      root.current?.querySelector<HTMLElement>("button")?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", key, true);
    };
  }, [open]);
  useEffect(() => {
    if (open)
      root.current
        ?.querySelector<HTMLElement>('[role="menu"] button:not(:disabled)')
        ?.focus();
  }, [open]);
  return (
    <div className="menu" ref={root}>
      <button
        className={`${className} ${open ? "selected" : ""}`}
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
          className="menu-popover"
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
  onSelect,
  children,
}: {
  checked?: boolean;
  disabled?: boolean;
  onSelect: () => void;
  children: ReactNode;
}) {
  return (
    <button
      role={checked === undefined ? "menuitem" : "menuitemradio"}
      aria-checked={checked}
      disabled={disabled}
      className="menu-item"
      onClick={onSelect}
    >
      <span className="menu-check">{checked && <Check size={15} />}</span>
      <span className="menu-label">{children}</span>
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
