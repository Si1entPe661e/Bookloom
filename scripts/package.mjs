// Builds Bookloom.app and puts it in release/Bookloom-<version>.dmg, the file
// people install from and the app updates itself with.
//
//   npm run package -- [--config <JSON merged into tauri.conf.json>] [--out <folder>]
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

if (process.platform !== "darwin") {
  console.error("The disk image can only be made on a Mac.");
  process.exit(1);
}
const { values } = parseArgs({
  options: {
    config: { type: "string" },
    out: { type: "string", default: "release" },
  },
});
const root = fileURLToPath(new URL("..", import.meta.url));
// Rust writes source paths into the app; the builder's home folder, which
// carries their name, is left out of them.
const env = {
  ...process.env,
  CARGO_ENCODED_RUSTFLAGS: `--remap-path-prefix=${homedir()}=~`,
};
const run = (command, ...args) =>
  execFileSync(command, args, { cwd: root, env, stdio: "inherit" });

const tauri = join(root, "node_modules/.bin/tauri");
run(
  tauri,
  "build",
  "--bundles",
  "app",
  ...(values.config ? ["--config", values.config] : []),
);

const stage = mkdtempSync(join(tmpdir(), "bookloom-package-"));
try {
  const volume = join(stage, "volume");
  const app = join(volume, "Bookloom.app");
  mkdirSync(volume);
  run(
    "ditto",
    "--noextattr",
    "--norsrc",
    join(root, "src-tauri/target/release/bundle/macos/Bookloom.app"),
    app,
  );
  run("codesign", "--force", "--deep", "--sign", "-", app);
  run("codesign", "--verify", "--deep", "--strict", app);
  symlinkSync("/Applications", join(volume, "Applications"));

  if (readFileSync(join(app, "Contents/MacOS/bookloom")).includes(homedir()))
    throw new Error("The app still contains the path of your home folder.");

  const version = execFileSync("plutil", [
    "-extract",
    "CFBundleShortVersionString",
    "raw",
    join(app, "Contents/Info.plist"),
  ])
    .toString()
    .trim();
  const expected = JSON.parse(
    readFileSync(join(root, "package.json"), "utf8"),
  ).version;
  if (!values.config && version !== expected)
    throw new Error(`The app says ${version}, package.json ${expected}.`);

  const image = join(stage, "image.dmg");
  run(
    "hdiutil",
    "create",
    "-quiet",
    "-volname",
    "Bookloom",
    "-srcfolder",
    volume,
    "-format",
    "ULFO",
    image,
  );
  const out = resolve(root, values.out);
  mkdirSync(out, { recursive: true });
  const target = join(out, `Bookloom-${version}.dmg`);
  copyFileSync(image, target);
  console.log(target);
} finally {
  rmSync(stage, { recursive: true, force: true });
}
