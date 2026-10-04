import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

const result = spawnSync(
  process.execPath,
  ["node_modules/vitest/vitest.mjs", "run", "tests/real-books.test.ts"],
  {
    stdio: "inherit",
    env: {
      ...process.env,
      BOOKLOOM_TEST_BOOKS: resolve(process.argv[2] || "test_books"),
      BOOKLOOM_REAL_BOOK_OUTPUT: resolve("output/real-books"),
    },
  },
);
process.exit(result.status ?? 1);
