import { X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { IconButton } from "../../ui/controls";

// A picture on its own: wheel or pinch to come closer, drag to move, double
// click to change between the whole and the detail.
export default function Zoom({
  src,
  alt = "",
  children,
  onClose,
}: {
  src: string;
  alt?: string;
  children?: ReactNode;
  onClose: () => void;
}) {
  const image = useRef<HTMLImageElement>(null);
  const view = useRef({ scale: 1, x: 0, y: 0 });
  const stage = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  const apply = (smooth = false) => {
    const { scale, x, y } = view.current;
    const { style } = image.current!;
    style.transition = smooth ? "transform var(--calm) var(--ease)" : "none";
    style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
  };
  const zoom = (factor: number, cx: number, cy: number, smooth = false) => {
    const box = stage.current!.getBoundingClientRect();
    const now = view.current;
    const scale = Math.min(8, Math.max(1, now.scale * factor));
    const px = cx - box.left - box.width / 2;
    const py = cy - box.top - box.height / 2;
    const ratio = scale / now.scale;
    view.current =
      scale === 1
        ? { scale, x: 0, y: 0 }
        : { scale, x: px - (px - now.x) * ratio, y: py - (py - now.y) * ratio };
    apply(smooth);
  };
  useEffect(() => {
    const element = stage.current!;
    // React listens passively, and the page must not scroll or zoom itself.
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      if (event.ctrlKey || Math.abs(event.deltaY) > Math.abs(event.deltaX))
        zoom(
          Math.exp(-event.deltaY * (event.ctrlKey ? 0.012 : 0.0025)),
          event.clientX,
          event.clientY,
        );
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, []);
  useEffect(() => {
    view.current = { scale: 1, x: 0, y: 0 };
    apply();
  }, [src]);
  return (
    <div className="zoom" role="dialog" aria-label={alt || "图片"}>
      <div
        ref={stage}
        className="zoom-stage"
        onPointerDown={(event) => {
          moved.current = false;
          if (view.current.scale > 1)
            event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          if (!event.buttons || view.current.scale === 1) return;
          moved.current = true;
          view.current.x += event.movementX;
          view.current.y += event.movementY;
          apply();
        }}
        onDoubleClick={(event) =>
          zoom(
            view.current.scale > 1 ? 0 : 2.5,
            event.clientX,
            event.clientY,
            true,
          )
        }
        onClick={(event) => {
          if (event.target === event.currentTarget && !moved.current) onClose();
        }}
      >
        <img ref={image} src={src} alt={alt} draggable={false} />
      </div>
      <IconButton className="zoom-close" label="关闭" onClick={onClose}>
        <X size={19} />
      </IconButton>
      {children}
    </div>
  );
}
