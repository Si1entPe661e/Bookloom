import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { Menu as BaseMenu } from "@base-ui/react/menu";
import { Popover as BasePopover } from "@base-ui/react/popover";
import { X } from "lucide-react";
import {
  useRef,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from "react";
import { dismiss, notices } from "../app/notify";
import { useStore } from "../app/store";
import { Button, IconButton } from "./controls";

type Side = "top" | "bottom" | "left" | "right";
type Align = "start" | "center" | "end";

export function Popover({
  trigger,
  title,
  side = "bottom",
  align = "center",
  className = "",
  children,
}: {
  trigger: ReactElement;
  title: string;
  side?: Side;
  align?: Align;
  className?: string;
  children: ReactNode;
}) {
  const popup = useRef<HTMLDivElement>(null);
  return (
    <BasePopover.Root>
      <BasePopover.Trigger render={trigger} />
      <BasePopover.Portal>
        <BasePopover.Positioner
          side={side}
          align={align}
          sideOffset={8}
          collisionPadding={10}
          style={{ zIndex: 50 }}
        >
          <BasePopover.Popup
            ref={popup}
            initialFocus={popup}
            className={`popover scroll ${className}`}
            aria-label={title}
          >
            {children}
          </BasePopover.Popup>
        </BasePopover.Positioner>
      </BasePopover.Portal>
    </BasePopover.Root>
  );
}

export function Menu({
  trigger,
  side = "bottom",
  align = "end",
  children,
}: {
  trigger: ReactElement;
  side?: Side;
  align?: Align;
  children: ReactNode;
}) {
  return (
    <BaseMenu.Root modal={false}>
      <BaseMenu.Trigger render={trigger} />
      <BaseMenu.Portal>
        <BaseMenu.Positioner
          side={side}
          align={align}
          sideOffset={6}
          collisionPadding={10}
          style={{ zIndex: 50 }}
        >
          <BaseMenu.Popup className="menu">{children}</BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  );
}
export function MenuItem({
  icon,
  shortcut,
  danger,
  disabled,
  onSelect,
  children,
}: {
  icon?: ReactNode;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  onSelect: () => void;
  children: ReactNode;
}) {
  return (
    <BaseMenu.Item
      className={`menu-item ${danger ? "danger" : ""}`}
      disabled={disabled}
      onClick={onSelect}
    >
      {icon}
      {children}
      {shortcut && <kbd>{shortcut}</kbd>}
    </BaseMenu.Item>
  );
}
export const MenuLine = () => <BaseMenu.Separator className="menu-line" />;

export function Dialog({
  open,
  title,
  width,
  onClose,
  actions,
  children,
}: {
  open: boolean;
  title: string;
  width?: number;
  onClose: () => void;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <BaseDialog.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className="dialog-shade" />
        <BaseDialog.Popup
          className="dialog"
          style={
            width
              ? ({ "--dialog-width": `${width}px` } as CSSProperties)
              : undefined
          }
        >
          <header className="dialog-head">
            <BaseDialog.Title>{title}</BaseDialog.Title>
            <BaseDialog.Close
              render={
                <IconButton label="关闭" small>
                  <X size={16} />
                </IconButton>
              }
            />
          </header>
          <div className="dialog-body scroll">{children}</div>
          {actions && <footer className="dialog-actions">{actions}</footer>}
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}

// A question before something that cannot be taken back.
export function Confirm({
  open,
  title,
  children,
  action,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  children: ReactNode;
  action: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={open}
      title={title}
      width={380}
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose}>取消</Button>
          <Button
            tone="danger"
            onClick={() => {
              onConfirm();
              onClose();
            }}
          >
            {action}
          </Button>
        </>
      }
    >
      {children}
    </Dialog>
  );
}

export function Notices() {
  const list = useStore(notices, (state) => state.list);
  return (
    <div className="notices" role="status" aria-live="polite">
      {list.map((notice) => (
        <div key={notice.id} className={`notice ${notice.tone}`}>
          <span>{notice.text}</span>
          {notice.action && (
            <button
              type="button"
              onClick={() => {
                notice.action!.run();
                dismiss(notice.id);
              }}
            >
              {notice.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
