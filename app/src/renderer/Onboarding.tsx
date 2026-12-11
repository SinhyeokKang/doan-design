import { useEffect, useId, useReducer, useRef, useState, type DragEvent, type RefObject } from "react";
import { imeEcho, imeEnded, imeKey } from "./imeEcho";
import { ArrowLeft, ArrowRight, Check, FileWarning, Folder, FolderOpen, FolderPlus, GitBranch } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import type { Provider } from "../main/agentAuth/types";
import type { OnboardingState, ProjectRoots } from "../formats/types";
import { nextFocusIndex } from "./onboardingView";
import { noAgentReadyNotice, type AuthCommand, type Button, type Notice, type ProviderView, type pasteDialog, type stopDialog } from "./agentAuthView";
import { providerLogo } from "./homeComposer";
import { AgentStepSession } from "./agentStep";
import { agentSignIn } from "./agentSignIn";
import { useActivationFocus } from "./activationFocus";
import { cloneDialog, projectFooter, projectNoticeCode, projectNoticeSlot, ProjectStepSession, separateReady, type CloneDialog as CloneDialogView, type ProjectError, type ProjectStepState, type ProjectUse, type SetupStorage } from "./projectStep";
import { canAdvance, initialScene, nextScene, setupSteps, type Scene, type SceneEvent, type SetupStep } from "./onboardingScene";
import { projectHue, projectInitial } from "./shellNavigation";
import { tilde } from "./onboardingView";
import { AlertIcon } from "./AlertIcon";
import { withChips } from "./codeChips";
import { StorageCard } from "./StorageChoice";
import { OPERATION_MESSAGES } from "../main/onboarding/operations";
import { keptLocal } from "./storageRules";
import { needsRepositoryChoice } from "../main/onboarding/repository";
import { separateOutcomes } from "../main/onboarding/separatePlan";
import { SourceRepositoryMenu } from "./SourceRepositoryMenu";
import type { BuddyId } from "./buddies";
import type { PreferencesSnapshot } from "../main/preferences";
import type { BuddySelection } from "./buddySelection";
import { buddyChoiceOff, buddyFailureText, buddyGate } from "./buddyChoice";
import { BuddyFailureNotice, BuddyFlow, focusChecked } from "./BuddyPicker";
import { preferencesNotice } from "./SettingsNotifications";
import { DEVICE, parentPath, windowPlatform } from "./windowPlatform";
import { baseName } from "../platform/labels";
import { MenuButton } from "./ChromeStart";
import { bootDebug } from "./bootDebug";

const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), [href], [tabindex]:not([tabindex="-1"])';

// The words on top and the buddies' group photo running off the bottom edge, the same whatever buddy is saved. A photo that
// can't be read hides and leaves the words as they are.
export function Welcome({ start }: { start: () => void }) {
  const [photo, setPhoto] = useState(true);
  return <div className="ob-welcome-main">
    <div className="ob-welcome-copy">
      <div className="ob-wordmark">Doan</div>
      <h1 tabIndex={-1}>A place for your next idea.<br />Bring it to life on canvas.</h1>
      <div className="ob-welcome-action"><button type="button" className="doan-button" data-ui-variant="prominent" data-ui-size="lg" onClick={start}>Get started<ArrowRight aria-hidden="true" /></button></div>
    </div>
    {photo && <div className="ob-welcome-photo"><img src="buddies/group/group.png" alt="Doan’s five buddies, Doany, Puri, Dungdung, Popo and Dori, huddled together" onError={() => setPhoto(false)} /></div>}
  </div>;
}

// The AppShell mode capsule as a stepper, drawn with the shared buttons: the current step is the white pill, a done
// step shows a check and goes back; an ahead step goes forward (Project only with a ready agent).
export function SetupSteps({ scene, canProject, busy, go }: { scene: Scene; canProject: boolean; busy: boolean; go: (to: SetupStep) => void }) {
  return <nav className="ob-steps" aria-label="Setup steps">{setupSteps(scene).map(item => item.state === "current"
    ? <button key={item.step} type="button" className="doan-button current" data-ui-size="sm" data-ui-variant="subtle" aria-current="step">{item.n} <span>{item.title}</span></button>
    : item.state === "done"
      ? <button key={item.step} type="button" className="doan-button" data-ui-size="sm" data-ui-variant="ghost" aria-label={item.label ?? undefined} disabled={busy} onClick={() => go(item.step)}><span aria-hidden="true">✓</span> <span>{item.title}</span></button>
      : <button key={item.step} type="button" className="doan-button" data-ui-size="sm" data-ui-variant="ghost" disabled={item.step === "project" && !canProject} onClick={() => go(item.step)}>{item.n} <span>{item.title}</span></button>)}
  </nav>;
}

// variant: the surface's own weight for the button, when it differs from the view's (a notice's actions).
function ActionButton<C extends string>({ button, run, data, variant = button.variant }: { button: Button<C>; run: (command: C) => void; data?: Record<string, string>; variant?: string }) {
  return <>
    {button.note && <span className="ob-button-note">{button.note}</span>}
    <button type="button" className="doan-button" data-ui-variant={variant} data-ui-size="sm" data-command={button.command} aria-label={button.ariaLabel} disabled={button.disabled} {...data} onClick={() => run(button.command)}>{button.label}</button>
  </>;
}

// On first run's transparent overlay a notice takes the white panel surface; on a white surface it keeps the inset notice.
// live: false drops its live role for a page whose one live region announces changes (Settings > MCP Connectors).
export function NoticeView<C extends string = AuthCommand>({ notice, run, panel = false, live = true }: { notice: Notice<C>; run: (command: C) => void; panel?: boolean; live?: boolean }) {
  const stacked = notice.actions.length > 1;
  return <>
    <div className={`doan-notice${notice.role === "alert" ? " error" : ""}${panel ? " doan-panel" : ""}${stacked ? " stacked" : ""}`} role={live ? notice.role : undefined} tabIndex={-1}>
      {notice.spinner ? <span className="doan-spinner doan-alert-icon" aria-hidden="true" /> : <AlertIcon />}
      <span className="ob-notice-text selectable">{notice.title && <strong className="ob-notice-title">{notice.title}</strong>}{notice.body && <span className="ob-notice-body">{notice.body}</span>}</span>
      {notice.actions.length > 0 && <div className="ob-notice-actions">
        {notice.actions.map(button => <ActionButton key={button.command} button={button} run={run} variant={button.variant === "subtle" && !panel ? "panel" : button.variant} />)}
      </div>}
    </div>
    {notice.note && <p className="ob-provider-help">{notice.note}</p>}
  </>;
}

export function ProviderRow({ view, run }: { view: ProviderView; run: (command: AuthCommand) => void }) {
  return <div className="ob-provider" data-provider={view.provider}>
    <div className="ob-provider-row">
      <span className="ob-provider-mark" aria-hidden="true"><img src={providerLogo(view.provider)} alt="" /></span>
      <div className="ob-provider-label"><strong>{view.name}</strong>{view.detail !== null && <span className="selectable" role={view.detailRole ?? undefined}>{view.detail}</span>}</div>
      {view.button && <ActionButton button={view.button} run={run} />}
    </div>
    {view.helper && <p className="ob-provider-help">{view.helper}</p>}
    {view.notice && <NoticeView notice={view.notice} run={run} />}
    {view.paste && <p className="ob-page-help">{view.paste.prompt} <ActionButton button={view.paste.button} run={run} data={{ "data-paste": view.provider }} /></p>}
  </div>;
}

export function AgentFooter({ canContinue, busy, back, next, continueRef }: { canContinue: boolean; busy: boolean; back: () => void; next: () => void; continueRef?: (node: HTMLButtonElement | null) => void }) {
  return <div className="ob-footer">
    <button type="button" className="doan-button" data-ui-variant="subtle" disabled={busy} onClick={back}><ArrowLeft aria-hidden="true" />Back</button>
    {/* Busy is not native disabled: Chromium would drop the focus of the pressed Continue to <body> while it waits. */}
    <button type="button" className="doan-button" data-ui-variant="prominent" disabled={!canContinue && !busy} aria-disabled={busy || undefined} aria-busy={busy || undefined} data-continue="" ref={continueRef}
      onClick={() => { if (!busy) next(); }}>{busy && <span className="doan-spinner" aria-hidden="true" />}Continue<ArrowRight aria-hidden="true" /></button>
  </div>;
}

// Module state: keys arrive one at a time, and these helpers have no hooks.
const ime = imeEcho();
// Escape answers the open child dialog only; the onboarding window behind it stays.
export function dialogKeys(close: () => void) {
  return (event: { key: string; nativeEvent: { isComposing: boolean; keyCode: number }; preventDefault(): void; stopPropagation(): void }) => {
    const composed = imeKey(ime, event.key, event.nativeEvent);
    if (event.key !== "Escape") return;
    event.preventDefault(); event.stopPropagation();
    if (composed === null) close();
  };
}
export const openModal = (node: HTMLDialogElement | null) => { if (node && !node.open) node.showModal(); };
// showModal() focuses the dialog's first control and the scene effect reaches the heading only a frame later; focusing the
// heading in the same task leaves no frame in which that control's focus ring can paint.
export function openOverlay(node: Pick<HTMLDialogElement, "open" | "showModal"> | null, heading: { focus(): void } | null) {
  if (!node || node.open) return;
  node.showModal();
  heading?.focus();
}

export function PasteDialog({ view, value, submittable, tooLong, busy, change, submit, close }: {
  view: ReturnType<typeof pasteDialog>; value: string; submittable: boolean; tooLong: boolean; busy: boolean; change: (value: string) => void; submit: () => void; close: () => void;
}) {
  return <dialog className="doan-dialog doan-scroll" data-ui-size="compact" aria-labelledby="ob-paste-title" aria-busy={busy || undefined} ref={openModal}
    onCancel={event => { event.preventDefault(); close(); }} onKeyDown={dialogKeys(close)} onCompositionEnd={() => imeEnded(ime)}>
    <form className="ob-dialog-form" onSubmit={event => { event.preventDefault(); if (submittable) submit(); }}>
      <div className="doan-dialog-header"><div className="doan-dialog-heading"><h3 className="doan-dialog-title" id="ob-paste-title">{view.title}</h3><p className="doan-dialog-description">{view.body}</p></div></div>
      {/* While submitting nothing is natively disabled, so focus stays where Enter or the press left it: the field turns
          read-only, Cancel dims (closeDialog refuses it) and Submit spins. */}
      <div className="field-group">
        <input className="doan-input" aria-label={view.inputLabel} placeholder={view.placeholder} spellCheck={false} value={value} autoFocus readOnly={busy} onChange={event => change(event.target.value)} />
        {tooLong && <p className="settings-msg error" role="alert"><AlertIcon /><span>This address is too long to submit.</span></p>}
      </div>
      <div className="doan-dialog-actions">
        <button type="button" className="doan-button" data-ui-variant={view.cancel.variant} aria-disabled={busy || undefined} data-disabled={busy ? "" : undefined} onClick={close}>{view.cancel.label}</button>
        <button type="submit" className="doan-button" data-ui-variant={view.submit.variant} disabled={!busy && !submittable} aria-disabled={busy || undefined} aria-busy={busy || undefined}>
          {busy && <span className="doan-spinner" aria-hidden="true" />}{view.submit.label}</button>
      </div>
    </form>
  </dialog>;
}

export function StopDialog({ view, busy, confirm, close }: { view: ReturnType<typeof stopDialog>; busy: boolean; confirm: () => void; close: () => void }) {
  return <dialog className="doan-dialog doan-scroll" data-ui-size="compact" role="alertdialog" aria-labelledby="ob-stop-title" aria-describedby="ob-stop-body" ref={openModal}
    onCancel={event => { event.preventDefault(); close(); }} onKeyDown={dialogKeys(close)}>
    <div className="doan-dialog-header"><div className="doan-dialog-heading"><h3 className="doan-dialog-title" id="ob-stop-title">{view.title}</h3><p className="doan-dialog-description" id="ob-stop-body">{view.body}</p></div></div>
    <div className="doan-dialog-actions">
      <button type="button" className="doan-button" data-ui-variant={view.cancel.variant} autoFocus onClick={close}>{view.cancel.label}</button>
      <button type="button" className="doan-button" data-ui-variant={view.confirm.variant} disabled={busy} data-consent="" onClick={confirm}>{view.confirm.label}</button>
    </div>
  </dialog>;
}

// Where focus goes when the control just used is removed or disabled: the row's first usable control in DOM order, else its
// notice, else the step heading. Sign out acts at once, so recovery never lands on it.
export function firstUsable(view: ProviderView): AuthCommand | "notice" | null {
  const usable = [view.button, ...(view.notice?.actions ?? []), view.paste?.button].find(button => button && !button.disabled && button.command !== "signOut");
  return usable ? usable.command : view.notice ? "notice" : null;
}
interface FocusNode { isConnected: boolean; matches(selector: string): boolean }
// Automatic focus never lands on a button that writes or consents (data-consent); the caller falls back to the
// heading. The user's own Tab still reaches it.
export function recoveryControl<T extends Pick<FocusNode, "matches">>(first: T | null): T | null { return first && !first.matches("[data-consent]") ? first : null; }
// active is null when focus fell to <body>. Focus the user moved elsewhere is theirs and is released.
export function focusLost(active: FocusNode | null, watched: FocusNode): "keep" | "recover" | "release" {
  const usable = watched.isConnected && !watched.matches(":disabled");
  if (active === watched && usable) return "keep";
  if (active === null || active === watched) return "recover";
  return "release";
}

export function AgentStep({ session, heading, back, next }: { session: AgentStepSession; heading: (node: HTMLHeadingElement | null) => void; back: () => void; next: () => void }) {
  const { state } = session;
  const list = session.view();
  const continueButton = useRef<HTMLButtonElement | null>(null);
  // The row whose control the user last used, and the element holding (or last given) its focus.
  const watch = useRef<{ provider: Provider; node: HTMLElement } | null>(null);
  const title = useRef<HTMLHeadingElement | null>(null);
  // A sign-in finished in the browser lands with the window in the background, so the hand-offs below are made again
  // on activation (POSTMORTEM 2026-11-17).
  const handFocus = useActivationFocus();
  useEffect(() => { session.enter(); }, []);
  useEffect(() => {
    const focus = state.focus;
    if (!focus) return;
    requestAnimationFrame(() => handFocus(() => {
      if (focus.target === "continue") { continueButton.current?.focus(); return; }
      // The attempt may have ended meanwhile; the step heading is the next stable place.
      const paste = document.querySelector<HTMLElement>(`[data-paste="${focus.provider}"]`);
      (paste && !paste.matches(":disabled") ? paste : title.current)?.focus();
    }));
  }, [state.focus?.seq]);
  // After every render (a snapshot, a reply, a closed stop dialog): a watched control that went away or was disabled
  // hands focus on within its row, never to <body>. A dialog keeps its own focus meanwhile.
  useEffect(() => {
    const watched = watch.current;
    if (!watched || state.dialog) return;
    requestAnimationFrame(() => {
      if (watch.current !== watched) return;
      const active = document.activeElement === document.body ? null : document.activeElement;
      const decision = focusLost(active, watched.node);
      if (decision === "release") { watch.current = null; return; }
      if (decision === "keep") return;
      const row = document.querySelector(`.ob-provider[data-provider="${watched.provider}"]`);
      const view = session.view().providers.find(p => p.provider === watched.provider);
      const target = view ? firstUsable(view) : null;
      const node = target === "notice" ? row?.querySelector<HTMLElement>(".doan-notice") : target ? row?.querySelector<HTMLElement>(`[data-command="${target}"]:not(:disabled)`) : null;
      const next = node ?? title.current;
      if (!next) return;
      handFocus(() => next.focus());
      watched.node = next;
    });
  });
  const run = (provider: Provider) => (command: AuthCommand) => {
    // The paste modal returns focus itself (its button, else the heading).
    watch.current = command === "pasteAddress" || !(document.activeElement instanceof HTMLElement) ? null : { provider, node: document.activeElement };
    void session.command(provider, command);
  };
  const stop = session.stopView(), paste = session.pasteView();
  return <>
    <div className="ob-heading">
      <h2 tabIndex={-1} ref={node => { title.current = node; heading(node); }}>Connect your agent</h2>
      <p>{list.anyReady ? "You’re connected. Add another agent or continue." : "Sign in to at least one agent to continue."}</p>
    </div>
    {list.notice && <div className="ob-list-notice"><NoticeView panel notice={list.notice} run={command => { if (command === "read") session.retryRead(); }} /></div>}
    {list.providers.length > 0 && <div className="doan-panel ob-provider-list">{list.providers.map(view => <ProviderRow key={view.provider} view={view} run={run(view.provider)} />)}</div>}
    <p className="ob-fine">{list.anyReady ? "You can manage your connections later in Settings." : `Your agent account stays on this ${DEVICE}.`}</p>
    <p className="ob-live" role="status">{state.announcement?.text}</p>
    <AgentFooter canContinue={session.canContinue()} busy={state.continuing} back={back} next={next} continueRef={node => { continueButton.current = node; }} />
    {stop && <StopDialog view={stop} busy={false} confirm={() => void session.confirmStop()} close={() => session.closeDialog()} />}
    {paste && state.dialog?.kind === "paste" && <PasteDialog view={paste} value={state.dialog.value} submittable={session.pasteSubmittable()} tooLong={session.pasteTooLong()} busy={state.dialog.submitting}
      change={value => session.setPaste(value)} submit={() => void session.submitPaste()} close={() => session.closeDialog()} />}
  </>;
}

// Leaving the Agent step goes through the session first: forward cancels this window's own sign-ins (Continue and the Project
// pill alike), and a move whose scene changed while it waited is dropped.
export function sceneMover(agents: Pick<AgentStepSession, "continue" | "back">, move: (event: SceneEvent) => void, generation: () => number) {
  return {
    forward(): void { const at = generation(); void agents.continue().then(advanced => { if (advanced && generation() === at) move({ type: "continue" }); }); },
    back(): void { const at = generation(); void agents.back().then(() => { if (generation() === at) move({ type: "back" }); }); },
  };
}

const nameOf = (path: string) => baseName(path, windowPlatform()) || path;
const shown = (path: string, home: string | null) => home ? tilde(path, home) : path;

// The sidebar's thumbnail rule (projectHue, first code point) at the onboarding card size.
export function ProjectThumbnail({ path }: { path: string }) {
  const name = nameOf(path);
  return <span className={`shell-thumbnail onboarding-thumbnail hue-${projectHue(name)}`} aria-hidden="true">{projectInitial(name)}</span>;
}
export function ChosenProject({ path, home, change, busy }: { path: string; home: string | null; change?: () => void; busy?: boolean }) {
  return <div className="doan-panel ob-chosen"><ProjectThumbnail path={path} /><div><strong>{nameOf(path)}</strong><p className="ob-path selectable">{shown(path, home)}</p></div>
    {change ? <button type="button" className="doan-button" data-ui-variant="subtle" data-ui-size="sm" aria-label="Change app folder" disabled={busy} onClick={change}>Change</button> : <Check aria-hidden="true" />}</div>;
}
function rootCaption(path: string, worktree: string): string {
  return path === worktree ? "." : path.slice(worktree.length + 1);
}

// spaced: under the URL field or the choice cards, the chosen card's gap.
function ProjectList({ group, home, added, afterChoices, spaced = afterChoices }: { group: ProjectRoots; home: string | null; added: boolean; afterChoices?: boolean; spaced?: boolean | undefined }) {
  const label = useId();
  const { roots, worktreeRoot } = group;
  if (!roots?.length || !worktreeRoot) return null;
  return <div className={spaced ? "ob-roots ob-spaced" : "ob-roots"}>
    <h3 className="ob-field-label ob-roots-label" id={label}>{roots.length} {roots.length === 1 ? "project" : "projects"} in {nameOf(worktreeRoot)}</h3>
    {!afterChoices && <p className="ob-path selectable">{shown(worktreeRoot, home)}</p>}
    <ul className="doan-panel ob-provider-list ob-root-list" aria-labelledby={label}>
      {roots.map(root => <li key={root.path} className="ob-provider ob-root">
        <div className="ob-provider-row">
          <span className="ob-provider-mark" aria-hidden="true"><ProjectThumbnail path={root.path} /></span>
          <div className="ob-provider-label"><strong>{nameOf(root.path)}</strong><span className="selectable">{rootCaption(root.path, worktreeRoot)}</span></div>
          {(added || root.registered || root.code) && <span className="ob-root-states">
            {(added || root.registered) && <span className="ob-root-state"><Check aria-hidden="true" />{added ? "Added" : "Already added"}</span>}
            {root.code && <span className="ob-root-state problem"><FileWarning aria-hidden="true" />Config error</span>}
          </span>}
        </div>
      </li>)}
    </ul>
  </div>;
}

// Each choice is a card like the chosen project. A visible radio at the start shows the choice; the native radio under it keeps
// arrow keys and Space, and Enter picks too.
export function ProjectChoice({ paths, choice, home, pick, name }: {
  paths: readonly string[]; choice: string | null; home: string | null; pick: (path: string) => void; name: string;
}) {
  return <div role="radiogroup" aria-label={name} className="ob-choice-list">{paths.map(path => <label className="doan-panel ob-choice" key={path}>
    <input type="radio" name={name} checked={choice === path} onChange={() => pick(path)} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); pick(path); } }} />
    <span className="ob-radio" aria-hidden="true" />
    <ProjectThumbnail path={path} />
    <span className="ob-choice-text"><strong>{nameOf(path)}</strong><small>{shown(path, home)}</small></span>
  </label>)}</div>;
}

const GIT_INIT_ID = "ob-setup-git-init";
type ProjectAction = "chooseFolder" | "chooseExisting" | "edit" | "retry" | "changeLocation" | "useExisting" | "backToAgents" | "chooseAnotherName" | "useExistingFolder" | "newFolderElsewhere";
// status: a state, not a failure (a cancelled clone); it has no error tone and is announced politely.
interface ProjectNotice { title?: string; body: string; detail?: string; note?: string; status?: true; actions: { command: ProjectAction; label: string }[] }
const action = (command: ProjectAction, label: string) => ({ command, label });
// fromUrl: a chosen folder must be that repository's. folder: named in a mismatch, as "This folder" would read as the clone
// destination. home shortens New folder's location; directory: that existing name is usable.
export function projectNotice(error: ProjectError, message: string | undefined, destination: string | null, fromUrl = false, insideProject: string | null = null, folder: string | null = null, detail: string | null = null, home: string | null = null, directory = true): ProjectNotice {
  // Every folder chosen from a URL screen is checked against that repository.
  const choose: ProjectAction = fromUrl ? "chooseExisting" : "chooseFolder";
  // A clone that landed and whose setup or storage then failed is told in main's own words (they say the clone stayed),
  // which differ from the code's fixed message.
  const landed = fromUrl && destination !== null && (error === "init_failed" || error === "local_not_git" || error === "local_exclude_failed") && message !== undefined && message !== OPERATION_MESSAGES[error];
  if (landed) return { body: message, actions: [action("useExisting", "Use existing folder")] };
  switch (error) {
    case "invalid_url": return { body: "Enter a GitHub repository URL, such as https://github.com/owner/repository.", actions: [] };
    case "access_failed": return { title: "Couldn’t access this repository", body: "Check your account and repository access with gh auth login, then try again.", actions: [action("chooseFolder", "Choose local folder"), action("retry", "Retry")] };
    case "remote_mismatch": return { body: `${folder !== null ? nameOf(folder) : "This folder"} belongs to a different repository.`, actions: fromUrl
      ? [action("edit", "Edit repository URL"), action("chooseExisting", "Choose another folder")] : [action("chooseFolder", "Choose another folder")] };
    case "project_unavailable": case "path_unavailable":
      // Copy: the destination never existed, so "no longer available" would not explain it.
      if (insideProject !== null) return { body: `This location is inside the Doan project ${insideProject}. Choose a location outside it.`, actions: [action("changeLocation", "Change location")] };
      return { body: "This folder is no longer available. Choose it again or select another folder.", actions: [action(choose, "Choose folder")] };
    case "destination_exists": return { body: "A folder already exists at this destination. Choose another location or use the existing folder.", actions: [action("changeLocation", "Change location"), action("useExisting", "Use existing folder")] };
    case "init_failed": return { body: "Couldn’t set up this folder. Check folder access and try again.", actions: [action(choose, "Choose another folder"), action("retry", "Retry")] };
    // The setup was refused and nothing was written; the choice stays, so Include in Git is one press away.
    // Main's own words when it has them: in the home folder Doan creates no repository, so git init is no way out.
    case "local_not_git": return { body: message !== undefined && message !== OPERATION_MESSAGES.local_not_git ? message : "This folder isn’t a Git repository, so Doan can’t keep its files out of Git. Choose Include in Git, or run git init here first.", actions: [action(choose, "Choose another folder"), action("retry", "Retry")] };
    case "local_exclude_failed": return { body: "Couldn’t add Doan’s lines to .git/info/exclude, so nothing was set up. Make sure the repository’s Git metadata and its exclude file can be read and written, then retry.", actions: [action(choose, "Choose another folder"), action("retry", "Retry")] };
    case "config_invalid": return { body: "This folder’s Doan configuration couldn’t be read. Fix it and retry, or choose another folder.", actions: [action(choose, "Choose another folder"), action("retry", "Retry")] };
    // The CLI read the folder but failed for a reason other than its configuration; its message says why.
    case "project_unreadable": return { body: "Doan couldn’t read this folder. Fix the problem shown below and retry, or choose another folder.", ...(detail ? { detail } : {}), actions: [action(choose, "Choose another folder"), action("retry", "Retry")] };
    case "clone_failed": return { body: "Couldn’t clone this repository. Check your connection and folder access, then retry.", ...(destination ? { detail: destination } : {}), actions: [action("changeLocation", "Change location"), action("retry", "Retry")] };
    // A setup (no destination) needed Git to create the folder's repository; the clone screen keeps its own notice.
    case "git_missing": return destination === null
      ? { body: "Git isn’t installed, so Doan can’t create a repository here. Install the Command Line Tools with xcode-select --install, then check again, or choose Include in Git.", actions: [action(choose, "Choose another folder"), action("retry", "Check again")] }
      : { body: "Install Git to clone a repository, or choose a local folder.", actions: [action(choose, "Choose local folder"), action("retry", "Check again")] };
    // A setup that could not remove the .git it created names it in main's words; a clone's leftovers keep the default.
    case "cleanup_failed": if (destination === null && message !== undefined) return { body: message, actions: [action(choose, "Choose another folder"), action("retry", "Retry")] };
      return { body: message ?? "Something changed while Doan was checking. Try again.", actions: [action("retry", "Retry")] };
    // "Doan didn’t replace it" stays true after macOS's own Replace prompt: main never replaces anything. Change location reopens at
    // the default location, not the one that failed.
    case "folder_exists": {
      const name = folder !== null ? nameOf(folder) : "";
      const where = shown(folder !== null ? parentPath(folder, windowPlatform()) : "", home);
      return directory
        ? { body: `A folder named “${name}” already exists in ${where}. Doan didn’t replace it. Choose another name or use the existing folder.`, actions: [action("chooseAnotherName", "Choose another name"), action("useExistingFolder", "Use existing folder")] }
        : { body: `An item named “${name}” already exists in ${where} and isn’t a folder. Doan didn’t replace it. Choose another name.`, actions: [action("chooseAnotherName", "Choose another name")] };
    }
    case "folder_inside_project": return { body: `This location is inside the Doan project ${insideProject ?? ""}. Choose a location outside it.`, actions: [action("newFolderElsewhere", "Change location")] };
    case "folder_create_failed": return { body: "Couldn’t create this folder. Check folder access, then choose another location.", ...(folder !== null ? { detail: folder } : {}), actions: [action("newFolderElsewhere", "Change location")] };
    case "completion_save_failed": return { body: "Your project is ready, but setup completion couldn’t be saved. Retry to finish.", actions: [] };
    case "completion_unsupported_version": return { title: "Setup was saved by a newer version of Doan", body: "Open this project with that version, or update Doan.", actions: [] };
    case "no_ready_agent": { const notice = noAgentReadyNotice(null)!; return { body: notice.body!, ...(notice.note ? { note: notice.note } : {}), actions: [action("backToAgents", "Back to agents")] }; }
    // Main's fixed message (a kept clone folder names the path to remove); never tool output.
    default: return { body: message ?? "Something changed while Doan was checking. Try again.", actions: [action("retry", "Retry")] };
  }
}

// A cancelled clone is a state with its own recovery; Find repository beside it opens the clone dialog again.
export function cancelledNotice(): ProjectNotice {
  return { status: true, body: "Cloning was cancelled. Choose a folder or try again.", actions: [action("chooseExisting", "Choose local folder")] };
}
// The clone's checkout stays where it was published; Retry checks it again and never clones.
export function checkFailedNotice(checkout: string, message: string | undefined, home: string | null): ProjectNotice {
  return { title: "Couldn’t check the cloned folder", body: `${nameOf(checkout)} was cloned to ${shown(checkout, home)}. Retry checks it again without cloning.`, ...(message ? { detail: message } : {}), actions: [action("retry", "Retry")] };
}
// Actions share one weight set by the surface: panel on the inset fill, subtle on first run's white notice, where panel would
// lose its fill. The main action stays the footer's; Retry repeats a write, so it is marked as consent.
export function projectNoticeActions(notice: ProjectNotice, panel: boolean) {
  const variant: "panel" | "subtle" = panel ? "subtle" : "panel";
  return { stacked: notice.actions.length > 1, buttons: notice.actions.map(({ command, label }) => ({ command, label, variant, consent: command === "retry" })) };
}
// paths: absolute paths the notice may name as code (a .git a failed setup left behind).
// The detail (main's own account) or note is the notice's second line.
function ProjectNoticeView({ notice, run, id, panel = false, paths = [] }: { notice: ProjectNotice; run: (command: ProjectAction) => void; id?: string; panel?: boolean; paths?: readonly string[] }) {
  const body = withChips(notice.body, paths);
  const { stacked, buttons } = projectNoticeActions(notice, panel);
  const className = ["doan-notice", notice.status ? null : "error", panel ? "doan-panel" : null, stacked ? "stacked" : null, "ob-project-notice"].filter(Boolean).join(" ");
  return <div className={className} role={notice.status ? "status" : "alert"} tabIndex={-1} id={id}><AlertIcon />
    <span className="ob-notice-text selectable">{notice.title ? <><strong className="ob-notice-title">{notice.title}</strong><span className="ob-notice-body">{body}</span></> : body}
      {notice.detail && <span className="ob-notice-reason selectable">{notice.detail}</span>}
      {notice.note && <span className="ob-notice-reason selectable">{notice.note}</span>}</span>
    {buttons.length > 0 && <div className="ob-notice-actions">
      {buttons.map(button => <button key={button.command} type="button" className="doan-button" data-ui-variant={button.variant} data-ui-size="sm" data-consent={button.consent ? "" : undefined} onClick={() => run(button.command)}>{button.label}</button>)}
    </div>}
  </div>;
}
function Progress({ title, body, panel = false }: { title: string; body?: string; panel?: boolean }) {
  return <div className={panel ? "doan-notice doan-panel ob-project-notice" : "doan-notice ob-project-notice"} role="status" tabIndex={-1}><span className="doan-spinner doan-alert-icon" aria-hidden="true" /><span className="selectable"><strong className="ob-notice-title">{title}</strong>{body && <span className="ob-notice-body">{body}</span>}</span></div>;
}
// First run's Back carries its arrow; the page's Cancel leaves the page and has none. describedBy: the git init line, when the
// primary is the setup consent and the plan creates a repository.
function Footer({ use, footer, back, next, describedBy }: { use: ProjectUse; footer: NonNullable<ReturnType<typeof projectFooter>>; back: () => void; next: () => void; describedBy?: string | undefined }) {
  return <div className={footer.back === null ? "ob-footer add-footer submit-only" : use === "addPage" ? "ob-footer add-footer" : "ob-footer"}>
    {footer.back && <button type="button" className="doan-button" data-ui-variant="subtle" disabled={footer.back.disabled} onClick={back}>{use === "onboarding" && <ArrowLeft aria-hidden="true" />}{footer.back.label}</button>}
    {footer.primary && <button type="button" className="doan-button" data-ui-variant="prominent" disabled={footer.primary.disabled} data-consent="" aria-describedby={describedBy} onClick={next}>{footer.primary.label}<ArrowRight aria-hidden="true" /></button>}
  </div>;
}

export interface ProjectDrop {
  notice: string | null;
  allowed(): boolean;
  // A new drag clears the last notice.
  started(): void;
  dropped(items: { isDirectory: boolean; path: string }[]): void;
}
// The 'Use a folder on your Mac' card takes a dropped folder on the page and in first run.
// A drop elsewhere is the window's, which only refuses it. New folder follows Choose folder, in Tab order too.
export function LocalFolderCard({ busy, choose, newFolder, drop }: { busy: boolean; choose: () => void; newFolder: () => void; drop?: ProjectDrop }) {
  const [dropping, setDropping] = useState(false);
  const depth = useRef(0);
  // A drop outside the card or a window that loses focus ends the drag without a leave on the card.
  useEffect(() => {
    const clear = () => { depth.current = 0; setDropping(false); };
    window.addEventListener("blur", clear);
    window.addEventListener("drop", clear);
    return () => { window.removeEventListener("blur", clear); window.removeEventListener("drop", clear); };
  }, []);
  const files = (event: DragEvent) => Array.from(event.dataTransfer.types).includes("Files");
  const handlers = drop && {
    onDragEnter: (event: DragEvent) => {
      if (!files(event)) return;
      event.preventDefault();
      if (depth.current++ === 0) drop.started();
      setDropping(drop.allowed());
    },
    onDragOver: (event: DragEvent) => {
      if (!files(event)) return;
      event.preventDefault();
      const allowed = drop.allowed();
      event.dataTransfer.dropEffect = allowed ? "copy" : "none";
      if (!allowed) setDropping(false);
    },
    onDragLeave: (event: DragEvent) => { if (files(event) && --depth.current <= 0) { depth.current = 0; setDropping(false); } },
    onDrop: (event: DragEvent) => {
      if (!files(event)) return;
      event.preventDefault();
      depth.current = 0; setDropping(false);
      if (!drop.allowed()) return;
      // String items can sit among the files; only file items line up with `files`.
      const items: (DataTransferItem | undefined)[] = Array.from(event.dataTransfer.items).filter(item => item.kind === "file");
      drop.dropped(Array.from(event.dataTransfer.files).map((file, i) => ({ isDirectory: !!items[i]?.webkitGetAsEntry()?.isDirectory, path: window.doan.droppedPath(file) ?? "" })));
    },
  };
  return <div className="doan-panel ob-local-option" {...handlers}>
    {dropping && <div className="drop-target"><span className="sr-only" role="status">Drop to add this folder</span></div>}
    <span className="ob-folder-icon"><Folder aria-hidden="true" /></span>
    <div><strong>Use a folder on your {DEVICE}</strong><p>Choose a project folder you already have, or create a new one.</p></div>
    <div className="ob-local-actions">
      <button type="button" className="doan-button" data-ui-variant="subtle" data-ui-size="sm" disabled={busy} onClick={choose}>Choose folder</button>
      <button type="button" className="doan-button" data-ui-variant="subtle" data-ui-size="sm" disabled={busy} data-new-folder="" onClick={newFolder}>New folder</button>
    </div>
  </div>;
}

// The error, else the progress, else the first usable action; focus the user still holds is never moved. urlRequested: the user
// just chose Edit repository URL (or left a clone for its URL), so the field is where they go.
function separateFailure(state: ProjectStepState): ProjectStepState["separate"] {
  return state.storage === "separate" && (state.separate?.error || state.separate?.collision) ? state.separate : undefined;
}
export function projectFocusTarget(state: ProjectStepState, agentReady: boolean, urlRequested = false): "url" | "alert" | "status" | "action" {
  if (urlRequested && state.phase.kind === "choose") return "url";
  if (state.error || separateFailure(state) || (!agentReady && state.phase.kind === "ready")) return "alert";
  return ["inspecting", "checking", "selecting", "cloning", "completing"].includes(state.phase.kind) ? "status" : "action";
}

type FocusTarget = FocusNode & { focus(): void };
interface ScopeNode { querySelector(selector: string): FocusTarget | null }
type PickerFocus = { node: FocusTarget; phase: string; error: ProjectStepState["error"]; separateFailure?: ProjectStepState["separate"] };
// A sheet that closed on the same screen with no new failure returns focus to its button (a notice's button while that notice
// stays); a failure goes to its notice. null: the person holds focus somewhere usable, which is never moved.
// find: the clone dialog closed by Cancel or Escape, so focus returns to Find repository, which opened it.
export function projectFocusNode(input: {
  opened: PickerFocus | null; asked: boolean; root: ScopeNode | null; active: FocusTarget | null; body: unknown;
  heading: FocusTarget | null; state: ProjectStepState; agentReady: boolean; busy: boolean; find?: boolean;
}): FocusTarget | null {
  const { opened, root, active, state } = input;
  // A drop notice tells what a drop did and never takes focus, so the error after it is the one announced.
  const notice = (role: string) => root?.querySelector(`.ob-scene .ob-project-notice[role="${role}"]:not(.ob-drop-notice)`) ?? null;
  if (opened && !input.busy && opened.phase === state.phase.kind) {
    const failure = separateFailure(state);
    if (failure && failure !== opened.separateFailure) {
      const alert = notice("alert");
      if (alert) return alert;
    } else if (state.error === null || state.error === opened.error) {
      if (opened.node.isConnected && !opened.node.matches(":disabled")) return opened.node;
      const fromNewFolder = opened.error?.code === "folder_exists" || opened.error?.code === "folder_inside_project" || opened.error?.code === "folder_create_failed";
      const card = state.phase.kind === "choose" ? root?.querySelector(fromNewFolder ? ".ob-local-option [data-new-folder]:not(:disabled)" : ".ob-local-option button:not(:disabled)") : null;
      if (card) return card;
    } else {
      // A new failure is the answer to the person's action, even where the wait parked focus on the heading.
      const alert = notice("alert");
      if (alert) return alert;
    }
  }
  if (input.asked && projectFocusTarget(state, true, true) === "url") return root?.querySelector("#ob-project-url") ?? null;
  const find = () => root?.querySelector("[data-find]:not(:disabled)") ?? null;
  if (input.find && state.phase.kind === "choose") return find();
  if (!root || (active && active !== input.body && active.isConnected && !active.matches(":disabled"))) return null;
  // The cancelled clone's notice is a status and takes no focus; the dialog that held it was opened from Find repository.
  if (state.phase.kind === "cloneCancelled" && !state.error) return find() ?? input.heading;
  const target = projectFocusTarget(state, input.agentReady);
  const node = target === "action" ? recoveryControl(root.querySelector(".ob-scene button:not(:disabled), .ob-scene input:not(:disabled)"))
    : notice(target);
  return node ?? input.heading;
}
// A scene change moves focus to its heading; Tab then enters the controls. Continue waits for main to cancel the
// step's own sign-ins, which the person may leave the window during, so the focus is made again on activation.
export function useSceneHeadingFocus(generation: number, heading: RefObject<{ focus(): void } | null>) {
  const handFocus = useActivationFocus();
  useEffect(() => { requestAnimationFrame(() => handFocus(() => heading.current?.focus())); }, [generation, handFocus, heading]);
}
// Within the Project step, a phase change that took the focused control away hands focus on, never to <body>; first
// run and the page share it. `scope` holds the step's .ob-scene.
export function useProjectFocus(session: ProjectStepSession, scope: RefObject<ScopeNode | null>, heading: RefObject<FocusTarget | null>, agentReady: () => boolean, active: boolean) {
  const phase = `${session.state.phase.kind}:${session.state.error?.code ?? ""}:${session.busy()}:${session.picking()}`;
  const failure = separateFailure(session.state);
  // The button that opened a folder sheet gets focus back when the sheet closes and the screen did not change.
  const picker = useRef<PickerFocus | null>(null);
  // Edit repository URL (and Back from a cancelled or failed clone) lead to the URL field.
  const urlRequested = useRef(false);
  const findRequested = useRef(false);
  // A clone or check can end while the window is in the background, so the focus is made again on activation, while
  // the same phase shows.
  const handFocus = useActivationFocus();
  const shownPhase = useRef(phase);
  shownPhase.current = phase;
  useEffect(() => {
    if (!active || session.picking()) return;
    requestAnimationFrame(() => {
      const opened = picker.current;
      if (opened && !session.busy()) picker.current = null;
      const asked = urlRequested.current, find = findRequested.current;
      urlRequested.current = false; findRequested.current = false;
      const active = document.activeElement;
      const node = projectFocusNode({ opened, asked, find, root: scope.current, active: active instanceof HTMLElement ? active : null, body: document.body, heading: heading.current,
        state: session.state, agentReady: agentReady(), busy: session.busy() });
      if (!node) return;
      // The first call is the move itself, which `picker` and `urlRequested` were taken for; only a replay checks the phase.
      let now = true;
      handFocus(() => { if (now || (shownPhase.current === phase && node.isConnected)) node.focus(); now = false; });
    });
  }, [phase, failure, handFocus]);
  const openPicker = (open: () => void, origin?: string) => {
    const node = origin ? scope.current?.querySelector(origin) : document.activeElement;
    picker.current = node instanceof HTMLElement ? { node, phase: session.state.phase.kind, error: session.state.error, separateFailure: failure } : null;
    open();
  };
  return {
    toUrl: () => { urlRequested.current = true; session.restart(); },
    closeClone: () => { findRequested.current = true; session.closeClone(); },
    openPicker,
    openSeparatePicker: (open: () => void) => openPicker(open, 'button[aria-label="Change Doan folder"]'),
    // The plan disables the radios meanwhile, which drops focus, so the radio gets it back once the plan is made. A change with
    // nothing focused (a screen reader's virtual cursor) leaves <body> active, which is not a place to restore.
    keepFocus: (change: () => boolean) => {
      const node = document.activeElement;
      if (change() && node instanceof HTMLElement && node !== document.body) picker.current = { node, phase: session.state.phase.kind, error: session.state.error, separateFailure: failure };
    },
  };
}

const HEADINGS = {
  choose: ["Choose your project", `Start with a folder on your ${DEVICE}, or a GitHub repository.`],
  add: ["Add a project", `Start with a folder on your ${DEVICE}, or a GitHub repository.`],
  found: [`Already on your ${DEVICE}`, `This GitHub repository is on your ${DEVICE}.`],
  ready: ["Your project is ready", "Start creating with the tools and code you already have."],
} as const;

export interface ProjectScreenProps {
  state: ProjectStepState; busy: boolean; agentReady: boolean; projects: readonly string[]; home: string | null; urlValid: boolean;
  heading: (node: HTMLHeadingElement | null) => void;
  // First run by default; the Add Projects page varies the heading, the 'Your projects' list, the notices, the actions and the surface.
  use?: ProjectUse;
  // The heading's id, when a landmark is named by it (the page's panel).
  headingId?: string;
  drop?: ProjectDrop;
  on: {
    back(): void; backToAgents(): void; chooseFolder(): void; chooseExisting(): void; setUrl(url: string): void; find(): void; cancelInspect(): void; edit(): void;
    pickListed(path: string): void; useListed(): void; pickCandidate(path: string): void; select(): void; setUp(inspectionId: string): void;
    changeDestination(): void; useExisting(): void; clone(): void; cancelClone(): void; closeClone(): void; complete(): void; retry(): void;
    setStorage(storage: SetupStorage): void;
    chooseSeparateFolder(kind: "new" | "existing"): void;
    useExistingSeparateFolder(): void;
    chooseSourceRepository(remote: string): void;
    newFolder(): void; chooseAnotherName(): void; useExistingFolder(): void; newFolderElsewhere(): void;
  };
}
// Escape answers the dialog only; Tab wraps inside it, where the native order would leave for the page behind.
export function cloneDialogKey(event: { key: string; shiftKey: boolean; nativeEvent: { isComposing: boolean; keyCode: number }; preventDefault(): void; stopPropagation(): void },
  controls: readonly { focus(): void }[], active: unknown, close: () => void): void {
  if (event.key === "Escape") { dialogKeys(close)(event); return; }
  if (event.key !== "Tab") return;
  const next = nextFocusIndex(controls.length, controls.findIndex(node => node === active), event.shiftKey, null);
  if (next !== null) { event.preventDefault(); controls[next]?.focus(); }
}

// The clone's confirm and download in one dialog over the URL screen (no Doan files choice: a clone keeps the setting
// its repository brings). While it downloads, Clone stays focusable but unavailable, as the Set up dialog's running
// action does, and Cancel stops the download.
function CloneDialogBox({ view, home, busy, notice, run, on }: {
  view: CloneDialogView; home: string | null; busy: boolean; notice: ProjectNotice | null; run: (command: ProjectAction) => void; on: ProjectScreenProps["on"];
}) {
  const cloning = view.stage === "cloning", cancelling = view.stage === "cloning" && view.cancelling;
  // Cancel waits until main names the clone, and while it cleans up.
  const held = view.stage === "cloning" && (view.cancelling || view.operationId === null);
  const offered = new Set(notice?.actions.map(button => button.command) ?? []);
  const close = () => { if (!cloning) on.closeClone(); else if (!cancelling) on.cancelClone(); };
  return <dialog className="doan-dialog doan-scroll clone-dialog" aria-labelledby="ob-clone-title" aria-describedby="ob-clone-url" aria-busy={cloning || undefined} ref={openModal}
    onCancel={event => { event.preventDefault(); close(); }}
    onKeyDown={event => cloneDialogKey(event, Array.from(event.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE)), document.activeElement, close)} onCompositionEnd={() => imeEnded(ime)}>
    <div className="doan-dialog-header"><div className="doan-dialog-heading"><h3 className="doan-dialog-title" id="ob-clone-title">Clone repository</h3><p className="doan-dialog-description clone-url selectable" id="ob-clone-url">{view.url}</p></div></div>
    <div className="clone-body">
      <div className="ob-field-label">Save to</div>
      <div className="doan-panel ob-destination"><ProjectThumbnail path={view.destination} />
        <div className="ob-destination-name"><strong>{nameOf(view.destination)}</strong><p className="ob-path selectable">{shown(view.destination, home)}</p></div>
        {!offered.has("changeLocation") && <button type="button" className="doan-button" data-ui-variant="subtle" data-ui-size="sm" aria-label="Change location" disabled={busy} onClick={on.changeDestination}>Change</button>}</div>
      {cancelling ? <Progress title="Stopping clone and cleaning up" body="Wait before starting another clone." />
        : cloning ? <Progress title={`Cloning ${nameOf(view.destination)}`} body={shown(view.destination, home)} />
        : notice && <ProjectNoticeView notice={notice} run={run} panel={false} />}
      {!offered.has("useExisting") && <div className="ob-small-action"><button type="button" className="doan-button" data-ui-variant="subtle" data-ui-size="sm" disabled={busy} onClick={on.chooseExisting}>Use a copy on this {DEVICE}</button></div>}
    </div>
    <div className="doan-dialog-actions">
      <button type="button" className="doan-button" data-ui-variant="subtle" data-clone-cancel="" autoFocus aria-disabled={held || undefined} data-disabled={held ? "" : undefined} onClick={close}>Cancel</button>
      <button type="button" className="doan-button" data-ui-variant="prominent" data-consent="" disabled={!cloning && (busy || notice !== null)} aria-disabled={cloning || undefined} data-disabled={cloning ? "" : undefined}
        onClick={() => { if (!cloning) on.clone(); }}>Clone</button>
    </div>
  </dialog>;
}
const SOURCE_OUTCOMES_ID = "ob-source-outcomes";
const SOURCE_REPOSITORY_CAPTION_ID = "ob-source-repository-caption";

function SeparateFolderCard({ preview, home, busy, fromUrl, chooseFolder, chooseRepository, container }: {
  preview: NonNullable<ProjectStepState["separate"]>; home: string | null; busy: boolean; fromUrl: boolean;
  chooseFolder(kind: "new" | "existing"): void; chooseRepository(remote: string): void; container?: HTMLElement | undefined;
}) {
  const { plan, repositories } = preview;
  const folder = plan?.doanFolder ?? preview.folder;
  if (!folder) return null;
  const remote = plan?.remote;
  const sourcePath = plan && shown(plan.path, home);
  return <div className="doan-panel source-folder" role="group" aria-label="Doan folder">
    <div className="source-folder-row">
      <ProjectThumbnail path={folder} />
      <div className="ob-destination-name"><strong>{nameOf(folder)}</strong><p className="ob-path selectable">{(plan?.newFolder ?? preview.newFolder) && "New folder · "}{shown(folder, home)}</p></div>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild><button type="button" className="doan-button" data-ui-variant="subtle" data-ui-size="sm" aria-label="Change Doan folder" disabled={busy}>Change</button></DropdownMenu.Trigger>
        <DropdownMenu.Portal {...(container ? { container } : {})}>
          <DropdownMenu.Content className="doan-floating doan-menu doan-folder-menu" aria-label="Change Doan folder" align="end" sideOffset={4} collisionPadding={8}>
            <DropdownMenu.Item className="doan-menu-item" onSelect={() => chooseFolder("new")}><FolderPlus aria-hidden="true" />New Folder…</DropdownMenu.Item>
            <DropdownMenu.Item className="doan-menu-item" onSelect={() => chooseFolder("existing")}><FolderOpen aria-hidden="true" />Choose Existing Folder…</DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </div>
    {!fromUrl && needsRepositoryChoice(preview) && <div className="source-folder-row source-repo-row">
      <span className="source-repo-mark"><GitBranch aria-hidden="true" /></span>
      <div className="ob-destination-name"><strong>{remote ?? "Choose the source repository"}</strong><p className="ob-path" id={SOURCE_REPOSITORY_CAPTION_ID}>{remote ? "Source repository" : preview.uncertain ? "Choose a confirmed GitHub remote." : `This folder has ${repositories.length} GitHub remotes.`}</p></div>
      <SourceRepositoryMenu repositories={repositories} selected={remote} choose={chooseRepository} container={container}
        trigger={<button type="button" className="doan-button" data-ui-variant="subtle" data-ui-size="sm" disabled={busy} aria-label={remote ? "Change source repository" : "Choose source repository"} aria-describedby={remote ? undefined : SOURCE_REPOSITORY_CAPTION_ID}>{remote ? "Change" : "Choose"}</button>} />
    </div>}
    {plan && !preview.error && <div className="source-folder-adds" id={SOURCE_OUTCOMES_ID}>
      <div className="source-folder-adds-title">Doan will:</div>
      <ul className="source-outcomes">{separateOutcomes(plan).map((line, index) => <li key={line}>{index === 0 && !plan.newFolder && plan.changes.includes(".git/") ? "Make this folder a Git repository" : line}</li>)}
        <li>Link <code className="source-outcome-path selectable">{sourcePath}</code> to this folder on this {DEVICE}</li></ul>
    </div>}
  </div>;
}
// One screen per phase. Errors sit above the footer; first run's Back returns to the Agent step, the page's Cancel to the screen
// it was opened from.
export function ProjectScreen({ state, busy, agentReady, projects, home, urlValid, heading, on, use = "onboarding", headingId, drop }: ProjectScreenProps) {
  const p = state.phase, error = state.error;
  const group = state.group, roots = group?.roots, worktree = group?.worktreeRoot;
  const repoName = worktree ? nameOf(worktree) : "";
  const missing = roots?.filter(root => !root.registered).length ?? 0;
  const done = p.kind === "ready" || p.kind === "completing";
  const cloneResult = done && use === "addPage";
  const count = roots?.length ?? 0;
  // First run paints the scene on its transparent overlay; the page paints it on the white home panel.
  const panel = use === "onboarding";
  const destination = p.kind === "clone" || p.kind === "cloning" || p.kind === "cloneCancelled" ? p.destination : null;
  const run = (command: ProjectAction) => {
    if (command === "chooseFolder") on.chooseFolder(); else if (command === "chooseExisting") on.chooseExisting(); else if (command === "edit") on.edit();
    else if (command === "retry") on.retry(); else if (command === "changeLocation") on.changeDestination();
    else if (command === "useExisting") on.useExisting(); else if (command === "chooseAnotherName") on.chooseAnotherName();
    else if (command === "useExistingFolder") on.useExistingFolder(); else if (command === "newFolderElsewhere") on.newFolderElsewhere(); else on.backToAgents();
  };
  // The clone phases keep the URL screen behind the clone dialog, its field editable once the dialog closes.
  const cloneScreen = p.kind === "clone" || p.kind === "cloning" || p.kind === "cloneCancelled";
  const dialog = cloneDialog(state);
  // A URL screen: a match's checkout, or a folder chosen for that repository. The setup of a fresh clone's checkout is
  // the local panel's.
  const urlScreen = (p.kind === "candidates" && p.url !== null) || (p.kind === "setup" && p.url !== null && !p.cloned);
  // The Project states 'No agent is ready' tile: shown as soon as no provider is ready, not only after a refused save.
  const fromUrl = cloneScreen || urlScreen;
  // A clone destination under a registered project is what main refuses as path_unavailable on the clone screen.
  const container = p.kind === "clone" && destination !== null ? projects.find(root => destination.startsWith(`${root.replace(/\/+$/, "")}/`)) ?? null : null;
  const code = projectNoticeCode(use, state, agentReady);
  const found: ProjectNotice | null = error?.checkout ? checkFailedNotice(error.checkout, error.message, home)
    : error?.code === "project_save_failed" && error.path && worktree && roots?.length
    ? { title: `Couldn’t add ${nameOf(error.path)} (${rootCaption(error.path, worktree)})`,
      body: `Doan couldn’t save the project list. Retry adds the ${missing === 1 ? "project" : missing + " projects"} not added yet.`,
      actions: [action("retry", "Retry")] }
    : code === null ? null : code === error?.code ? projectNotice(code, error.message, destination && shown(destination, home), fromUrl, error.project ?? (container && nameOf(container)), error.path ?? null, error.detail ?? null, home, error.directory ?? true) : projectNotice(code, undefined, null);
  // Under the URL the field itself is editable, so Edit repository URL would repeat it.
  const notice = found && cloneScreen && !dialog ? { ...found, actions: found.actions.filter(button => button.command !== "edit") } : found;
  // A notice's recovery actions and the screen's own never repeat; the notice keeps its copy. Use existing folder
  // already answers 'Already have this repository?'.
  const offered = new Set((notice ?? (p.kind === "cloneCancelled" ? cancelledNotice() : null))?.actions.map(button => button.command) ?? []);
  // A folder's failure sits under the card on the choose screen, sharing the drop notice's slot; a URL's after the field.
  const slot = projectNoticeSlot(state);
  const repeats = (command: ProjectAction) => offered.has(command) || (command === "chooseExisting" && offered.has("useExisting"));
  const [title, lead] = cloneResult ? [count === 1 ? "1 project added" : `${count} projects added`, count === 1 ? "Doan found it in the repository you just cloned." : "Doan found them in the repository you just cloned."]
    : done ? [count > 1 ? "Your projects are ready" : HEADINGS.ready[0], HEADINGS.ready[1]]
    : urlScreen ? [HEADINGS.found[0], p.kind === "candidates" && p.candidates.length > 1 ? `This GitHub repository is in ${p.candidates.length} places on your ${DEVICE}. Choose one.` : HEADINGS.found[1]]
    : use === "addPage" ? HEADINGS.add : HEADINGS.choose;
  const listNote = group?.belowTruncated && <p className="ob-provider-help ob-list-help">Doan didn’t look through every folder in {repoName}, so this list may be missing projects. To add one it missed, {done ? "add its folder from Add Projects." : "choose its folder."}</p>;
  const urlField = (readOnly: boolean) => <>
    <label className="ob-field-label" htmlFor="ob-project-url">Repository URL</label>
    <input className="doan-input" id="ob-project-url" aria-label="GitHub repository URL" placeholder="https://github.com/owner/repository" spellCheck={false} value={state.url} readOnly={readOnly}
      aria-invalid={error?.code === "invalid_url" || undefined} aria-describedby={error && (error.code === "invalid_url" || error.code === "access_failed") ? "ob-project-error" : undefined}
      onChange={event => on.setUrl(event.target.value)} onCompositionEnd={() => imeEnded(ime)}
      onKeyDown={event => { if (imeKey(ime, event.key, event.nativeEvent) === null && event.key === "Enter" && !readOnly) on.find(); }} />
  </>;
  const smallActions = (buttons: [string, ProjectAction][], urlActions = false) => { const kept = buttons.filter(([, command]) => !repeats(command));
    return kept.length > 0 && <div className={urlActions ? "ob-small-action url-actions" : "ob-small-action"}>{kept.map(([label, command]) =>
      <button key={label} type="button" className="doan-button" data-ui-variant="subtle" data-ui-size="sm" disabled={busy} onClick={() => run(command)}>{label}</button>)}</div>; };
  // Outside Git, Keep out of Git also creates a repository: a line under the Doan files card says so, and the setup
  // consent (first run's Set up and continue, the page's Add project) is described by it.
  const gitInitShown = p.kind === "setup" && state.storage === "local" && p.changes.includes(".git/");
  const separate = state.separate;
  const separateChosen = state.storage === "separate";
  const separateDescription = !separateChosen ? undefined : separate?.plan?.remote ? SOURCE_OUTCOMES_ID
    : separate?.plan && !fromUrl && needsRepositoryChoice(separate) ? SOURCE_REPOSITORY_CAPTION_ID : undefined;
  const storageCard = (id: string, kept: boolean) => <StorageCard id={id} value={state.storage ?? "repo"} kept={kept} disabled={busy} change={on.setStorage}
    separateAvailable={!!separate?.repositories.length} separate={separate && <SeparateFolderCard preview={separate} busy={busy} home={home} fromUrl={fromUrl}
      chooseFolder={on.chooseSeparateFolder} chooseRepository={on.chooseSourceRepository}
      container={panel && typeof document !== "undefined" ? document.querySelector<HTMLElement>("dialog.ob-overlay") ?? undefined : undefined} />} />;
  const collision = separateChosen ? separate?.collision : undefined;
  const separateNotice = collision ? projectNotice("folder_exists", undefined, null, false, null, collision.path, null, home, collision.directory)
    : separateChosen && separate?.error ? { body: home ? separate.error.replaceAll(`${home}/`, "~/") : separate.error, actions: [] } : null;
  const separateError = separateNotice && <ProjectNoticeView notice={separateNotice}
    paths={separate?.folder ? [shown(separate.folder, home)] : []}
    run={command => { if (command === "chooseAnotherName") on.chooseSeparateFolder("new"); else if (command === "useExistingFolder") on.useExistingSeparateFolder(); }} />;
  let body: React.ReactNode;

  if (p.kind === "choose" || p.kind === "inspecting" || cloneScreen) {
    const urlNotice = error && (error.code === "invalid_url" || error.code === "access_failed");
    // Behind the clone dialog the URL screen tells what the dialog does not: a cancel, or a failure that closed it.
    const underUrl = p.kind === "cloneCancelled" ? notice ?? cancelledNotice() : cloneScreen ? (dialog ? null : notice) : slot !== "card" ? notice : null;
    const changed = state.inspectedUrl !== null && state.url.trim() !== state.inspectedUrl && !error;
    body = <>
      {/* An unreachable repository keeps the screen to the URL and its recovery. */}
      {error?.code !== "access_failed" && <>
      {use === "onboarding" && projects.length > 0 && <div className="ob-projects">
        <div className="ob-field-label">Your projects</div>
        <ProjectChoice paths={projects} choice={state.listChoice} home={home} pick={on.pickListed} name="Your projects" />
        <div className="ob-state-actions submit-only"><button type="button" className="doan-button" data-ui-variant="prominent" data-ui-size="sm" disabled={busy || state.listChoice === null} onClick={on.useListed}>Use this folder</button></div>
      </div>}
      <LocalFolderCard busy={busy} choose={on.chooseFolder} newFolder={on.newFolder} {...(drop ? { drop } : {})} />
      {drop?.notice ? <div className={panel ? "doan-notice error doan-panel ob-project-notice ob-drop-notice" : "doan-notice error ob-project-notice ob-drop-notice"} role="alert" tabIndex={-1}><AlertIcon /><span className="ob-notice-text selectable">{drop.notice}</span></div>
        : !cloneScreen && slot === "card" && notice && <ProjectNoticeView panel={panel} notice={notice} run={run} />}
      <div className="ob-divider"><span>or use GitHub</span></div>
      </>}
      {urlField(p.kind === "inspecting")}
      {p.kind === "inspecting" ? <>
        <Progress panel={panel} title="Checking repository" body={p.url} />
        {/* The page's footer Cancel leaves the page; this one stops the check. */}
        <div className="ob-state-actions"><button type="button" className="doan-button" data-ui-variant="subtle" data-ui-size="sm" aria-label={use === "addPage" ? "Cancel check" : undefined} onClick={on.cancelInspect}>Cancel</button>
          <button type="button" className="doan-button" data-ui-variant="prominent" data-ui-size="sm" disabled>Find repository</button></div>
      </> : urlNotice ? <>
        <ProjectNoticeView panel={panel} notice={notice!} run={run} id="ob-project-error" />
        {/* An unreachable repository's recoveries are its notice's own; an invalid URL keeps the screen's row. */}
        {error.code !== "access_failed" && <div className="ob-state-actions">
          <button type="button" className="doan-button" data-ui-variant="subtle" data-ui-size="sm" onClick={on.chooseFolder}>Choose local folder</button>
          <button type="button" className="doan-button" data-ui-variant="prominent" data-ui-size="sm" disabled={!urlValid} onClick={on.find}>Find repository</button>
        </div>}
      </> : changed ? <>
        <p className="ob-provider-help">Check this URL before choosing a local folder or cloning.</p>
        <div className="ob-state-actions">
          <button type="button" className="doan-button" data-ui-variant="subtle" data-ui-size="sm" disabled={busy} onClick={on.chooseFolder}>Choose local folder</button>
          <button type="button" className="doan-button" data-ui-variant="prominent" data-ui-size="sm" disabled={busy || state.url.trim() === ""} onClick={on.find}>Find repository</button>
        </div>
      </> : <>
        {underUrl && <ProjectNoticeView panel={panel} notice={underUrl} run={run} />}
        <div className="ob-url-action"><button type="button" className="doan-button" data-ui-variant="prominent" data-ui-size="sm" disabled={busy || state.url.trim() === ""} data-find="" onClick={on.find}>Find repository<ArrowRight aria-hidden="true" /></button></div>
      </>}
      {dialog && <CloneDialogBox view={dialog} home={home} busy={busy} notice={notice} run={run} on={on} />}
    </>;
  } else if (p.kind === "candidates") {
    const one = p.candidates.length === 1 ? p.candidates[0]! : null;
    body = <>
      {p.url !== null && urlField(true)}
      {!one && <ProjectChoice paths={p.candidates.map(c => c.path)} choice={p.choice} home={home} pick={on.pickCandidate} name="Repositories in this folder" />}
      {group && count ? <ProjectList group={group} home={home} added={false} afterChoices={!one} spaced={!one || p.url !== null} /> : one && <ChosenProject path={one.path} home={home} />}
      {notice && <ProjectNoticeView panel={panel} notice={notice} run={run} />}
      {count > 0 && listNote}
      {roots?.some(root => root.code) && <p className="ob-provider-help ob-list-help">Projects with a config error are added too. They show Config error in the sidebar until their config is fixed.</p>}
      {p.url !== null && <p className="ob-fine">Use your existing files and current branch.</p>}
      {p.url !== null ? smallActions([[`Use a copy on this ${DEVICE}`, "chooseExisting"], ["Edit repository URL", "edit"]]) : smallActions([["Choose another folder", "chooseFolder"]])}
    </>;
  } else if (p.kind === "checking") {
    body = <Progress panel={panel} title="Checking this folder" body={shown(p.path, home)} />;
  } else if (p.kind === "setup" || p.kind === "selecting") {
    body = <>
      {/* From a URL the screen keeps that repository: its URL, another folder of it, or a different URL. */}
      {urlScreen && <>{urlField(true)}{smallActions([["Edit repository URL", "edit"]], true)}<hr className="url-divider" /></>}
      {p.kind === "setup" && <section className={urlScreen ? "ob-setup flat ob-spaced" : "ob-setup flat"} aria-labelledby="ob-setup-title">
        <h2 className="ob-field-label" id="ob-setup-title">Set up this folder for Doan</h2>
        <ChosenProject path={p.path} home={home} busy={busy} change={urlScreen ? on.chooseExisting : on.chooseFolder} />
        {group?.belowTruncated && <p className="ob-provider-help ob-list-help">Doan didn’t look through every folder in {nameOf(p.path)}, so it may have missed a Doan project there. To add that project instead, change the folder to it.</p>}
        {storageCard("ob-setup-storage", keptLocal(p))}
        {/* The panel has no change list, so the new repository a plan outside Git creates is told here; it follows the radio. */}
        {gitInitShown && <p className="ob-provider-help storage-git-init" id={GIT_INIT_ID}>Doan will run <code>git init</code> here to create a Git repository.</p>}
        {/* The page consents through its footer's Add project; first run keeps its own button in the panel. */}
        {separateError}
        {notice ? <ProjectNoticeView notice={notice} run={run} paths={[`${p.path}/.git`]} />
          : use === "onboarding" && <div className="ob-state-actions submit-only"><button type="button" className="doan-button" data-ui-variant="prominent" data-ui-size="sm" disabled={busy || !separateReady(state)} data-consent="" aria-describedby={gitInitShown ? GIT_INIT_ID : separateDescription} onClick={() => on.setUp(p.inspectionId)}>Set up and continue</button></div>}
      </section>}
      {p.kind === "selecting" && <>
        {group && count > 0 && <ProjectList group={group} home={home} added={false} />}
        {notice ? <ProjectNoticeView panel={panel} notice={notice} run={run} /> : <Progress panel={panel}
          title={count ? `Adding ${missing === 1 ? "1 project" : missing + " projects"}` : "Setting up your project"} body={shown(worktree ?? p.path, home)} />}
      </>}
    </>;
  } else {
    const root = p.root;
    body = <>
      {group && count > 0 ? <ProjectList group={group} home={home} added /> : <ChosenProject path={root} home={home} />}
      {listNote}
      {p.kind === "completing" ? <Progress panel={panel} title="Saving your setup" body="Your project is ready. Finishing setup before opening Home." /> : notice && <ProjectNoticeView panel={panel} notice={notice} run={run} />}
    </>;
  }
  const footer = projectFooter(use, state, { busy, agentReady });
  // The setup consent carries the inspection this render showed, never the one current at the press.
  const next = () => {
    const primary = footer?.primary;
    if (primary?.action === "select") on.select(); else if (primary?.action === "setUp") { if (primary.inspectionId) on.setUp(primary.inspectionId); }
    else if (primary?.action === "retry") on.retry(); else if (primary?.action === "complete") on.complete();
  };
  return <>
    <div className="ob-heading"><h2 tabIndex={-1} ref={heading} id={headingId}>{title}</h2><p>{lead}</p></div>
    {body}
    {footer && <Footer use={use} footer={footer} back={on.back} next={next} describedBy={footer.primary?.action === "setUp" ? gitInitShown ? GIT_INIT_ID : separateDescription : undefined} />}
  </>;
}

// First run's steps scroll as one surface under the step capsule, so the thin scroll bar sits at the window's right
// edge, not beside the 560px column; the Add Projects page's panel plays the same part.
export function SceneScroll({ children, className }: { children: React.ReactNode; className?: string | undefined }) {
  return <div className="ob-scroll doan-scroll"><div className={className ? `ob-scene ${className}` : "ob-scene"}>{children}</div></div>;
}

// A pick saves at once (App's buddy selection); a failure returns the row to the saved buddy with a notice read once by the
// live region. Retry: on save focus goes to the checked radio, on failure it stays on Retry.
export function BuddyScene({ selection, preferences, heading, footer }: {
  selection: BuddySelection; preferences: PreferencesSnapshot | null; heading: (node: HTMLHeadingElement | null) => void; footer: React.ReactNode;
}) {
  const failure = selection.failure;
  const retry = (picked: BuddyId) => { void selection.select(picked).then(saved => { if (saved) requestAnimationFrame(() => focusChecked(document.querySelector(".ob-overlay .buddy-flow"))); }); };
  return <>
    <div className="ob-heading"><h2 tabIndex={-1} id="ob-buddy-title" ref={heading}>Choose your buddy</h2><p>It keeps you company in Doan and sets the app’s accent color. You can change it later in Settings. After each change there, your buddy stays for 24 hours.</p></div>
    {preferencesNotice(preferences?.notice, "doan-panel buddy-step-notice buddy-step-notice-top")}
    <BuddyFlow name="ob-buddy" labelledBy="ob-buddy-title" selected={selection.shown} disabled={buddyChoiceOff(preferences)} select={id => void selection.select(id)} />
    {failure && <BuddyFailureNotice failure={failure} id="ob-buddy-error" className="buddy-step-notice" panel running={selection.saving} retry={() => retry(failure.picked)} />}
    <p className="ob-live" role="status">{failure ? buddyFailureText(failure) : ""}</p>
    {footer}
  </>;
}

// On the window in capture: a button that turns disabled drops focus to <body>, and keys from there must still reach the
// overlay (POSTMORTEM 2026-10-24); capture also runs before the canvas's Escape listener.
function useOverlayKeys(overlay: RefObject<HTMLDialogElement | null>, stacked: RefObject<boolean>) {
  useEffect(() => {
    const keydown = (event: globalThis.KeyboardEvent) => {
      if (event.target instanceof Element && event.target.closest("dialog") !== null && event.target.closest("dialog") !== overlay.current) return;
      // Top-level Escape neither closes the overlay nor skips a required step; nor may it reach the app behind.
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); return; }
      if (stacked.current) return;
      if (event.key === "Tab" && overlay.current) {
        const nodes = Array.from(overlay.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(node => node.closest("dialog") === overlay.current && !node.matches(".buddy-flow input:not(:checked)"));
        const active = document.activeElement;
        const index = nodes.indexOf(active as HTMLElement);
        const before = index < 0 && active && overlay.current.contains(active) ? nodes.filter(node => node.compareDocumentPosition(active) & Node.DOCUMENT_POSITION_FOLLOWING).length : null;
        const next = nextFocusIndex(nodes.length, index, event.shiftKey, before);
        if (next !== null) { event.preventDefault(); nodes[next]?.focus(); }
      }
    };
    window.addEventListener("keydown", keydown, true);
    return () => window.removeEventListener("keydown", keydown, true);
  }, [overlay, stacked]);
}

// The buddy screen for someone who finished first run without a buddy saved (main decides at launch). Continue saves the buddy on screen unless a
// pick already saved, then closes; a failed save keeps the screen with its notice.
export function BuddyIntro({ selection, preferences, onClose }: { selection: BuddySelection; preferences: PreferencesSnapshot | null; onClose: () => void }) {
  const heading = useRef<HTMLHeadingElement | null>(null);
  const overlay = useRef<HTMLDialogElement | null>(null);
  const stacked = useRef(false);
  useOverlayKeys(overlay, stacked);
  const next = () => { void selection.commit().then(saved => { if (saved) onClose(); }); };
  return <dialog className="ob-overlay" aria-label="Choose your buddy" ref={node => { overlay.current = node; openOverlay(node, heading.current); }} onCancel={event => event.preventDefault()}>
    <div className="ob-chrome">{windowPlatform() === "win32" && <MenuButton popupMenu={at => window.doan.popupAppMenu(at)} />}</div>
    <SceneScroll className="ob-buddy-scene">
      <BuddyScene selection={selection} preferences={preferences} heading={node => { heading.current = node; }}
        footer={<div className="ob-footer ob-footer-intro"><button type="button" className="doan-button" data-ui-variant="prominent" data-continue="" onClick={next}>Continue<ArrowRight aria-hidden="true" /></button></div>} />
    </SceneScroll>
  </dialog>;
}

// Mounted once per main onboarding session; the CLI may drive the same session, and its completion closes this window too.
// `buddy` is App's buddy selection, so a save that answers after first run closed still applies.
export function Wizard({ session, projects, autoRegistered = [], homeDirectory, onClose, mainCheckout, buddy, preferences }: {
  session: string; projects: readonly string[]; autoRegistered?: readonly string[]; homeDirectory: string | null; onClose: (root: string | null) => void; mainCheckout: (path: string) => boolean;
  buddy: BuddySelection; preferences: PreferencesSnapshot | null;
}) {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const [agents] = useState(() => new AgentStepSession({ api: window.doan, openInstall: window.doan.openInstall, openInstallPage: window.doan.openInstallPage, hasFocus: () => document.hasFocus(), changed: redraw, signIn: agentSignIn() }));
  const projectsRef = useRef(projects);
  projectsRef.current = projects;
  const autoRef = useRef(autoRegistered);
  autoRef.current = autoRegistered;
  const homeRef = useRef(homeDirectory);
  homeRef.current = homeDirectory;
  const mainRef = useRef(mainCheckout);
  mainRef.current = mainCheckout;
  const closed = useRef(false);
  const finish = (root: string | null) => { if (closed.current) return; closed.current = true; onClose(root); };
  const [project] = useState(() => new ProjectStepSession({
    api: window.doan, sessionId: session, projects: () => projectsRef.current, autoRegistered: () => autoRef.current, homeDirectory: () => homeRef.current, mainCheckout: path => mainRef.current(path),
    requestId: () => crypto.randomUUID(), changed: redraw, completed: root => finish(root),
  }));
  const [scene, setScene] = useState(() => initialScene(false));
  const heading = useRef<HTMLElement | null>(null);
  const auth = agents.state.auth ?? null;
  const busy = project.busy();
  const anyReady = canAdvance(auth);
  useEffect(() => { project.agentsReady(anyReady); }, [anyReady]);

  useEffect(() => {
    agents.start();
    project.start();
    const focused = () => agents.windowFocused();
    window.addEventListener("focus", focused);
    // Completion saved by the CLI in this session: Home takes over here too.
    const done = (state: OnboardingState) => { if (state.sessionId === session && state.completed) finish(state.project?.root ?? null); };
    const stop = window.doan.onOnboardingSession(done);
    // A completion published between App's start and this subscription is read once here.
    void window.doan.readOnboardingSession({ sessionId: session }).then(reply => { if (reply.ok && "sessionId" in reply.result) done(reply.result); }, () => {});
    return () => { window.removeEventListener("focus", focused); stop(); agents.dispose(); project.dispose(); };
  }, []);
  useSceneHeadingFocus(scene.generation, heading);
  const overlay = useRef<HTMLDialogElement | null>(null);
  const { toUrl, closeClone, openPicker, openSeparatePicker, keepFocus } = useProjectFocus(project, overlay, heading, () => canAdvance(agents.state.auth ?? null), scene.scene === "project");
  // Guarded with the session's auth at the time of the move, not of the click: a cancel wait can outlive a ready provider.
  const move = (event: SceneEvent) => setScene(current => nextScene(current, event, { auth: agents.state.auth ?? null, busy: project.busy() }));
  const generation = useRef(0);
  generation.current = scene.generation;
  const leave = sceneMover(agents, move, () => generation.current);
  const latest = useRef({ buddy, move });
  latest.current = { buddy, move };
  const [buddyStep] = useState(() => buddyGate({ settled: () => latest.current.buddy.settled(), dismiss: () => latest.current.buddy.dismiss(), move: event => latest.current.move(event), generation: () => generation.current }));

  // A stacked modal (the stop or paste dialog) answers its own keys.
  const stacked = useRef(false);
  stacked.current = agents.state.dialog !== null;
  useOverlayKeys(overlay, stacked);

  const welcome = scene.scene === "welcome";
  // Windows: the caption buttons sit on the screen's surface, Welcome's panel or the header's app background.
  useEffect(() => {
    bootDebug(window.doan, `onboarding scene=${scene.scene}`);
    if (windowPlatform() !== "win32") return;
    void window.doan.setChromeSurface(welcome ? "panel" : "app");
    return () => { void window.doan.setChromeSurface("app"); };
  }, [welcome]);
  const setHeading = (node: HTMLElement | null) => { heading.current = node; };
  const p = project;
  // A modal <dialog> sits above any app dialog already open (such as setup),
  // which would otherwise stay on top and leave both unclickable.
  return <dialog className={welcome ? "ob-overlay ob-welcome" : "ob-overlay"} aria-label="Set up Doan"
    ref={node => { overlay.current = node; openOverlay(node, heading.current); if (node) bootDebug(window.doan, `overlay ref: open=${node.open} modal=${node.matches(":modal")}`); }}
    onCancel={event => event.preventDefault()}>
    <div className="ob-chrome">
      {windowPlatform() === "win32" && <MenuButton popupMenu={at => window.doan.popupAppMenu(at)} />}
      {!welcome && <SetupSteps scene={scene.scene} canProject={canAdvance(auth)} busy={busy} go={to => {
        // Forward from Buddy waits for its save as Continue does; Agent is left through its session either way.
        if (scene.scene === "buddy") void buddyStep.forward({ type: "step", to });
        else if (scene.scene === "agent") { if (to === "project") leave.forward(); else leave.back(); }
        else move({ type: "step", to });
      }} />}
    </div>
    <SceneScroll className={scene.scene === "buddy" ? "ob-buddy-scene" : undefined}>
      {welcome && <div className="ob-welcome-scene" ref={node => setHeading(node?.querySelector("h1") ?? null)}><Welcome start={() => move({ type: "start" })} /></div>}
      {scene.scene === "buddy" && <BuddyScene selection={buddy} preferences={preferences} heading={setHeading}
        footer={<AgentFooter canContinue busy={false} back={buddyStep.back} next={() => void buddyStep.forward({ type: "continue" })} />} />}
      {scene.scene === "agent" && <AgentStep session={agents} heading={setHeading}
        back={leave.back} next={leave.forward} />}
      {scene.scene === "project" && <ProjectScreen state={p.state} busy={busy} agentReady={canAdvance(auth)} projects={projects} home={homeDirectory} urlValid={p.urlValid()} heading={setHeading}
        drop={{ notice: p.dropNotice, allowed: () => p.canDrop(), started: () => p.dragStarted(), dropped: items => void p.drop(items) }} on={{
        back: () => { if (p.backToUrl()) toUrl(); else move({ type: "back" }); }, backToAgents: () => move({ type: "step", to: "agent" }),
        chooseFolder: () => openPicker(() => void p.chooseFolder()), chooseExisting: () => openPicker(() => void p.chooseExisting()), setUrl: url => p.setUrl(url), find: () => void p.findRepository(), cancelInspect: () => p.cancelInspect(), edit: toUrl,
        pickListed: path => p.pickListed(path), useListed: () => void p.useListed(), pickCandidate: path => void p.pickCandidate(path), setStorage: storage => keepFocus(() => p.setStorage(storage)), select: () => void p.select(), setUp: inspectionId => void p.setUp(inspectionId),
        chooseSeparateFolder: kind => openSeparatePicker(() => void p.chooseSeparateFolder(kind)),
        useExistingSeparateFolder: () => openSeparatePicker(() => void p.useExistingSeparateFolder()), chooseSourceRepository: remote => void p.chooseSourceRepository(remote),
        changeDestination: () => openPicker(() => void p.changeDestination()), useExisting: () => void p.useExisting(), clone: () => void p.clone(), cancelClone: () => void p.cancelClone(), closeClone,
        complete: () => void p.complete(), retry: () => void p.retry(),
        newFolder: () => openPicker(() => void p.newFolder()), chooseAnotherName: () => openPicker(() => void p.chooseAnotherName()),
        useExistingFolder: () => void p.useExistingFolder(), newFolderElsewhere: () => openPicker(() => void p.newFolderElsewhere()),
      }} />}
    </SceneScroll>
  </dialog>;
}
