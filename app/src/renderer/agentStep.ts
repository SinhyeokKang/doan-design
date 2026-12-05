import type { AuthSnapshot } from "../main/agentAuth/ipc";
import type { Provider } from "../main/agentAuth/types";
import type { InstallResult } from "../main/installCommand";
import type { DoanApi } from "../preload";
import {
  authListView, installedAnnouncement, MAX_PASTE, pasteDialog, pasteSubmittable, stopDialog,
  type AuthCommand, type InstallState, type ProviderContext,
} from "./agentAuthView";
import { AgentSignIn } from "./agentSignIn";
import { canAdvance } from "./onboardingScene";

type Api = Pick<DoanApi, "readAgentAuth" | "onAgentAuth" | "checkAgentAuth" | "signInAgent" | "signOutAgent" | "cancelAgentSignIn" |
  "submitAgentSignInCode" | "openAgentSignInLink" | "onAgentSignInPrompt">;
export interface AgentStepDeps {
  api: Api;
  // main picks Terminal or the install page from the provider alone.
  openInstall(provider: Provider): Promise<InstallResult>;
  // Resolves false when the page could not be opened.
  openInstallPage(provider: Provider): Promise<boolean>;
  hasFocus(): boolean;
  changed(): void;
  // Kept across a renderer reload; agent-auth still names the window their owner.
  remember?(ids: readonly string[]): void;
  recall?(): string[];
  // Without one the step keeps a private controller and disposes it with itself.
  signIn?: AgentSignIn;
}
export type AgentDialog =
  | { kind: "stop"; provider: Provider; intent: "signIn" | "signOut" }
  | { kind: "paste"; provider: Provider; attemptId: string; value: string; submitting: boolean };
// seq makes a repeated request distinct, so the component acts on each one once.
export interface AgentStepState {
  // null: the account store is unreadable.
  auth: AuthSnapshot | null | undefined;
  contexts: Partial<Record<Provider, ProviderContext>>;
  dialog: AgentDialog | null;
  announcement: { text: string; seq: number } | null;
  focus: { target: "continue" | "paste"; provider?: Provider; seq: number } | null;
  install: InstallState | null;
  continuing: boolean;
}
type OwnState = Omit<AgentStepState, "auth" | "contexts">;

// Copilot's check spends a model request, so only its Retry checks.
const AUTO_CHECK = new Set(["unverified", "tools_missing", "tools_failed"]);

// The Agent step never judges readiness itself (authListView does), and cancels only attempts this renderer started.
export class AgentStepSession {
  private own: OwnState = { dialog: null, announcement: null, focus: null, install: null, continuing: false };
  private live = false;
  private stops: (() => void)[] = [];
  private seq = 0;
  private readonly signIn: AgentSignIn;
  private readonly owner: boolean;
  // A reply that opens a dialog is dropped when it lands after Back or Continue.
  private onStep = false;
  // Checked again when the window regains focus.
  private installs = new Set<Provider>();
  constructor(private readonly deps: AgentStepDeps) {
    this.owner = !deps.signIn;
    this.signIn = deps.signIn ?? new AgentSignIn({ api: deps.api, hasFocus: () => deps.hasFocus(), remember: ids => deps.remember?.(ids), recall: () => deps.recall?.() ?? [] });
  }

  get state(): AgentStepState {
    const contexts = this.signIn.state.contexts, install = this.own.install;
    return { ...this.own, auth: this.signIn.state.auth, contexts: install ? { ...contexts, [install.provider]: { ...contexts[install.provider], install } } : contexts };
  }

  // The wizard shows the rows for its whole life, so first-run announcements stay on its live region.
  start(): void {
    this.live = true;
    this.signIn.start();
    this.stops.push(this.signIn.subscribe(() => { this.followPaste(); this.followInstall(); this.deps.changed(); }), this.signIn.show({
      announce: (text, returning) => {
        this.announce(text);
        if (returning && canAdvance(this.signIn.state.auth ?? null)) this.focusOn("continue");
      },
      dialog: (provider, intent) => { if (this.onStep) this.set({ dialog: { kind: "stop", provider, intent } }); },
    }));
  }
  enter(): void {
    this.onStep = true;
    void this.signIn.read().then(() => {
      if (!this.live) return;
      for (const status of this.providers()) if (status.provider !== "copilot" && !status.attempt && !status.readiness.ready && AUTO_CHECK.has(status.readiness.cause)) void this.signIn.check(status.provider);
    });
  }
  dispose(): void {
    const dialog = this.own.dialog;
    if (dialog?.kind === "stop") this.signIn.cancelControl(dialog.provider, dialog.intent);
    this.live = false;
    for (const stop of this.stops.splice(0)) stop();
    if (this.owner) this.signIn.dispose();
  }
  view() { return authListView(this.signIn.state.auth, this.state.contexts, { autoCheck: true }); }
  canContinue(): boolean { return canAdvance(this.signIn.state.auth ?? null) && !this.own.continuing; }

  retryRead(): void { void this.signIn.read(); }
  // Only install returns check. Copilot is checked only while its cause is the CLI or its version, when a check spends
  // no request.
  windowFocused(): void {
    const installed = [...this.installs], request = this.installRequests;
    this.installs.clear();
    void this.signIn.read().then(() => {
      if (!this.live) return;
      for (const provider of installed) {
        const r = this.status(provider)?.readiness;
        if (provider !== "copilot" || (r && !r.ready && (r.cause === "cli_missing" || r.cause.startsWith("version_")))) void this.signIn.check(provider);
      }
      // While the cause stays, the row offers Check again. A request made meanwhile owns the row and has not been checked.
      const shown = this.own.install;
      if (shown && request === this.installRequests && !shown.checked && installed.includes(shown.provider)) this.set({ install: { ...shown, checked: true } });
    });
    this.signIn.windowFocused();
  }

  // Install, Update and Open install page return their request, so a caller can wait for its result.
  command(provider: Provider, command: AuthCommand): Promise<void> | void {
    if (!this.live) return;
    const attempt = this.status(provider)?.attempt;
    switch (command) {
      case "signIn": case "reauth": void this.signIn.signIn(provider); return;
      case "signOut": void this.signIn.signOut(provider); return;
      case "check": void this.signIn.checkAgain(provider); return;
      case "install": case "update": return this.install(provider);
      case "installPage": return this.installPage(provider);
      case "cancel": void this.signIn.cancel(provider); return;
      case "openLink": this.signIn.openLink(provider); return;
      case "pasteAddress":
        if (attempt?.kind !== "signIn") return;
        this.set({ dialog: { kind: "paste", provider, attemptId: attempt.id, value: "", submitting: false } });
        return;
      case "read": this.retryRead(); return;
      case "submitCode": case "dismiss": return;
    }
  }

  stopView() { const d = this.own.dialog; return d?.kind === "stop" ? stopDialog(d.provider, d.intent) : null; }
  pasteView() { return this.own.dialog?.kind === "paste" ? pasteDialog() : null; }
  pasteSubmittable(): boolean { const d = this.own.dialog; return d?.kind === "paste" && !d.submitting && pasteSubmittable(d.value); }
  // The field keeps the whole paste so a cut-off address is never submitted; the limit is shown instead.
  pasteTooLong(): boolean { const d = this.own.dialog; return d?.kind === "paste" && d.value.length > MAX_PASTE; }
  setPaste(value: string): void { const d = this.own.dialog; if (d?.kind === "paste") this.set({ dialog: { ...d, value } }); }
  async submitPaste(): Promise<void> {
    const d = this.own.dialog;
    if (d?.kind !== "paste" || !this.pasteSubmittable()) return;
    this.set({ dialog: { ...d, submitting: true } });
    const result = await this.signIn.submitCode(d.provider, d.attemptId, d.value);
    if (!this.live || this.own.dialog?.kind !== "paste") return;
    this.set({ dialog: null });
    this.focusOn("paste", d.provider);
    if (!result.ok) this.signIn.refuse(d.provider, result.reason, "signIn");
  }
  async confirmStop(): Promise<void> {
    const d = this.own.dialog;
    if (d?.kind !== "stop") return;
    this.set({ dialog: null });
    await (d.intent === "signIn" ? this.signIn.signIn(d.provider, true) : this.signIn.signOut(d.provider, true));
  }
  // A paste modal hands focus back to its Paste its address button.
  closeDialog(): void {
    const d = this.own.dialog;
    // A submitted address is answered before the modal goes, so a late reply cannot close a newer one.
    if (!d || (d.kind === "paste" && d.submitting)) return;
    this.set({ dialog: null });
    if (d.kind === "stop") this.signIn.cancelControl(d.provider, d.intent);
    if (d.kind === "paste") this.focusOn("paste", d.provider);
  }

  // Cancels this renderer's own sign-ins still running.
  async continue(): Promise<boolean> {
    if (!this.canContinue()) return false;
    this.set({ continuing: true });
    this.leave();
    await this.signIn.cancelOwned();
    if (this.live) this.set({ continuing: false });
    return true;
  }
  // Back keeps saved connections; only this renderer's running sign-ins are cancelled.
  async back(): Promise<void> { this.leave(); await this.signIn.cancelOwned(); }
  // A pending install result belongs to the step it was asked on.
  private leave(): void { this.onStep = false; this.installRequests++; if (this.own.dialog || this.own.install) this.set({ dialog: null, install: null }); }

  // An older install failure must not replace newer feedback.
  private installRequests = 0;
  private async install(provider: Provider): Promise<void> {
    const action = this.actionOf(provider);
    const request = this.request();
    const result = await this.deps.openInstall(provider).catch((): InstallResult => "failed");
    this.settleInstall(provider, action, request, result);
  }
  // The notice goes at once; focus recovery hands its focus to the row's button.
  private async installPage(provider: Provider): Promise<void> {
    const shown = this.own.install;
    if (shown?.provider !== provider) return;
    const request = this.request();
    const opened = await this.deps.openInstallPage(provider).catch(() => false);
    this.settleInstall(provider, shown.action, request, opened ? "page" : "pageFailed");
  }
  private request(): number {
    const request = ++this.installRequests;
    if (this.own.install) this.set({ install: null });
    return request;
  }
  private settleInstall(provider: Provider, action: InstallState["action"] | null, request: number, result: InstallResult): void {
    if (!this.live) return;
    // Only the latest result is shown on its row.
    if (result === "terminal" || result === "page") this.installs.add(provider);
    if (action && request === this.installRequests) this.set({ install: { provider, action, result, checked: false } });
  }
  private actionOf(provider: Provider): InstallState["action"] | null {
    const r = this.status(provider)?.readiness;
    return r && !r.ready ? (r.cause === "cli_missing" ? "install" : r.cause === "version_unsupported" ? "update" : null) : null;
  }
  // Only the next state is announced, once. An unreadable version, one Doan cannot run, or a CLI that went missing after
  // an update is not news of an install or update.
  private followInstall(): void {
    const shown = this.own.install, r = shown && this.status(shown.provider)?.readiness;
    if (!shown || !r || this.actionOf(shown.provider) === shown.action) return;
    const solved = r.ready || !(r.cause === "cli_missing" || r.cause.startsWith("version_"));
    this.own = { ...this.own, install: null };
    if (!solved) return;
    this.own = { ...this.own, announcement: { text: installedAnnouncement(shown.provider, shown.action), seq: ++this.seq } };
    if (canAdvance(this.signIn.state.auth ?? null)) this.own = { ...this.own, focus: { target: "continue", seq: ++this.seq } };
  }
  // Nothing is left to submit.
  private followPaste(): void {
    const d = this.own.dialog, auth = this.signIn.state.auth;
    if (d?.kind !== "paste" || !auth || auth.providers.some(p => p.provider === d.provider && p.attempt?.kind === "signIn" && p.attempt.id === d.attemptId)) return;
    this.own = { ...this.own, dialog: null, focus: { target: "paste", provider: d.provider, seq: ++this.seq } };
  }
  private announce(text: string): void { this.set({ announcement: { text, seq: ++this.seq } }); }
  private focusOn(target: "continue" | "paste", provider?: Provider): void { this.set({ focus: { target, ...(provider ? { provider } : {}), seq: ++this.seq } }); }
  private providers() { return this.signIn.state.auth?.providers ?? []; }
  private status(provider: Provider) { return this.providers().find(p => p.provider === provider); }
  private set(patch: Partial<OwnState>): void {
    this.own = { ...this.own, ...patch };
    this.deps.changed();
  }
}
