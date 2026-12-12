import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  WINDOWS_ASSETS,
  asarModuleProblems,
  asarPackageRoots,
  checkLatestMacYml,
  checkLatestYml,
  checkReleaseVersion,
  checkSignedEntitlements,
  entitledHelpers,
  compareEntitlements,
  compareFuses,
  parseCodesignDetails,
  parseSpctl,
} from "./releaseChecks.mjs";

// Real `codesign -dv --verbose=4` output of a notarized tester build.
const signedApp = `Executable=/Applications/Doan.app/Contents/MacOS/Doan
Identifier=design.doan.app
Format=app bundle with Mach-O thin (arm64)
CodeDirectory v=20500 size=443 flags=0x10000(runtime) hashes=3+7 location=embedded
VersionPlatform=1
Hash type=sha256 size=32
CDHash=74241c3a6f0440a7476a6bce4db3a6542676bc33
Signature size=9047
Authority=Developer ID Application: Sinhyeok Kang (7H4HNHTB45)
Authority=Developer ID Certification Authority
Authority=Apple Root CA
Timestamp=Nov 6, 2026 at 16:03:47
Notarization Ticket=stapled
Info.plist entries=33
TeamIdentifier=7H4HNHTB45
Runtime Version=26.5.0
Sealed Resources version=2 rules=13 files=183
Internal requirements count=1 size=176
`;

// Real output for a linker-signed (ad-hoc) binary, what an unsigned local package carries.
const adhocBinary = `Executable=/tmp/adhoc
Identifier=adhoc
Format=Mach-O thin (arm64)
CodeDirectory v=20400 size=254 flags=0x20002(adhoc,linker-signed) hashes=5+0 location=embedded
Hash type=sha256 size=32
CDHash=2b54b0bcd475e39a6a9e9ec0c0e93a8418623c77
Signature=adhoc
Info.plist=not bound
TeamIdentifier=not set
Sealed Resources=none
Internal requirements=none
`;

const committedEntitlements = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>com.apple.security.cs.allow-jit</key>
  <true/>
  <key>com.apple.security.cs.allow-unsigned-executable-memory</key>
  <true/>
</dict>
</plist>
`;

// Real `codesign -d --entitlements - --xml` output of the tester build's app.
const signedEntitlements =
  '<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "https://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>com.apple.security.cs.allow-jit</key><true/><key>com.apple.security.cs.allow-unsigned-executable-memory</key><true/></dict></plist>';

describe("checkReleaseVersion", () => {
  const published = (tagName, isPrerelease = false) => ({ tagName, isDraft: false, isPrerelease });
  const draft = (tagName, isPrerelease = false) => ({ tagName, isDraft: true, isPrerelease });
  const check = (version, { packageVersion, tags = [], releases = [] } = {}) =>
    checkReleaseVersion({ version, packageVersion, tags, releases });

  it("accepts the first rc with nothing released", () => {
    expect(check("0.1.0-rc.1")).toEqual({ ok: true });
  });

  it.each(["0.1", "v0.1.0", "0.1.0-beta.1", "01.0.0", "0.1.0-rc.01", "0.1.0-rc"])(
    "rejects %s as bad_semver",
    (version) => {
      expect(check(version)).toMatchObject({ ok: false, code: "bad_semver" });
    },
  );

  it("rejects a tag that does not match the packaged version", () => {
    expect(check("0.1.0-rc.1", { packageVersion: "0.1.0" })).toMatchObject({ ok: false, code: "tag_mismatch" });
    expect(check("0.1.0-rc.1", { packageVersion: "0.1.0-rc.1" })).toEqual({ ok: true });
  });

  it("accepts its own tag when no release exists yet, so a rerun after a failed build passes", () => {
    expect(check("0.1.0-rc.1", { tags: ["v0.1.0-rc.1"] })).toEqual({ ok: true });
  });

  it("rejects a draft or a published release of the same version", () => {
    expect(check("0.1.0-rc.2", { tags: ["v0.1.0-rc.1", "v0.1.0-rc.2"], releases: [draft("v0.1.0-rc.2", true)] }))
      .toMatchObject({ ok: false, code: "draft_exists" });
    expect(check("0.1.0", { tags: ["v0.1.0"], releases: [published("v0.1.0")] }))
      .toMatchObject({ ok: false, code: "published_exists" });
  });

  it("orders rcs of the same base numerically", () => {
    const tags = ["v0.1.0-rc.1", "v0.1.0-rc.2", "v0.1.0-rc.9"];
    expect(check("0.1.0-rc.10", { tags })).toEqual({ ok: true });
    expect(check("0.1.0-rc.3", { tags })).toMatchObject({ ok: false, code: "not_newer" });
  });

  it("accepts the stable version after its rcs", () => {
    expect(check("0.1.0", { tags: ["v0.1.0-rc.1", "v0.1.0-rc.2"], releases: [published("v0.1.0-rc.2", true)] }))
      .toEqual({ ok: true });
  });

  it("rejects an rc of a version already published", () => {
    expect(check("0.1.0-rc.3", { tags: ["v0.1.0-rc.2", "v0.1.0"], releases: [published("v0.1.0")] }))
      .toMatchObject({ ok: false, code: "not_newer" });
  });

  it("rejects a version below the latest published stable", () => {
    expect(check("0.1.1", { tags: ["v0.1.2"], releases: [published("v0.1.2")] }))
      .toMatchObject({ ok: false, code: "not_newer" });
  });

  it("accepts a hotfix patch while a higher rc is out", () => {
    const releases = [published("v0.1.0"), published("v0.2.0-rc.1", true)];
    expect(check("0.1.1", { tags: ["v0.1.0", "v0.2.0-rc.1"], releases })).toEqual({ ok: true });
  });

  it("compares rcs only within their base", () => {
    expect(check("0.2.0-rc.1", { tags: ["v0.1.1-rc.5"] })).toEqual({ ok: true });
  });
});

describe("parseCodesignDetails", () => {
  it("reads authorities, the runtime flag, the secure timestamp and the Team ID", () => {
    expect(parseCodesignDetails(signedApp)).toEqual({
      authorities: [
        "Developer ID Application: Sinhyeok Kang (7H4HNHTB45)",
        "Developer ID Certification Authority",
        "Apple Root CA",
      ],
      runtime: true,
      timestamp: true,
      teamId: "7H4HNHTB45",
    });
  });

  it("reports an ad-hoc signature as unsigned by any authority", () => {
    expect(parseCodesignDetails(adhocBinary)).toEqual({
      authorities: [],
      runtime: false,
      timestamp: false,
      teamId: null,
    });
  });

  it("does not take a local signing time for a secure timestamp", () => {
    const local = signedApp.replace("Timestamp=Nov 6, 2026 at 16:03:47", "Signed Time=Nov 6, 2026 at 16:03:47");
    expect(parseCodesignDetails(local).timestamp).toBe(false);
  });
});

describe("compareEntitlements", () => {
  it("finds nothing extra when the signed entitlements match the committed plist", () => {
    expect(compareEntitlements(committedEntitlements, signedEntitlements)).toEqual([]);
  });

  it("finds disable-library-validation from electron-builder's fallback template", () => {
    const fallback = signedEntitlements.replace(
      "</dict>",
      "<key>com.apple.security.cs.disable-library-validation</key><true/></dict>",
    );
    expect(compareEntitlements(committedEntitlements, fallback)).toEqual([
      "com.apple.security.cs.disable-library-validation",
    ]);
  });

  it("treats a binary without entitlements as matching", () => {
    expect(compareEntitlements(committedEntitlements, "")).toEqual([]);
  });
});

describe("checkSignedEntitlements", () => {
  const read = (output, status = 0) => checkSignedEntitlements(committedEntitlements, { status, output });

  it("accepts the committed entitlements after codesign's own lines", () => {
    expect(read(`Executable=/tmp/Doan\n${signedEntitlements}`)).toEqual([]);
  });

  it("accepts a binary codesign read that carries no entitlements", () => {
    expect(read("Executable=/tmp/spawn-helper\n")).toEqual([]);
  });

  it("reports a key the committed plist does not grant", () => {
    const fallback = signedEntitlements.replace("</dict>", "<key>com.apple.security.cs.disable-library-validation</key><true/></dict>");
    expect(read(fallback)).toEqual(["com.apple.security.cs.disable-library-validation"]);
  });

  it("fails when the binary does not exist", () => {
    expect(checkSignedEntitlements(committedEntitlements, null)).toEqual(["not found"]);
  });

  it("fails when codesign cannot read the binary", () => {
    expect(read("/tmp/doan: code object is not signed at all\n", 1)).toEqual([
      "codesign exited 1: /tmp/doan: code object is not signed at all",
    ]);
  });
});

describe("entitledHelpers", () => {
  const spawnHelper = "/D.app/Contents/Resources/app.asar.unpacked/node_modules/node-pty/prebuilds/darwin-arm64/spawn-helper";

  it("picks the Helper apps and every spawn-helper, wherever it sits", () => {
    expect(entitledHelpers(["Doan Helper.app", "Doan Helper (GPU).app", "Electron Framework.framework"], ["/D.app/Contents/MacOS/Doan", spawnHelper])).toEqual([
      { name: "Helper apps", paths: ["Doan Helper.app", "Doan Helper (GPU).app"] },
      { name: "spawn-helper", paths: [spawnHelper] },
    ]);
  });

  it("reports an empty group for a package without them", () => {
    expect(entitledHelpers(["Electron Framework.framework"], ["/D.app/Contents/MacOS/Doan"])).toEqual([
      { name: "Helper apps", paths: [] },
      { name: "spawn-helper", paths: [] },
    ]);
  });
});

describe("parseSpctl", () => {
  it("accepts a notarized Developer ID app", () => {
    const text = `/Applications/Doan.app: accepted
source=Notarized Developer ID
origin=Developer ID Application: Sinhyeok Kang (7H4HNHTB45)
`;
    expect(parseSpctl(text)).toEqual({ accepted: true, notarizedDeveloperId: true });
  });

  it("rejects an ad-hoc binary", () => {
    expect(parseSpctl("adhoc: rejected\n")).toEqual({ accepted: false, notarizedDeveloperId: false });
  });

  it("does not count an unnotarized Developer ID source", () => {
    expect(parseSpctl("Doan.app: rejected\nsource=Unnotarized Developer ID\n")).toEqual({
      accepted: false,
      notarizedDeveloperId: false,
    });
  });
});

describe("checkLatestMacYml", () => {
  // Shape of electron-builder 26's latest-mac.yml; values are made up.
  const yml = `version: 0.1.0-rc.1
files:
  - url: Doan-0.1.0-rc.1-arm64-mac.zip
    sha512: zipHash==
    size: 100
  - url: Doan-macos-arm64.dmg
    sha512: dmgHashBeforeStapling==
    size: 200
path: Doan-0.1.0-rc.1-arm64-mac.zip
sha512: zipHash==
releaseDate: '2026-11-08T00:00:00.000Z'
`;
  const zip = { version: "0.1.0-rc.1", zipName: "Doan-0.1.0-rc.1-arm64-mac.zip", zipSha512: "zipHash==" };

  it("accepts a feed whose zip entry matches, ignoring the dmg entry whose hash predates stapling", () => {
    expect(checkLatestMacYml(yml, zip)).toEqual({ ok: true });
  });

  it("rejects a zip hash mismatch", () => {
    expect(checkLatestMacYml(yml, { ...zip, zipSha512: "other==" })).toMatchObject({
      ok: false,
      code: "yml_sha512_mismatch",
    });
  });

  it("rejects a feed without the zip", () => {
    expect(checkLatestMacYml(yml, { ...zip, zipName: "Doan-0.1.0-arm64-mac.zip" })).toMatchObject({
      ok: false,
      code: "yml_missing_zip",
    });
  });

  it("rejects a feed for another version", () => {
    expect(checkLatestMacYml(yml, { ...zip, version: "0.1.0" })).toMatchObject({
      ok: false,
      code: "yml_version_mismatch",
    });
  });
});

// The fuse wire as Electron embeds it in Electron Framework: a sentinel, the wire version, the
// number of fuses, then one byte per fuse ("0" disabled, "1" enabled, "r" removed).
const SENTINEL = "dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX";
function framework(states) {
  return Buffer.concat([Buffer.from("leading bytes"), Buffer.from(SENTINEL), Buffer.from([1, states.length]), Buffer.from(states), Buffer.from("trailing")]);
}
// Electron 45's defaults: RunAsNode, NodeOptions, NodeCliInspect and GrantFileProtocolExtraPrivileges on.
const DEFAULT_WIRE = "101100011";
const HARDENED_WIRE = "001011011";
const hardened = {
  runAsNode: false,
  enableNodeCliInspectArguments: false,
  enableEmbeddedAsarIntegrityValidation: true,
  onlyLoadAppFromAsar: true,
  resetAdHocDarwinSignature: true,
};

describe("compareFuses", () => {
  it("finds nothing when every configured fuse is in the wire", () => {
    expect(compareFuses(hardened, framework(HARDENED_WIRE))).toEqual([]);
  });

  it("names each fuse an unflipped Electron leaves in its default state", () => {
    expect(compareFuses(hardened, framework(DEFAULT_WIRE))).toEqual([
      "runAsNode is enabled, expected disabled",
      "enableNodeCliInspectArguments is enabled, expected disabled",
      "enableEmbeddedAsarIntegrityValidation is disabled, expected enabled",
      "onlyLoadAppFromAsar is disabled, expected enabled",
    ]);
  });

  it("does not take a removed fuse for a disabled one", () => {
    expect(compareFuses({ runAsNode: false }, framework("r01011011"))).toEqual(["runAsNode is removed, expected disabled"]);
  });

  it("fails a binary without the fuse wire", () => {
    expect(compareFuses(hardened, Buffer.from("no wire here"))).toEqual(["no fuse wire found"]);
  });

  it("fails a fuse the wire is too short to hold", () => {
    expect(compareFuses({ grantFileProtocolExtraPrivileges: false }, framework("0010"))).toEqual([
      "grantFileProtocolExtraPrivileges is missing from the wire, expected disabled",
    ]);
  });

  it("fails a configured key it does not know, so a misspelled fuse cannot pass unchecked", () => {
    expect(compareFuses({ runAsNod: false }, framework(HARDENED_WIRE))).toEqual(["unknown fuse runAsNod"]);
  });

  it("fails an unknown wire version", () => {
    const wire = framework(HARDENED_WIRE);
    wire[wire.indexOf(SENTINEL) + SENTINEL.length] = 2;
    expect(compareFuses(hardened, wire)).toEqual(["fuse wire version 2, expected 1"]);
  });
});

describe("committed electron-builder fuses", () => {
  it("turn off running as Node, NODE_OPTIONS and the inspector, and load only the integrity-checked asar", () => {
    const { build } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    expect(build.electronFuses).toMatchObject({
      runAsNode: false,
      enableNodeOptionsEnvironmentVariable: false,
      enableNodeCliInspectArguments: false,
      enableEmbeddedAsarIntegrityValidation: true,
      onlyLoadAppFromAsar: true,
    });
  });
});

describe("WINDOWS_ASSETS", () => {
  // releases/latest/download/<installer> must stay one link across versions, so no name carries the version.
  it("names the installer, its blockmap and the feed without a version", () => {
    expect(WINDOWS_ASSETS).toEqual({ installer: "Doan-windows-x64-setup.exe", blockmap: "Doan-windows-x64-setup.exe.blockmap", feed: "latest.yml" });
  });

  it("matches the installer name electron-builder is configured to write", () => {
    const build = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).build;
    expect(build.nsis.artifactName.replace("${ext}", "exe")).toBe(WINDOWS_ASSETS.installer);
  });
});

describe("checkLatestYml", () => {
  // Shape of electron-builder 26's latest.yml for the NSIS target; the hash is made up.
  const yml = `version: 0.1.44
files:
  - url: Doan-windows-x64-setup.exe
    sha512: exeHash==
    size: 168980700
path: Doan-windows-x64-setup.exe
sha512: exeHash==
releaseDate: '2026-12-10T15:46:25.301Z'
`;
  const installer = { version: "0.1.44", installerSha512: "exeHash==" };

  it("accepts a feed whose installer entry and path match the installer", () => {
    expect(checkLatestYml(yml, installer)).toEqual({ ok: true });
  });

  it("rejects another version", () => {
    expect(checkLatestYml(yml, { ...installer, version: "0.1.45" })).toMatchObject({ ok: false, code: "yml_version_mismatch" });
  });

  it("rejects an installer hash mismatch, in the entry or the top-level sha512", () => {
    expect(checkLatestYml(yml, { ...installer, installerSha512: "other==" })).toMatchObject({ ok: false, code: "yml_sha512_mismatch" });
    expect(checkLatestYml(yml.replace("sha512: exeHash==\nreleaseDate", "sha512: other==\nreleaseDate"), installer)).toMatchObject({ ok: false, code: "yml_sha512_mismatch" });
  });

  // A versioned name would break the releases/latest/download link, and the updater would download that name.
  it("rejects a feed whose installer is not exactly Doan-windows-x64-setup.exe", () => {
    const versioned = yml.replaceAll("Doan-windows-x64-setup.exe", "Doan-windows-x64-0.1.44-setup.exe");
    expect(checkLatestYml(versioned, installer)).toMatchObject({ ok: false, code: "yml_missing_installer" });
    expect(checkLatestYml(yml.replace("path: Doan-windows-x64-setup.exe", "path: Doan Setup 0.1.44.exe"), installer)).toMatchObject({ ok: false, code: "yml_path_mismatch" });
  });

  it("rejects a feed that lists another file beside the installer", () => {
    const extra = yml.replace("path:", "  - url: Doan-windows-arm64-setup.exe\n    sha512: exeHash==\n    size: 1\npath:");
    expect(checkLatestYml(extra, installer)).toMatchObject({ ok: false, code: "yml_extra_file" });
  });
});

describe("asar package checks", () => {
  it("finds package roots, scoped and nested", () => {
    expect(asarPackageRoots(["/out/main/index.js", "/node_modules/react/index.js", "/node_modules/@scope/a/node_modules/b/x.js", "/node_modules/react/cjs/r.js"]))
      .toEqual(["node_modules/@scope/a", "node_modules/@scope/a/node_modules/b", "node_modules/react"]);
  });

  const lock = {
    "": { name: "doan-app" },
    "node_modules/react": { version: "19.0.0" },
    "node_modules/electron-updater/node_modules/semver": { version: "7.7.4" },
    "node_modules/semver": { version: "7.8.5", dev: true },
    "node_modules/mermaid": { version: "12.4.1", dev: true },
    "node_modules/elkjs": { version: "0.12.2" },
  };

  it("accepts production packages, also re-hoisted from a nested path", () => {
    expect(asarModuleProblems([{ root: "node_modules/react", name: "react", version: "19.0.0" }, { root: "node_modules/semver", name: "semver", version: "7.7.4" }], lock)).toEqual([]);
  });

  it("rejects elkjs, a devDependency and a version the lock has only as dev", () => {
    expect(asarModuleProblems([
      { root: "node_modules/elkjs", name: "elkjs", version: "0.12.2" },
      { root: "node_modules/mermaid", name: "mermaid", version: "12.4.1" },
      { root: "node_modules/semver", name: "semver", version: "7.8.5" },
    ], lock)).toEqual([
      "node_modules/elkjs (elkjs) ships",
      "node_modules/mermaid is mermaid@12.4.1, not a production package in package-lock.json",
      "node_modules/semver is semver@7.8.5, not a production package in package-lock.json",
    ]);
  });
});
