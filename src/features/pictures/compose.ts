import { createStore } from "../../app/store";

// What is being written in the picture panel, kept while it is closed.
export const composing = createStore<{ text: string; from: string | null }>({
  text: "",
  from: null,
});
