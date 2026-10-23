import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { Book, Rendition } from "epubjs";

export default function EpubPreview({
  bytes,
  start,
  onError,
}: {
  bytes: Uint8Array;
  // A page to open first; the reader can still page back to earlier ones.
  start?: string;
  onError: (message: string) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const renditionRef = useRef<Rendition | null>(null);
  const [location, setLocation] = useState("正在打开样章…");
  const [ready, setReady] = useState(false);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  useEffect(() => {
    let disposed = false;
    let book: Book | undefined;
    let observer: ResizeObserver | undefined;
    setReady(false);
    async function render() {
      const { default: ePub } = await import("epubjs");
      if (disposed) return;
      book = ePub({ replacements: "blobUrl" });
      book.opened.catch(() => {});
      book.ready.catch(() => {});
      await book.open(new Uint8Array(bytes).buffer, "binary");
      if (disposed || !container.current) return;
      const element = container.current;
      const rendition = book.renderTo(element, {
        width: element.clientWidth,
        height: element.clientHeight,
        spread: "none",
        allowScriptedContent: false,
      });
      renditionRef.current = rendition;
      rendition.on(
        "relocated",
        (current: {
          start: { displayed: { page: number; total: number } };
        }) => {
          setLocation(
            `第 ${current.start.displayed.page} / ${current.start.displayed.total} 页`,
          );
        },
      );
      let firstContent: string | undefined;
      book.spine.each((section: ReturnType<Book["section"]>) => {
        if (
          !firstContent &&
          section.linear &&
          !section.properties.includes("nav")
        )
          firstContent = section.href;
      });
      await rendition.display(start || firstContent);
      if (disposed) return;
      setReady(true);
      observer = new ResizeObserver(() => {
        if (!disposed)
          rendition.resize(element.clientWidth, element.clientHeight);
      });
      observer.observe(element);
    }
    const rendering = render().catch((error) => {
      if (!disposed)
        onErrorRef.current(
          error instanceof Error ? error.message : "样章预览无法打开。",
        );
    });
    return () => {
      disposed = true;
      observer?.disconnect();
      renditionRef.current = null;
      // epub.js fails when a book is destroyed while it is still opening or
      // rendering, so a quickly replaced preview is torn down once it settles.
      void rendering.finally(() => {
        try {
          book?.destroy();
        } catch {
          /* A partly opened book has nothing left to release. */
        }
      });
    };
  }, [bytes, start]);
  async function page(direction: "prev" | "next") {
    try {
      await renditionRef.current?.[direction]();
    } catch {
      onErrorRef.current("无法翻页，请重新制作样章。");
    }
  }
  return (
    <div className="epub-preview">
      <div
        className="epub-viewer"
        ref={container}
        aria-label="EPUB 样章阅读器"
      />
      <footer className="epub-controls">
        <button
          className="quiet-button"
          onClick={() => page("prev")}
          disabled={!ready}
        >
          <ChevronLeft size={16} />
          上一页
        </button>
        <span aria-live="polite">{location}</span>
        <button
          className="quiet-button"
          onClick={() => page("next")}
          disabled={!ready}
        >
          下一页
          <ChevronRight size={16} />
        </button>
      </footer>
    </div>
  );
}
