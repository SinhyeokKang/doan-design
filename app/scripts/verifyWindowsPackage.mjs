// Checks a Windows release build before upload: the three assets, latest.yml against the installer, and in the
// unpacked app only doan.exe in resources/bin plus the license files. Without win-unpacked/ (downloaded release
// assets) it checks the assets and latest.yml only. Usage: node app/scripts/verifyWindowsPackage.mjs <folder>
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { WINDOWS_ASSETS, checkLatestYml } from "./releaseChecks.mjs";

const dir = process.argv[2];
if (!dir) {
  console.error("usage: verifyWindowsPackage.mjs <folder>");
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
const resources = join(dir, "win-unpacked", "resources");
const unpacked = existsSync(join(dir, "win-unpacked"));
if (unpacked) {
  const bin = join(resources, "bin");
  const cli = existsSync(bin) ? readdirSync(bin) : [];
  if (cli.length !== 1 || cli[0] !== "doan.exe") problems.push(`resources/bin holds ${JSON.stringify(cli)}, expected only doan.exe`);
  // NOTICE only once the repository has one, so this passes before it lands.
  const licenses = ["LICENSE", "notices", ...(existsSync(new URL("../../NOTICE", import.meta.url)) ? ["NOTICE"] : [])];
  for (const name of licenses) if (!existsSync(join(resources, name))) problems.push(`resources/${name} is missing`);
}
for (const problem of problems) console.error(`::error::${problem}`);
if (problems.length > 0) process.exit(1);
console.log(`Windows ${version}: ${Object.values(WINDOWS_ASSETS).join(", ")}${unpacked ? " and the unpacked app" : ""} verified`);
