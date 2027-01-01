import { createStore } from "./store";

// Which layers of the window are open.
export type Dialog = "settings" | "info" | "update" | null;
export type LeftTab = "contents" | "notes" | "search";
interface Ui {
  left: LeftTab | null;
  // Pictures beside the page being read.
  draw: boolean;
  dialog: Dialog;
  viewer: string | null;
  // Which part of the studio's side panel shows.
  studio: "design" | "pictures";
}
export const ui = createStore<Ui>({
  left: null,
  draw: false,
  dialog: null,
  viewer: null,
  studio: "design",
});
export const closeLayers = () =>
  ui.set({ left: null, draw: false, viewer: null });
