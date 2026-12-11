import { execFile, type ChildProcessWithoutNullStreams } from "node:child_process";
import { win32 } from "node:path";
import type { Readable } from "node:stream";
import { PLATFORM, type Platform } from "../platform";
import { object } from "./sessions";
// How a finished turn's process is ended for the next send. kill: a done turn with only its suggestion left; a group with
// background work is never killed first (the CLI ends it on SIGTERM). later: decide once the usage read closes input.
export type AfterTurnCleanup = "kill" | "term" | "none" | "later";
export function afterTurnCleanup(input: { finished: boolean; inputClosed: boolean; background: number; doneTurn: boolean; promptRead: boolean }): AfterTurnCleanup {
  if (input.finished) return "none";
  if (!input.inputClosed) return "later";
  return input.background === 0 && input.doneTurn && input.promptRead ? "kill" : "term";
}
// created: Windows only, the creation time in ms (CIM), which tells a live process from a later holder of its pid.
export type ProcessRow = { pid: number; ppid: number; pgid: number; created?: number };
export type ProcessEntry = { pid: number; created: number };
// The process groups other than the owned one that its members' descendants lead or joined, read while it is alive
// (orphans belong to launchd). Group 1 and below are never returned: signalling -1 reaches every user process.
export function descendantGroups(table: readonly ProcessRow[], pgid: number): number[] {
  const children = new Map<number, ProcessRow[]>();
  for (const row of table) { const siblings = children.get(row.ppid); if (siblings) siblings.push(row); else children.set(row.ppid, [row]); }
  const queue = table.filter(row => row.pgid === pgid).map(row => row.pid), seen = new Set(queue), groups: number[] = [];
  for (let i = 0; i < queue.length; i++) {
    for (const child of children.get(queue[i]!) ?? []) {
      if (seen.has(child.pid)) continue;
      seen.add(child.pid); queue.push(child.pid);
      if (child.pgid !== pgid && child.pgid > 1 && !groups.includes(child.pgid)) groups.push(child.pgid);
    }
  }
  return groups;
}
// Windows: the leader's descendants in one table, each by pid and creation time. Windows keeps a dead parent's pid as
// ParentProcessId, so only a process created no earlier than its live parent is its child. The leader's row is its own
// while Node holds its handle (until the exit event, exitSeen); a later holder of the pid was created after that.
export function windowsTree(table: readonly ProcessRow[], root: number, exitSeen: number | undefined): ProcessEntry[] {
  const leader = table.find(row => row.pid === root);
  if (leader?.created === undefined || (exitSeen !== undefined && leader.created >= exitSeen)) return [];
  const entries: ProcessEntry[] = [], seen = new Set([root]), queue: ProcessEntry[] = [{ pid: root, created: leader.created }];
  for (let i = 0; i < queue.length; i++) {
    const parent = queue[i]!;
    for (const row of table) {
      if (row.ppid !== parent.pid || seen.has(row.pid) || row.created === undefined || row.created < parent.created) continue;
      seen.add(row.pid); const entry = { pid: row.pid, created: row.created }; entries.push(entry); queue.push(entry);
    }
  }
  return entries.slice(0, 256);
}
// Every process's pid, parent and group (Windows: parent and creation time, from one CIM query of about 1 s); an
// unreadable table is empty, so a stop still ends the owned group.
export function listProcesses(platform: Platform = PLATFORM): Promise<ProcessRow[]> {
  if (platform === "win32") return powershell(WINDOWS_PROCESSES, 10_000).then(parseWindowsProcesses, () => []);
  return new Promise(resolve => {
    execFile("/bin/ps", ["-A", "-o", "pid=,ppid=,pgid="], { timeout: 1000 }, (error, stdout) => {
      if (error) { resolve([]); return; }
      resolve(stdout.split("\n").map(line => line.trim().split(/\s+/).map(Number)).filter(row => row.length === 3 && row.every(n => Number.isInteger(n) && n >= 0)).map(([pid, ppid, pgid]) => ({ pid: pid!, ppid: ppid!, pgid: pgid! })));
    });
  });
}
const WINDOWS_PROCESSES = "$ProgressPreference='SilentlyContinue'; Get-CimInstance Win32_Process | ForEach-Object { if ($_.CreationDate) { " +
  "'DOAN_PROC ' + $_.ProcessId + ' ' + $_.ParentProcessId + ' ' + ([DateTimeOffset]$_.CreationDate.ToUniversalTime()).ToUnixTimeMilliseconds() } }";
export function parseWindowsProcesses(stdout: string): ProcessRow[] {
  const rows: ProcessRow[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const match = /^DOAN_PROC ([0-9]+) ([0-9]+) ([0-9]+)$/.exec(line.trim());
    if (match) rows.push({ pid: Number(match[1]), ppid: Number(match[2]), pgid: 0, created: Number(match[3]) });
  }
  return rows.filter(row => Number.isSafeInteger(row.pid) && row.pid > 0 && Number.isSafeInteger(row.created));
}
// Ends each recorded process that still has its creation time, so a pid reused since the table read is never touched.
export function endWindowsScript(entries: readonly ProcessEntry[]): string {
  const list = entries.filter(entry => Number.isSafeInteger(entry.pid) && entry.pid > 0 && Number.isSafeInteger(entry.created)).map(entry => `${entry.pid}:${entry.created}`).join(",");
  return "$ProgressPreference='SilentlyContinue'; foreach ($e in '" + list + "'.Split(',')) { $n, $t = $e.Split(':'); " +
    "$p = Get-Process -Id ([int]$n) -ErrorAction SilentlyContinue; " +
    "try { if ($p -and ([DateTimeOffset]$p.StartTime.ToUniversalTime()).ToUnixTimeMilliseconds() -eq [long]$t) { $p.Kill() } } catch {} }";
}
function powershell(script: string, timeout: number): Promise<string> {
  const file = win32.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  return new Promise((resolve, reject) => {
    execFile(file, ["-NoProfile", "-NonInteractive", "-Command", script], { windowsHide: true, timeout, maxBuffer: 16 * 1024 * 1024 }, (error, stdout) => { if (error) reject(error); else resolve(stdout); });
  });
}
const endWindowsProcesses = (entries: readonly ProcessEntry[]): Promise<void> => powershell(endWindowsScript(entries), 10_000).then(() => {});

export function taskkillArgs(pid: number): string[] { return ["/PID", String(pid), "/T", "/F"]; }

type Exec = (file: string, args: string[], done: (error: Error | null) => void) => void;
const execTaskkill: Exec = (file, args, done) => { execFile(file, args, { windowsHide: true, timeout: 5000 }, error => done(error)); };
// Windows: SIGTERM has no counterpart (the caller asks the process itself first, by stdin or the SDK); SIGKILL ends the
// tree. Its output is CP949 and not read: the leader's exit decides ownership, and the settled kill that its tree is done.
export function windowsSignal(systemRoot: string, exec: Exec = execTaskkill): (pid: number, signal: NodeJS.Signals) => Promise<void> | undefined {
  const taskkill = win32.join(systemRoot, "System32", "taskkill.exe");
  return (pid, signal) => signal === "SIGKILL" ? new Promise<void>(resolve => { exec(taskkill, taskkillArgs(pid), () => resolve()); }) : undefined;
}

const defaultSignal = (platform: Platform): ((pid: number, signal: NodeJS.Signals) => Promise<void> | void) =>
  platform === "win32" ? windowsSignal(process.env.SystemRoot ?? "C:\\Windows") : (pid, signal) => { process.kill(-pid, signal); };

// Leaders of live groups: on Windows Node holds their process handles, so these pids are provably Doan's own children.
const ownedLeaders = new Set<number>();
export function isOwnedProcess(pid: number): boolean { return ownedLeaders.has(pid); }

export class OwnedGroup {
  // exited: the owned group is gone, which alone releases it. done: so are the descendants' groups a stop or kill found.
  private exited = false;
  private done = false;
  private stopping: Promise<void> | undefined;
  private killing: Promise<void> | undefined;
  private finding: Promise<void> | undefined;
  private leaderExited = false;
  private descendants = new Set<number>();
  private poll: ReturnType<typeof setInterval> | undefined;
  private escalation: ReturnType<typeof setTimeout> | undefined;
  private waiting: (() => void)[] = [];
  // Windows: tree kills and the stop's table read still running; the group is done only once they settled.
  private treeKills = 0;
  // Windows: the leader's descendants readTree found, still to end (taskkill /T misses any whose parent exited first);
  // killDue: the SIGKILL was sent, so they are ended as soon as the read is in.
  private tree: ProcessEntry[] | undefined;
  private reading = false;
  private killDue = false;
  private exitSeen: number | undefined;
  // processes: given for a process whose tool commands run in process groups of their own (an ACP server, Claude Code's
  // background commands), so a stop also ends the groups its descendants started; they are read before the first signal.
  // platform: on Windows only the leader's own exit event ends ownership, since its pid can be reused once Node has seen
  // the exit; before that Node holds the process handle, so a tree kill reaches no other process.
  constructor(readonly pid: number, private signal: (pid: number, signal: NodeJS.Signals) => Promise<void> | void = defaultSignal(PLATFORM),
    private alive = (pid: number) => { try { process.kill(-pid, 0); return true; } catch (error) { if (object(error) && error.code === "ESRCH") return false; throw error; } }, private released = () => {},
    private processes?: () => Promise<ProcessRow[]>, private platform: Platform = PLATFORM,
    private endTree: (entries: readonly ProcessEntry[]) => Promise<void> = endWindowsProcesses) { ownedLeaders.add(pid); }
  childExited(): void { this.exitSeen ??= Date.now(); this.leaderExited = true; ownedLeaders.delete(this.pid); this.observe(); if (!this.done) this.monitor(); }
  stop(): Promise<void> {
    if (this.stopping) return this.stopping;
    if (this.done) return Promise.resolve();
    this.stopping = this.bounded();
    this.found(() => {
      this.send("SIGTERM"); this.monitor();
      this.escalation = setTimeout(() => { if (!this.done) this.send("SIGKILL"); }, 500);
      this.escalation.unref();
    });
    return this.stopping;
  }
  // At once, also mid-stop: a finished turn's process with nothing left to save. It reads no process table, since a Claude
  // kill must land before the CLI's next model call; groups a stop already found get the SIGKILL too.
  kill(): Promise<void> {
    if (this.done) return Promise.resolve();
    this.killing ??= this.bounded();
    this.send("SIGKILL"); this.monitor();
    return this.stopping ?? this.killing;
  }
  // Once the leader has exited its children belong to launchd and cannot be found, so the signal goes at once.
  private found(then: () => void): void {
    if (!this.processes || this.platform === "win32" || (this.leaderExited && !this.finding)) { then(); return; }
    this.finding ??= this.processes().then(table => { if (!this.exited) for (const group of descendantGroups(table, this.pid)) this.descendants.add(group); }, () => {});
    void this.finding.then(then);
  }
  // Windows: reads the tree while its shells still link it to the leader, for the next stop's SIGKILL to end by creation
  // time. A caller awaits it before asking the provider to stop: one that ends its own shell orphans the shell's children.
  readTree(): Promise<void> {
    if (this.platform !== "win32" || !this.processes || this.reading || this.done) return Promise.resolve();
    this.reading = true; this.treeKills++;
    return this.processes().then(table => windowsTree(table, this.pid, this.exitSeen), () => []).then(tree => {
      this.tree = tree; this.treeKills--;
      if (this.killDue) this.endRead(); else this.observe();
    });
  }
  private endRead(): void {
    const tree = this.tree ?? [];
    if (!tree.length) { this.observe(); return; }
    this.tree = []; this.treeKills++;
    void this.endTree(tree).catch(() => {}).finally(() => { this.treeKills--; this.observe(); });
  }
  // The 2 s is a ceiling for a group that will not go; a caller waits only until the group is observed gone.
  private bounded(): Promise<void> {
    if (this.done) return Promise.resolve();
    return new Promise(resolve => {
      const timer = setTimeout(resolve, 2000); timer.unref();
      this.waiting.push(() => { clearTimeout(timer); resolve(); });
    });
  }
  private send(signal: NodeJS.Signals): void {
    for (const group of [...this.exited ? [] : [this.pid], ...this.descendants]) {
      try {
        const sent = this.signal(group, signal);
        if (sent && this.platform === "win32") { this.treeKills++; void sent.catch(() => {}).finally(() => { this.treeKills--; this.observe(); }); }
      } catch { /* Only an independent liveness observation releases ownership. */ }
    }
    if (signal === "SIGKILL" && this.platform === "win32") { this.killDue = true; if (this.tree) { this.endRead(); return; } }
    this.observe();
  }
  private monitor(): void { if (!this.poll && !this.done) { this.poll = setInterval(() => this.observe(), 100); this.poll.unref(); } }
  private observe(): void {
    if (this.done) return;
    for (const group of this.descendants) { try { if (!this.alive(group)) this.descendants.delete(group); } catch { /* unknown: still owned */ } }
    if (!this.exited) {
      if (this.platform === "win32") { if (!this.leaderExited) return; }
      else try { if (this.alive(this.pid)) return; } catch { return; }
      this.exited = true; this.released();
    }
    if (this.descendants.size || this.treeKills || this.tree?.length) return;
    this.done = true; clearInterval(this.poll); clearTimeout(this.escalation);
    for (const settle of this.waiting.splice(0)) settle();
  }
}

// Install before exit: a pipe may close first, or still contain the leader's last write after it exits.
// A descendant outside the group can retain the descriptor indefinitely.
export function drainOutput(...pipes: Readable[]): () => Promise<void> {
  const closed = Promise.all(pipes.map(pipe => new Promise<void>(resolve => { pipe.once("close", resolve); })));
  return () => new Promise<void>(resolve => {
    const timer = setTimeout(() => { for (const pipe of pipes) pipe.destroy(); resolve(); }, 500);
    timer.unref();
    void closed.then(() => { clearTimeout(timer); resolve(); });
  });
}

// Losing either direction of the protocol stops descendants immediately. The service's exited() can fail
// an accepted turn and release its lease, so it follows both the final protocol events and actual group exit.
export function ownProtocolProcess(child: ChildProcessWithoutNullStreams, clearDeadlines: () => void, endTransport: () => void, exited: () => void, processes?: () => Promise<ProcessRow[]>, platform: Platform = PLATFORM,
  treeKill: (pid: number, signal: NodeJS.Signals) => Promise<void> | void = defaultSignal("win32")) {
  const drain = drainOutput(child.stdout, child.stderr);
  let release!: () => void;
  const gone = new Promise<void>(resolve => { release = resolve; });
  // Windows: every stop (Stop, quit, a failure, the transport's end) asks the leader to end by closing its input, where
  // macOS sends SIGTERM; the stop's deadline then ends the tree.
  const signal = platform === "win32" ? (pid: number, sig: NodeJS.Signals) => {
    if (sig !== "SIGTERM") return treeKill(pid, sig);
    if (pid === child.pid && child.stdin.writable) child.stdin.end();
  } : undefined;
  const group = child.pid ? new OwnedGroup(child.pid, signal, undefined, release, processes, platform) : undefined;
  let ending = false;
  const end = () => {
    if (ending) return;
    ending = true; clearDeadlines();
    if (group) void group.stop(); else release();
    void drain().then(() => { endTransport(); return gone; }).then(exited);
  };
  child.stdin.on("error", end);
  child.stdout.once("end", end);
  child.once("error", end);
  child.once("exit", () => { group?.childExited(); end(); });
  const write = (line: string) => {
    // Rejecting a server request in the tail no longer needs a reply, but its following frames still count.
    if (ending) return;
    if (!child.stdin.writable) throw new Error("process_exited");
    child.stdin.write(line);
  };
  return { group, ending: () => ending, write };
}
