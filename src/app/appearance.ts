import { useEffect, useLayoutEffect, useState } from "react";
import { readPreference, writePreference } from "./preferences";

export const appearances = [
  { value: "auto", label: "跟随系统" },
  { value: "light", label: "浅色" },
  { value: "dark", label: "深色" },
] as const;
export type Appearance = (typeof appearances)[number]["value"];

const system = () =>
  window.matchMedia?.("(prefers-color-scheme: dark)") as
    MediaQueryList | undefined;

export function useAppearance() {
  const [appearance, setAppearance] = useState<Appearance>(
    () =>
      appearances.find(
        ({ value }) => value === readPreference("bookloom-appearance"),
      )?.value || "auto",
  );
  const [systemDark, setSystemDark] = useState(() => !!system()?.matches);
  useEffect(() => {
    const query = system();
    const update = () => setSystemDark(!!query?.matches);
    query?.addEventListener("change", update);
    return () => query?.removeEventListener("change", update);
  }, []);
  const dark = appearance === "auto" ? systemDark : appearance === "dark";
  useLayoutEffect(() => {
    document.documentElement.dataset.scheme = dark ? "dark" : "light";
  }, [dark]);
  return {
    dark,
    appearance,
    setAppearance: (next: Appearance) => {
      setAppearance(next);
      writePreference("bookloom-appearance", next);
    },
  };
}
