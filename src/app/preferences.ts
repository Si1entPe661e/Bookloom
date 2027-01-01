import { createStore } from "./store";

// Choices about the app itself, kept on this computer.
export type Appearance = "system" | "light" | "dark";
interface Preferences {
  appearance: Appearance;
  // Empty: the model Codex uses by default.
  model: string;
  effort: string;
  codexPath: string;
}
const KEY = "bookloom-preferences";
const initial: Preferences = {
  appearance: "system",
  model: "",
  effort: "medium",
  codexPath: "",
};
function read(): Preferences {
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) || "{}") as Record<
      string,
      unknown
    >;
    return Object.fromEntries(
      Object.entries(initial).map(([key, value]) => [
        key,
        typeof stored[key] === "string" ? stored[key] : value,
      ]),
    ) as unknown as Preferences;
  } catch {
    return initial;
  }
}
export const preferences = createStore<Preferences>(read());
preferences.subscribe(() => {
  try {
    localStorage.setItem(KEY, JSON.stringify(preferences.get()));
  } catch {
    /* The choice still holds until the app closes. */
  }
});

const system = matchMedia("(prefers-color-scheme: dark)");
export const theme = createStore<{ dark: boolean }>({ dark: false });
const update = () => {
  const { appearance } = preferences.get();
  const dark = appearance === "system" ? system.matches : appearance === "dark";
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  theme.set({ dark });
};
system.addEventListener("change", update);
preferences.subscribe(update);
update();
