// Checks a Windows build's output folder before its assets are uploaded: the three assets exist, latest.yml
// describes the installer, and the unpacked app carries only the Windows CLI.
// Usage: node app/scripts/verifyWindowsPackage.mjs <electron-builder output folder>
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { WINDOWS_ASSETS, checkLatestYml } from "./releaseChecks.mjs";

const dir = process.argv[2];
if (!dir) {
  console.error("usage: verifyWindowsPackage.mjs <output folder>");
  process.exit(2);
}
const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const problems = [];
for (const name of Object.values(WINDOWS_ASSETS)) if (!existsSync(join(dir, name))) problems.push(`${name} is missing`);
if (problems.length === 0) {
  const installerSha512 = createHash("sha512").update(readFileSync(join(dir, WINDOWS_ASSETS.installer))).digest("base64");
  const feed = checkLatestYml(readFileSync(join(dir, WINDOWS_ASSETS.feed), "utf8"), { version, installerSha512 });
  if (!feed.ok) problems.push(feed.message);
}
const bin = join(dir, "win-unpacked", "resources", "bin");
const cli = existsSync(bin) ? readdirSync(bin) : [];
if (cli.length !== 1 || cli[0] !== "doan.exe") problems.push(`resources/bin holds ${JSON.stringify(cli)}, expected only doan.exe`);
for (const problem of problems) console.error(`::error::${problem}`);
if (problems.length > 0) process.exit(1);
console.log(`Windows ${version}: ${Object.values(WINDOWS_ASSETS).join(", ")} verified`);
