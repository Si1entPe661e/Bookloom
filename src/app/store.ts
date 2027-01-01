import { useSyncExternalStore } from "react";

// A value outside React. Parts of the page read just what they show, so one
// change does not draw the whole window again.
export interface Store<T> {
  get(): T;
  set(change: Partial<T> | ((state: T) => Partial<T>)): void;
  subscribe(listener: () => void): () => void;
}
export function createStore<T extends object>(initial: T): Store<T> {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set(change) {
      const next = typeof change === "function" ? change(state) : change;
      if (
        (Object.keys(next) as (keyof T)[]).every(
          (key) => next[key] === state[key],
        )
      )
        return;
      state = { ...state, ...next };
      listeners.forEach((listener) => listener());
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
// The selected value has to be stable between changes: pick a field, or
// something remembered per field, never a new object.
export const useStore = <T extends object, V>(
  store: Store<T>,
  select: (state: T) => V,
): V => useSyncExternalStore(store.subscribe, () => select(store.get()));
