import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";

const jar = process.argv[2] || process.env.EPUBCHECK_JAR;
if (!jar) {
  console.error("Usage: npm run validate:epub -- /path/to/epubcheck.jar");
  process.exit(1);
}
const directory = process.argv[3] || "output/epub-check";
const files = readdirSync(directory).filter((file) => file.endsWith(".epub"));
if (!files.length) {
  console.error("Run npm run fixtures first.");
  process.exit(1);
}
let failed = false;
for (const file of files) {
  const result = spawnSync(
    "java",
    ["-jar", jar, join(directory, file), "--failonwarnings"],
    { stdio: "inherit" },
  );
  if (result.status !== 0) failed = true;
}
process.exit(failed ? 1 : 0);
