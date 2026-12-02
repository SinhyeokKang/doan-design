import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, statSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PROMPT_MS, withFifo } from "../fifo.fixture";
import { fakeCipher } from "./fixtures/cipher";
import { AuthStorage, StorageError } from "./storage";

let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), "doan-auth-storage-")); });
afterEach(() => { chmodTree(root); rmSync(root, { recursive: true, force: true }); });
function chmodTree(path: string): void { try { chmodSync(path, 0o700); for (const name of readdirSync(path)) if (statSync(join(path, name)).isDirectory()) chmodTree(join(path, name)); } catch { /* best effort */ } }
const files = ["config/auth.json", "token"];
function plant(storage: AuthStorage, provider: "grok", rel: string, text: string): void {
  const path = join(storage.profileDir(provider), rel); mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text);
}
const vaultBytes = (storage: AuthStorage) => readFileSync(join(storage.root, "vault", "grok.bin")).toString("utf8");

describe("auth metadata file", () => {
  it("reads an absent file as no accounts and round-trips through an owner-only file", async () => {
    const storage = new AuthStorage(root, fakeCipher());
    expect(storage.readMetadata()).toEqual({ v: 1, accounts: [] });
    const metadata = { v: 1 as const, accounts: [{ provider: "claude" as const, connectionId: "c1", profile: "claude", account: { id: "a", workspace: null } }] };
    storage.writeMetadata(metadata);
    expect(storage.readMetadata()).toEqual(metadata);
    expect(statSync(join(root, "metadata.json")).mode & 0o777).toBe(0o600);
    expect(readdirSync(root).filter(name => name.endsWith(".tmp"))).toEqual([]);
  });
  it("refuses an unreadable file instead of reading it as empty", async () => {
    writeFileSync(join(root, "metadata.json"), "{not json");
    expect(() => new AuthStorage(root, fakeCipher()).readMetadata()).toThrow(StorageError);
    writeFileSync(join(root, "metadata.json"), JSON.stringify({ v: 2, accounts: [] }));
    expect(() => new AuthStorage(root, fakeCipher()).readMetadata()).toThrow(StorageError);
  });
});

describe("encrypted vault", () => {
  it("restores and scrubs a token when a populated folder occupies its path under agy state", async () => {
    const storage = new AuthStorage(root, fakeCipher()), provider = "antigravity";
    const rel = ".gemini/antigravity-cli/antigravity-oauth-token", path = join(storage.profileDir(provider), rel);
    const outside = join(root, "other-file");
    writeFileSync(outside, "preserve");
    const plantFolder = () => { mkdirSync(path, { recursive: true }); symlinkSync(outside, join(path, "entry")); };
    await storage.saveVault(provider, { [rel]: Buffer.from("stored") });
    plantFolder();
    await storage.materialize(provider, [rel]);
    expect(readFileSync(path, "utf8")).toBe("stored");
    rmSync(path); plantFolder();
    storage.scrub(provider, [rel]);
    expect(existsSync(path)).toBe(false);
    expect(readFileSync(outside, "utf8")).toBe("preserve");
  });
  it("round-trips provider files without writing them in plaintext", async () => {
    const storage = new AuthStorage(root, fakeCipher());
    await storage.saveVault("grok", { "config/auth.json": Buffer.from('{"token":"secret-1"}') });
    expect(vaultBytes(storage)).not.toContain("secret-1");
    expect(statSync(join(root, "vault", "grok.bin")).mode & 0o777).toBe(0o600);
    expect(await storage.loadVault("grok")).toEqual({ "config/auth.json": Buffer.from('{"token":"secret-1"}') });
    expect(await storage.loadVault("copilot")).toBeNull();
  });
  it("never falls back to plaintext when the OS key is unavailable or encryption fails", async () => {
    for (const cipher of [fakeCipher({ available: async () => false }), fakeCipher({ encrypt: async () => { throw new Error("denied"); } })]) {
      const storage = new AuthStorage(root, cipher);
      await expect(storage.saveVault("grok", { token: Buffer.from("secret-2") })).rejects.toThrow(expect.objectContaining({ code: "key_unavailable" }));
      expect(existsSync(join(root, "vault", "grok.bin"))).toBe(false);
      expect(JSON.stringify(readdirSync(root, { recursive: true }))).not.toContain(".tmp");
    }
  });
  it("reports an undecryptable vault without deleting it", async () => {
    await new AuthStorage(root, fakeCipher()).saveVault("grok", { token: Buffer.from("secret-3") });
    const other = new AuthStorage(root, fakeCipher({ decrypt: async () => { throw new Error("other key"); } }));
    await expect(other.loadVault("grok")).rejects.toThrow(expect.objectContaining({ code: "unreadable" }));
    expect(existsSync(join(root, "vault", "grok.bin"))).toBe(true);
  });
  it("reports a failed delete and keeps the vault", async () => {
    const storage = new AuthStorage(root, fakeCipher());
    await storage.saveVault("grok", { token: Buffer.from("x") });
    chmodSync(join(root, "vault"), 0o500);
    expect(() => storage.removeVault("grok")).toThrow(expect.objectContaining({ code: "delete_failed" }));
    chmodSync(join(root, "vault"), 0o700);
    expect(await storage.loadVault("grok")).not.toBeNull();
    storage.removeVault("grok"); storage.removeVault("grok");
    expect(await storage.loadVault("grok")).toBeNull();
  });
});

describe("provider file bridge", () => {
  it("materializes owner-only working files and absorbs a runtime refresh before scrubbing", async () => {
    const storage = new AuthStorage(root, fakeCipher());
    await storage.saveVault("grok", { "config/auth.json": Buffer.from("v1") });
    await storage.materialize("grok", files);
    const path = join(storage.profileDir("grok"), "config/auth.json");
    expect(readFileSync(path, "utf8")).toBe("v1");
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(existsSync(join(storage.profileDir("grok"), "token"))).toBe(false);
    writeFileSync(path, "v2-refreshed"); plant(storage, "grok", "token", "t2");
    expect(await storage.absorb("grok", files)).toBe(true);
    storage.scrub("grok", files);
    expect(existsSync(path)).toBe(false);
    expect(await storage.loadVault("grok")).toEqual({ "config/auth.json": Buffer.from("v2-refreshed"), token: Buffer.from("t2") });
    expect(vaultBytes(storage)).not.toContain("v2-refreshed");
  });
  it("leaves the vault alone when the working files did not change", async () => {
    const storage = new AuthStorage(root, fakeCipher());
    await storage.saveVault("grok", { token: Buffer.from("same") });
    await storage.materialize("grok", files);
    const before = statSync(join(root, "vault", "grok.bin")).mtimeMs;
    expect(await storage.absorb("grok", files)).toBe(false);
    expect(statSync(join(root, "vault", "grok.bin")).mtimeMs).toBe(before);
  });
  it("keeps the previous vault and the working files when encryption fails during absorb", async () => {
    let fail = false;
    const storage = new AuthStorage(root, fakeCipher({ encrypt: async text => { if (fail) throw new Error("locked"); return fakeCipher().encrypt(text); } }));
    await storage.saveVault("grok", { token: Buffer.from("old") });
    plant(storage, "grok", "token", "new"); fail = true;
    await expect(storage.absorb("grok", files)).rejects.toThrow(expect.objectContaining({ code: "key_unavailable" }));
    fail = false;
    expect(await storage.loadVault("grok")).toEqual({ token: Buffer.from("old") });
  });
  it("keeps decrypted bytes that are not a vault document out of the error", async () => {
    const storage = new AuthStorage(root, fakeCipher({ decrypt: async () => "refresh=rt-secret-1" }));
    await storage.saveVault("grok", { token: Buffer.from("x") });
    const error = await storage.loadVault("grok").catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: "unreadable" });
    expect(String((error as Error).message)).not.toContain("rt-secret");
  });
  it("lists and scrubs plaintext and temporary leftovers, refusing symlinked working paths", async () => {
    const storage = new AuthStorage(root, fakeCipher());
    plant(storage, "grok", "config/auth.json", "left"); plant(storage, "grok", "config/auth.json.123.tmp", "half");
    expect(storage.hasWorkingCopy("grok", files)).toBe(true);
    storage.scrub("grok", files);
    expect(storage.hasWorkingCopy("grok", files)).toBe(false);
    expect(readdirSync(join(storage.profileDir("grok"), "config"))).toEqual([]);
  });
  it("refuses to absorb a working credential replaced by a link", async () => {
    const storage = new AuthStorage(root, fakeCipher());
    writeFileSync(join(root, "outside"), "not a credential");
    mkdirSync(join(storage.profileDir("grok"), "config"), { recursive: true });
    symlinkSync(join(root, "outside"), join(storage.profileDir("grok"), "config/auth.json"));
    await expect(storage.absorb("grok", files)).rejects.toThrow(expect.objectContaining({ code: "unreadable" }));
    expect(await storage.loadVault("grok")).toBeNull();
  });
  it("reads one working file for main, absent as null, and refuses a link or a symlinked parent", () => {
    const storage = new AuthStorage(root, fakeCipher());
    expect(storage.readWorking("grok", "config/auth.json")).toBeNull();
    plant(storage, "grok", "config/auth.json", "{}");
    expect(storage.readWorking("grok", "config/auth.json")?.toString()).toBe("{}");
    writeFileSync(join(root, "outside"), "not a credential");
    rmSync(join(storage.profileDir("grok"), "config/auth.json"));
    symlinkSync(join(root, "outside"), join(storage.profileDir("grok"), "config/auth.json"));
    expect(() => storage.readWorking("grok", "config/auth.json")).toThrow(expect.objectContaining({ code: "unreadable" }));
    rmSync(join(storage.profileDir("grok"), "config"), { recursive: true });
    mkdirSync(join(root, "elsewhere")); writeFileSync(join(root, "elsewhere/auth.json"), "{}");
    symlinkSync(join(root, "elsewhere"), join(storage.profileDir("grok"), "config"));
    expect(() => storage.readWorking("grok", "config/auth.json")).toThrow(StorageError);
  });
  // The provider process owns the profile: a FIFO there must not freeze main, and a huge file must not load whole.
  it("refuses a FIFO or oversized working file for main and for the vault, without blocking", async () => {
    const storage = new AuthStorage(root, fakeCipher());
    const path = join(storage.profileDir("grok"), "config/auth.json");
    mkdirSync(dirname(path), { recursive: true });
    const main = await withFifo(path, () => { try { storage.readWorking("grok", "config/auth.json"); return null; } catch (error) { return error; } });
    expect(main.value).toMatchObject({ code: "unreadable" });
    expect(main.ms).toBeLessThan(PROMPT_MS);
    rmSync(path);
    const vault = await withFifo(path, () => storage.absorb("grok", files).then(() => null, (error: unknown) => error));
    expect(vault.value).toMatchObject({ code: "unreadable" });
    expect(vault.ms).toBeLessThan(PROMPT_MS);
    rmSync(path);
    writeFileSync(path, "{}"); truncateSync(path, 17 * 1024 * 1024);
    expect(() => storage.readWorking("grok", "config/auth.json")).toThrow(expect.objectContaining({ code: "unreadable" }));
    await expect(storage.absorb("grok", files)).rejects.toThrow(expect.objectContaining({ code: "unreadable" }));
    expect(await storage.loadVault("grok")).toBeNull();
  });
  // A fenced agent can create a folder at a working file's path (it may write that file); it must not wedge the provider.
  it("materializes over and scrubs a folder planted at a working file's path", async () => {
    const storage = new AuthStorage(root, fakeCipher());
    await storage.saveVault("grok", { "config/auth.json": Buffer.from("{}") });
    const path = join(storage.profileDir("grok"), "config/auth.json");
    mkdirSync(join(path, "nested"), { recursive: true }); writeFileSync(join(path, "nested/x"), "x");
    await storage.materialize("grok", files);
    expect(readFileSync(path, "utf8")).toBe("{}");
    rmSync(path); mkdirSync(join(path, "nested"), { recursive: true }); writeFileSync(join(path, "nested/x"), "x");
    storage.scrub("grok", files);
    expect(existsSync(path)).toBe(false);
  });
  it("reports a failed scrub so a sign-out cannot claim the file is gone", async () => {
    const storage = new AuthStorage(root, fakeCipher());
    plant(storage, "grok", "config/auth.json", "left");
    chmodSync(join(storage.profileDir("grok"), "config"), 0o500);
    expect(() => storage.scrub("grok", files)).toThrow(expect.objectContaining({ code: "delete_failed" }));
  });
  it("creates owner-only profile directories under the auth root", async () => {
    const storage = new AuthStorage(root, fakeCipher());
    expect(storage.profileDir("copilot")).toBe(join(root, "profiles", "copilot"));
    expect(statSync(storage.profileDir("copilot")).mode & 0o777).toBe(0o700);
  });
});

// A provider process runs in the profile and can put anything where Doan's own settings file was; the next launch
// reads that path on main before it rewrites the file.
describe("owned profile settings", () => {
  const rel = ".copilot/settings.json", text = '{"doan":1}\n';
  const pathOf = (storage: AuthStorage) => { const path = join(storage.profileDir("copilot"), rel); mkdirSync(dirname(path), { recursive: true }); return path; };
  it("replaces a FIFO with the text without blocking", async () => {
    const storage = new AuthStorage(root, fakeCipher()), path = pathOf(storage);
    const main = await withFifo(path, () => storage.writeSetting("copilot", rel, text));
    expect(main.ms).toBeLessThan(PROMPT_MS);
    expect(lstatSync(path).isFile()).toBe(true);
    expect(readFileSync(path, "utf8")).toBe(text);
  });
  it("replaces a link with the text, even one to a file that already has it, and leaves the link's target alone", () => {
    const storage = new AuthStorage(root, fakeCipher()), path = pathOf(storage), elsewhere = join(root, "elsewhere.json");
    writeFileSync(elsewhere, text); symlinkSync(elsewhere, path);
    storage.writeSetting("copilot", rel, text);
    expect(lstatSync(path).isFile()).toBe(true);
    expect(readFileSync(path, "utf8")).toBe(text);
    expect(readFileSync(elsewhere, "utf8")).toBe(text);
  });
  it("replaces a folder planted at the path, with whatever it holds", () => {
    const storage = new AuthStorage(root, fakeCipher()), path = pathOf(storage);
    mkdirSync(join(path, "nested"), { recursive: true }); writeFileSync(join(path, "nested/x"), "x");
    storage.writeSetting("copilot", rel, text);
    expect(lstatSync(path).isFile()).toBe(true);
    expect(readFileSync(path, "utf8")).toBe(text);
  });
  it("replaces a file grown past the cap", () => {
    const storage = new AuthStorage(root, fakeCipher()), path = pathOf(storage);
    writeFileSync(path, text); truncateSync(path, 17 * 1024 * 1024);
    storage.writeSetting("copilot", rel, text);
    expect(readFileSync(path, "utf8")).toBe(text);
  });
});

describe("merged profile settings", () => {
  const read =(storage: AuthStorage, rel: string) => readFileSync(join(storage.profileDir("claude"), rel), "utf8");
  it("hands a missing file to the merge as null and writes what it returns", () => {
    const storage = new AuthStorage(root, fakeCipher());
    const seen: (string | null)[] = [];
    storage.writeSetting("claude", "settings.json", current => { seen.push(current); return '{"a":1}'; });
    expect(seen).toEqual([null]);
    expect(read(storage, "settings.json")).toBe('{"a":1}');
    expect(statSync(join(storage.profileDir("claude"), "settings.json")).mode & 0o777).toBe(0o600);
  });
  it("hands the current text to the merge and replaces the file only with its result", () => {
    const storage = new AuthStorage(root, fakeCipher());
    storage.writeSetting("claude", "settings.json", '{"a":1}');
    storage.writeSetting("claude", "settings.json", current => `${current}\n`);
    expect(read(storage, "settings.json")).toBe('{"a":1}\n');
    expect(readdirSync(storage.profileDir("claude")).filter(name => name.endsWith(".tmp"))).toEqual([]);
  });
  it("leaves the file alone when the merge returns null or the same text", () => {
    const storage = new AuthStorage(root, fakeCipher());
    storage.writeSetting("claude", "settings.json", "kept");
    const path = join(storage.profileDir("claude"), "settings.json"), before = statSync(path).mtimeMs;
    storage.writeSetting("claude", "settings.json", () => null);
    storage.writeSetting("claude", "settings.json", current => current);
    expect(read(storage, "settings.json")).toBe("kept");
    expect(statSync(path).mtimeMs).toBe(before);
  });
  it("does not call the merge for bytes that are not UTF-8, since writing them back would change them", () => {
    const storage = new AuthStorage(root, fakeCipher());
    const path = join(storage.profileDir("claude"), "settings.json"), bytes = Buffer.from([0x7b, 0xff, 0x7d]);
    writeFileSync(path, bytes);
    let called = false;
    storage.writeSetting("claude", "settings.json", () => { called = true; return "x"; });
    expect(called).toBe(false);
    expect(readFileSync(path).equals(bytes)).toBe(true);
  });
  // The merge callback runs after Doan read the file and before it publishes, which is where another process's save lands.
  const strays = (storage: AuthStorage) => readdirSync(storage.profileDir("claude")).filter(name => name.startsWith(".") || name.endsWith(".tmp") || name.endsWith(".aside"));
  it("keeps a save made in place after the read, and leaves the merge for the next run", () => {
    const storage = new AuthStorage(root, fakeCipher());
    const path = join(storage.profileDir("claude"), "settings.json");
    writeFileSync(path, '{"model":"old"}');
    storage.writeSetting("claude", "settings.json", () => { writeFileSync(path, '{"model":"new","newKey":true}'); return '{"model":"old","rules":1}'; });
    expect(read(storage, "settings.json")).toBe('{"model":"new","newKey":true}');
    expect(strays(storage)).toEqual([]);
    storage.writeSetting("claude", "settings.json", current => `${current}\n`);
    expect(read(storage, "settings.json")).toBe('{"model":"new","newKey":true}\n');
  });
  it("keeps a save that replaced the file with a new one after the read", () => {
    const storage = new AuthStorage(root, fakeCipher());
    const path = join(storage.profileDir("claude"), "settings.json");
    writeFileSync(path, '{"model":"old"}');
    storage.writeSetting("claude", "settings.json", () => {
      writeFileSync(`${path}.claude`, '{"model":"new","newKey":true}'); renameSync(`${path}.claude`, path); return '{"model":"old","rules":1}';
    });
    expect(read(storage, "settings.json")).toBe('{"model":"new","newKey":true}');
    expect(strays(storage)).toEqual([]);
  });
  it("keeps a file created after the read found none", () => {
    const storage = new AuthStorage(root, fakeCipher());
    const path = join(storage.profileDir("claude"), "settings.json");
    storage.writeSetting("claude", "settings.json", () => { writeFileSync(path, '{"model":"claude"}'); return '{"rules":1}'; });
    expect(read(storage, "settings.json")).toBe('{"model":"claude"}');
    expect(strays(storage)).toEqual([]);
  });
  it("keeps the old mode when it publishes a merge into an existing file", () => {
    const storage = new AuthStorage(root, fakeCipher());
    const path = join(storage.profileDir("claude"), "settings.json");
    writeFileSync(path, "{}"); chmodSync(path, 0o640);
    storage.writeSetting("claude", "settings.json", () => '{"a":1}');
    expect(read(storage, "settings.json")).toBe('{"a":1}');
    expect(statSync(path).mode & 0o777).toBe(0o640);
    expect(strays(storage)).toEqual([]);
  });
  it.each([
    ["a live link whose target lacks the rules", (dir: string) => { writeFileSync(join(dir, "shared.json"), '{"model":"shared"}'); symlinkSync("shared.json", join(dir, "settings.json")); }],
    ["a live link whose target has every rule", (dir: string) => { writeFileSync(join(dir, "shared.json"), '{"rules":1}'); symlinkSync("shared.json", join(dir, "settings.json")); }],
    ["a dangling link", (dir: string) => { symlinkSync("missing.json", join(dir, "settings.json")); }],
  ])("leaves %s as a link and writes nothing through it", (_name, plant) => {
    const storage = new AuthStorage(root, fakeCipher());
    const dir = storage.profileDir("claude"), path = join(dir, "settings.json");
    plant(dir);
    const target = readlinkSync(path), shared = existsSync(join(dir, "shared.json")) ? readFileSync(join(dir, "shared.json"), "utf8") : null;
    storage.writeSetting("claude", "settings.json", () => '{"rules":1}');
    expect(lstatSync(path).isSymbolicLink()).toBe(true);
    expect(readlinkSync(path)).toBe(target);
    expect(existsSync(join(dir, "shared.json")) ? readFileSync(join(dir, "shared.json"), "utf8") : null).toBe(shared);
    expect(existsSync(join(dir, "missing.json"))).toBe(false);
    expect(strays(storage)).toEqual([]);
  });
  it("refuses a path through a link out of the profile as it does for text settings", () => {
    const storage = new AuthStorage(root, fakeCipher());
    const outside = join(root, "outside"); mkdirSync(outside);
    symlinkSync(outside, join(storage.profileDir("claude"), "linked"));
    expect(() => storage.writeSetting("claude", "linked/settings.json", () => "x")).toThrow(StorageError);
    expect(readdirSync(outside)).toEqual([]);
  });
});

describe("legacy cursor storage cleanup", () => {
  it("drops legacy cursor entries from cleanup.json while keeping other providers", () => {
    const storage = new AuthStorage(root, fakeCipher());
    writeFileSync(join(root, "cleanup.json"), JSON.stringify({
      v: 1,
      profiles: [{ provider: "cursor", profile: "cursor" }, { provider: "codex", profile: "codex-1" }],
    }));
    expect(storage.pendingCleanup()).toEqual([{ provider: "codex", profile: "codex-1" }]);
    expect(JSON.parse(readFileSync(join(root, "cleanup.json"), "utf8"))).toEqual({
      v: 1, profiles: [{ provider: "codex", profile: "codex-1" }],
    });
  });
  it("removes orphan cursor vault and profile directory when reading metadata", () => {
    const storage = new AuthStorage(root, fakeCipher());
    mkdirSync(join(root, "vault"), { recursive: true });
    writeFileSync(join(root, "vault", "cursor.bin"), "orphan");
    mkdirSync(join(root, "profiles", "cursor"), { recursive: true });
    writeFileSync(join(root, "profiles", "cursor", "state"), "x");
    const accounts = (["claude", "codex", "antigravity", "copilot"] as const).map(provider => ({
      provider, connectionId: `conn-${provider}`, profile: provider, account: { id: `acct-${provider}`, workspace: null },
    }));
    writeFileSync(join(root, "metadata.json"), JSON.stringify({
      v: 1,
      accounts: [
        ...accounts,
        { provider: "cursor", connectionId: "c2", profile: "cursor", account: { id: "b", workspace: null } },
      ],
      signOutFailed: ["cursor", "codex"],
    }));
    const expected = { v: 1, accounts, signOutFailed: ["codex"] };
    expect(storage.readMetadata()).toEqual(expected);
    expect(JSON.parse(readFileSync(join(root, "metadata.json"), "utf8"))).toEqual(expected);
    expect(existsSync(join(root, "vault", "cursor.bin"))).toBe(false);
    expect(existsSync(join(root, "profiles", "cursor"))).toBe(false);
  });
  it("keeps retired files when an unknown metadata version prevents migration", () => {
    const storage = new AuthStorage(root, fakeCipher());
    mkdirSync(join(root, "vault"));
    const vault = join(root, "vault", "cursor.bin");
    writeFileSync(vault, "sealed");
    writeFileSync(join(root, "metadata.json"), '{"v":2}');
    expect(() => storage.readMetadata()).toThrow("unknown_version");
    expect(readFileSync(vault, "utf8")).toBe("sealed");
  });
});

