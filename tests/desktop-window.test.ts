import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

interface WindowConfig {
  backgroundThrottling?: string;
}
const windows = (file: string): WindowConfig[] =>
  JSON.parse(readFileSync(`src-tauri/${file}`, "utf8")).app.windows;

// macOS stops the page of a window that is out of sight, such as behind a
// full-screen app, and a layout or picture task running in it stops as well.
it("keeps tasks running while the window is out of sight", () => {
  const mac = windows("tauri.macos.conf.json");
  expect(mac.length).toBeGreaterThan(0);
  for (const window of mac)
    expect(window.backgroundThrottling).toBe("disabled");
});
