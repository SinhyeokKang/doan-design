import { randomUUID } from "node:crypto";
import { accessSync, chmodSync, closeSync, constants, fchmodSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, symlinkSync, unlinkSync, writeSync, type Stats } from "node:fs";
import { basename, dirname, join } from "node:path";
import { swapFile } from "../agentSetup/swap";
import { readRegularFileNoFollowSync } from "../regularFile";
import { parseAuthMetadata, serializeAuthMetadata, validAuthId } from "./metadata";
import { validProvider, validStoredProvider, type AuthMetadata, type Provider } from "./types";

// Electron safeStorage in the app; an OS-keyed cipher is the only thing allowed to touch credential bytes at rest.
export interface Cipher { available(): Promise<boolean>; encrypt(text: string): Promise<Buffer>; decrypt(data: Buffer): Promise<string> }
export type StorageCode = "key_unavailable" | "unreadable" | "write_failed" | "delete_failed";
export class StorageError extends Error {
  constructor(readonly code: StorageCode, detail?: string) { super(detail ? `${code}: ${detail}` : code); }
}
export type VaultFiles = Record<string, Buffer>;
export type SettingMerge = (current: string | null) => string | null;
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
// Working files are read refusing links (ELOOP; special or oversized files throw without a code), so none reads as absent.
// The cap is far above any credential, low enough that a grown file cannot stall main or flood the vault.
const WORKING_FILE_LIMIT = 16 * 1024 * 1024;
function absent(error: unknown): boolean { return typeof error === "object" && error !== null && (error as NodeJS.ErrnoException).code === "ENOENT"; }
// What readRegularFileNoFollowSync throws for a link, a special file or a file past its cap: not a file Doan can read.
function notRegular(error: unknown): boolean { return error instanceof Error && ((error as NodeJS.ErrnoException).code === undefined || (error as NodeJS.ErrnoException).code === "ELOOP"); }
// fsync and rename would publish whatever part of the bytes a short write left.
function writeAll(fd: number, bytes: Buffer): void { if (writeSync(fd, bytes) !== bytes.length) throw new Error("Incomplete write"); }

// Layout under <userData>/agent-auth: metadata.json, cleanup.json, vault/<provider>.bin, profiles/<profile>/. A profile
// is the provider's name, or <provider>-<id> for a replacement staged apart from the stored login (Codex).
export interface CleanupRecord { provider: Provider; profile: string }
export class AuthStorage {
  constructor(readonly root: string, private readonly cipher: Cipher) {}
  profileDir(provider: Provider, profile: string = provider): string {
    if (profile !== provider && !(profile.startsWith(`${provider}-`) && validAuthId(profile))) throw new StorageError("write_failed", "invalid profile");
    const dir = join(this.root, "profiles", profile); mkdirSync(dir, { recursive: true, mode: 0o700 }); return dir;
  }
  // A retired profile is a fenced agent's writable tree: it is moved into Doan's temporary directory before its tree is
  // removed (clearFolder). Moved, it is gone; what a failed removal leaves there is cleared at a later start.
  removeProfile(provider: Provider, profile: string): void {
    const tmp = join(this.root, "tmp"), aside = join(tmp, `profile-${randomUUID()}`);
    try { mkdirSync(tmp, { recursive: true, mode: 0o700 }); renameSync(this.profileDir(provider, profile), aside); }
    catch (error) { throw new StorageError("delete_failed", message(error)); }
    try { rmSync(aside, { recursive: true, force: true }); } catch (error) { console.error("doan: a removed profile's moved tree could not be removed", message(error)); }
  }
  // Profiles that may still hold a login no stored connection owns: a staged replacement before it commits or after
  // its cleanup failed, and a replaced profile until its logout succeeds. Damage is never read as "nothing pending".
  pendingCleanup(): CleanupRecord[] {
    let text: string;
    try { text = readFileSync(join(this.root, "cleanup.json"), "utf8"); }
    catch (error) { if (absent(error)) return []; throw new StorageError("unreadable", message(error)); }
    let doc: unknown;
    try { doc = JSON.parse(text); } catch { throw new StorageError("unreadable", "cleanup.json is not JSON"); }
    const profiles = typeof doc === "object" && doc !== null && (doc as { v?: unknown }).v === 1 ? (doc as { profiles?: unknown }).profiles : null;
    if (!Array.isArray(profiles) || !profiles.every(r => typeof r === "object" && r !== null && Object.keys(r).length === 2 && validStoredProvider(r.provider) &&
      typeof r.profile === "string" && (r.profile === r.provider || (r.profile.startsWith(`${r.provider}-`) && validAuthId(r.profile))))) throw new StorageError("unreadable", "invalid cleanup.json");
    const kept = profiles.filter((r): r is CleanupRecord => validProvider(r.provider)).map(r => ({ provider: r.provider, profile: r.profile }));
    if (kept.length !== profiles.length) {
      try { this.writeCleanup(kept); } catch { /* retry on the next read without dropping the other pending cleanups */ }
    }
    return kept;
  }
  markCleanup(provider: Provider, profile: string): void {
    const records = this.pendingCleanup();
    if (!records.some(r => r.profile === profile)) this.writeCleanup([...records, { provider, profile }]);
  }
  clearCleanup(profile: string): void {
    const records = this.pendingCleanup();
    if (records.some(r => r.profile === profile)) this.writeCleanup(records.filter(r => r.profile !== profile));
  }
  readMetadata(): AuthMetadata {
    let text: string;
    try { text = readFileSync(join(this.root, "metadata.json"), "utf8"); }
    catch (error) {
      if (!absent(error)) throw new StorageError("unreadable", message(error));
      this.removeLegacyCursorOrphans();
      return { v: 1, accounts: [] };
    }
    const read = parseAuthMetadata(text);
    // Reading damage as "no accounts" would let the next save drop every other provider's connection.
    if (!read.ok) throw new StorageError("unreadable", read.code);
    if (read.retiredCursor) {
      try { this.writeMetadata(read.metadata); } catch { /* retry on the next read without blocking the other accounts */ }
    }
    this.removeLegacyCursorOrphans();
    return read.metadata;
  }
  private removeLegacyCursorOrphans(): void {
    const vault = join(this.root, "vault"), profiles = join(this.root, "profiles");
    try { if (lstatSync(vault).isDirectory()) rmSync(join(vault, "cursor.bin"), { force: true }); } catch { /* best effort */ }
    try { if (lstatSync(profiles).isDirectory()) rmSync(join(profiles, "cursor"), { recursive: true, force: true }); } catch { /* best effort */ }
  }
  writeMetadata(metadata: AuthMetadata): void { this.replace(join(this.root, "metadata.json"), Buffer.from(serializeAuthMetadata(metadata))); }
  async saveVault(provider: Provider, files: VaultFiles): Promise<void> { this.replace(this.vaultPath(provider), await this.sealFiles(files)); }
  // The working copy sealed as a vault image but not stored: a sign-in stores it only at its commit point, so a
  // cancelled or failed replacement never reaches the vault the stored connection still uses.
  async seal(provider: Provider, rels: readonly string[]): Promise<Buffer> { return this.sealFiles(this.collect(provider, rels)); }
  // The stored image as it is on disk, or null; a sign-in puts it back when its metadata write fails.
  sealedVault(provider: Provider): Buffer | null {
    try { return readFileSync(this.vaultPath(provider)); }
    catch (error) { if (absent(error)) return null; throw new StorageError("unreadable", message(error)); }
  }
  storeSealed(provider: Provider, sealed: Buffer | null): void { if (sealed) this.replace(this.vaultPath(provider), sealed); else this.remove(this.vaultPath(provider)); }
  async loadVault(provider: Provider): Promise<VaultFiles | null> {
    let sealed: Buffer;
    try { sealed = readFileSync(this.vaultPath(provider)); }
    catch (error) { if (absent(error)) return null; throw new StorageError("unreadable", message(error)); }
    try {
      if (!await this.cipher.available()) throw new Error("OS encryption is unavailable");
      const text = await this.cipher.decrypt(sealed);
      let doc;
      // A parse error quotes its input, and decrypted bytes may be a credential.
      try { doc = JSON.parse(text); } catch { throw new Error("vault is not a JSON document"); }
      if (doc?.v !== 1 || typeof doc.files !== "object" || doc.files === null) throw new Error("unknown vault format");
      return Object.fromEntries(Object.entries(doc.files).map(([rel, text]) => {
        if (typeof text !== "string") throw new Error("invalid vault entry");
        return [rel, Buffer.from(text, "base64")];
      }));
    } catch (error) { throw new StorageError("unreadable", message(error)); }
  }
  removeVault(provider: Provider): void { this.remove(this.vaultPath(provider)); }
  // Writes the vault's copy of each listed file into the profile for a provider process; absent entries stay absent.
  async materialize(provider: Provider, rels: readonly string[]): Promise<void> {
    const files = await this.loadVault(provider) ?? {};
    for (const rel of rels) {
      const path = this.working(provider, rel);
      if (files[rel]) this.replaceWorking(path, files[rel]); else this.removeWorking(path);
    }
  }
  // Returns whether the provider's copy differed from the vault (a refresh, a new login or a logout).
  async absorb(provider: Provider, rels: readonly string[]): Promise<boolean> {
    const current = this.collect(provider, rels);
    const stored = await this.loadVault(provider);
    const same = stored !== null && Object.keys(stored).length === Object.keys(current).length && Object.entries(current).every(([rel, bytes]) => stored[rel]?.equals(bytes));
    if (same) return false;
    await this.saveVault(provider, current);
    return true;
  }
  ensureDirectory(provider: Provider, rel: string, profile: string): void {
    const dir = this.working(provider, rel, profile);
    const existing = lstatSync(dir, { throwIfNoEntry: false });
    if (existing && !existing.isDirectory()) unlinkSync(dir);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (!lstatSync(dir).isDirectory()) throw new StorageError("write_failed", `invalid profile directory ${rel}`);
  }
  // A non-secret executable doan owns at the auth root, rewritten when its text or mode drifted; returns its path.
  ownedScript(name: string, text: string): string {
    const path = join(this.root, name);
    let current: string | null = null;
    try { current = readFileSync(path, "utf8"); } catch (error) { if (!absent(error)) throw new StorageError("write_failed", message(error)); }
    if (current !== text) this.replace(path, Buffer.from(text));
    try { chmodSync(path, 0o700); accessSync(path, constants.X_OK); } catch (error) { throw new StorageError("write_failed", message(error)); }
    return path;
  }
  // A string is the whole file, which Doan owns. A SettingMerge returns the text to write for a file the provider writes
  // too, or null to leave it alone, so the provider's own keys are never replaced.
  writeSetting(provider: Provider, rel: string, text: string | SettingMerge, profile: string = provider): void {
    const path = this.working(provider, rel, profile);
    if (typeof text !== "string") return this.mergeSetting(path, text);
    const bytes = Buffer.from(text);
    // The provider process can leave a FIFO, a link, a huge file or a folder here, none of which is the text Doan owns:
    // each is replaced without opening or following it.
    try { if (readRegularFileNoFollowSync(path, WORKING_FILE_LIMIT).equals(bytes)) return; }
    catch (error) { if (!absent(error) && !notRegular(error)) throw new StorageError("unreadable", message(error)); }
    this.replaceWorking(path, bytes);
  }
  // Claude Code saves this file too, so Doan renames its merge only over the file it just re-verified (swapFile); a missing
  // file is created exclusively with link(2), and a link is the person's and never replaced or written through.
  private mergeSetting(path: string, merge: SettingMerge): void {
    let seen: Stats | null = null;
    try { seen = lstatSync(path); } catch (error) { if (!absent(error)) throw new StorageError("unreadable", message(error)); }
    if (seen !== null && !seen.isFile()) return;
    let bytes: Buffer | null = null, current: string | null = null;
    if (seen !== null) {
      // The file can be swapped after the lstat; one that is not a regular file any more stays, as it would have at lstat.
      try { bytes = readRegularFileNoFollowSync(path, WORKING_FILE_LIMIT); current = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
      // Bytes that are not UTF-8 would be changed by a text round trip, so the file stays as it is.
      catch (error) { if (error instanceof TypeError || absent(error) || notRegular(error)) return; throw new StorageError("unreadable", message(error)); }
    }
    const next = merge(current);
    if (next === null || next === current) return;
    // Doan's temporary names live in the agent-auth folder, on the profile's volume: a fenced turn can write the profile
    // folder, and a file it renamed onto a staged or moved-aside name there would be published or restored as the setting.
    const staged = join(this.root, `.setting-${randomUUID()}.tmp`);
    try {
      this.stage(staged, Buffer.from(next), seen === null ? 0o600 : seen.mode & 0o777);
      if (seen === null || bytes === null) { linkSync(staged, path); return; }
      // swapFile moves the file aside before it links and restores with link(2) too, so a filesystem that refuses links
      // would lose the settings path. Probe with the staged file first; a failure leaves the original where it is.
      const probe = join(this.root, `.setting-${randomUUID()}.probe`);
      try { linkSync(staged, probe); } finally { try { rmSync(probe, { force: true }); } catch { /* Nothing sweeps .setting-* names: it stays until removed by hand. */ } }
      const dir = lstatSync(dirname(path));
      const result = swapFile(
        { lstatSync, readlinkSync, renameSync, symlinkSync, linkSync, unlinkSync },
        { path, staged, id: `${seen.dev}:${seen.ino}`, bytes, aside: join(this.root, `.setting-${randomUUID()}.aside`), parent: dir.isDirectory() ? `${dir.dev}:${dir.ino}` : null },
      );
      if (result.kind === "failed") throw new StorageError("write_failed", result.code);
      if (result.kind === "displaced") throw new StorageError("write_failed", `${path} was moved to ${result.at}`);
    } catch (error) {
      // EEXIST: a file arrived where none was; it stays.
      if (error instanceof StorageError) throw error;
      if (typeof error === "object" && error !== null && (error as NodeJS.ErrnoException).code === "EEXIST") return;
      throw new StorageError("write_failed", message(error));
    } finally { try { rmSync(staged, { force: true }); } catch { /* Nothing sweeps .setting-* names: a stray one stays until removed by hand. */ } }
  }
  private stage(path: string, bytes: Buffer, mode: number): void {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const fd = openSync(path, "wx", mode);
    try { writeAll(fd, bytes); fchmodSync(fd, mode); fsyncSync(fd); } finally { closeSync(fd); }
  }
  hasWorkingCopy(provider: Provider, rels: readonly string[]): boolean {
    return rels.some(rel => {
      try { lstatSync(this.working(provider, rel)); return true; }
      catch (error) { if (error instanceof StorageError) throw error; if (absent(error)) return false; throw new StorageError("unreadable", message(error)); }
    });
  }
  // One working file for a main-only read (Antigravity's account lookup), or null when it is absent; links are
  // refused as in collect.
  readWorking(provider: Provider, rel: string, profile: string = provider): Buffer | null {
    try { return readRegularFileNoFollowSync(this.working(provider, rel, profile), WORKING_FILE_LIMIT); }
    catch (error) { if (error instanceof StorageError) throw error; if (absent(error)) return null; throw new StorageError("unreadable", message(error)); }
  }
  // A profile file no one but an agent would write and a later provider process loads (Codex's .env): unlinked, a link
  // without following it; anything rmSync cannot unlink (a directory) fails the start.
  removePlanted(provider: Provider, rel: string, profile: string = provider): void { this.remove(this.working(provider, rel, profile)); }
  removePlaintext(provider: Provider, rels: readonly string[], profile: string = provider): boolean {
    let found = false;
    for (const rel of rels) found = removePlaintextFile(this.working(provider, rel, profile), this.root) || found;
    return found;
  }
  scrub(provider: Provider, rels: readonly string[]): void { for (const path of this.workingPaths(provider, rels)) this.removeWorking(path); }
  private collect(provider: Provider, rels: readonly string[]): VaultFiles {
    const current: VaultFiles = {};
    for (const rel of rels) {
      // A link would let a provider process pull an arbitrary file into the vault.
      try { current[rel] = readRegularFileNoFollowSync(this.working(provider, rel), WORKING_FILE_LIMIT); }
      catch (error) { if (error instanceof StorageError) throw error; if (!absent(error)) throw new StorageError("unreadable", message(error)); }
    }
    return current;
  }
  private async sealFiles(files: VaultFiles): Promise<Buffer> {
    const plain = JSON.stringify({ v: 1, files: Object.fromEntries(Object.entries(files).map(([rel, bytes]) => [rel, bytes.toString("base64")])) });
    try { if (!await this.cipher.available()) throw new Error("OS encryption is unavailable"); return await this.cipher.encrypt(plain); }
    catch (error) { throw new StorageError("key_unavailable", message(error)); }
  }
  private writeCleanup(profiles: CleanupRecord[]): void {
    if (profiles.length) this.replace(join(this.root, "cleanup.json"), Buffer.from(JSON.stringify({ v: 1, profiles }) + "\n"));
    else this.remove(join(this.root, "cleanup.json"));
  }
  private vaultPath(provider: Provider): string { return join(this.root, "vault", `${provider}.bin`); }
  private working(provider: Provider, rel: string, profile: string = provider): string {
    const base = this.profileDir(provider, profile), path = join(base, rel);
    // Never follow a link out of the profile: the provider or a stale run may have replaced a parent.
    for (let dir = dirname(path); dir.length > base.length; dir = dirname(dir)) {
      try { if (lstatSync(dir).isSymbolicLink()) throw new StorageError("write_failed", `symlinked profile path ${rel}`); }
      catch (error) { if (error instanceof StorageError) throw error; if (!absent(error)) throw new StorageError("write_failed", message(error)); }
    }
    return path;
  }
  // The files themselves plus temporary siblings an interrupted write may have left.
  private workingPaths(provider: Provider, rels: readonly string[]): string[] {
    const found: string[] = [];
    for (const rel of rels) {
      const path = this.working(provider, rel);
      let names: string[];
      try { names = readdirSync(dirname(path)); } catch (error) { if (absent(error)) continue; throw new StorageError("unreadable", message(error)); }
      for (const name of names) if (name === basename(path) || (name.startsWith(`${basename(path)}.`) && name.endsWith(".tmp"))) found.push(join(dirname(path), name));
    }
    return found;
  }
  private replace(path: string, bytes: Buffer): void {
    const temp = `${path}.${randomUUID()}.tmp`;
    try {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      const fd = openSync(temp, "wx", 0o600);
      try { writeAll(fd, bytes); fsyncSync(fd); } finally { closeSync(fd); }
      renameSync(temp, path);
    } catch (error) {
      try { rmSync(temp, { force: true }); } catch { /* The write already failed; scrub removes a stray one beside a vault file, others stay. */ }
      throw new StorageError("write_failed", message(error));
    }
  }
  private replaceWorking(path: string, bytes: Buffer): void { clearFolder(path, this.root); this.replace(path, bytes); }
  private removeWorking(path: string): void { clearFolder(path, this.root); this.remove(path); }
  private remove(path: string): void {
    try { rmSync(path); } catch (error) { if (!absent(error)) throw new StorageError("delete_failed", message(error)); }
  }
}

// A fenced agent may write a Doan-written profile file, so it can also create a folder there, which a rename onto
// the path or rmSync cannot replace. It is renamed into the auth root, which no fenced process can write, before its
// tree is removed: a removal walking the profile path could follow a link the agent swaps in meanwhile.
function clearFolder(path: string, root: string): void {
  const aside = join(root, `.planted-${randomUUID()}`);
  try { if (!lstatSync(path).isDirectory()) return; renameSync(path, aside); }
  catch (error) { if (absent(error)) return; throw new StorageError("delete_failed", message(error)); }
  // The path is clear either way; a tree that cannot be removed stays under its .planted- name until removed by hand.
  try { rmSync(aside, { recursive: true, force: true }); } catch { /* See above. */ }
}
// A keychain provider's plaintext fallback (Claude's .credentials.json) in a profile under root, removed unread; the
// fence leaves it writable. true: a file was there, not a planted folder.
export function removePlaintextFile(path: string, root: string): boolean {
  clearFolder(path, root);
  try { rmSync(path); return true; } catch (error) { if (absent(error)) return false; throw new StorageError("delete_failed", message(error)); }
}
