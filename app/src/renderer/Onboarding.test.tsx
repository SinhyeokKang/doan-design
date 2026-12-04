import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { pasteDialog, stopDialog, type Notice, type ProviderView } from "./agentAuthView";
import { authStatus } from "../main/agentAuth/state";
import type { AuthAttempt, AuthState, Provider } from "../main/agentAuth/types";
import { providerView } from "./agentAuthView";
import { AgentFooter, cancelledNotice, firstUsable, focusLost, NoticeView, PasteDialog, ProjectChoice, openOverlay, recoveryControl, ProjectScreen, projectFocusTarget, projectNotice, projectNoticeActions, ProviderRow, sceneMover, SceneScroll, SetupSteps, StopDialog, Welcome, type ProjectScreenProps } from "./Onboarding";
import type { ProjectStepState } from "./projectStep";

const noop = () => {};
const base: ProviderView = { provider: "claude", name: "Claude Code", detail: "Anthropic", detailRole: null, button: null, helper: null, notice: null, paste: null, signOut: null };

// The wordmark, the two-line heading and Get started on the white panel, then the buddies' group photo running off the bottom
// edge. No Doany, no WebGL, no atmosphere and no accent, whatever buddy is saved.
test("Welcome: wordmark, two-line heading, the lg Get started button with an arrow, then the group photo", () => {
  // React's server render adds a preload link for the image ahead of the markup.
  const html = renderToStaticMarkup(<Welcome start={noop} />).replace(/^<link rel="preload" as="image" href="buddies\/group\/group.png"\/>/, "");
  expect(html).toMatch(/^<div class="ob-welcome-main"><div class="ob-welcome-copy"><div class="ob-wordmark">Doan<\/div><h1 tabindex="-1">A place for your next idea.<br\/>Bring it to life on canvas.<\/h1><div class="ob-welcome-action"><button type="button" class="doan-button" data-ui-variant="prominent" data-ui-size="lg">Get started<svg[^>]*aria-hidden="true"[^>]*>.*<\/svg><\/button><\/div><\/div><div class="ob-welcome-photo"><img src="buddies\/group\/group.png" alt="Doan’s five buddies, Doany, Puri, Dungdung, Popo and Dori, huddled together"\/><\/div><\/div>$/);
  expect(html).not.toMatch(/ob-atmosphere|<canvas|class="doany"|buddy-shadow/);
  expect(html).not.toMatch(/…|\.\.\./);
});

// The words sit 24 under the chrome at 780 and above, 16 at the 600 minimum, linear between. The photo's box starts 43 under
// Get started, centred, 960 wide at 780 and 540 at 600, cut at the bottom and past the window's width at the sides.
test("Welcome lays out the words at the top and bleeds the photo off the bottom", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
  expect(css).toContain(".ob-welcome .ob-scene { max-width: none; padding: 0; align-items: stretch; }");
  expect(css).toContain(".ob-welcome-main { flex: 1; display: flex; flex-direction: column; }");
  expect(css).toContain(".ob-welcome-copy { display: flex; flex-direction: column; align-items: center; padding: clamp(16px, calc(16px + (100vh - 600px) * 8 / 180), 24px) var(--space-6) 0; text-align: center; }");
  expect(css).toMatch(/\.ob-wordmark \{ margin-bottom: var\(--space-4\);/);
  expect(css).toContain(".ob-welcome-action { margin-top: var(--space-6); text-align: center; }");
  expect(css).toContain(".ob-welcome-photo { position: relative; flex: 1 0 0; min-height: 0; margin-top: 43px; overflow: hidden; container-type: size; }");
  // At most 1.4 times the window's width, so the eyes (14.9%–84.9% across) stay in a tall, narrow window; past that the
  // photo keeps to the bottom edge with the height that showed when the cap began.
  expect(css).toContain(".ob-welcome-photo img { position: absolute; top: max(0px, calc(100cqh - (140cqw + 46.5px) / 2.44186)); left: 50%; width: min(calc(244.186cqh - 46.5px), 140cqw); max-width: none; height: auto; transform: translateX(-50%); }");
  expect(css).not.toMatch(/ob-atmosphere|onboarding-grain|ob-welcome-main::after/);
});

// showModal() first focuses the dialog's first control; a heading focused a frame later leaves a frame in which its focus
// ring can paint.
test("the overlay opens with its heading focused in the same task as showModal", () => {
  const calls: string[] = [];
  const dialog = { open: false, showModal() { calls.push("showModal"); this.open = true; } };
  const heading = { focus() { calls.push("focus heading"); } };
  openOverlay(dialog, heading);
  expect(calls).toEqual(["showModal", "focus heading"]);
  openOverlay(dialog, heading);
  expect(calls).toEqual(["showModal", "focus heading"]);
  openOverlay({ open: false, showModal() { calls.push("showModal without heading"); } }, null);
  expect(calls.at(-1)).toBe("showModal without heading");
});

test("the setup steps are the shell capsule drawn with sm buttons: current is aria-current, a done step shows a check and goes back", () => {
  const buddy = renderToStaticMarkup(<SetupSteps scene="buddy" canProject={false} busy={false} go={noop} />);
  expect(buddy).toMatch(/^<nav class="ob-steps" aria-label="Setup steps">/);
  expect(buddy).toContain('<button type="button" class="doan-button current" data-ui-size="sm" data-ui-variant="subtle" aria-current="step">1 <span>Buddy</span></button>');
  // Agent needs nothing to go forward from Buddy; Project needs a ready agent.
  expect(buddy).toContain('<button type="button" class="doan-button" data-ui-size="sm" data-ui-variant="ghost">2 <span>Agent</span></button>');
  expect(buddy).toContain('<button type="button" class="doan-button" data-ui-size="sm" data-ui-variant="ghost" disabled="">3 <span>Project</span></button>');
  const agent = renderToStaticMarkup(<SetupSteps scene="agent" canProject={false} busy={false} go={noop} />);
  expect(agent).toContain('<button type="button" class="doan-button" data-ui-size="sm" data-ui-variant="ghost" aria-label="Buddy, completed"><span aria-hidden="true">✓</span> <span>Buddy</span></button>');
  expect(agent).toContain('aria-current="step">2 <span>Agent</span></button>');
  expect(agent).toContain('<button type="button" class="doan-button" data-ui-size="sm" data-ui-variant="ghost" disabled="">3 <span>Project</span></button>');
  expect(renderToStaticMarkup(<SetupSteps scene="agent" canProject busy={false} go={noop} />)).toContain('data-ui-variant="ghost">3 <span>Project</span></button>');
  const project = renderToStaticMarkup(<SetupSteps scene="project" canProject busy={false} go={noop} />);
  expect(project).toContain('aria-label="Buddy, completed"><span aria-hidden="true">✓</span> <span>Buddy</span></button>');
  expect(project).toContain('<button type="button" class="doan-button" data-ui-size="sm" data-ui-variant="ghost" aria-label="Agent, completed"><span aria-hidden="true">✓</span> <span>Agent</span></button>');
  expect(project).toContain('aria-current="step">3 <span>Project</span></button>');
  const busy = renderToStaticMarkup(<SetupSteps scene="project" canProject busy go={noop} />);
  expect(busy).toMatch(/aria-label="Buddy, completed" disabled=""/);
  expect(busy).toMatch(/aria-label="Agent, completed" disabled=""/);
});

test("a provider row: mark, name, account line and its sm button; Connected is disabled with its accessible name", () => {
  const html = renderToStaticMarkup(<ProviderRow view={{ ...base, detail: "ada@example.com", button: { command: "signIn", label: "Connected", variant: "prominent", disabled: true, ariaLabel: "Connected to Claude Code" } }} run={noop} />);
  expect(html).toContain('<span class="ob-provider-mark" aria-hidden="true"><img src="provider-logos/claude.png" alt=""/></span>');
  expect(html).toContain('<div class="ob-provider-label"><strong>Claude Code</strong><span class="selectable">ada@example.com</span></div>');
  expect(html).toContain('<button type="button" class="doan-button" data-ui-variant="prominent" data-ui-size="sm" data-command="signIn" aria-label="Connected to Claude Code" disabled="">Connected</button>');
  expect(renderToStaticMarkup(<ProviderRow view={{ ...base, provider: "codex", name: "Codex", detail: null }} run={noop} />)).toContain('<div class="ob-provider-label"><strong>Codex</strong></div>');
});

test("a button note is shown next to its button, not only in the accessible name", () => {
  const html = renderToStaticMarkup(<ProviderRow view={{ ...base, provider: "copilot", name: "GitHub Copilot", button: { command: "check", label: "Check again", variant: "prominent", disabled: false, ariaLabel: "Retry checking GitHub Copilot, uses one Copilot request", note: "Uses one Copilot request" } }} run={noop} />);
  expect(html).toContain('<span class="ob-button-note">Uses one Copilot request</span><button type="button" class="doan-button"');
});

test("a busy or not_owner detail line is a status", () => {
  const html = renderToStaticMarkup(<ProviderRow view={{ ...base, detail: "Finish this sign-in in the window that started it.", detailRole: "status" }} run={noop} />);
  expect(html).toContain('<span class="selectable" role="status">Finish this sign-in in the window that started it.</span>');
});

test("a progress notice puts the spinner in the icon slot and is a status; an error leads with the alert icon; only the overlay's notice takes the panel", () => {
  const progress: Notice = { role: "status", spinner: true, title: "Finish signing in to Claude Code", body: "Complete sign-in in your browser, then return here.", actions: [
    { command: "cancel", label: "Cancel", variant: "subtle", disabled: false }, { command: "openLink", label: "Open again", variant: "subtle", disabled: false }] };
  const html = renderToStaticMarkup(<NoticeView notice={progress} run={noop} />);
  expect(renderToStaticMarkup(<NoticeView panel notice={progress} run={noop} />)).toMatch(/^<div class="doan-notice doan-panel stacked" role="status"/);
  // The actions sit inside the notice; two or more stack on their own row (DESIGN 'Notices'), and a subtle action on the inset
  // fill is panel there.
  expect(html).toBe('<div class="doan-notice stacked" role="status" tabindex="-1"><span class="doan-spinner doan-alert-icon" aria-hidden="true"></span><span class="ob-notice-text selectable"><strong class="ob-notice-title">Finish signing in to Claude Code</strong><span class="ob-notice-body">Complete sign-in in your browser, then return here.</span></span>'
    + '<div class="ob-notice-actions"><button type="button" class="doan-button" data-ui-variant="panel" data-ui-size="sm" data-command="cancel">Cancel</button><button type="button" class="doan-button" data-ui-variant="panel" data-ui-size="sm" data-command="openLink">Open again</button></div></div>');
  // On first run's white panel notice a subtle action keeps subtle.
  expect(renderToStaticMarkup(<NoticeView panel notice={progress} run={noop} />)).toContain('data-ui-variant="subtle" data-ui-size="sm" data-command="cancel"');
  const error = renderToStaticMarkup(<NoticeView notice={{ role: "alert", spinner: false, body: "Sign-in didn’t finish. Try again.", actions: [{ command: "signIn", label: "Sign in", variant: "prominent", disabled: false }] }} run={noop} />);
  expect(error).toMatch(/^<div class="doan-notice error" role="alert" tabindex="-1"><svg[^>]*class="lucide lucide-circle-alert[^"]* doan-alert-icon" aria-hidden="true">/);
  // One action sits inline at the notice's end; a prominent action stays prominent.
  expect(error).toContain('<span class="ob-notice-text selectable"><span class="ob-notice-body">Sign-in didn’t finish. Try again.</span></span><div class="ob-notice-actions"><button type="button" class="doan-button" data-ui-variant="prominent" data-ui-size="sm" data-command="signIn">Sign in</button></div></div>');
  expect(error).not.toContain("ob-state-actions");
  // The note stays under the notice.
  const noted = renderToStaticMarkup(<NoticeView notice={{ ...progress, note: "Your project selection stays here." }} run={noop} />);
  expect(noted).toMatch(/<\/div><\/div><p class="ob-provider-help">Your project selection stays here\.<\/p>$/);
});

test("Antigravity's paste line sits under the notice, outside its button row", () => {
  const html = renderToStaticMarkup(<ProviderRow view={{ ...base, provider: "antigravity", name: "Antigravity", notice: { role: "status", spinner: true, title: "Finish signing in to Antigravity", actions: [] },
    paste: { prompt: "Browser page didn’t load?", button: { command: "pasteAddress", label: "Paste its address", variant: "ghost", disabled: false } } }} run={noop} />);
  expect(html).toMatch(/<\/div><p class="ob-page-help">Browser page didn’t load\? <button type="button" class="doan-button" data-ui-variant="ghost" data-ui-size="sm" data-command="pasteAddress" data-paste="antigravity">Paste its address<\/button><\/p>/);
});

test("the footer: Back with arrow-left on the left, Continue with arrow-right disabled until ready", () => {
  const html = renderToStaticMarkup(<AgentFooter canContinue={false} busy={false} back={noop} next={noop} />);
  expect(html).toMatch(/^<div class="ob-footer"><button type="button" class="doan-button" data-ui-variant="subtle"><svg[^>]*lucide-arrow-left[^>]*>.*?<\/svg>Back<\/button><button type="button" class="doan-button" data-ui-variant="prominent" disabled="" data-continue="">Continue<svg[^>]*lucide-arrow-right/);
  expect(renderToStaticMarkup(<AgentFooter canContinue busy={false} back={noop} next={noop} />)).not.toContain('disabled=""');
});

type DialogProps = { onKeyDown: (event: unknown) => void; onCancel: (event: unknown) => void };
const keyEvent = (key: string) => ({ key, nativeEvent: { isComposing: false }, preventDefault: vi.fn(), stopPropagation: vi.fn() });

// While the address is submitted the field turns read-only (not disabled, so focus stays where Enter left it), Cancel dims and
// Submit keeps its fill, busy with the spinner inside.
test("the paste modal while submitting: a read-only field, a dimmed Cancel and a busy Submit, none natively disabled", () => {
  const html = renderToStaticMarkup(<PasteDialog view={pasteDialog()} value="https://example.com/cb" submittable={false} tooLong={false} busy change={noop} submit={noop} close={noop} />);
  expect(html).toMatch(/<input class="doan-input"[^>]*readOnly=""[^>]*\/>/);
  expect(html).not.toMatch(/<input[^>]*disabled=""/);
  expect(html).toContain('<button type="button" class="doan-button" data-ui-variant="subtle" aria-disabled="true" data-disabled="">Cancel</button>');
  expect(html).toContain('<button type="submit" class="doan-button" data-ui-variant="prominent" aria-disabled="true" aria-busy="true"><span class="doan-spinner" aria-hidden="true"></span>Submit</button>');
});

test("the paste modal: one bounded input, Cancel and Submit; Escape closes only the modal", () => {
  const close = vi.fn();
  const html = renderToStaticMarkup(<PasteDialog view={pasteDialog()} value="" submittable={false} tooLong={false} busy={false} change={noop} submit={noop} close={close} />);
  expect(html).not.toContain("maxLength");
  expect(html).not.toContain("too long");
  expect(html).toContain('<input class="doan-input" aria-label="Page address" placeholder="Page address from your browser" spellCheck="false" autofocus="" value=""/>');
  expect(html).toContain('<div class="doan-dialog-actions"><button type="button" class="doan-button" data-ui-variant="subtle">Cancel</button><button type="submit" class="doan-button" data-ui-variant="prominent" disabled="">Submit</button></div>');
  const element = PasteDialog({ view: pasteDialog(), value: "", submittable: false, tooLong: false, busy: false, change: noop, submit: noop, close }) as ReactElement<DialogProps>;
  const escape = keyEvent("Escape");
  element.props.onKeyDown(escape);
  expect(escape.preventDefault).toHaveBeenCalled();
  expect(escape.stopPropagation).toHaveBeenCalled();
  expect(close).toHaveBeenCalledTimes(1);
  element.props.onKeyDown(keyEvent("a"));
  expect(close).toHaveBeenCalledTimes(1);
});

test("the stop dialog is an alertdialog with Cancel and the confirm verb on the right", () => {
  const html = renderToStaticMarkup(<StopDialog view={stopDialog("claude", "signOut")} busy={false} confirm={noop} close={noop} />);
  expect(html).toMatch(/^<dialog class="doan-dialog doan-scroll" data-ui-size="compact" role="alertdialog" aria-labelledby="ob-stop-title"/);
  expect(html).toContain('<h3 class="doan-dialog-title" id="ob-stop-title">Stop Claude Code conversations?</h3>');
  expect(html).toContain('<button type="button" class="doan-button" data-ui-variant="subtle" autofocus="">Cancel</button><button type="button" class="doan-button" data-ui-variant="prominent" data-consent="">Stop and sign out</button>');
  const close = vi.fn();
  const element = StopDialog({ view: stopDialog("claude", "signIn"), busy: false, confirm: noop, close }) as ReactElement<DialogProps>;
  element.props.onKeyDown(keyEvent("Escape"));
  expect(close).toHaveBeenCalledTimes(1);
});

test("forward and back leave the Agent step only after its own sign-ins are cancelled, and only if the scene did not change meanwhile", async () => {
  let generation = 0;
  const moves: string[] = [];
  let releaseBack: () => void = () => {};
  const agents = { continue: vi.fn(async () => true), back: vi.fn(() => new Promise<void>(resolve => { releaseBack = resolve; })) };
  const mover = sceneMover(agents, event => { moves.push(event.type); generation++; }, () => generation);
  mover.back();
  mover.forward();
  await Promise.resolve(); await Promise.resolve();
  expect(agents.continue).toHaveBeenCalledTimes(1);
  expect(moves).toEqual(["continue"]);
  releaseBack();
  await Promise.resolve(); await Promise.resolve();
  expect(moves).toEqual(["continue"]);
  const refused = sceneMover({ continue: vi.fn(async () => false), back: vi.fn(async () => {}) }, event => moves.push(event.type), () => 0);
  refused.forward();
  await Promise.resolve(); await Promise.resolve();
  expect(moves).toEqual(["continue"]);
});

test("an over-long paste shows the limit line and keeps Submit disabled", () => {
  const html = renderToStaticMarkup(<PasteDialog view={pasteDialog()} value={"x".repeat(16385)} submittable={false} tooLong busy={false} change={noop} submit={noop} close={noop} />);
  // The shared inline error with its icon, grouped with the field 8px under it (no negative margin).
  expect(html).toMatch(/<div class="field-group"><input class="doan-input"[^>]*\/><p class="settings-msg error" role="alert"><svg[^>]*class="[^"]*doan-alert-icon[^"]*"[^>]*>.*?<\/svg><span>This address is too long to submit\.<\/span><\/p><\/div>/);
  expect(html).toMatch(/<button type="submit"[^>]* disabled="">Submit<\/button>/);
});

// Rows as agent-auth's own DTOs make them, before and after the snapshot that follows a command.
function row(provider: Provider, state: Omit<Partial<AuthState>, "attempt"> & { attempt?: Partial<AuthAttempt> & { kind: AuthAttempt["kind"] } | null }, ctx = {}) {
  const account = { id: "a", workspace: "w", email: "ada@example.com" };
  const full: AuthState = {
    provider, generation: 1, verified: false, expired: false, connection: null, error: null, phase: "disconnected", ...state,
    attempt: state.attempt ? { id: "a1", owner: 7, cancelled: false, ...state.attempt } : null,
  };
  if (state.connection === undefined && state.verified !== undefined) full.connection = { provider, connectionId: "c", profile: provider, account };
  return providerView(authStatus(full, { cli: "found", version: "supported", tools: (state as { tools?: "ready" | "failed" }).tools ?? "ready" }, 1), ctx);
}

test("Sign in replaced by the waiting notice hands focus to Cancel", () => {
  expect(firstUsable(row("claude", {}))).toBe("signIn");
  expect(firstUsable(row("claude", { phase: "signingIn", attempt: { kind: "signIn" } }))).toBe("cancel");
});

test("Retry disabled while its check runs leaves no control, so focus goes to the heading", () => {
  expect(firstUsable(row("codex", { phase: "connected", verified: false }))).toBe("check");
  expect(firstUsable(row("codex", { phase: "checking", verified: false, attempt: { kind: "check" } }))).toBeNull();
});

test("Check again disabled while its check runs hands focus to the row's notice", () => {
  const failed = providerView(authStatus({ provider: "codex", generation: 1, verified: true, expired: false, phase: "checking", error: null,
    connection: { provider: "codex", connectionId: "c", profile: "codex", account: { id: "a", workspace: "w" } }, attempt: { id: "k", owner: 7, cancelled: false, kind: "check" } },
  { cli: "found", version: "supported", tools: "failed" }, 1));
  expect(failed.notice?.actions.every(b => b.disabled)).toBe(true);
  expect(firstUsable(failed)).toBe("notice");
});

test("Cancel disabled while cancelling hands focus to the row's notice", () => {
  expect(firstUsable(row("grok", { phase: "signingIn", attempt: { kind: "signIn", cancelled: true } }, { prompt: "a1" }))).toBe("notice");
});

test("after Stop and sign in, the new attempt's Cancel takes focus from the removed Sign in again", () => {
  expect(firstUsable(row("claude", { phase: "signingIn", attempt: { kind: "signIn" } }, { prompt: "a1" }))).toBe("cancel");
});

test("focus is recovered only when it was lost, never taken from where the user moved it", () => {
  const node = (connected: boolean, disabled: boolean) => ({ isConnected: connected, matches: (selector: string) => selector === ":disabled" && disabled });
  const watched = node(true, false);
  expect(focusLost(watched, watched)).toBe("keep");
  expect(focusLost(null, node(false, false))).toBe("recover");
  const disabled = node(true, true);
  expect(focusLost(disabled, disabled)).toBe("recover");
  expect(focusLost(null, watched)).toBe("recover");
  expect(focusLost(node(true, false), node(false, false))).toBe("release");
});

const on: ProjectScreenProps["on"] = new Proxy({} as ProjectScreenProps["on"], { get: () => noop });
const base2: ProjectStepState = { phase: { kind: "choose" }, url: "", inspectedUrl: null, error: null, listChoice: null };
const screen = (state: Partial<ProjectStepState>, props: Partial<ProjectScreenProps> = {}) => renderToStaticMarkup(<ProjectScreen state={{ ...base2, ...state }} busy={false} agentReady projects={[]} home="/Users/ada" urlValid={false} heading={noop} on={on} {...props} />);

test("Choose your project: local folder card, divider, URL field and a disabled Open doan", () => {
  const html = screen({});
  expect(html).toMatch(/<input[^>]*aria-label="GitHub repository URL"[^>]*spellCheck="false"/);
  expect(html).toContain('<h2 tabindex="-1">Choose your project</h2><p>Start with a folder on your Mac, or a GitHub repository.</p>');
  // New folder follows Choose folder in one row (and in Tab order), both subtle sm, without an ellipsis.
  expect(html).toMatch(/<div class="doan-panel ob-local-option"><span class="ob-folder-icon"><svg[^>]*lucide-folder[^>]*>.*?<\/svg><\/span><div><strong>Use a folder on your Mac<\/strong><p>Choose a project folder you already have, or create a new one\.<\/p><\/div><div class="ob-local-actions"><button type="button" class="doan-button" data-ui-variant="subtle" data-ui-size="sm">Choose folder<\/button><button type="button" class="doan-button" data-ui-variant="subtle" data-ui-size="sm" data-new-folder="">New folder<\/button><\/div><\/div>/);
  expect(html).toContain('<div class="ob-divider"><span>or use GitHub</span></div><label class="ob-field-label" for="ob-project-url">Repository URL</label>');
  expect(html).toMatch(/<div class="ob-url-action"><button type="button" class="doan-button" data-ui-variant="prominent" data-ui-size="sm" disabled="">Find repository<svg/);
  expect(html).toMatch(/data-ui-variant="prominent" disabled="" data-consent="">Open Doan<svg/);
  expect(html).not.toContain("Your projects");
  expect(html).not.toMatch(/…/);
});

test("Your projects lists registered projects with the sidebar thumbnail rule", () => {
  const html = screen({ listChoice: "/Users/ada/code/doan-design" }, { projects: ["/Users/ada/code/doan-design"] });
  expect(html).toContain('<div class="ob-field-label">Your projects</div>');
  // The shared choice card: radio, thumbnail, then text; no check at the end.
  expect(html).toContain('<div role="radiogroup" aria-label="Your projects" class="ob-choice-list"><label class="doan-panel ob-choice"><input type="radio" name="Your projects" checked=""/><span class="ob-radio" aria-hidden="true"></span><span class="shell-thumbnail onboarding-thumbnail hue-indigo" aria-hidden="true">D</span><span class="ob-choice-text"><strong>doan-design</strong><small>~/code/doan-design</small></span></label></div>');
  expect(html).not.toMatch(/ob-choice-list.*lucide-check/);
  expect(html).toContain('data-ui-size="sm">Use this folder</button>');
});

test("an invalid URL marks the field and keeps Find repository disabled; an access failure offers Retry inside its notice", () => {
  const invalid = screen({ url: "github.com/acme", error: { code: "invalid_url" } });
  expect(invalid).toContain('aria-invalid="true" aria-describedby="ob-project-error"');
  expect(invalid).toContain('role="alert" tabindex="-1" id="ob-project-error"');
  expect(invalid).toContain("Enter a GitHub repository URL, such as https://github.com/owner/repository.");
  expect(invalid).toContain('<div class="ob-state-actions"><button type="button" class="doan-button" data-ui-variant="subtle" data-ui-size="sm">Choose local folder</button><button type="button" class="doan-button" data-ui-variant="prominent" data-ui-size="sm" disabled="">Find repository</button></div>');
  const access = screen({ url: "https://github.com/acme/private-studio", error: { code: "access_failed" } });
  expect(access).toContain('<strong class="ob-notice-title">Couldn’t access this repository</strong><span class="ob-notice-body">Check your account and repository access with gh auth login, then try again.</span>');
  // Both recoveries sit inside the notice, stacked at its end and sm, at one weight (first run's white notice: subtle).
  expect(access).toMatch(/<div class="doan-notice error doan-panel stacked ob-project-notice" role="alert" tabindex="-1" id="ob-project-error"><svg[^>]*>.*?<\/svg><span class="ob-notice-text selectable"><strong class="ob-notice-title">Couldn’t access this repository<\/strong><span class="ob-notice-body">[^<]*<\/span><\/span><div class="ob-notice-actions"><button type="button" class="doan-button" data-ui-variant="subtle" data-ui-size="sm">Choose local folder<\/button><button type="button" class="doan-button" data-ui-variant="subtle" data-ui-size="sm" data-consent="">Retry<\/button><\/div><\/div>/);
  expect(access).not.toContain("ob-recovery");
  expect(access).not.toContain("ob-state-actions");
  // An unreachable repository keeps the screen to the URL and its recovery.
  expect(access).not.toContain("Use a folder on your Mac");
  expect(access).not.toContain("New folder");
});

test("looking for a repository shows a status with Cancel", () => {
  const html = screen({ url: "https://github.com/acme/studio", phase: { kind: "inspecting", url: "https://github.com/acme/studio" } });
  expect(html).toContain('<div class="doan-notice doan-panel ob-project-notice" role="status" tabindex="-1"><span class="doan-spinner doan-alert-icon" aria-hidden="true"></span><span class="selectable"><strong class="ob-notice-title">Checking repository</strong><span class="ob-notice-body">https://github.com/acme/studio</span></span></div>');
  expect(html).toContain('readOnly=""');
  expect(html).toContain('data-ui-size="sm">Cancel</button>');
});

test("an edited URL asks to be checked again", () => {
  const changed = screen({ url: "https://github.com/acme/another", inspectedUrl: "https://github.com/acme/studio" });
  expect(changed).toContain('<p class="ob-provider-help">Check this URL before choosing a local folder or cloning.</p><div class="ob-state-actions"><button type="button" class="doan-button" data-ui-variant="subtle" data-ui-size="sm">Choose local folder</button><button type="button" class="doan-button" data-ui-variant="prominent" data-ui-size="sm">Find repository</button></div>');
});

test("an existing checkout: Already on your Mac, the chosen card and Use this folder", () => {
  const html = screen({ url: "https://github.com/acme/doan-design", phase: { kind: "candidates", inspectionId: "i", url: "https://github.com/acme/doan-design", candidates: [{ path: "/Users/ada/code/doan-design", changes: [] }], choice: "/Users/ada/code/doan-design" } });
  expect(html).toContain('<h2 tabindex="-1">Already on your Mac</h2><p>This GitHub repository matches a local project.</p>');
  expect(html).toMatch(/<div class="doan-panel ob-chosen"><span class="shell-thumbnail onboarding-thumbnail hue-indigo" aria-hidden="true">D<\/span><div><strong>doan-design<\/strong><p class="ob-path selectable">~\/code\/doan-design<\/p><\/div><svg/);
  expect(html).toContain('<p class="ob-fine">Use your existing files and current branch.</p>');
  expect(html).toContain('>Choose another folder</button><button type="button" class="doan-button" data-ui-variant="subtle" data-ui-size="sm">Edit repository URL</button>');
  expect(html).toMatch(/data-ui-variant="prominent" data-consent="">Use this folder<svg/);
});

test("repositories inside a picked folder are radio cards; a URL never shows a checkout list or branch rows", () => {
  const html = screen({ phase: { kind: "candidates", inspectionId: "i", url: null, candidates: [{ path: "/a/s", changes: [] }, { path: "/b/t", changes: [] }], choice: "/b/t" } });
  expect(html.match(/type="radio"/g)).toHaveLength(2);
  expect(html).not.toContain("Choose a local folder for this repository.");
  const url = screen({ url: "https://github.com/acme/s", phase: { kind: "candidates", inspectionId: "i", url: "https://github.com/acme/s", candidates: [{ path: "/a/s", changes: [] }], choice: "/a/s" } });
  expect(url).not.toContain('type="radio"');
  expect(url).not.toContain("lucide-git-branch");
  expect(url).toContain('<div class="doan-panel ob-chosen">');
});


test("a folder that needs setup asks before writing", () => {
  const html = screen({ phase: { kind: "setup", inspectionId: "i", url: null, path: "/Users/ada/plain", changes: [".doan/config.json"] } });
  expect(html).toContain('<section class="ob-setup flat" aria-labelledby="ob-setup-title"><h2 class="ob-field-label" id="ob-setup-title">Set up this folder for Doan</h2>');
  expect(html).not.toContain("Doan will add its project configuration");
  expect(html).toContain('data-ui-size="sm" data-consent="">Set up and continue</button>');
});

test("clone: Save to with Change, progress with Cancel, cleanup with everything held, cancelled with Retry", () => {
  const clone = { url: "https://github.com/acme/studio", destination: "/Users/ada/code/studio" };
  const plan = screen({ url: clone.url, phase: { kind: "clone", ...clone, inspectionId: "i" } });
  expect(plan).toContain('<h2 tabindex="-1">Clone repository</h2><p>Bring this project onto your Mac.</p>');
  expect(plan).toContain('<div class="ob-field-label ob-spaced">Save to</div><div class="doan-panel ob-destination"><span class="shell-thumbnail onboarding-thumbnail hue-');
  expect(plan).toContain('<div class="ob-destination-name"><strong>studio</strong><p class="ob-path selectable">~/code/studio</p></div><button type="button" class="doan-button" data-ui-variant="subtle" data-ui-size="sm">Change</button>');
  expect(plan).toMatch(/data-ui-variant="prominent" data-consent="" aria-describedby="ob-clone-storage-note">Clone and continue<svg/);
  const cloning = screen({ phase: { kind: "cloning", ...clone, operationId: "o", cancelling: false } }, { busy: true });
  expect(cloning).toContain('<strong class="ob-notice-title">Cloning studio</strong><span class="ob-notice-body">~/code/studio</span>');
  expect(cloning).toContain('data-ui-size="sm">Cancel</button>');
  const cleaning = screen({ phase: { kind: "cloning", ...clone, operationId: "o", cancelling: true } }, { busy: true });
  expect(cleaning).toContain("Stopping clone and cleaning up");
  expect(cleaning).toContain('data-ui-size="sm" disabled="">Choose local folder</button>');
  const cancelled = screen({ phase: { kind: "cloneCancelled", ...clone } });
  expect(cancelled).toContain("Cloning was cancelled. Choose a folder or try again.");
});

test("ready: Your project is ready with Open doan; no ready agent blocks it with Back to agents", () => {
  const ready = screen({ phase: { kind: "ready", root: "/Users/ada/code/doan-design" } });
  expect(ready).toContain('<h2 tabindex="-1">Your project is ready</h2><p>Start creating with the tools and code you already have.</p>');
  expect(ready).not.toContain("Your selected project will be ready on Home.");
  expect(ready).not.toContain("Choose another folder");
  expect(ready).toMatch(/data-ui-variant="prominent" data-consent="">Open Doan<svg/);
  const blocked = screen({ phase: { kind: "ready", root: "/Users/ada/code/doan-design" } }, { agentReady: false });
  expect(blocked).toContain("No agent is ready. Go back and connect an agent to finish setup.");
  // The note is the notice's second line; its one action sits beside the text.
  expect(blocked).toMatch(/No agent is ready\. Go back and connect an agent to finish setup\.<span class="ob-notice-reason selectable">Your project selection stays here\.<\/span><\/span><div class="ob-notice-actions"><button type="button" class="doan-button" data-ui-variant="subtle" data-ui-size="sm">Back to agents<\/button><\/div><\/div>/);
  expect(blocked).not.toContain("ob-provider-help");
  expect(blocked).toContain('data-ui-size="sm">Back to agents</button>');
  expect(blocked).toMatch(/disabled="" data-consent="">Open Doan<svg/);
});

test("completion: saving holds the footer, a failed save offers Retry, a newer marker version offers none", () => {
  const ready = { kind: "ready" as const, root: "/r" };
  expect(screen({ phase: { kind: "completing", root: "/r" } }, { busy: true })).toContain("<strong class=\"ob-notice-title\">Saving your setup</strong><span class=\"ob-notice-body\">Your project is ready. Finishing setup before opening Home.</span>");
  const failed = screen({ phase: ready, error: { code: "completion_save_failed" } });
  expect(failed).toContain("Your project is ready, but setup completion couldn’t be saved. Retry to finish.");
  expect(failed).toMatch(/data-ui-variant="prominent" data-consent="">Retry<svg/);
  const newer = screen({ phase: ready, error: { code: "completion_unsupported_version" } });
  expect(newer).toContain('<strong class="ob-notice-title">Setup was saved by a newer version of Doan</strong><span class="ob-notice-body">Open this project with that version, or update Doan.</span>');
  expect(newer).not.toContain(">Retry");
  expect(newer).toMatch(/disabled="" data-consent="">Open Doan<svg/);
});

test("every project error has the draft's copy and actions", () => {
  const view = (code: Parameters<typeof projectNotice>[0]) => { const n = projectNotice(code, "main message", "~/code/studio"); return [n.body, n.actions.map(a => a.label)]; };
  expect(view("remote_mismatch")).toEqual(["This folder belongs to a different repository.", ["Choose another folder"]]);
  expect(view("project_unavailable")).toEqual(["This folder is no longer available. Choose it again or select another folder.", ["Choose folder"]]);
  expect(view("destination_exists")).toEqual(["A folder already exists at this destination. Choose another location or use the existing folder.", ["Change location", "Use existing folder"]]);
  expect(view("init_failed")).toEqual(["Couldn’t set up this folder. Check folder access and try again.", ["Choose another folder", "Retry"]]);
  expect(view("config_invalid")).toEqual(["This folder’s Doan configuration couldn’t be read. Fix it and retry, or choose another folder.", ["Choose another folder", "Retry"]]);
  expect(view("clone_failed")).toEqual(["Couldn’t clone this repository. Check your connection and folder access, then retry.", ["Change location", "Retry"]]);
  expect(projectNotice("clone_failed", undefined, "~/code/studio").detail).toBe("~/code/studio");
  expect(view("project_unreadable")).toEqual(["Doan couldn’t read this folder. Fix the problem shown below and retry, or choose another folder.", ["Choose another folder", "Retry"]]);
  const reason = "open /Users/ada/code/studio/.doan/canvases/sub: permission denied";
  expect(projectNotice("project_unreadable", "The project folder cannot be read.", null, false, null, null, reason).detail).toBe(reason);
  // The socket's fixed message is never shown in its place.
  expect(projectNotice("project_unreadable", "The project folder cannot be read.", null)).not.toHaveProperty("detail");
  expect(view("git_missing")).toEqual(["Install Git to clone a repository, or choose a local folder.", ["Choose local folder", "Check again"]]);
  expect(view("cleanup_failed")).toEqual(["main message", ["Retry"]]);
  // An unreachable repository's recoveries are the notice's own.
  expect(view("access_failed")[1]).toEqual(["Choose local folder", "Retry"]);
});

test("the Project step's lost focus goes to the error, else the progress notice, else the first usable action", () => {
  const st = (over: Partial<ProjectStepState>): ProjectStepState => ({ ...base2, ...over });
  expect(projectFocusTarget(st({ error: { code: "remote_mismatch" }, phase: { kind: "setup", inspectionId: "i", url: null, path: "/p", changes: [".doan/config.json"] } }), true)).toBe("alert");
  expect(projectFocusTarget(st({ phase: { kind: "ready", root: "/p" } }), false)).toBe("alert");
  expect(projectFocusTarget(st({ phase: { kind: "selecting", path: "/p" } }), true)).toBe("status");
  expect(projectFocusTarget(st({ phase: { kind: "cloning", url: "u", destination: "/d", operationId: null, cancelling: false } }), true)).toBe("status");
  expect(projectFocusTarget(st({}), true)).toBe("action");
  expect(screen({ phase: { kind: "selecting", path: "/p" } }, { busy: true })).toContain('role="status" tabindex="-1"');
});

// A notice's 16px icon is centred on a 20px first line (ds/surfaces.css .doan-alert-icon); a body without a title must start
// on that line, or the icon sits 4px above the text.
test("a notice body takes its top margin only under a title, so a body alone stays centred on its icon", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
  expect(css).toContain(".ob-notice-title + .ob-notice-body { margin-top: var(--space-1); }");
  expect(css).not.toMatch(/(^|\n)\.ob-notice-body \{[^}]*margin-top/);
});

test("design-sync: onboarding text drops the shell's tabular figures and the stepper keeps the draft capsule", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
  expect(css).toMatch(/\.ob-overlay \{[^}]*font-variant-numeric: normal;/);
  expect(css).toContain(".ob-steps .doan-button { height: var(--size-control-sm); font-weight: var(--type-weight-regular); }");
  expect(css).toContain(".ob-steps .doan-button.current { background: var(--surface-panel); color: var(--text-standard); box-shadow: var(--shadow-panel); cursor: default; }");
  expect(css).toMatch(/\.ob-page-help \{[^}]*color: var\(--text-subtle\);/);
});

test("Cancel waits until main names the clone", () => {
  const clone = { url: "https://github.com/acme/studio", destination: "/Users/ada/code/studio" };
  expect(screen({ phase: { kind: "cloning", ...clone, operationId: null, cancelling: false } }, { busy: true })).toContain('data-ui-size="sm" disabled="">Cancel</button>');
  expect(screen({ phase: { kind: "cloning", ...clone, operationId: "o", cancelling: false } }, { busy: true })).toContain('data-ui-size="sm">Cancel</button>');
});

test("a folder of another repository offers Edit repository URL and Choose another folder", () => {
  const n = projectNotice("remote_mismatch", "x", null, true);
  expect([n.body, n.actions.map(a => `${a.label}:${a.command}`)]).toEqual(["This folder belongs to a different repository.", ["Edit repository URL:edit", "Choose another folder:chooseExisting"]]);
  const plain = projectNotice("remote_mismatch", "x", null, false);
  expect(plain.actions.map(a => a.command)).toEqual(["chooseFolder"]);
});

test("folder recoveries on a URL screen choose an existing folder of that repository", () => {
  for (const code of ["project_unavailable", "path_unavailable", "init_failed", "config_invalid", "project_unreadable", "git_missing"] as const) {
    expect(projectNotice(code, "x", null, true).actions.filter(a => a.command === "chooseFolder")).toEqual([]);
    expect(projectNotice(code, "x", null, true).actions.some(a => a.command === "chooseExisting")).toBe(true);
    expect(projectNotice(code, "x", null, false).actions.some(a => a.command === "chooseFolder")).toBe(true);
  }
});

test("first run's cancelled clone keeps its recovery in the notice and Edit repository URL with the URL", () => {
  const html = screen({ url: "https://github.com/acme/studio", phase: { kind: "cloneCancelled", url: "https://github.com/acme/studio", destination: "/Users/ada/code/studio" } });
  expect(html).toContain('<div class="ob-notice-actions"><button type="button" class="doan-button" data-ui-variant="subtle" data-ui-size="sm">Choose local folder</button><button type="button" class="doan-button" data-ui-variant="subtle" data-ui-size="sm" data-consent="">Retry</button></div></div>');
  expect(html).toContain('<div class="ob-small-action url-actions"><button type="button" class="doan-button" data-ui-variant="subtle" data-ui-size="sm">Edit repository URL</button></div><hr class="url-divider"/>');
  const failed = screen({ url: "https://github.com/acme/studio", phase: { kind: "clone", url: "https://github.com/acme/studio", inspectionId: null, destination: "/Users/ada/code/studio" }, error: { code: "clone_failed" } });
  expect(failed).toContain(">Edit repository URL</button>");
});


test("a choice card keeps radio keys: Enter on the focused radio picks it", () => {
  const pick = vi.fn();
  const tree = ProjectChoice({ paths: ["/a/one", "/b/two"], choice: "/a/one", home: null, pick, name: "Local checkouts" }) as ReactElement<{ children: ReactElement<{ children: ReactElement<{ onKeyDown?: (e: unknown) => void; type?: string }>[] }>[] }>;
  const second = tree.props.children[1]!;
  const input = (second.props.children as unknown as ReactElement<{ onKeyDown: (e: unknown) => void; type: string }>[]).find(c => c?.props?.type === "radio")!;
  const event = { key: "Enter", preventDefault: vi.fn() };
  input.props.onKeyDown(event);
  expect(pick).toHaveBeenCalledWith("/b/two");
  expect(event.preventDefault).toHaveBeenCalled();
});

test("choice cards take the chosen card's box and show keyboard focus on the card", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
  expect(css).toMatch(/\.ob-chosen, \.ob-choice \{[^}]*min-height: var\(--size-row\);[^}]*padding: var\(--space-4\);/);
  expect(css).toMatch(/\.ob-choice:has\(input:focus-visible\) \{[^}]*outline:/);
});

// The visible radio replaces the end check.
test("the choice card's radio is 16px, centred in the card, and filled with a 6px dot when on", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
  expect(css).toMatch(/\.ob-chosen, \.ob-choice \{[^}]*align-items: center;/);
  expect(css).toContain(".ob-choice .ob-radio { margin-top: 0; }");
  expect(css).toContain(".ob-radio { display: grid; place-content: center; flex: none; width: var(--size-icon); height: var(--size-icon); margin-top: calc((var(--type-label-sm-line-height) - var(--size-icon)) / 2); border: 1px solid var(--border-prominent); border-radius: 50%; background: var(--surface-panel); }");
  expect(css).toContain(".ob-choice:has(input:checked) .ob-radio { border-color: var(--affordance-prominent); background: var(--affordance-prominent); }");
  expect(css).toContain('.ob-choice:has(input:checked) .ob-radio::before { content: ""; width: var(--space-1h); height: var(--space-1h); border-radius: 50%; background: var(--text-on-prominent); }');
});

test("buttons that write or consent are marked, so focus recovery skips them", () => {
  const setup = screen({ phase: { kind: "setup", inspectionId: "i", url: null, path: "/p", changes: [".doan/config.json"] } });
  expect(setup).toMatch(/<button type="button" class="doan-button" data-ui-variant="prominent" data-ui-size="sm" data-consent="">Set up and continue<\/button>/);
  const clone = screen({ url: "https://github.com/acme/studio", phase: { kind: "clone", url: "https://github.com/acme/studio", inspectionId: "i", destination: "/Users/ada/code/studio" } });
  expect(clone).toMatch(/data-ui-variant="prominent" data-consent="" aria-describedby="ob-clone-storage-note">Clone and continue<svg/);
  expect(screen({ phase: { kind: "ready", root: "/r" } })).toMatch(/data-ui-variant="prominent" data-consent="">Open Doan<svg/);
  expect(screen({ phase: { kind: "cloneCancelled", url: "u", destination: "/d" } })).toContain('data-ui-size="sm" data-consent="">Retry</button>');
  expect(screen({ url: "u", error: { code: "access_failed" } })).toContain('data-ui-size="sm" data-consent="">Retry</button>');
  const stop = renderToStaticMarkup(<StopDialog view={stopDialog("claude", "signOut")} busy={false} confirm={noop} close={noop} />);
  expect(stop).toContain('data-ui-variant="prominent" data-consent="">Stop and sign out</button>');
  expect(stop).not.toMatch(/data-consent="" autofocus|autofocus="" data-consent/);
});

test("lost focus never lands on a consent button: it goes to the heading instead", () => {
  const node = (consent: boolean) => ({ matches: (selector: string) => selector === "[data-consent]" && consent });
  const plain = node(false);
  expect(recoveryControl(plain)).toBe(plain);
  expect(recoveryControl(node(true))).toBeNull();
  expect(recoveryControl(null)).toBeNull();
});

test("an agent row's recovery skips Sign out, which signs out at once", async () => {
  const { authStatus } = await import("../main/agentAuth/state");
  const view = providerView(authStatus({ provider: "codex", generation: 1, verified: true, expired: true, phase: "reauthRequired", error: null, attempt: null,
    connection: { provider: "codex", connectionId: "c", profile: "codex", account: { id: "a", workspace: "w" } } }, { cli: "found", version: "supported", tools: "ready" }, 1));
  expect(view.notice?.actions.map(a => a.command)).toEqual(["signOut", "reauth"]);
  expect(firstUsable(view)).toBe("reauth");
  const failed = providerView(authStatus({ provider: "codex", generation: 1, verified: true, expired: false, phase: "connected", error: { code: "sign_out_failed" }, attempt: null,
    connection: { provider: "codex", connectionId: "c", profile: "codex", account: { id: "a", workspace: "w" } } }, { cli: "found", version: "supported", tools: "ready" }, 1));
  expect(firstUsable(failed)).toBe("notice");
});

test("UX: a clone destination inside a doan project names it and offers Change location", () => {
  const n = projectNotice("path_unavailable", "x", "/Users/ada/code/doan-design/studio", true, "doan-design");
  expect([n.body, n.actions.map(a => `${a.label}:${a.command}`)]).toEqual(["This location is inside the Doan project doan-design. Choose a location outside it.", ["Change location:changeLocation"]]);
  const html = screen({ url: "https://github.com/acme/studio", phase: { kind: "clone", url: "https://github.com/acme/studio", inspectionId: null, destination: "/Users/ada/code/doan-design/studio" }, error: { code: "path_unavailable" } },
    { projects: ["/Users/ada/code/doan-design"] });
  expect(html).toContain("This location is inside the Doan project doan-design. Choose a location outside it.");
  expect(html).not.toContain("This folder is no longer available");
});

test("UX: checking a folder shows its own status, not 'Setting up your project'", () => {
  const html = screen({ phase: { kind: "checking", path: "/Users/ada/code/app" } }, { busy: true });
  expect(html).toContain('role="status" tabindex="-1"><span class="doan-spinner doan-alert-icon" aria-hidden="true"></span><span class="selectable"><strong class="ob-notice-title">Checking this folder</strong><span class="ob-notice-body">~/code/app</span>');
  expect(html).not.toContain("Setting up your project");
  expect(projectFocusTarget({ ...base2, phase: { kind: "checking", path: "/p" } }, true)).toBe("status");
});

test("UX: after Edit repository URL the URL field takes focus", () => {
  expect(projectFocusTarget(base2, true, true)).toBe("url");
  expect(projectFocusTarget({ ...base2, error: { code: "invalid_url" } }, true, true)).toBe("url");
  expect(projectFocusTarget(base2, true)).toBe("action");
});

test("a setup screen reached from a URL places Edit repository URL above the setup and Change on the app row", () => {
  const html = screen({ url: "https://github.com/acme/studio", phase: { kind: "setup", inspectionId: "i", url: "https://github.com/acme/studio", path: "/Users/ada/code/studio", changes: [".doan/config.json"] } });
  expect(html).toContain('<h2 tabindex="-1">Already on your Mac</h2>');
  expect(html).toMatch(/<input class="doan-input" id="ob-project-url"[^>]*readOnly=""[^>]*value="https:\/\/github.com\/acme\/studio"/);
  expect(html).toContain('data-consent="">Set up and continue</button>');
  expect(html).toContain('<div class="ob-small-action url-actions"><button type="button" class="doan-button" data-ui-variant="subtle" data-ui-size="sm">Edit repository URL</button></div><hr class="url-divider"/><section');
  expect(html).toContain('aria-label="Change app folder">Change</button>');
  const folder = screen({ phase: { kind: "setup", inspectionId: "i", url: null, path: "/Users/ada/code/plain", changes: [".doan/config.json"] } });
  expect(folder).not.toContain("Edit repository URL");
  expect(folder).not.toContain('id="ob-project-url"');
});

test("spacing: a project notice keeps the step's 16px gap wherever it stacks, also under the card inside the setup panel", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
  expect(css).toMatch(/\.ob-project-notice \{[^}]*margin-top: var\(--space-4\);/);
  const html = screen({ phase: { kind: "setup", inspectionId: "i", url: null, path: "/p", changes: [".doan/config.json"] }, error: { code: "init_failed" } });
  // The notice follows the chosen card inside .ob-setup, where .ob-scene > .doan-notice does not reach.
  // On the white setup panel the notice keeps the inset fill, even on first run's overlay.
  expect(html).toMatch(/<div class="doan-panel ob-chosen">.*?<\/div><div class="doan-notice error stacked ob-project-notice"/);
});

test("a notice's recovery actions and the screen's own actions never repeat", () => {
  const count = (html: string, label: string) => html.split(`>${label}</button>`).length - 1;
  const url = "https://github.com/acme/studio";
  const clone = { url, phase: { kind: "clone" as const, url, inspectionId: null, destination: "/Users/ada/code/studio" } };
  // Back to agents is the only recovery once the selected project has been added.
  expect(projectNotice("no_ready_agent", undefined, null).actions.map(a => a.label)).toEqual(["Back to agents"]);
  const blocked = screen({ phase: { kind: "ready", root: "/Users/ada/code/doan-design" } }, { agentReady: false });
  expect(count(blocked, "Choose another folder")).toBe(0);
  expect(count(blocked, "Back to agents")).toBe(1);
  // The notice offers both, so the 'Already have this repository?' row goes.
  const mismatch = screen({ ...clone, error: { code: "remote_mismatch", path: "/Users/ada/code/other" } });
  expect(mismatch).not.toContain("Already have this repository?");
  expect(mismatch).not.toContain(">Choose existing folder</button>");
  expect(count(mismatch, "Edit repository URL")).toBe(1);
  expect(count(mismatch, "Choose another folder")).toBe(1);
  const found = screen({ url, phase: { kind: "candidates", inspectionId: "i", url, candidates: [{ path: "/Users/ada/code/studio", changes: [] }], choice: "/Users/ada/code/studio" }, error: { code: "remote_mismatch", path: "/Users/ada/code/other" } });
  expect(count(found, "Edit repository URL")).toBe(1);
  expect(count(found, "Choose another folder")).toBe(1);
  // Use existing folder answers 'Already have this repository?'; Change location replaces the card's Change.
  const exists = screen({ ...clone, error: { code: "destination_exists" } });
  expect(exists).not.toContain("Already have this repository?");
  expect(exists).not.toContain(">Choose existing folder</button>");
  expect(count(exists, "Edit repository URL")).toBe(1);
  expect(count(exists, "Change")).toBe(0);
  expect(count(exists, "Change location")).toBe(1);
  // Only the card's Change repeats Change location; the row stays.
  for (const html of [screen({ ...clone, error: { code: "path_unavailable" } }, { projects: ["/Users/ada/code"] }), screen({ ...clone, error: { code: "clone_failed" } })]) {
    expect(count(html, "Change")).toBe(0);
    expect(count(html, "Change location")).toBe(1);
    expect(html).toContain("Use a copy on this Mac");
  }
  // Retry repeats nothing, so the screen is unchanged.
  const cleanup = screen({ ...clone, error: { code: "cleanup_failed", message: "Couldn’t remove /Users/ada/.studio.doan-clone-x. Remove it, then try again." } });
  expect(count(cleanup, "Change")).toBe(1);
  expect(cleanup).toContain("Use a copy on this Mac");
  // The same rule wherever a notice sits next to a small-action row.
  const setup = screen({ url, phase: { kind: "setup", inspectionId: "i", url, path: "/Users/ada/code/studio", changes: [".doan/config.json"] }, error: { code: "init_failed" } });
  expect(count(setup, "Choose another folder")).toBe(1);
  expect(count(setup, "Edit repository URL")).toBe(1);
  const gone = screen({ phase: { kind: "candidates", inspectionId: "i", url: null, candidates: [{ path: "/a" }, { path: "/b" }].map(c => ({ ...c, changes: [] })), choice: "/a" }, error: { code: "project_unavailable" } });
  expect(count(gone, "Choose folder")).toBe(1);
  expect(count(gone, "Choose another folder")).toBe(0);
});

test("a mismatch names the chosen folder on both URL screens", () => {
  expect(projectNotice("remote_mismatch", "x", null, true, null, "/Users/ada/code/other").body).toBe("other belongs to a different repository.");
  expect(projectNotice("remote_mismatch", "x", null, true).body).toBe("This folder belongs to a different repository.");
  const url = "https://github.com/acme/studio";
  const clone = screen({ url, phase: { kind: "clone", url, inspectionId: null, destination: "/Users/ada/code/studio" }, error: { code: "remote_mismatch", path: "/Users/ada/code/other" } });
  expect(clone).toContain("other belongs to a different repository.");
  const found = screen({ url, phase: { kind: "setup", inspectionId: "i", url, path: "/Users/ada/code/studio", changes: [".doan/config.json"] }, error: { code: "remote_mismatch", path: "/Users/ada/code/other" } });
  expect(found).toContain("other belongs to a different repository.");
});

test("Cloning was cancelled is a status notice panel like the other states, holding its actions", () => {
  const url = "https://github.com/acme/studio";
  const cancelled = screen({ url, phase: { kind: "cloneCancelled", url, destination: "/Users/ada/code/studio" } });
  expect(cancelled).toMatch(/<div class="doan-notice doan-panel stacked ob-project-notice" role="status" tabindex="-1"><svg[^>]*>.*?<\/svg><span class="ob-notice-text selectable">Cloning was cancelled\. Choose a folder or try again\.<\/span><div class="ob-notice-actions">/);
  expect(cancelled).not.toContain("ob-state-actions");
  expect(cancelled).not.toContain('<p class="ob-provider-help">Cloning was cancelled');
});

test("a subtle button directly on the Agent/Project glass takes the step capsule's backdrop fill", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
  // --affordance-subtle is about the glass's own colour mid-window, so the subtle fill vanishes there. Panels, the Welcome surface
  // and hover/pressed/disabled keep the DS fills.
  expect(css).toContain('.ob-overlay:not(.ob-welcome) .ob-scene .doan-button[data-ui-variant="subtle"]:not(:hover, :active, :disabled, .doan-panel *, .doan-dialog *) { background: var(--affordance-backdrop-hover); }');
});

test("the steps scroll as one full-width surface around the 560px column, with the thin scroll bar", async () => {
  expect(renderToStaticMarkup(<SceneScroll><h2>Step</h2></SceneScroll>)).toBe('<div class="ob-scroll doan-scroll"><div class="ob-scene"><h2>Step</h2></div></div>');
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
  expect(css).toMatch(/\.ob-scroll \{[^}]*flex: 1; min-height: 0;[^}]*overflow-y: auto; overscroll-behavior: contain;/);
  // The column does not scroll itself; it is at least the surface's height, so Welcome's photo fills the rest.
  const scene = css.match(/\n\.ob-scene \{[^}]*\}/)![0];
  expect(scene).toContain("flex: 1 0 auto;");
  expect(scene).not.toContain("overflow");
  expect(css).toMatch(/\.ob-welcome-main \{ flex: 1;/);
});

test("first run's cloning says why Back and the steps wait", () => {
  const clone = { url: "https://github.com/acme/studio", destination: "/Users/ada/code/studio" };
  const cloning = screen({ phase: { kind: "cloning", ...clone, operationId: "o", cancelling: false } }, { busy: true });
  expect(cloning).toMatch(/data-ui-size="sm">Cancel<\/button><\/div><p class="ob-fine">Stay on this page until the clone finishes, or cancel it\.<\/p><div class="ob-footer">/);
  expect(screen({ phase: { kind: "clone", ...clone, inspectionId: "i" } })).not.toContain("Stay on this page");
});

// Read-only text is selectable (the `selectable` class); buttons and titles are not.
const noSelectableButton = (html: string) => expect(html).not.toMatch(/<button[^>]*selectable/);

test("selectable: a provider row's detail line, a notice's text, and no button", () => {
  const html = renderToStaticMarkup(<ProviderRow view={{ ...base, detail: "ada@example.com", button: { command: "signIn", label: "Sign in", variant: "prominent", disabled: false, ariaLabel: "Sign in to Claude Code" } }} run={noop} />);
  expect(html).toContain('<span class="selectable">ada@example.com</span>');
  noSelectableButton(html);
  const notice: Notice = { role: "alert", spinner: false, title: "Sign-in failed", body: "Sign-in didn’t finish. Try again.", actions: [{ command: "signIn", label: "Sign in", variant: "prominent", disabled: false }] };
  const view = renderToStaticMarkup(<NoticeView notice={notice} run={noop} />);
  expect(view).toContain('<span class="ob-notice-text selectable"><strong class="ob-notice-title">Sign-in failed</strong>');
  noSelectableButton(view);
});

// An unreadable folder on the candidates screen and on the setup panel.
test("a folder Doan couldn’t read shows the CLI's message as the notice's selectable second line, on both screens", () => {
  const reason = "open /Users/ada/code/studio/.doan/canvases/sub: permission denied";
  const error = { code: "project_unreadable" as const, message: "The project folder cannot be read.", detail: reason };
  const notice = `<span class="ob-notice-text selectable">Doan couldn’t read this folder. Fix the problem shown below and retry, or choose another folder.<span class="ob-notice-reason selectable">${reason}</span></span>`
    + '<div class="ob-notice-actions"><button type="button" class="doan-button" data-ui-variant="panel" data-ui-size="sm">Choose another folder</button><button type="button" class="doan-button" data-ui-variant="panel" data-ui-size="sm" data-consent="">Retry</button></div></div>';
  const candidates = screen({ phase: { kind: "candidates", inspectionId: "i", url: null, candidates: [{ path: "/Users/ada/code/studio", changes: [] }], choice: "/Users/ada/code/studio" }, error }, { use: "addPage" });
  expect(candidates).toContain(notice);
  expect(candidates).not.toContain("The project folder cannot be read.");
  noSelectableButton(candidates);
  const setup = screen({ phase: { kind: "setup", inspectionId: "i", url: null, path: "/Users/ada/code/studio", changes: [".doan/config.json"] }, error });
  expect(setup).toContain(notice);
  expect(setup).toContain('<div class="doan-notice error stacked ob-project-notice" role="alert"');
});

test("selectable: a project notice's text and detail path, a clone's progress text, and no button", () => {
  const url = "https://github.com/acme/studio";
  const failed = screen({ url, phase: { kind: "clone", url, inspectionId: null, destination: "/Users/ada/code/studio" }, error: { code: "clone_failed" } });
  expect(failed).toMatch(/<span class="ob-notice-text selectable">(<strong class="ob-notice-title">[^<]*<\/strong><span class="ob-notice-body">)?Couldn’t clone this repository/);
  expect(failed).toContain('<span class="ob-notice-reason selectable">/Users/ada/code/studio</span>');
  noSelectableButton(failed);
  const cloning = screen({ phase: { kind: "cloning", url, destination: "/Users/ada/code/studio", operationId: "o", cancelling: false } }, { busy: true });
  expect(cloning).toContain('<span class="selectable"><strong class="ob-notice-title">Cloning studio</strong>');
  noSelectableButton(cloning);
});

test("selectable: the chosen project's path and the clone destination's path", () => {
  const chosen = screen({ url: "https://github.com/acme/doan-design", phase: { kind: "candidates", inspectionId: "i", url: "https://github.com/acme/doan-design", candidates: [{ path: "/Users/ada/code/doan-design", changes: [] }], choice: "/Users/ada/code/doan-design" } });
  expect(chosen).toContain('<strong>doan-design</strong><p class="ob-path selectable">~/code/doan-design</p>');
  const plan = screen({ url: "https://github.com/acme/studio", phase: { kind: "clone", url: "https://github.com/acme/studio", destination: "/Users/ada/code/studio", inspectionId: "i" } });
  expect(plan).toContain('<strong>studio</strong><p class="ob-path selectable">~/code/studio</p>');
  noSelectableButton(plan);
});

// Outside Git, Keep out of Git also runs git init. The panel has no change list, so a line under the Doan files card says so,
// and the Set up button is described by it.
const NEW_REPO: ProjectStepState["phase"] = { kind: "setup", inspectionId: "i", url: null, path: "/Users/ada/moodboard", changes: [".doan/canvases/", ".doan/config.json", ".git/", ".git/info/exclude"], storage: "local" };
test("outside Git, Keep out of Git shows the git init line under the card and the button names it", () => {
  const html = screen({ storage: "local", phase: NEW_REPO });
  expect(html).toContain('</div><p class="ob-provider-help storage-git-init" id="ob-setup-git-init">Doan will run <code>git init</code> here to create a Git repository.</p><div class="ob-state-actions submit-only"><button type="button" class="doan-button" data-ui-variant="prominent" data-ui-size="sm" data-consent="" aria-describedby="ob-setup-git-init">Set up and continue</button>');
  // Include in Git chosen (the plan on screen is still the local one until it is made again): no line, no description.
  const repo = screen({ storage: "repo", phase: NEW_REPO });
  expect(repo).not.toContain("git init");
  expect(repo).not.toContain('aria-describedby="ob-setup-git-init"');
  // A plan without .git/ (a folder inside a repository) has no line either.
  expect(screen({ storage: "local", phase: { ...NEW_REPO, changes: [".doan/canvases/", ".doan/config.json", ".git/info/exclude"] } })).not.toContain("git init");
});

// A chip is a fill on its notice: on the Add Projects page a notice has no fill and its chips take the panel's, while
// first run's notices are the panel fill themselves, so theirs take the inset fill to stay visible.
test("code chips in a notice keep a fill distinct from the notice's", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
  expect(css).toMatch(/\.ob-project-notice code \{[^}]*background: var\(--surface-panel\);/);
  expect(css).toContain(".doan-notice.doan-panel.ob-project-notice code { background: var(--surface-inset); }");
});

test("the line stays above a refusal, since the choice stays", () => {
  const html = screen({ storage: "local", phase: NEW_REPO, error: { code: "git_missing", message: "Git is not installed." } }, { use: "addPage" });
  expect(html).toContain("Doan will run");
  expect(html.indexOf("Doan will run")).toBeLessThan(html.indexOf('role="alert"'));
});

// Each setup failure of a repository creation in the panel's notice slot, with the setup refusals' actions.
test("a failed repository creation is told in the panel's words, with its command and path as code", () => {
  const missing = projectNotice("git_missing", "Git is not installed.", null);
  expect(missing.body).toBe("Git isn’t installed, so Doan can’t create a repository here. Install the Command Line Tools with xcode-select --install, then check again, or choose Include in Git.");
  expect(missing.actions.map(a => [a.command, a.label])).toEqual([["chooseFolder", "Choose another folder"], ["retry", "Check again"]]);
  // The clone screen keeps its own git_missing notice.
  expect(projectNotice("git_missing", "Git is not installed.", "/Users/ada/studio", true).body).toBe("Install Git to clone a repository, or choose a local folder.");
  const left = "Setup failed, and Doan couldn’t remove the Git repository it created at /Users/ada/moodboard/.git. Remove it or keep it, then try again.";
  const cleanup = projectNotice("cleanup_failed", left, null);
  expect(cleanup.body).toBe(left);
  expect(cleanup.actions.map(a => [a.command, a.label])).toEqual([["chooseFolder", "Choose another folder"], ["retry", "Retry"]]);
  const home = "Doan doesn’t create a Git repository in your home folder. Choose Include in Git, or choose a folder inside it.";
  expect(projectNotice("local_not_git", home, null).body).toBe(home);
  expect(projectNotice("local_not_git", "That folder is not a Git repository, so Doan cannot keep its files out of Git. Set it up with storage repo, or run git init there first.", null).body).toBe("This folder isn’t a Git repository, so Doan can’t keep its files out of Git. Choose Include in Git, or run git init here first.");
  const html = screen({ storage: "local", phase: { ...NEW_REPO, changes: [".doan/canvases/", ".doan/config.json", ".git/info/exclude"] }, error: { code: "cleanup_failed", message: left } }, { use: "addPage" });
  expect(html).toContain('<span class="ob-notice-text selectable">Setup failed, and Doan couldn’t remove the Git repository it created at <code>/Users/ada/moodboard/.git</code>. Remove it or keep it, then try again.</span>');
  expect(screen({ storage: "local", phase: NEW_REPO, error: { code: "git_missing", message: "Git is not installed." } })).toContain("with <code>xcode-select --install</code>, then check again");
});

// Every Project notice holds the actions it offers: one beside its text, two or more stacked on their own row at its
// end. All carry one weight, picked by the surface: panel on the inset fill, subtle on first run's white notice.
test("a project notice's actions: one sits beside the text, more stack; panel on the inset fill, subtle on the white notice; Retry consents", () => {
  const one = projectNotice("project_unavailable", undefined, null);
  expect(projectNoticeActions(one, false)).toEqual({ stacked: false, buttons: [{ command: "chooseFolder", label: "Choose folder", variant: "panel", consent: false }] });
  expect(projectNoticeActions(one, true).buttons[0]!.variant).toBe("subtle");
  const two = projectNotice("init_failed", undefined, null);
  expect(projectNoticeActions(two, false)).toEqual({ stacked: true, buttons: [
    { command: "chooseFolder", label: "Choose another folder", variant: "panel", consent: false },
    { command: "retry", label: "Retry", variant: "panel", consent: true },
  ] });
  expect(projectNoticeActions(projectNotice("invalid_url", undefined, null), false)).toEqual({ stacked: false, buttons: [] });
  // Use existing folder and Retry, once prominent, carry the same weight as the rest.
  expect(projectNoticeActions(projectNotice("destination_exists", undefined, "/d", true), false).buttons.map(b => b.variant)).toEqual(["panel", "panel"]);
});

test("a notice with one action keeps the shipped one-row layout, with the action inside it", () => {
  const html = screen({ phase: { kind: "candidates", inspectionId: "i", url: null, candidates: [{ path: "/a", changes: [] }, { path: "/b", changes: [] }], choice: "/a" }, error: { code: "project_unavailable", source: "folder" } }, { use: "addPage" });
  expect(html).toMatch(/<div class="doan-notice error ob-project-notice" role="alert" tabindex="-1"><svg[^>]*>.*?<\/svg><span class="ob-notice-text selectable">This folder is no longer available\. Choose it again or select another folder\.<\/span><div class="ob-notice-actions"><button type="button" class="doan-button" data-ui-variant="panel" data-ui-size="sm">Choose folder<\/button><\/div><\/div>/);
  expect(html).not.toContain("ob-state-actions");
});

// A folder's failure sits under the card, where the drop notice sits; a URL's stays after the URL field.
test("on the choose screen a folder's failure sits under the card and a URL's after the URL field", () => {
  const folder = screen({ error: { code: "config_invalid", source: "folder" } }, { use: "addPage" });
  expect(folder).toMatch(/New folder<\/button><\/div><\/div><div class="doan-notice error stacked ob-project-notice" role="alert" tabindex="-1"><svg[^>]*>.*?<\/svg><span class="ob-notice-text selectable">This folder’s Doan configuration couldn’t be read\./);
  expect(folder.indexOf("config")).toBeLessThan(folder.indexOf("or use GitHub"));
  const url = screen({ url: "https://github.com/acme/studio", error: { code: "project_unavailable", source: "url" } }, { use: "addPage" });
  expect(url.indexOf("This folder is no longer available")).toBeGreaterThan(url.indexOf('id="ob-project-url"'));
  expect(url).toMatch(/This folder is no longer available[^]*<\/div><\/div><div class="ob-url-action">/);
  // First run's 'Your projects' pick is a folder: its failure sits under the card too, on the white notice.
  const listed = screen({ listChoice: "/Users/ada/code/gone", error: { code: "project_unavailable", source: "folder" } }, { projects: ["/Users/ada/code/gone"] });
  expect(listed).toMatch(/New folder<\/button><\/div><\/div><div class="doan-notice error doan-panel ob-project-notice" role="alert" tabindex="-1">/);
  expect(listed).toContain('data-ui-variant="prominent" data-ui-size="sm">Use this folder</button>');
});

test("the drop notice takes the notice text's class and keeps its own marker, so focus skips it", () => {
  const html = screen({}, { use: "addPage", drop: { notice: "Drop one folder at a time.", allowed: () => true, started: noop, dropped: noop } });
  expect(html).toMatch(/<div class="doan-notice error ob-project-notice ob-drop-notice" role="alert" tabindex="-1"><svg[^>]*>.*?<\/svg><span class="ob-notice-text selectable">Drop one folder at a time\.<\/span><\/div>/);
});

// The step's intermediate buttons are sm; the footer keeps its size.
test("Choose folder, New folder and Find repository are sm, the footer buttons keep the default size", () => {
  const html = screen({ url: "https://github.com/acme/studio" }, { use: "addPage" });
  expect(html).toContain('data-ui-variant="subtle" data-ui-size="sm">Choose folder</button>');
  expect(html).toContain('data-ui-variant="subtle" data-ui-size="sm" data-new-folder="">New folder</button>');
  expect(html).toMatch(/<div class="ob-url-action"><button type="button" class="doan-button" data-ui-variant="prominent" data-ui-size="sm">Find repository<svg/);
  expect(html).toMatch(/<div class="ob-footer add-footer"><button type="button" class="doan-button" data-ui-variant="subtle">Cancel<\/button><button type="button" class="doan-button" data-ui-variant="prominent" disabled="" data-consent="">Add project<svg/);
});

test("the cancelled clone's notice: the page keeps only Choose local folder, first run keeps Retry too", () => {
  expect(cancelledNotice("addPage")).toEqual({ status: true, body: "Cloning was cancelled. Choose a folder or try again.", actions: [{ command: "chooseExisting", label: "Choose local folder" }] });
  expect(cancelledNotice("onboarding").actions).toEqual([{ command: "chooseExisting", label: "Choose local folder" }, { command: "retry", label: "Retry" }]);
});

test("the notice's text, actions and second line, the stacked layout's design-system rule, and no orphan rows", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
  expect(css).toContain(".ob-notice-text { flex: 1 1 240px; min-width: 0; }");
  expect(css).toContain(".ob-notice-actions { flex: none; display: flex; flex-wrap: wrap; gap: var(--space-2); }");
  expect(css).toContain(".ob-notice-reason { display: block; margin-top: var(--space-1); color: var(--text-metadata); font-size: var(--type-caption-size); line-height: var(--type-caption-line-height); letter-spacing: var(--type-caption-letter-spacing); overflow-wrap: anywhere; }");
  expect(css).not.toMatch(/\.ob-recovery|\.ob-notice-detail/);
});

test("first run: after a cancelled clone, a chosen folder's failure shows its own alert instead of the cancelled status", () => {
  const url = "https://github.com/acme/studio";
  const html = screen({ url, phase: { kind: "cloneCancelled", url, destination: "/Users/ada/code/studio" }, error: { code: "remote_mismatch", path: "/Users/ada/code/other", source: "folder" } });
  expect(html).toMatch(/<div class="doan-notice error doan-panel stacked ob-project-notice" role="alert" tabindex="-1">.*?other belongs to a different repository\.<\/span><div class="ob-notice-actions"><button type="button" class="doan-button" data-ui-variant="subtle" data-ui-size="sm">Edit repository URL<\/button><button type="button" class="doan-button" data-ui-variant="subtle" data-ui-size="sm">Choose another folder<\/button><\/div><\/div>/);
  expect(html).not.toContain("Cloning was cancelled");
});

// Busy disables both card buttons; New folder's notices are the folder source's, under the card, with their actions inside.
test("the card's New folder is disabled with Choose folder while the step is busy", () => {
  const html = screen({}, { use: "addPage", busy: true });
  expect(html).toContain('data-ui-size="sm" disabled="">Choose folder</button><button type="button" class="doan-button" data-ui-variant="subtle" data-ui-size="sm" disabled="" data-new-folder="">New folder</button>');
});

test("New folder's notices: copy, actions, and the attempted path as the failure's second line", () => {
  const home = "/Users/ada";
  const exists = projectNotice("folder_exists", undefined, null, false, null, "/Users/ada/code/landing-page", null, home, true);
  expect(exists).toEqual({ body: "A folder named “landing-page” already exists in ~/code. Doan didn’t replace it. Choose another name or use the existing folder.",
    actions: [{ command: "chooseAnotherName", label: "Choose another name" }, { command: "useExistingFolder", label: "Use existing folder" }] });
  const file = projectNotice("folder_exists", undefined, null, false, null, "/Users/ada/code/landing-page", null, home, false);
  expect(file).toEqual({ body: "An item named “landing-page” already exists in ~/code and isn’t a folder. Doan didn’t replace it. Choose another name.",
    actions: [{ command: "chooseAnotherName", label: "Choose another name" }] });
  // Outside HOME the location is named as it is; HOME itself is ~.
  expect(projectNotice("folder_exists", undefined, null, false, null, "/Volumes/work/a", null, home, true).body).toContain("already exists in /Volumes/work.");
  expect(projectNotice("folder_exists", undefined, null, false, null, "/Users/ada/a", null, home, true).body).toContain("already exists in ~.");
  expect(projectNotice("folder_inside_project", undefined, null, false, "studio", "/Users/ada/code/studio/designs/a")).toEqual({
    body: "This location is inside the Doan project studio. Choose a location outside it.", actions: [{ command: "newFolderElsewhere", label: "Change location" }] });
  expect(projectNotice("folder_create_failed", undefined, null, false, null, "/Volumes/Archive/landing-page")).toEqual({
    body: "Couldn’t create this folder. Check folder access, then choose another location.", detail: "/Volumes/Archive/landing-page", actions: [{ command: "newFolderElsewhere", label: "Change location" }] });
});

test("New folder's notices render under the card, take the stacked row with two actions, and show the failed path raw", () => {
  const exists = { code: "folder_exists", path: "/Users/ada/code/landing-page", directory: true, source: "folder" } as const;
  const page = screen({ error: exists }, { use: "addPage" });
  expect(page).toMatch(/New folder<\/button><\/div><\/div><div class="doan-notice error stacked ob-project-notice" role="alert" tabindex="-1"><svg[^>]*>.*?<\/svg><span class="ob-notice-text selectable">A folder named “landing-page” already exists in ~\/code\. Doan didn’t replace it\. Choose another name or use the existing folder\.<\/span><div class="ob-notice-actions"><button type="button" class="doan-button" data-ui-variant="panel" data-ui-size="sm">Choose another name<\/button><button type="button" class="doan-button" data-ui-variant="panel" data-ui-size="sm">Use existing folder<\/button><\/div><\/div><div class="ob-divider">/);
  // First run's white notice takes subtle actions.
  expect(screen({ error: exists })).toMatch(/<div class="doan-notice error doan-panel stacked ob-project-notice" role="alert" tabindex="-1">[^]*?data-ui-variant="subtle" data-ui-size="sm">Choose another name<\/button><button type="button" class="doan-button" data-ui-variant="subtle" data-ui-size="sm">Use existing folder<\/button>/);
  const file = screen({ error: { ...exists, directory: false } }, { use: "addPage" });
  expect(file).toMatch(/<div class="doan-notice error ob-project-notice" role="alert" tabindex="-1">[^]*?isn’t a folder\. Doan didn’t replace it\. Choose another name\.<\/span><div class="ob-notice-actions"><button type="button" class="doan-button" data-ui-variant="panel" data-ui-size="sm">Choose another name<\/button><\/div><\/div>/);
  const inside = screen({ error: { code: "folder_inside_project", path: "/Users/ada/code/studio/designs/a", project: "studio", source: "folder" } }, { use: "addPage" });
  expect(inside).toMatch(/New folder<\/button><\/div><\/div><div class="doan-notice error ob-project-notice" role="alert" tabindex="-1"><svg[^>]*>.*?<\/svg><span class="ob-notice-text selectable">This location is inside the Doan project studio\. Choose a location outside it\.<\/span><div class="ob-notice-actions"><button type="button" class="doan-button" data-ui-variant="panel" data-ui-size="sm">Change location<\/button><\/div><\/div>/);
  const failed = screen({ error: { code: "folder_create_failed", path: "/Volumes/Archive/landing-page", source: "folder" } }, { use: "addPage" });
  expect(failed).toMatch(/<span class="ob-notice-text selectable">Couldn’t create this folder\. Check folder access, then choose another location\.<span class="ob-notice-reason selectable">\/Volumes\/Archive\/landing-page<\/span><\/span><div class="ob-notice-actions"><button type="button" class="doan-button" data-ui-variant="panel" data-ui-size="sm">Change location<\/button><\/div><\/div><div class="ob-divider">/);
  // None of them leaves the footer's Add project on.
  for (const html of [page, file, inside, failed]) expect(html).toMatch(/data-ui-variant="prominent" disabled="" data-consent="">Add project<svg/);
});

// The notice's buttons run the step's own commands.
test("New folder's notice actions reach chooseAnotherName, useExistingFolder and newFolderElsewhere", () => {
  const calls: string[] = [];
  const spy = new Proxy({} as ProjectScreenProps["on"], { get: (_t, name: string) => () => calls.push(name) });
  const tree = ProjectScreen({ state: { ...base2, error: { code: "folder_exists", path: "/Users/ada/a", directory: true, source: "folder" } }, busy: false, agentReady: true, projects: [], home: "/Users/ada", urlValid: false, heading: noop, on: spy, use: "addPage" });
  const found: { props: Record<string, unknown> }[] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (!node || typeof node !== "object" || !("props" in node)) return;
    const element = node as { props: Record<string, unknown> };
    found.push(element);
    Object.values(element.props).forEach(walk);
  };
  walk(tree);
  const notice = found.find(element => typeof element.props.run === "function" && "notice" in element.props)!;
  const run = notice.props.run as (command: string) => void;
  for (const command of ["chooseAnotherName", "useExistingFolder", "newFolderElsewhere"]) run(command);
  expect(calls).toEqual(["chooseAnotherName", "useExistingFolder", "newFolderElsewhere"]);
  // The card's New folder opens the panel through the step.
  const card = found.find(element => typeof element.props.newFolder === "function")!;
  (card.props.newFolder as () => void)();
  expect(calls.at(-1)).toBe("newFolder");
});

const shop = "/Users/ada/code/shop";
const shopRoots = {
  worktreeRoot: shop,
  roots: [
    { path: shop + "/apps/mobile", registered: false },
    { path: shop + "/apps/web", registered: true },
    { path: shop + "/packages/web", registered: false },
    { path: shop + "/tools/admin", registered: false, code: "invalid_config" as const },
  ],
};
const mobile = shopRoots.roots[0]!.path;
const shopPhase: ProjectStepState["phase"] = { kind: "candidates", inspectionId: "shop", choice: mobile, url: null, candidates: [{ path: mobile, changes: [] }] };

test("the project count heading scales to 1.17 times the panel text", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
  expect(css).toMatch(/\.ob-roots-label \{[^}]*font-size: 1\.17em;/);
});

test("a single named list shows the count, distinguishes equal project names by path and marks existing and broken roots", () => {
  const html = screen({ group: shopRoots, phase: shopPhase }, { use: "addPage" });
  const id = /<ul[^>]+aria-labelledby="([^"]+)"/.exec(html)?.[1];
  expect(id).toBeTruthy();
  expect(html).toContain(`id="${id}">4 projects in shop</`);
  expect(html).toContain(">~/code/shop</");
  const list = html.match(/<ul\b[^>]*>(.*?)<\/ul>/s)?.[1] ?? "";
  const rows = list.match(/<li\b[^>]*>.*?<\/li>/gs);
  expect(rows).toHaveLength(4);
  expect(rows![1]).toMatch(/>web<.*?>apps\/web<.*?>Already added</s);
  expect(rows![2]).toMatch(/>web<.*?>packages\/web</s);
  expect(rows![3]).toContain(">Config error<");
  expect(list).not.toMatch(/<(?:button|input|a)\b|tabindex="0"|role="(?:radio|checkbox)"/);
  expect(html).toContain("Projects with a config error are added too. They show Config error in the sidebar until their config is fixed.");
  expect(html).toContain(">Add 3 projects<");
  expect(html).not.toContain("didn’t look through every folder");
});

test("a long list includes every project in the panel and the add button follows its last row", () => {
  const roots = Array.from({ length: 12 }, (_, index) => ({ path: shop + "/app-" + index, registered: false }));
  const html = screen({ group: { worktreeRoot: shop, roots }, phase: shopPhase }, { use: "addPage" });
  expect(html.match(/<li\b/g)).toHaveLength(12);
  expect(html).toMatch(/>app-11<.*?<\/ul>.*?>Add 12 projects</s);
});

test("a stopped search distinguishes missing projects from a folder that still offers setup", () => {
  const html = screen({ group: { ...shopRoots, belowTruncated: true }, phase: shopPhase }, { use: "addPage" });
  expect(html).toContain("Doan didn’t look through every folder in shop, so this list may be missing projects. To add one it missed, choose its folder.");
  const setup = screen({ group: { worktreeRoot: shop, belowTruncated: true }, phase: {
    kind: "setup", url: null, inspectionId: "setup", path: shop, changes: [".doan/config.json"],
  } }, { use: "addPage" });
  expect(setup).toContain("Doan didn’t look through every folder in shop, so it may have missed a Doan project there. To add that project instead, change the folder to it.");
  expect(setup).toContain("Set up this folder for Doan");
  expect(setup).not.toContain("0 projects");
});

test("while adding, the progress status names the repository under the read-only project list", () => {
  const html = screen({ group: shopRoots, phase: { kind: "selecting", path: mobile } }, { use: "addPage", busy: true });
  expect(html).toMatch(/>packages\/web<.*?<\/ul>.*?role="status".*?>Adding 3 projects<.*?>~\/code\/shop</s);
  expect(html).not.toMatch(/>Choose another folder<|>Add 3 projects<|>Cancel</);
});

test("a failed write keeps the list and puts the failed project's name, relative path and Retry in the alert", () => {
  const group = { ...shopRoots, roots: shopRoots.roots.map((row, index) => ({ ...row, registered: index < 2 })) };
  const html = screen({ group, phase: shopPhase, error: { code: "project_save_failed", path: shop + "/packages/web" } }, { use: "addPage" });
  expect(html.match(/>Already added</g)).toHaveLength(2);
  expect(html).toMatch(/role="alert" tabindex="-1".*?>Couldn’t add web \(packages\/web\)<.*?>Doan couldn’t save the project list\. Retry adds the 2 projects not added yet\.<.*?>Retry<\/button>/s);
  expect(html).toMatch(/<button[^>]* disabled=""[^>]*>Add 2 projects</);
});

test("a parent folder keeps its repository radios above the selected repository's project list", () => {
  const html = screen({ group: shopRoots, phase: { ...shopPhase, kind: "candidates", inspectionId: "inner", url: null,
    candidates: ["/Users/ada/code/api", shop].map(path => ({ path, changes: [] })), choice: shop,
  } }, { use: "addPage" });
  expect(html.match(/type="radio"/g)).toHaveLength(2);
  expect(html).toMatch(/role="radiogroup".*?checked="".*?>shop<.*?>4 projects in shop<.*?<ul\b/s);
  expect(html).toContain(">Add 3 projects<");
});

test.each(["onboarding", "addPage"] as const)("the %s clone choice explains when the selected storage mode applies", use => {
  const url = "https://github.com/acme/shop";
  const html = screen({ url, storage: "local", phase: { kind: "clone", url, destination: shop, inspectionId: "clone" } }, { use });
  expect(html).toContain('id="ob-clone-storage-note">This choice is used only if the repository doesn’t have Doan set up yet. A repository that already has it keeps its own setting.</p>');
  expect(html).toMatch(/<button[^>]*aria-describedby="ob-clone-storage-note"[^>]*>(?:Add project|Clone and continue)</);
});

test.each(["onboarding", "addPage"] as const)("the %s result marks every registered root and keeps recovery and navigation relevant", use => {
  const state = { group: { ...shopRoots, belowTruncated: true as const }, phase: { kind: "ready" as const, root: mobile }, keptCloneMode: true as const };
  const html = screen(state, { use });
  expect(html).toContain(`>${use === "onboarding" ? "Your projects are ready" : "4 projects added"}</h2>`);
  expect(html.match(/>Added</g)).toHaveLength(4);
  expect(html).toContain(">Config error<");
  expect(html).toContain("To add one it missed, add its folder from Add Projects.");
  expect(html).toContain("shop’s Doan files are already in Git, so Doan kept them there. To keep them out of Git on this Mac, change it in Project Settings.");
  expect(html).not.toMatch(/Choose another folder|Your selected project will be ready on Home/);
  if (use === "addPage") {
    expect(html).toContain("Doan found them in the repository you just cloned.");
    expect(html.match(/<button\b/g)).toHaveLength(1);
    expect(html).toContain(">Go to Home<");
  } else {
    expect(html).toContain("Back</button>");
    expect(html).toContain(">Open Doan<");
  }
  const { keptCloneMode: _kept, ...unchanged } = state;
  expect(screen(unchanged, { use })).not.toContain("Doan kept them there");
});
