import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { BUDDY_IDS, type BuddyId } from "../renderer/buddies";
import { createDockIcon, dockIconDir } from "./dockIcon";
import { parsePreferences, windowBuddy } from "./preferences";

const APP = join(__dirname, "../..");
const DIR = "/icons";

// set(null) restores the bundle's own icon, which is Doany.
function dock(readable: (path: string) => boolean = () => true) {
  const calls: (string | null)[] = [];
  const apply = createDockIcon<string>(DIR, { load: path => (readable(path) ? path : null), set: image => { calls.push(image); } });
  return { calls, apply };
}

test("a buddy other than Doany sets its own picture", () => {
  const { calls, apply } = dock();
  apply("dori");
  expect(calls).toEqual([join(DIR, "dori.png")]);
});

test("Doany at launch leaves the bundle icon alone", () => {
  const { calls, apply } = dock();
  apply("doany");
  expect(calls).toEqual([]);
});

test("switching back to Doany restores the bundle icon", () => {
  const { calls, apply } = dock();
  apply("popo");
  apply("doany");
  expect(calls).toEqual([join(DIR, "popo.png"), null]);
});

test("each switch applies at once, and the same buddy again does nothing", () => {
  const { calls, apply } = dock();
  apply("puri");
  apply("puri");
  apply("dungdung");
  expect(calls).toEqual([join(DIR, "puri.png"), join(DIR, "dungdung.png")]);
});

test("an unreadable picture falls back to the bundle's Doany", () => {
  const { calls, apply } = dock(path => !path.endsWith("popo.png"));
  apply("dori");
  apply("popo");
  expect(calls).toEqual([join(DIR, "dori.png"), null]);
});

test("an unreadable picture at launch keeps the bundle's Doany", () => {
  const { calls, apply } = dock(() => false);
  apply("popo");
  expect(calls).toEqual([]);
});

test("absent, unreadable, newer or unknown-buddy preferences show Doany", () => {
  for (const text of [null, "{", JSON.stringify({ v: 2, buddy: "dori" }), JSON.stringify({ v: 1, buddy: "zork" })]) {
    const { calls, apply } = dock();
    apply(windowBuddy(parsePreferences(text)));
    expect(calls).toEqual([]);
  }
});

test("the packaged app reads the pictures where the package puts them, the dev app from resources", () => {
  const manifest = JSON.parse(readFileSync(join(APP, "package.json"), "utf8")) as { build: { extraResources: { from: string; to: string }[] } };
  const entry = manifest.build.extraResources.find(resource => resource.from === "resources/buddy-icons");
  expect(entry).toBeDefined();
  expect(dockIconDir(true, "/Applications/Doan.app/Contents/Resources", APP)).toBe(join("/Applications/Doan.app/Contents/Resources", entry!.to));
  expect(dockIconDir(false, "/ignored", APP)).toBe(join(APP, "resources/buddy-icons"));
});

test("every buddy but Doany has a 1024 px picture", () => {
  const others = BUDDY_IDS.filter((id): id is Exclude<BuddyId, "doany"> => id !== "doany");
  for (const id of others) {
    const bytes = readFileSync(join(APP, "resources/buddy-icons", `${id}.png`));
    expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([1024, 1024]);
  }
  // Doany is the bundle's own icon, never a second copy.
  expect(existsSync(join(APP, "resources/buddy-icons/doany.png"))).toBe(false);
});
