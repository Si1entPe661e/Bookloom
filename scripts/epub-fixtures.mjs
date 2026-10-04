import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

const result = spawnSync(
  process.execPath,
  ["node_modules/vitest/vitest.mjs", "run", "tests/epub-fixtures.test.ts"],
  {
    stdio: "inherit",
    env: { ...process.env, BOOKLOOM_EPUB_OUTPUT: resolve("output/epub-check") },
  },
);
process.exit(result.status ?? 1);
