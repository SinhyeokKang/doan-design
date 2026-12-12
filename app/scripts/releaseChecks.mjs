// Pure checks behind checkReleaseVersion.mjs and verifySignedPackage.mjs. They take command
// output as text so CI, /release and /tester-build share one reading of it.

// Only x.y.z and x.y.z-rc.N exist; any other prerelease tag would sort unpredictably against rcs.
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-rc\.(0|[1-9]\d*))?$/;

function parseVersion(text) {
  const match = VERSION.exec(text);
  if (!match) return null;
  return { base: match.slice(1, 4).map(Number), rc: match[4] === undefined ? null : Number(match[4]) };
}

function compareBase(a, b) {
  for (let i = 0; i < 3; i += 1) {
    if (a.base[i] !== b.base[i]) return a.base[i] - b.base[i];
  }
  return 0;
}

function compareVersions(a, b) {
  const base = compareBase(a, b);
  if (base !== 0) return base;
  if (a.rc === b.rc) return 0;
  // A stable version sorts above every rc of its base.
  if (a.rc === null) return 1;
  if (b.rc === null) return -1;
  return a.rc - b.rc;
}

function fail(code, message) {
  return { ok: false, code, message };
}

export function checkReleaseVersion({ version, packageVersion, tags = [], releases = [] }) {
  const parsed = parseVersion(version);
  if (!parsed) return fail("bad_semver", `${version} is not x.y.z or x.y.z-rc.N`);
  if (packageVersion !== undefined && packageVersion !== version) {
    return fail("tag_mismatch", `tag v${version} does not match app/package.json version ${packageVersion}`);
  }

  const tag = `v${version}`;
  const same = releases.filter((release) => release.tagName === tag);
  if (same.some((release) => !release.isDraft)) return fail("published_exists", `${tag} is already published`);
  if (same.some((release) => release.isDraft)) return fail("draft_exists", `a draft release for ${tag} exists`);

  const stable = releases
    .filter((release) => !release.isDraft && !release.isPrerelease)
    .map((release) => parseVersion(release.tagName.replace(/^v/, "")))
    .filter(Boolean);
  const latest = stable.reduce((max, next) => (max && compareVersions(max, next) >= 0 ? max : next), null);
  if (latest && compareVersions(parsed, latest) <= 0) {
    return fail("not_newer", `${version} is not newer than the latest published release v${latest.base.join(".")}`);
  }

  // Other tags of the same base: a rerun of this version's own tag is fine, an earlier rc is not.
  const sameBase = [...tags, ...releases.map((release) => release.tagName)]
    .filter((name) => name !== tag)
    .map((name) => parseVersion(name.replace(/^v/, "")))
    .filter((other) => other && compareBase(other, parsed) === 0);
  const higher = sameBase.find((other) => compareVersions(other, parsed) >= 0);
  if (higher) {
    const name = `v${higher.base.join(".")}${higher.rc === null ? "" : `-rc.${higher.rc}`}`;
    return fail("not_newer", `${version} is not newer than the existing tag ${name}`);
  }
  return { ok: true };
}

// Reads `codesign -dv --verbose=4` output.
export function parseCodesignDetails(text) {
  const authorities = [...text.matchAll(/^Authority=(.+)$/gm)].map((match) => match[1]);
  const flags = /^CodeDirectory .*flags=0x[0-9a-f]+\(([^)]*)\)/m.exec(text);
  const team = /^TeamIdentifier=(.+)$/m.exec(text);
  return {
    authorities,
    runtime: flags ? flags[1].split(",").includes("runtime") : false,
    // `Signed Time=` is the signer's clock, not a secure timestamp; notarization needs the latter.
    timestamp: /^Timestamp=/m.test(text),
    teamId: team && team[1] !== "not set" ? team[1] : null,
  };
}

function plistKeys(xml) {
  return [...xml.matchAll(/<key>([^<]+)<\/key>/g)].map((match) => match[1]);
}

// Keys signed into a binary that the committed plist does not grant.
export function compareEntitlements(committedPlist, signedXml) {
  const allowed = new Set(plistKeys(committedPlist));
  return [...new Set(plistKeys(signedXml))].filter((key) => !allowed.has(key));
}

// `signed` is `codesign -d --entitlements - --xml`'s result, or null when the path does not exist. Output without XML
// means no entitlements only after codesign succeeded.
export function checkSignedEntitlements(committedPlist, signed) {
  if (signed === null) return ["not found"];
  if (signed.status !== 0) return [`codesign exited ${signed.status}: ${signed.output.trim()}`];
  const xml = signed.output.indexOf("<?xml");
  return xml === -1 ? [] : compareEntitlements(committedPlist, signed.output.slice(xml));
}

// The binaries beside the app and its CLI that carry entitlements. The verifier fails an empty group, which would
// otherwise print no entitlement line at all.
export function entitledHelpers(frameworkNames, binaries) {
  return [
    { name: "Helper apps", paths: frameworkNames.filter((name) => name.includes("Helper") && name.endsWith(".app")) },
    { name: "spawn-helper", paths: binaries.filter((path) => path.endsWith("/spawn-helper")) },
  ];
}

// electron-builder's `electronFuses` keys in fuse wire order (@electron/fuses FuseV1Options).
const FUSES = [
  "runAsNode",
  "enableCookieEncryption",
  "enableNodeOptionsEnvironmentVariable",
  "enableNodeCliInspectArguments",
  "enableEmbeddedAsarIntegrityValidation",
  "onlyLoadAppFromAsar",
  "loadBrowserProcessSpecificV8Snapshot",
  "grantFileProtocolExtraPrivileges",
];
// A signing option electron-builder takes in the same object; it is not a fuse.
const NOT_FUSES = new Set(["resetAdHocDarwinSignature"]);
const FUSE_SENTINEL = "dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX";
const FUSE_STATES = { 48: "disabled", 49: "enabled", 114: "removed" };

// Compares the committed `electronFuses` with the fuse wire in the bytes of Electron Framework.
// A removed fuse is reported, not taken as disabled: the protection it named no longer exists.
export function compareFuses(config, framework) {
  const at = framework.indexOf(FUSE_SENTINEL);
  if (at === -1) return ["no fuse wire found"];
  const version = framework[at + FUSE_SENTINEL.length];
  if (version !== 1) return [`fuse wire version ${version}, expected 1`];
  const length = framework[at + FUSE_SENTINEL.length + 1];
  const problems = [];
  for (const [name, wanted] of Object.entries(config)) {
    if (NOT_FUSES.has(name)) continue;
    const index = FUSES.indexOf(name);
    const expected = wanted ? "enabled" : "disabled";
    if (index === -1) {
      problems.push(`unknown fuse ${name}`);
      continue;
    }
    if (index >= length) {
      problems.push(`${name} is missing from the wire, expected ${expected}`);
      continue;
    }
    const state = FUSE_STATES[framework[at + FUSE_SENTINEL.length + 2 + index]] ?? "unreadable";
    if (state !== expected) problems.push(`${name} is ${state}, expected ${expected}`);
  }
  return problems;
}

// Reads `spctl -a -vv` output.
export function parseSpctl(text) {
  return {
    accepted: /: accepted$/m.test(text),
    notarizedDeveloperId: /^source=Notarized Developer ID$/m.test(text),
  };
}

function unquote(value) {
  return value.trim().replace(/^(['"])(.*)\1$/, "$2");
}

function readFeed(ymlText) {
  const version = /^version:\s*(.+)$/m.exec(ymlText);
  const path = /^path:\s*(.+)$/m.exec(ymlText);
  const sha512 = /^sha512:\s*(.+)$/m.exec(ymlText);
  const entries = [];
  for (const line of ymlText.split("\n")) {
    const url = /^\s*-\s*url:\s*(.+)$/.exec(line);
    if (url) {
      entries.push({ url: unquote(url[1]), sha512: null });
      continue;
    }
    if (!/^\s/.test(line)) {
      entries.push(null);
      continue;
    }
    const sha = /^\s+sha512:\s*(.+)$/.exec(line);
    const current = entries.at(-1);
    if (sha && current) current.sha512 = unquote(sha[1]);
  }
  return {
    version: version ? unquote(version[1]) : null,
    path: path ? unquote(path[1]) : null,
    sha512: sha512 ? unquote(sha512[1]) : null,
    files: entries.filter(Boolean),
  };
}

// Checks electron-builder's latest-mac.yml against the zip it describes. The dmg entry is ignored:
// its hash is taken before the dmg is stapled, and the macOS updater downloads only the zip.
export function checkLatestMacYml(ymlText, { version, zipName, zipSha512 }) {
  const feed = readFeed(ymlText);
  if (feed.version !== version) return fail("yml_version_mismatch", `latest-mac.yml version is not ${version}`);
  const entry = feed.files.find((candidate) => candidate.url === zipName);
  if (!entry) return fail("yml_missing_zip", `latest-mac.yml has no entry for ${zipName}`);
  if (entry.sha512 !== zipSha512) return fail("yml_sha512_mismatch", `latest-mac.yml sha512 for ${zipName} does not match the zip`);
  return { ok: true };
}

// The Windows release assets. The installer name carries no version, so releases/latest/download/<installer> is one
// link across releases; the updater downloads the file latest.yml names.
export const WINDOWS_ASSETS = {
  installer: "Doan-windows-x64-setup.exe",
  blockmap: "Doan-windows-x64-setup.exe.blockmap",
  feed: "latest.yml",
};

// Checks electron-builder's latest.yml against the NSIS installer: the one file, by its fixed name, and its sha512,
// which is all NsisUpdater verifies in an unsigned build.
export function checkLatestYml(ymlText, { version, installerSha512 }) {
  const { installer, feed: name } = WINDOWS_ASSETS;
  const feed = readFeed(ymlText);
  if (feed.version !== version) return fail("yml_version_mismatch", `${name} version is not ${version}`);
  const entry = feed.files.find((candidate) => candidate.url === installer);
  if (!entry) return fail("yml_missing_installer", `${name} has no entry for ${installer}`);
  if (feed.files.length !== 1) return fail("yml_extra_file", `${name} lists files other than ${installer}`);
  if (feed.path !== installer) return fail("yml_path_mismatch", `${name} path is not ${installer}`);
  if (entry.sha512 !== installerSha512 || feed.sha512 !== installerSha512) {
    return fail("yml_sha512_mismatch", `${name} sha512 does not match ${installer}`);
  }
  return { ok: true };
}

// The package roots under node_modules among an asar's file paths, nested ones included.
export function asarPackageRoots(paths) {
  const roots = new Set();
  for (const path of paths) {
    const parts = path.replace(/\\/g, "/").replace(/^\//, "").split("/");
    for (let i = 0; i < parts.length - 1; i += 1) {
      if (parts[i] !== "node_modules") continue;
      const end = parts[i + 1].startsWith("@") ? i + 3 : i + 2;
      if (end < parts.length) roots.add(parts.slice(0, end).join("/"));
    }
  }
  return [...roots].sort();
}

// app.asar's node_modules holds production packages only: main and the document page bundle the rest
// (electron.vite.config.ts), and elkjs (EPL-2.0 or GPL-3.0) never ships. electron-builder re-hoists the production
// tree, so a shipped package is matched to the lock by name and version, not by path.
export function asarModuleProblems(shipped, lockPackages) {
  const production = new Set();
  for (const [key, entry] of Object.entries(lockPackages)) {
    if (key === "" || entry.dev) continue;
    production.add(`${entry.name ?? key.slice(key.lastIndexOf("node_modules/") + 13)}@${entry.version}`);
  }
  const problems = [];
  for (const { root, name, version } of shipped) {
    if (name === "elkjs") problems.push(`${root} (elkjs) ships`);
    else if (!production.has(`${name}@${version}`)) problems.push(`${root} is ${name}@${version}, not a production package in package-lock.json`);
  }
  return problems;
}
