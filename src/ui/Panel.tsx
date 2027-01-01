import type { ReactNode } from "react";

// A floating side panel. It is always there and slides over the page, so the
// page under it never has to be laid out again.
export default function Panel({
  open,
  side,
  label,
  children,
}: {
  open: boolean;
  side: "left" | "right";
  label: string;
  children: ReactNode;
}) {
  return (
    <aside
      className={`panel ${side}`}
      data-open={open || undefined}
      aria-label={label}
      inert={!open}
    >
      {children}
    </aside>
  );
}
