import type { AuthPromptEvent, AuthReason, AuthReply, AuthSnapshot } from "../main/agentAuth/ipc";
import type { Provider } from "../main/agentAuth/types";
import type { DoanApi } from "../preload";
import { cancelledAnnouncement, readyAnnouncements, replyEffect, signInToast, type ProviderContext } from "./agentAuthView";
import type { ControlConnectionAction } from "../main/controlOperations";
import { newerAuth, ownedSignIns } from "./onboardingScene";

type Api = Pick<DoanApi, "readAgentAuth" | "onAgentAuth" | "checkAgentAuth" | "signInAgent" | "signOutAgent" | "cancelAgentSignIn" |
  "submitAgentSignInCode" | "openAgentSignInLink" | "onAgentSignInPrompt">;
export interface AgentSignInDeps {
  api: Api;
  hasFocus(): boolean;
  // Kept across a renderer reload; agent-auth still names the window their owner.
  remember?(ids: readonly string[]): void;
  recall?(): string[];
}
// A refusal that needs the stop dialog asks the screen to open one.
export interface RowsConsumer {
  // returning: announced as the window came back to the front, not while it had focus.
  announce(text: string, returning: boolean): void;
  dialog(provider: Provider, intent: "signIn" | "signOut"): void;
}
export type SignInToast = ReturnType<typeof signInToast>;
export interface ConnectionControlResult { status: "completed" | "cancelled" | "blocked" | "failed"; data: unknown }
export interface AgentSignInState {
  // null: the account store is unreadable.
  auth: AuthSnapshot | null | undefined;
  contexts: Partial<Record<Provider, ProviderContext>>;
}

// The others open the default browser themselves; opening again showed a second sign-in page.
const AUTO_OPEN: readonly Provider[] = ["claude", "antigravity"];
// Codex prints its local callback server before the auth page; opening the server's address shows nothing useful.
function loopback(url: string): boolean {
  try { return ["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname); } catch { return false; }
}

// main sends a sign-in prompt to its owner window once, and a sign-in outlives the screen it started on, so this state
// lives here rather than in a component. Readiness is never judged here; agentAuthView reads the snapshot.
export class AgentSignIn {
  state: AgentSignInState = { auth: undefined, contexts: {} };
  private live = false;
  private stops: (() => void)[] = [];
  private listeners = new Set<() => void>();
  private toastListeners = new Set<(toast: SignInToast) => void>();
  // Only the latest one is told.
  private shown: RowsConsumer[] = [];
  private ownedIds: string[];
  private opened = new Set<string>();
  // A main event and an invoke reply have no guaranteed order, so a prompt cannot be judged until the reply lands.
  private starting = 0;
  private held: AuthPromptEvent[] = [];
  // Sign-ins this renderer started, until they settle: their ready change is announced at once.
  private ownedBy = new Map<Provider, string>();
  private cancelled = new Set<Provider>();
  // ended: a sign-in ended there, so the change is news even if the rows' screen has gone by then; a settled check is
  // not.
  private pending: { provider: Provider; text: string; ended: boolean }[] = [];
  private replyAttempt = new Map<Provider, string>();
  // A second entry can come before its snapshot shows the attempt.
  private checking = new Set<Provider>();
  private controlFlows = new Map<Provider, { intent: "signIn" | "signOut"; waiting(): void; cancel(): void; dispose(): void; result(): Promise<ConnectionControlResult> }>();
  constructor(private readonly deps: AgentSignInDeps) { this.ownedIds = deps.recall?.() ?? []; }

  start(): void {
    if (this.live) return;
    this.live = true;
    const { api } = this.deps;
    this.stops.push(api.onAgentAuth(snapshot => this.apply(snapshot)), api.onAgentSignInPrompt(event => this.prompted(event)));
  }
  dispose(): void {
    this.live = false;
    for (const flow of [...this.controlFlows.values()]) flow.dispose();
    for (const stop of this.stops.splice(0)) stop();
  }
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }
  show(rows: RowsConsumer): () => void {
    this.shown.push(rows);
    return () => { this.shown = this.shown.filter(item => item !== rows); };
  }
  onToast(listener: (toast: SignInToast) => void): () => void {
    this.toastListeners.add(listener);
    return () => { this.toastListeners.delete(listener); };
  }
  owned(): string[] { return [...this.ownedIds]; }

  async read(): Promise<void> {
    let snapshot: AuthSnapshot | null;
    try { snapshot = await this.deps.api.readAgentAuth(); } catch {
      // A failed call is not an unreadable store: a list already shown stays until the next read or event.
      snapshot = this.state.auth ? this.state.auth : null;
    }
    if (!this.live) return;
    if (snapshot === null) { this.set({ auth: null }); return; }
    this.apply(snapshot);
  }
  // Refreshes one provider’s public account state while coalescing concurrent checks.
  async check(provider: Provider): Promise<void> {
    if (!this.live || this.checking.has(provider)) return;
    this.checking.add(provider);
    const result = await this.settle(this.deps.api.checkAgentAuth(provider));
    this.checking.delete(provider);
    if (!result.ok) this.refuse(provider, result.reason, "signIn");
  }
  // An earlier refusal shown on the row no longer applies.
  checkAgain(provider: Provider): Promise<void> {
    this.context(provider, { reply: null });
    return this.check(provider);
  }
  async signIn(provider: Provider, stop = false): Promise<void> {
    if (!this.live) return;
    this.context(provider, { reply: null });
    this.starting++;
    const result = await this.settle(this.deps.api.signInAgent(provider, stop ? { stop: true } : {}));
    this.starting--;
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- dispose() can clear live while the sign-in call awaits
    if (!this.live) return;
    if (result.ok && "attemptId" in result) { this.ownedIds.push(result.attemptId); this.ownedBy.set(provider, result.attemptId); this.deps.remember?.(this.ownedIds); }
    const held = this.held;
    this.held = this.starting > 0 ? held.filter(event => !this.ownedIds.includes(event.attemptId)) : [];
    for (const event of held) if (this.ownedIds.includes(event.attemptId)) this.autoOpen(event);
    if (!result.ok) this.refuse(provider, result.reason, "signIn");
  }
  async signOut(provider: Provider, stop = false): Promise<void> {
    if (!this.live) return;
    this.context(provider, { reply: null });
    const result = await this.settle(this.deps.api.signOutAgent(provider, stop ? { stop: true } : {}));
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- dispose() can clear live while the sign-out call awaits
    if (this.live && !result.ok) this.refuse(provider, result.reason, "signOut");
  }
  // Cancels only the provider’s current sign-in attempt and reports its actual reply.
  async cancel(provider: Provider): Promise<void> {
    const attempt = this.status(provider)?.attempt;
    if (!this.live || attempt?.kind !== "signIn") return;
    this.cancelled.add(provider);
    await this.reply(provider, this.deps.api.cancelAgentSignIn(provider, attempt.id), "signIn");
  }

  // An inspected connection request reuses the visible sign-in flow and resolves only from its actual public state.
  control(provider: Provider, action: ControlConnectionAction, expectedGeneration: number): Promise<ConnectionControlResult> {
    const before = this.status(provider), revision = this.state.auth?.revision ?? 0;
    if (!this.live || !before || before.generation !== expectedGeneration) return Promise.resolve({ status: "blocked", data: { reason: "connection_changed" } });
    if (action === "cancel" && before.attempt?.kind !== "signIn") return Promise.resolve({ status: "blocked", data: { reason: "not_running" } });
    const existing = this.controlFlows.get(provider);
    if (existing) {
      if (action !== "cancel") return Promise.resolve({ status: "blocked", data: { reason: "busy" } });
      return this.cancel(provider).then(() => existing.result()).then(result => ({ status: result.status === "cancelled" ? "completed" : "blocked", data: result.data }));
    }
    const result: Promise<ConnectionControlResult> = new Promise(resolve => {
      let initiated = false, seenAttempt = false, waiting = false, finished = false, unsubscribe = () => {};
      const finish = (status: ConnectionControlResult["status"], data: unknown = this.status(provider) ?? null) => {
        if (finished) return; finished = true; clearTimeout(timer); unsubscribe(); this.controlFlows.delete(provider); resolve({ status, data });
      };
      const timer = setTimeout(() => finish("failed", { reason: "timeout", outcome: "unknown", provider: this.status(provider) ?? null }), 180000);
      this.controlFlows.set(provider, { intent: action === "signOut" ? "signOut" : "signIn", waiting: () => { waiting = true; },
        cancel: () => { if (waiting) finish("cancelled"); }, dispose: () => finish("failed", { reason: "renderer_lost", outcome: "unknown" }), result: () => result });
      const changed = () => {
        const current = this.status(provider); if (!current || finished) return;
        if (current.attempt) { seenAttempt = true; waiting = false; }
        const reply = this.state.contexts[provider]?.reply;
        if (reply) { finish("blocked", { reason: reply, provider: current }); return; }
        if (current.generation > expectedGeneration && (action === "signOut" ? current.phase === "disconnected" : current.phase === "connected")) { finish("completed"); return; }
        if (!initiated || waiting || current.attempt) return;
        if (action === "cancel") { finish("completed"); return; }
        if (action === "check" && !this.checking.has(provider) && (this.state.auth?.revision ?? 0) > revision) { finish(current.phase === "error" ? "failed" : "completed"); return; }
        if (seenAttempt) finish(current.phase === "error" ? "failed" : "cancelled");
      };
      unsubscribe = this.subscribe(changed);
      void (async () => {
        try {
          if (action === "signOut") await this.signOut(provider);
          else if (action === "check") await this.checkAgain(provider);
          else if (action === "cancel") await this.cancel(provider);
          else await this.signIn(provider);
          initiated = true; changed();
        } catch { finish("failed"); }
      })();
    });
    return result;
  }

  // Cancelling a Stop confirmation never changes an account or stops another provider attempt.
  cancelControl(provider: Provider, intent: "signIn" | "signOut"): void {
    const flow = this.controlFlows.get(provider); if (flow?.intent === intent) flow.cancel();
  }
  openLink(provider: Provider): void {
    const attempt = this.status(provider)?.attempt;
    if (!this.live || attempt?.kind !== "signIn") return;
    this.context(provider, { reply: null });
    void this.reply(provider, this.deps.api.openAgentSignInLink(provider, attempt.id), "signIn");
  }
  // The caller closes its paste modal first, then hands a refusal back through refuse.
  submitCode(provider: Provider, attemptId: string, code: string): Promise<AuthReply | { ok: false; reason: "invalid" }> {
    return this.settle(this.deps.api.submitAgentSignInCode(provider, attemptId, code));
  }
  // Saved connections and others' attempts stay.
  async cancelOwned(): Promise<void> {
    const auth = this.state.auth ?? null;
    await Promise.all(ownedSignIns(auth, this.ownedIds).map(({ provider, attemptId }) => this.settle(this.deps.api.cancelAgentSignIn(provider, attemptId))));
  }
  // Ready changes seen while the window was in the background are told once, on the rows or in a toast.
  windowFocused(): void {
    if (!this.live || this.pending.length === 0) return;
    const pending = this.pending.splice(0), rows = this.rows();
    if (rows) rows.announce(pending.map(item => item.text).join(". "), true);
    else for (const { provider, ended } of pending) if (ended) this.toast(signInToast(provider, true));
  }

  refuse(provider: Provider, reason: AuthReason, intent: "signIn" | "signOut"): void {
    if (!this.live) return;
    switch (replyEffect(reason)) {
      // A reply that lands after its screen went away opens nothing.
      case "dialog": {
        const flow = this.controlFlows.get(provider), rows = this.rows(); flow?.waiting();
        if (rows) rows.dialog(provider, intent); else flow?.cancel();
        return;
      }
      case "reread": void this.read(); return;
      case "show": {
        const attempt = this.status(provider)?.attempt;
        if (attempt) this.replyAttempt.set(provider, attempt.id);
        this.context(provider, { reply: reason });
      }
    }
  }

  private apply(incoming: AuthSnapshot): void {
    if (!this.live) return;
    const previous = this.state.auth ?? null;
    const next = newerAuth(previous, incoming);
    if (next === previous) return;
    const contexts = { ...this.state.contexts };
    const holder = next.providers.find(p => p.attempt && p.attempt.kind !== "check");
    const rows = this.rows();
    for (const status of next.providers) {
      const { provider, attempt } = status, old = previous?.providers.find(p => p.provider === provider);
      const ctx = { ...contexts[provider] };
      if (ctx.reply === "busy" && !holder) ctx.reply = null;
      if ((ctx.reply === "not_owner" || ctx.reply === "open_failed") && (attempt?.kind !== "signIn" || attempt.id !== this.replyAttempt.get(provider))) ctx.reply = null;
      if (old?.attempt?.kind === "signIn" && attempt?.kind !== "signIn" && status.error?.code === "sign_in_failed") ctx.failures = (ctx.failures ?? 0) + 1;
      if (status.readiness.ready) ctx.failures = 0;
      contexts[provider] = ctx;
      if (this.cancelled.has(provider) && attempt?.kind !== "signIn") {
        this.cancelled.delete(provider);
        if (rows && !status.readiness.ready && !status.error) rows.announce(cancelledAnnouncement(provider), false);
      }
    }
    this.set({ auth: next, contexts });
    // Announced with role=status when the window regains focus, which never raises the window. With no rows shown, only a
    // sign-in that ended is told, in a toast: a check that settles in the background is not news.
    const focused = this.deps.hasFocus();
    for (const status of next.providers) {
      const { provider } = status, old = previous?.providers.find(p => p.provider === provider);
      const [text] = readyAnnouncements(previous, { revision: next.revision, providers: [status] });
      const ended = old?.attempt?.kind === "signIn" && status.attempt?.kind !== "signIn";
      if (!rows) {
        if (ended && text) {
          if (focused) this.toast(signInToast(provider, true)); else this.pending.push({ provider, text, ended });
        } else if (ended && status.error) this.toast(signInToast(provider, false));
      } else if (text) {
        if (!focused) this.pending.push({ provider, text, ended });
        else if (this.ownedBy.has(provider)) rows.announce(text, false);
      }
      if (text) this.ownedBy.delete(provider);
    }
  }
  private prompted(event: AuthPromptEvent): void {
    if (!this.live) return;
    this.context(event.provider, { prompt: event.attemptId });
    if (this.ownedIds.includes(event.attemptId)) this.autoOpen(event);
    else if (this.starting > 0) this.held.push(event);
    // An attempt started elsewhere (the CLI, owned by this window too) gets its link opened by main.
  }
  private autoOpen(event: AuthPromptEvent): void {
    if (!AUTO_OPEN.includes(event.provider) || this.opened.has(event.attemptId) || loopback(event.url)) return;
    this.opened.add(event.attemptId);
    void this.reply(event.provider, this.deps.api.openAgentSignInLink(event.provider, event.attemptId), "signIn");
  }
  private async reply(provider: Provider, call: Promise<AuthReply>, intent: "signIn" | "signOut"): Promise<void> {
    const result = await this.settle(call);
    if (this.live && !result.ok) this.refuse(provider, result.reason, intent);
  }
  // A rejected IPC call reads like a forged one: the latest state is read again.
  private settle<T>(call: Promise<T>): Promise<T | { ok: false; reason: "invalid" }> {
    return call.catch(() => ({ ok: false as const, reason: "invalid" as const }));
  }
  private rows(): RowsConsumer | null { return this.shown.at(-1) ?? null; }
  private toast(toast: SignInToast): void { for (const listener of this.toastListeners) listener(toast); }
  private status(provider: Provider) { return this.state.auth?.providers.find(p => p.provider === provider); }
  private context(provider: Provider, patch: ProviderContext): void {
    this.set({ contexts: { ...this.state.contexts, [provider]: { ...this.state.contexts[provider], ...patch } } });
  }
  private set(patch: Partial<AgentSignInState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }
}

// sessionStorage survives a renderer reload. The key predates the controller, so a reload during first run still finds
// the ids saved before it.
const OWNED_KEY = "doan.onboarding.ownedSignIns";
function rememberOwned(ids: readonly string[]): void { try { sessionStorage.setItem(OWNED_KEY, JSON.stringify(ids)); } catch { /* reload case only */ } }
function recallOwned(): string[] {
  try { const value: unknown = JSON.parse(sessionStorage.getItem(OWNED_KEY) ?? "[]"); return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : []; } catch { return []; }
}

let shared: AgentSignIn | null = null;
export function agentSignIn(): AgentSignIn {
  if (!shared) {
    shared = new AgentSignIn({ api: window.doan, hasFocus: () => document.hasFocus(), remember: rememberOwned, recall: recallOwned });
    shared.start();
  }
  return shared;
}
