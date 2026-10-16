import type { HighlightRange, ReadingLocation } from "../../core/reader";

export const PAGE_GAP = 64;
export function pageMetrics(
  width: number,
  scrollWidth: number,
  scrollLeft: number,
) {
  const stride = Math.max(1, width) + PAGE_GAP;
  const total = Math.max(1, Math.ceil((scrollWidth + PAGE_GAP - 2) / stride));
  return {
    total,
    page: Math.min(total - 1, Math.max(0, Math.round(scrollLeft / stride))),
    stride,
  };
}
// Columns are laid out at the viewport's subpixel width; an integer clientWidth
// drifts by up to a pixel per page and clips text after many pages.
export function viewportMetrics(viewport: HTMLElement) {
  const document = viewport.querySelector<HTMLElement>(".reader-document");
  return pageMetrics(
    viewport.getBoundingClientRect().width,
    document?.scrollWidth ?? viewport.scrollWidth,
    viewport.scrollLeft,
  );
}
// A chapter that ends on the left column of a spread leaves the scroll range
// half a spread short, so the last page could not be reached. The spacer makes
// every page a whole spread.
export function alignSpreads(viewport: HTMLElement) {
  const spacer = viewport.querySelector<HTMLElement>(".reader-spread-end");
  if (!spacer) return;
  const { total, stride } = viewportMetrics(viewport);
  spacer.style.left = `${Math.max(0, total * stride - PAGE_GAP - 1)}px`;
}
function characterOffset(block: Element, node: Node, offset: number) {
  const prefix = document.createRange();
  prefix.selectNodeContents(block);
  prefix.setEnd(node, offset);
  return prefix.toString().length;
}
export function selectionRanges(
  root: HTMLElement,
  range: Range,
): HighlightRange[] {
  const ranges: HighlightRange[] = [];
  for (const block of root.querySelectorAll<HTMLElement>(
    "[data-reader-block]",
  )) {
    if (!range.intersectsNode(block)) continue;
    const text = block.textContent || "";
    const start = block.contains(range.startContainer)
      ? characterOffset(block, range.startContainer, range.startOffset)
      : 0;
    const end = block.contains(range.endContainer)
      ? characterOffset(block, range.endContainer, range.endOffset)
      : text.length;
    if (end > start)
      ranges.push({
        blockId: block.dataset.readerBlock!,
        start,
        end,
        quote: text.slice(start, end),
      });
  }
  return ranges;
}
export function textRange(element: Element, offset: number): Range | undefined {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  let node: Node | null,
    remaining = offset;
  while ((node = walker.nextNode())) {
    const length = node.textContent?.length || 0;
    if (remaining <= length) {
      const range = document.createRange();
      range.setStart(node, remaining);
      range.setEnd(node, Math.min(length, remaining + 1));
      return range;
    }
    remaining -= length;
  }
}
export function captureLocation(
  viewport: HTMLElement,
  chapterId: string,
  paged: boolean,
): ReadingLocation {
  const box = viewport.getBoundingClientRect();
  const metrics = viewportMetrics(viewport);
  const fraction = paged
    ? metrics.page / Math.max(1, metrics.total - 1)
    : viewport.scrollTop /
      Math.max(1, viewport.scrollHeight - viewport.clientHeight);
  const blocks = viewport.querySelectorAll<HTMLElement>("[data-reader-block]");
  let blockId = "",
    offset = 0;
  for (const block of blocks) {
    const rects = Array.from(block.getClientRects());
    const rect = rects.find(
      (r) =>
        r.right > box.left + 1 &&
        r.left < box.right - 1 &&
        r.bottom > box.top + 1 &&
        r.top < box.bottom - 1,
    );
    if (!rect) continue;
    blockId = block.dataset.readerBlock!;
    const doc = document as Document & {
      caretRangeFromPoint?: (x: number, y: number) => Range | null;
      caretPositionFromPoint?: (
        x: number,
        y: number,
      ) => { offsetNode: Node; offset: number } | null;
    };
    const x = Math.max(box.left + 6, rect.left + 6),
      y = Math.max(box.top + 10, rect.top + 10);
    const caret = doc.caretRangeFromPoint?.(x, y);
    const position = !caret ? doc.caretPositionFromPoint?.(x, y) : undefined;
    const node = caret?.startContainer || position?.offsetNode;
    if (node && block.contains(node))
      offset = characterOffset(
        block,
        node,
        caret?.startOffset ?? position?.offset ?? 0,
      );
    break;
  }
  return {
    chapterId,
    blockId,
    offset,
    fraction: Math.max(0, Math.min(1, fraction)),
  };
}
export function jumpToLocation(
  viewport: HTMLElement,
  location: ReadingLocation,
  paged: boolean,
) {
  // Find by data value without interpolating imported content into a CSS selector.
  const block = Array.from(
    viewport.querySelectorAll<HTMLElement>("[data-reader-block]"),
  ).find((e) => e.dataset.readerBlock === location.blockId);
  if (paged) alignSpreads(viewport);
  const metrics = viewportMetrics(viewport);
  if (block) {
    const rect =
      textRange(block, location.offset)?.getBoundingClientRect() ||
      block.getBoundingClientRect();
    const box = viewport.getBoundingClientRect();
    if (paged)
      viewport.scrollLeft =
        Math.floor(
          (rect.left - box.left + viewport.scrollLeft + 2) / metrics.stride,
        ) * metrics.stride;
    else
      viewport.scrollTop = Math.max(
        0,
        rect.top - box.top + viewport.scrollTop - 2,
      );
  } else if (paged)
    viewport.scrollLeft =
      Math.round(location.fraction * (metrics.total - 1)) * metrics.stride;
  else
    viewport.scrollTop =
      location.fraction * (viewport.scrollHeight - viewport.clientHeight);
}
