import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";

// The fake shell's PATH: a folder of links to exactly the provider binaries `which` resolved, ahead of the system
// folders. Listing the providers' own folders instead lets one folder's older copy of another provider win.
export function providerPath(build: string, resolved: Partial<Record<"claude" | "codex", string>>): string {
  const bin = join(build, "bin");
  mkdirSync(bin, { recursive: true });
  for (const [name, target] of Object.entries(resolved)) if (target) symlinkSync(target, join(bin, name));
  return [bin, "/opt/homebrew/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(":");
}
