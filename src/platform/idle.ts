// Lets the page draw and answer input in the middle of long work.
const next = () =>
  new Promise<void>((resolve) => {
    const scheduler = (
      globalThis as { scheduler?: { yield?: () => Promise<void> } }
    ).scheduler;
    if (scheduler?.yield) void scheduler.yield().then(resolve);
    else setTimeout(resolve, 0);
  });

// Calls work for each item in turns of a few milliseconds.
export async function inTurns<T>(
  items: readonly T[],
  work: (item: T, index: number) => void,
  { signal, turn = 8 }: { signal?: AbortSignal; turn?: number } = {},
) {
  let start = performance.now();
  for (let i = 0; i < items.length; i++) {
    work(items[i], i);
    if (performance.now() - start > turn) {
      await next();
      signal?.throwIfAborted();
      start = performance.now();
    }
  }
}
