export interface ExportOptions {
  onProgress?(done: number, total: number): void;
  signal?: AbortSignal;
}

function nextTurn() {
  const scheduler = (globalThis as { scheduler?: { yield?(): Promise<void> } })
    .scheduler;
  if (scheduler?.yield) return scheduler.yield();
  return new Promise<void>((resolve) => {
    if (typeof MessageChannel === "undefined") {
      setTimeout(resolve, 0);
      return;
    }
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      port2.close();
      resolve();
    };
    port2.postMessage(null);
  });
}

// Chapter lengths vary by orders of magnitude. Bound time as well as count.
export function batches(signal?: AbortSignal) {
  let since = performance.now();
  let count = 0;
  return async (force = false) => {
    signal?.throwIfAborted();
    if (!force && ++count < 32 && performance.now() - since < 8) return;
    await nextTurn();
    signal?.throwIfAborted();
    count = 0;
    since = performance.now();
  };
}

export type Checkpoint = ReturnType<typeof batches>;
