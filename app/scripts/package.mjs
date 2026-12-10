import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const appDir = fileURLToPath(new URL("../", import.meta.url));
const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
// --win: the unsigned Windows x64 NSIS installer, cross-built here. node-gyp cannot build for win32, so node-pty ships
// its npm win32-x64 prebuild as is (npmRebuild=false); the macOS build keeps rebuilding it.
// --release (release.yml only) keeps the update feed; without it publish is null, so no app-update.yml or latest.yml.
const windows = process.argv.includes("--win");
const release = process.argv.includes("--release");
const cliPath = fileURLToPath(new URL(windows ? "../build/bin/doan.exe" : "../build/bin/doan", import.meta.url));

function run(command, args, cwd, env = process.env) {
  const result = spawnSync(command, args, { cwd, env, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

mkdirSync(new URL("../build/bin/", import.meta.url), { recursive: true });
run("go", ["build", "-ldflags", `-X github.com/SinhyeokKang/doan-design/cli/internal/cli.Version=${version}`, "-o", cliPath, "./cli/cmd/doan"], repoRoot, { ...process.env, ...(windows ? { GOOS: "windows", GOARCH: "amd64" } : { GOOS: "darwin", GOARCH: "arm64" }) });
run("electron-vite", ["build"], appDir);
if (windows) {
  // -c.publish=null arrives as the string "null", so the feedless build reads a copy of `build` (ARCHITECTURE §9).
  const dir = release ? null : mkdtempSync(join(tmpdir(), "doan-win-"));
  const config = [];
  if (dir) {
    const file = join(dir, "builder.json");
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(join(appDir, "package.json"), "utf8")).build, publish: null }));
    config.push("--config", file);
    // run() exits on failure, so the exit handler removes the copy either way.
    process.on("exit", () => { rmSync(dir, { recursive: true, force: true }); });
  }
  run("electron-builder", ["--win", "nsis", "--x64", "--publish", "never", "-c.npmRebuild=false", ...config], appDir);
} else run("electron-builder", ["--mac", "dir", "--arm64"], appDir, { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: "false" });
