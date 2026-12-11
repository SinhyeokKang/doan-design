import type { ControlExecution, ControlProjectConfigChange } from "../main/controlOperations";
import { useCallback, useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { DropdownMenu } from "radix-ui";
import { Check, CircleAlert, Copy, File as FileIcon, Folder as FolderIcon, GitBranch } from "lucide-react";
import type { ConfigChoice, ConfigKind, ConfigReply, ConfiguredSource, ServePick } from "../main/configBridge";
import type { FolderFocus } from "../main/shell";
import { homeOrAbove, projectKeepsLocal } from "../main/storage";
import type { FolderEntry } from "../main/view";
import type { ConfigWrite, ProjectImageWrite } from "../preload";
import type { AddPageOrigin } from "./addProjectsNav";
import { useActivationFocus } from "./activationFocus";
import { AlertIcon } from "./AlertIcon";
import { withChips } from "./codeChips";
import { copyText } from "./copyText";
import { cardRow, groupProjects, ROW_ACTION_LABELS as LABELS, type RowAction } from "./homeCards";
import { displayPath } from "./projectDisplay";
import {
  projectConfigState, projectImageState, followProjectSettings, projectSettingsFocusAfter, projectSettingsLocked, projectSettingsPageView, projectSettingsView, sharedPathLabel, writeErrorMessage,
  type PageAction, type ProjectSettingsView, type ReadState,
} from "./projectSettingsRules";
import { SettingsDialog } from "./SettingsDialog";
import { needsRepositoryChoice } from "../main/onboarding/repository";
import { SourceRepositoryMenu } from "./SourceRepositoryMenu";
import {
  alreadyLinked, configuredFor, linkedRepositories, removeSourceCopy, sameSource, sourceActionLabels, sourceId, sourceRowView, sourceWriteError, type SourceRow,
} from "./sourcePresentation";
import type { MenuPoint } from "./contextMenu";
import { ProjectImageWell } from "./ProjectImageWell";
import { imageDragAccepted, imageDropFile, imageRow, imageWellView, projectImageFailure } from "./projectImageRules";
import { StorageDescription } from "./StorageChoice";
import { STORAGE_LABELS, storageSectionView, storedNote, switchNote, type StorageChoice, type SwitchNote } from "./storageRules";
import { DEVICE, FILE_MANAGER, picksFileOrFolder } from "./windowPlatform";

type Config = Extract<ConfigReply, { kind: "config" }>;
type PickedPath = Extract<ConfigChoice, { kind: "selected" }>;
// The mode and sources a listed worktree reports, to notice a change made outside Doan; null for a row that is not a list.
// main checks a source write's target against the last read, so a sources change is read again too.
const listedStorage = (entry: FolderEntry | undefined): string | null => entry?.kind === "list"
  ? JSON.stringify([entry.storage ?? "", entry.storageReason ?? "", (entry.sources ?? []).map(source => [source.name ?? null, source.remote])]) : null;
// Add repository, or Change and Locate folder on one configured source.
type SourceTarget = { kind: "add" } | { kind: "set"; row: SourceRow };
// A config section that writes: the two path settings, and where the Doan files are kept.
type Section = ConfigKind | "storage";
const STORAGE_CHOICES: StorageChoice[] = ["repo", "local"];
const STORAGE_REASONS = {
  not_git: <>This folder isn’t a Git repository. Choosing Keep out of Git creates one here.</>,
  git_unreadable: <>Doan couldn’t read this repository’s Git metadata, so it can’t tell whether these files are kept out of Git.</>,
  exclude_unwritable: <>Doan can’t write <code>.git/info/exclude</code> in this repository, so this setting can’t change here.</>,
  home: <>Doan doesn’t create a Git repository in your home folder.</>,
};
const SWITCH_NOTES: Record<SwitchNote, ReactNode> = {
  attributesStay: <>Doan’s lines stay in <code>.gitattributes</code>.</>,
  nowTracked: <><code>.doan/</code> now shows in <code>git status</code>. When you commit it, your team gets it.</>,
  createdRepository: <>Created a Git repository here. Doan’s lines stay in <code>.gitattributes</code>.</>,
};
const STORED_NOTES = { commit: <> · Stored in <code>.doan/config.json</code> in this worktree. Commit it so your team gets these settings.</>,
  thisMac: <> · Stored in <code>.doan/config.json</code> in this worktree, on this {DEVICE} only.</>, plain: <> · Stored in <code>.doan/config.json</code> in this worktree.</> };
const UNTRACK_COMMAND = "git rm -r --cached .doan";
type Recovery = Extract<RowAction, "setUp" | "locate" | "retry">;


// Edits one worktree's .doan/config.json and follows that worktree (projectSettingsRules). App owns navigation, the lock and
// Remove from Doan; the page follows a reroot itself, so App remounts it only for another worktree.
export interface ProjectConfigControlRequest { id: string; root: string; expectedState: string; change: ControlProjectConfigChange; begin(): Promise<boolean>; waiting(): void; finish(result: ControlExecution): void }

// Applies root-bound configuration choices through the shared picker, consent and write lifecycle.
export function ProjectSettingsPage({ control, header, sidebar, root: opened, entries, reroot, origin, homeDirectory, arrival, onState, onGone, onRerooted, onAction, onRemove }: {
  control?: ProjectConfigControlRequest;
  header: ReactNode; sidebar: ReactNode; root: string; entries: readonly FolderEntry[];
  reroot: (FolderFocus & { seq: number }) | null; origin: AddPageOrigin; homeDirectory: string | null;
  // Arrival and picking the same worktree again focus the title; seq makes a repeat distinct.
  arrival: { seq: number } | null;
  onState(report: { locked: boolean }): void;
  // The worktree left the list: App leaves the page through the `gone` event, whatever the lock.
  onGone(): void;
  // Locate or Set Up moved the worktree: App's root, and the origin if it was the old root's workspace, follow.
  onRerooted(root: string, origin: AddPageOrigin): void;
  // notice: where a recovery's own feedback goes (a refused Locate), shown under the page's notice.
  onAction(action: Recovery, root: string, notice: (text: string) => void): void;
  onRemove(): void;
}) {
  const controlActive = useRef<ProjectConfigControlRequest | null>(null), controlWriting = useRef(false);
  // An admitted write reports its actual result; closing a pending picker or confirmation cancels only unstarted work.
  const finishControl = useCallback((result: ControlExecution, active = controlActive.current): void => {
    if (!active || controlActive.current !== active) return;
    controlActive.current = null; controlWriting.current = false; active.finish(result);
  }, []);
  useEffect(() => () => { if (!controlWriting.current) finishControl({ status: "cancelled" }); }, [finishControl]);
  const initial = entries.find(item => item.path === opened);
  // A worktree still loading starts on the problem view, so becoming a list reads it.
  const [view, setView] = useState<{ root: string; view: ProjectSettingsView }>(() => ({ root: opened, view: initial ? projectSettingsView(initial) ?? "problem" : "problem" }));
  const [config, setConfig] = useState<Config | null>(null);
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState<Section | null>(null);
  const [saved, setSaved] = useState<Section | null>(null);
  const [error, setError] = useState<{ section: Section; message: string } | null>(null);
  // The mode being written (the pressed option stays chosen while Saving), and what the last switch changed outside Doan.
  const [writingStorage, setWritingStorage] = useState<StorageChoice | null>(null);
  const [switched, setSwitched] = useState<SwitchNote | null>(null);
  const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");
  const [choice, setChoice] = useState<{ choiceId: string; path: string } | null>(null);
  const [sourcePick, setSourcePick] = useState<PickedPath | null>(null);
  // Windows' File… and Folder… menu, and the item picked until the menu has closed.
  const [serveMenu, setServeMenu] = useState(false);
  const servePick = useRef<ServePick | null>(null);
  // The source whose Remove is being confirmed, as its name and repository when Remove was pressed.
  const [removingSource, setRemovingSource] = useState<ConfiguredSource | null>(null);
  // The first source's name after a write moved it under `.doan/sources/<name>/`; kept until Dismiss or leaving the page.
  const [guidance, setGuidance] = useState<string | null>(null);
  // Keep out of Git pressed outside Git: the confirmation to create the repository is open.
  const [creating, setCreating] = useState(false);
  // Details expands the config error in place, and a recovery's feedback shows under the notice.
  const [details, setDetails] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // The ImageWell's own pick or write, its failure line, an accepted drag over the header, and its menu.
  const [imageWork, setImageWork] = useState<"pick" | "write" | null>(null);
  const [imageFailure, setImageFailure] = useState<string | null>(null);
  const [imageDrop, setImageDrop] = useState(false);
  const [imageMenu, setImageMenu] = useState<{ open: boolean; at: MenuPoint | null }>({ open: false, at: null });
  const imageWell = useRef<HTMLButtonElement | null>(null), imageFocus = useRef(false), dragDepth = useRef(0);
  const live = useRef(true), epoch = useRef(0), started = useRef<Promise<void> | null>(null), seenReroot = useRef(reroot?.seq ?? 0);
  // Bumped when the page moves to another root or turns into a problem: a picker or write that began before it is stale.
  const generation = useRef(0), gone = useRef(false), lastEntry = useRef<FolderEntry | undefined>(initial);
  const heading = useRef<HTMLHeadingElement | null>(null), tokenButton = useRef<HTMLButtonElement | null>(null), addButton = useRef<HTMLButtonElement | null>(null);
  const removeButtons = useRef(new Map<string, HTMLButtonElement>()), storageInputs = useRef(new Map<StorageChoice, HTMLInputElement>());
  const sourceAdd = useRef<HTMLButtonElement | null>(null), sourceErrorLine = useRef<HTMLParagraphElement>(null);
  const sourceRemoveButtons = useRef(new Map<string, HTMLButtonElement>());
  const returnFocus = useRef<{ button: HTMLButtonElement | HTMLInputElement; section: Section; removed?: { path: string; before: readonly string[] } } | null>(null);
  const reported = useRef(false), arrived = useRef(0), config$ = useRef<Config | null>(null), listedMode = useRef(listedStorage(initial));
  // A listed mode change that arrived while a write ran: the write's end reads the settings, success or not.
  const changedDuringWrite = useRef(false);
  config$.current = config;
  const root = view.root;
  const found = entries.find(item => item.path === root);
  if (found) lastEntry.current = found;
  const entry = found ?? lastEntry.current;
  // The listed image counts in the config state as main compares it (doan_change_project_config's expectedState).
  const image$ = useRef(entry?.projectImage); image$.current = entry?.projectImage;
  const stateOf = (current: Config) => projectConfigState(current, image$.current);
  const listedSources = entry?.kind === "list" ? entry.sources ?? [] : [];
  // Config order and membership come from the last read; state and folder from the listing.
  const sourceRows: SourceRow[] = (config?.sources ?? []).map(item => ({ ...listedSources.find(listed => sameSource(listed, item)), ...item }));
  const confirming = !!choice || creating || !!sourcePick || removingSource !== null;
  const locked = projectSettingsLocked({ picking: picking || imageWork === "pick", confirming, writing: !!busy || imageWork === "write" });
  const home = homeDirectory !== null && homeOrAbove(root, homeDirectory);

  // A worktree changed by an agent's CLI redraws the page or cancels its confirmation with the window in the background,
  // so the title focus is made again on activation (POSTMORTEM 2026-11-17).
  const handFocus = useActivationFocus();
  function focusTitle() { requestAnimationFrame(() => handFocus(() => heading.current?.focus())); }
  // quiet: a refresh for a change made elsewhere keeps the controls as they are, so a focus just returned to them is not
  // dropped. retry: the failed notice stays drawn, so the pressed Retry stays mounted, busy, and keeps focus.
  async function read(target: string, quiet = false, retry = false) {
    const request = ++epoch.current;
    if (!quiet) setReading(true);
    if (!retry) setReadError(null);
    try {
      // A read sent before the session starts would answer from the previous session (configBridge), so it waits.
      await started.current;
      const reply = await window.doan.readConfig(target);
      if (!live.current || request !== epoch.current) return;
      if (reply.kind === "config") { setReadError(null); setConfig(reply); }
      // A reply with no message of its own (unavailable) leaves the reason line empty: the notice already says it.
      else { setConfig(null); setReadError(reply.kind === "error" ? reply.message : ""); }
    } catch (failure) { if (live.current && request === epoch.current) { setConfig(null); setReadError(failure instanceof Error ? failure.message : String(failure)); } }
    finally { if (live.current && request === epoch.current) setReading(false); }
  }
  useEffect(() => {
    live.current = true;
    started.current = window.doan.startConfigSession(opened).catch(console.error);
    if (view.view === "settings") void read(root);
    return () => { live.current = false; epoch.current++; void window.doan.endConfigSession().catch(console.error); };
  }, []);

  // Arrival focuses the title a frame later, after the menu that led here has returned its own focus.
  useEffect(() => {
    if (!arrival || arrival.seq === arrived.current) return;
    arrived.current = arrival.seq;
    focusTitle();
  });

  // The lock goes to App while a picker, a confirmation or a write is open, and is released when the page goes, through
  // the latest callback (the unmount cleanup is the first render's).
  const report = useRef(onState); report.current = onState;
  useEffect(() => {
    if (reported.current === locked) return;
    reported.current = locked;
    report.current({ locked });
  }, [locked]);
  useEffect(() => () => { if (reported.current) { reported.current = false; report.current({ locked: false }); } }, []);

  // After each folder list or reroot: the worktree gone leaves, a reroot moves the page, a new state switches the view.
  useEffect(() => {
    const focus = reroot && reroot.seq !== seenReroot.current ? reroot : undefined;
    if (reroot) seenReroot.current = reroot.seq;
    const next = followProjectSettings(view, entries, origin, focus);
    const before = listedMode.current;
    listedMode.current = listedStorage(entries.find(item => item.path === (next.kind === "show" ? next.root : view.root)));
    if (next.kind === "stay") {
      // A mode changed outside Doan reaches the listing (window focus, a group re-read) before the page; the settings are
      // read again. A write in flight reads them itself when it ends, so a read now could only be older than it.
      if (view.view === "settings" && before !== null && listedMode.current !== null && before !== listedMode.current) {
        if (busy) changedDuringWrite.current = true;
        else void read(view.root, true);
      }
      return;
    }
    if (next.kind === "leave") {
      // An open confirmation is cancelled by the page going; a picker or read answering before App unmounts the page is
      // for a worktree that is gone, so it opens nothing.
      if (!gone.current) { gone.current = true; epoch.current++; generation.current++; setChoice(null); setCreating(false); setSourcePick(null); setRemovingSource(null); onGone(); }
      return;
    }
    // The read in flight is dropped (its epoch is stale), so it can no longer end the reading state itself.
    epoch.current++; generation.current++; setReading(false);
    const rerooted = next.root !== root;
    setView({ root: next.root, view: next.view });
    setDetails(false); setNotice(null);
    if (rerooted) { setConfig(null); setError(null); setSaved(null); setGuidance(null); setImageFailure(null); }
    // A problem shows no settings; ones kept from before would show again while the healthy worktree is read anew.
    else if (next.view === "problem") setConfig(null);
    if (next.cancelConfirm) {
      if (confirming || picking) focusTitle();
      setChoice(null); setCreating(false); setSourcePick(null); setRemovingSource(null);
    }
    if (rerooted) onRerooted(next.root, next.origin);
    if (next.reread) void read(next.root);
  }, [entries, reroot?.seq]);

  // removed: what a Remove takes out, among the section's items before it (paths, or source ids).
  function rememberFocus(section: ConfigKind, removed?: { path: string; before: readonly string[] }) {
    const button = document.activeElement;
    if (button instanceof HTMLButtonElement && !button.closest('dialog[role="alertdialog"]'))
      returnFocus.current = { button, section, ...(removed === undefined ? {} : { removed }) };
  }
  async function write(request: ConfigWrite, section: ConfigKind, removed?: string) {
    rememberFocus(section, removed === undefined ? undefined : { path: removed, before: config$.current?.serve ?? [] });
    await send(request, section);
  }
  // picked: a source folder write's folder, with the source it relinks and the configured source an add would repeat.
  async function send(request: ConfigWrite, section: Section, picked?: { path: string; target?: SourceRow; linked?: SourceRow }) {
    const active = controlActive.current;
    if (active) {
      if (controlWriting.current) return;
      const current = config$.current;
      if (!current || request.root !== active.root || stateOf(current) !== active.expectedState) { finishControl({ status: "blocked", data: { reason: "config_changed" } }, active); return; }
      controlWriting.current = true;
      const accepted = await active.begin().catch(() => false);
      if (!accepted || !live.current || controlActive.current !== active || !config$.current || stateOf(config$.current) !== active.expectedState) { finishControl({ status: "blocked", data: { reason: "request_expired_or_changed" } }, active); return; }
    }
    const stale = generation.current, before = config$.current?.storage;
    setBusy(section); setError(null); setSaved(null); setSwitched(null);
    changedDuringWrite.current = false;
    try {
      const reply = await window.doan.writeConfig(request);
      finishControl({ status: reply.kind === "config" ? "completed" : "failed", data: reply }, active);
      if (!live.current || stale !== generation.current) return;
      if (reply.kind === "config") { setConfig(reply); setSaved(section); if (section === "source" && reply.guidance && reply.sources?.[0]?.name) setGuidance(reply.sources[0].name); if (section === "storage") setSwitched(switchNote(before, reply.storage, reply.repositoryCreated === true)); changedDuringWrite.current = false; await read(request.root, section === "source"); }
      else {
        setError({ section, message: picked && reply.kind === "error" ? sourceWriteError(reply.message, picked.path, homeDirectory, picked.target, picked.linked) : writeErrorMessage(section, reply, title, sourceRows.length > 0) });
        // A failed creation may have left its .git: the folder is read again, and a repository found takes the reason
        // and the confirmation away while the error stays.
        if ("gitInit" in request) await read(request.root, true);
      }
    } catch (failure) { finishControl({ status: "failed" }, active); if (live.current && stale === generation.current) setError({ section, message: failure instanceof Error ? failure.message : String(failure) }); }
    finally {
      if (live.current) { setBusy(null); setWritingStorage(null); }
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- a field change sets this ref while the write awaits
      if (live.current && stale === generation.current && changedDuringWrite.current) { changedDuringWrite.current = false; void read(request.root, true); }
    }
  }
  // A press writes at once, with no confirmation: nothing is moved or deleted and it can be switched back (PRODUCT §5 item 0
  // 'Project Settings'). Keep out of Git outside Git creates a repository, so it asks first.
  function writeStorage(storage: StorageChoice, input: HTMLInputElement) {
    if (busy || picking || reading || confirming || imageWork) return;
    returnFocus.current = { button: input, section: "storage" };
    if (storage === "local" && config && storageSectionView(config, null, home)?.createsRepository) { setCreating(true); return; }
    setWritingStorage(storage);
    void send({ root, op: "setStorage", storage }, "storage");
  }
  // Applies Git creation only after the current storage confirmation grants it.
  function createRepository(allow: boolean) {
    setCreating(false);
    if (!allow) { finishControl({ status: "cancelled" }); return; }
    setWritingStorage("local");
    void send({ root, op: "setStorage", storage: "local", gitInit: true }, "storage");
  }
  // A repository made outside Doan meanwhile (a re-read without the reason): the press no longer creates one, so the
  // confirmation goes and the next press switches at once.
  const asks = !!config && !!storageSectionView(config, null, home)?.createsRepository;
  useEffect(() => { if (creating && !asks) setCreating(false); }, [creating, asks]);
  // A source removed elsewhere closes its confirmation; focus then follows the Remove rule (returnFocus).
  const removingGone = removingSource !== null && !sourceRows.some(row => sameSource(row, removingSource));
  useEffect(() => { if (removingGone) setRemovingSource(null); }, [removingGone]);
  function copyCommand() { setCopied(copyText(UNTRACK_COMMAND) ? "copied" : "failed"); }
  useEffect(() => {
    if (copied !== "copied") return;
    const timer = setTimeout(() => setCopied("idle"), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  // Runs a section’s native path choice and keeps its resulting write on the inspected root.
  async function choose(kind: ConfigKind, target: SourceTarget = { kind: "add" }, pick?: ServePick) {
    // The confirmation counts: its controls are drawn enabled and only the modal dialog keeps a press from getting here.
    if (busy || picking || reading || confirming || imageWork) return;
    rememberFocus(kind);
    const active = controlActive.current;
    const stale = generation.current;
    setPicking(true); setSaved(null); setError(null);
    try {
      const selected = await (pick === undefined ? window.doan.chooseConfigPath(root, kind) : window.doan.chooseConfigPath(root, kind, pick));
      // The worktree moved or turned into a problem while the sheet was open: its answer is for another page.
      if (!live.current || stale !== generation.current || (active && controlActive.current !== active)) return;
      if (selected.kind === "selected") {
        if (kind === "source") {
          const configured = config$.current?.sources ?? [];
          const only = selected.repositories?.length === 1 && !selected.uncertain ? configuredFor(selected.repositories[0]!.remote, configured) : undefined;
          // The pressed row is sent by its repository, which main pins; a row that changed meanwhile is dropped like a
          // vanished one.
          if (target.kind === "set") { if (configured.some(item => sameSource(item, target.row))) await send({ root, op: "setSource", choiceId: selected.choiceId, remote: target.row.remote }, "source", { path: selected.path, target: target.row }); else finishControl({ status: "blocked", data: { reason: "source_changed" } }, active); }
          else if (only) { setError({ section: "source", message: alreadyLinked(only) }); finishControl({ status: "blocked", data: { reason: "already_linked" } }, active); }
          else if (needsRepositoryChoice(selected)) setSourcePick(selected);
          else await addSource(selected);
        } else if (kind === "serve") setChoice(selected);
        else await write({ root, op: "setTokenCss", choiceId: selected.choiceId }, kind);
      } else if (selected.kind === "unavailable") { setError({ section: kind, message: writeErrorMessage(kind, selected, title, sourceRows.length > 0) }); finishControl({ status: "blocked", data: selected }, active); }
      else finishControl({ status: "cancelled" }, active);
    } catch (failure) { finishControl({ status: "failed" }, active); if (live.current && stale === generation.current) setError({ section: kind, message: failure instanceof Error ? failure.message : String(failure) }); }
    finally { if (live.current) setPicking(false); }
  }
  function addSource(pick: PickedPath, remote?: string) {
    setSourcePick(null);
    const repository = remote ?? (pick.repositories?.length === 1 ? pick.repositories[0]!.remote : undefined);
    const linked = repository === undefined ? undefined : configuredFor(repository, config$.current?.sources ?? []);
    return send({ root, op: "addSource", choiceId: pick.choiceId, ...(remote ? { remote } : {}) }, "source", { path: pick.path, ...(linked ? { linked } : {}) });
  }
  function removeSource(row: SourceRow) {
    if (confirming) return;
    const ids = sourceRows.map(sourceId);
    rememberFocus("source", { path: sourceId(row), before: ids });
    setRemovingSource({ ...(row.name === undefined ? {} : { name: row.name }), remote: row.remote });
  }
  function dismissGuidance() {
    setGuidance(null);
    requestAnimationFrame(() => handFocus(() => sourceAdd.current?.focus()));
  }
  // The controls behind an open confirmation stay drawn enabled: the modal dialog already makes the page inert, and the lock is
  // `locked`, not this.
  const disabled = !!busy || picking || reading || imageWork !== null;
  const waiting = disabled || confirming;
  const sourceError = error?.section === "source" ? error.message : null;
  useEffect(() => {
    if (waiting || !sourceError) return;
    const frame = requestAnimationFrame(() => handFocus(() => sourceErrorLine.current?.focus()));
    return () => cancelAnimationFrame(frame);
  }, [waiting, sourceError, handFocus]);
  // Once nothing is pending, focus returns (projectSettingsFocusAfter) unless a confirmation owns the modal layer or
  // the user moved it on purpose. The confirmation counts as pending, so focus returns when it closes, not before.
  useEffect(() => {
    if (waiting || !returnFocus.current) return;
    const frame = requestAnimationFrame(() => {
      const origin = returnFocus.current; returnFocus.current = null;
      if (!origin || !live.current || document.querySelector('dialog[role="alertdialog"][open]') || (document.activeElement !== document.body && document.activeElement !== origin.button && document.activeElement !== null)) return;
      const find = () => {
        const target = projectSettingsFocusAfter({
          section: origin.section, pressedAlive: origin.button.isConnected && !origin.button.disabled,
          ...(origin.removed ? { removed: { path: origin.removed.path, before: origin.removed.before,
            after: origin.section === "source" ? (config$.current?.sources ?? []).map(sourceId) : config$.current?.serve ?? [] } } : {}),
        });
        const chosen = target.kind === "storageChosen" && config$.current ? storageSectionView(config$.current, null)?.checked : null;
        return origin.section === "source" && sourceErrorLine.current ? sourceErrorLine.current
          : target.kind === "sourceRemove" ? sourceRemoveButtons.current.get(target.path) ?? sourceAdd.current
          : target.kind === "sourceAdd" ? sourceAdd.current
          : target.kind === "storageChosen" ? (chosen ? storageInputs.current.get(chosen) : undefined)
          : target.kind === "pressed" ? origin.button : target.kind === "tokenPrimary" ? tokenButton.current : target.kind === "sharedRemove" ? removeButtons.current.get(target.path) ?? addButton.current : addButton.current;
      };
      // A write can settle while the window is in the background, so the return is made again on activation, to the
      // control as drawn then.
      let now = true;
      handFocus(() => { const node = find(); if (node && (now || node.isConnected)) node.focus(); now = false; });
    });
    return () => cancelAnimationFrame(frame);
  }, [waiting, handFocus]);

  // A list with neither settings nor a failure has not been read yet, whether or not the read has started.
  const readState: ReadState = readError !== null ? { kind: "failed", message: readError } : config ? { kind: "ready" } : { kind: "reading" };
  const page = entry ? projectSettingsPageView(entry, readState, projectKeepsLocal(entries, root)) : null;
  // A recovery that changes what the page draws removes the button that had focus; focus falls to the title.
  const drawn = useRef("");
  const shape = page ? `${page.body}:${page.notice?.actions.join(",") ?? ""}` : "";
  useEffect(() => {
    if (drawn.current === shape) return;
    const first = drawn.current === "";
    drawn.current = shape;
    if (first) return;
    requestAnimationFrame(() => {
      const active = document.activeElement;
      if (!active || active === document.body || !active.isConnected) handFocus(() => heading.current?.focus());
    });
  }, [shape, handFocus]);

  function recover(action: PageAction) {
    if (action === "details") { setDetails(open => !open); return; }
    // A worktree that is fine but whose settings failed to read retries the read here; a problem worktree asks App to
    // read its folder again.
    if (action === "retry" && entry?.kind === "list") { if (!reading) void read(root, false, true); return; }
    setNotice(null);
    onAction(action, root, text => { if (live.current) setNotice(text); });
  }

  const lastCommon = new Map(entries.flatMap(item => item.lastCommon ? [[item.path, item.lastCommon] as const] : []));
  const projectCard = groupProjects(entries, lastCommon).find(card => card.rows.some(row => row.path === root));
  // The image is the main checkout's file, so it shows on a problem worktree too (from another worktree when this one
  // was never listed), but only a listed one changes it.
  const imageEntry = entry?.projectImage ? entry : (projectCard && imageRow(projectCard.rows)) ?? entry;
  const imageView = imageWellView({ image: imageEntry?.projectImage, readonly: entry?.kind !== "list", locked: !!busy || picking || reading || confirming, working: imageWork !== null, home: homeDirectory });
  const imageBlocked = imageView.kind !== "button" || imageView.disabled;
  async function chooseImage() {
    if (imageBlocked) return;
    const stale = generation.current;
    imageFocus.current = true; setImageFailure(null); setImageMenu({ open: false, at: null }); setImageWork("pick");
    try {
      const selected = await window.doan.chooseConfigPath(root, "thumbnail");
      if (!live.current || stale !== generation.current) { imageFocus.current = false; return; }
      if (selected.kind === "selected") await writeImage({ root, op: "setThumbnail", choiceId: selected.choiceId }, stale);
      else if (selected.kind === "unavailable") setImageFailure(projectImageFailure("set", selected));
    } catch (failure) { if (live.current && stale === generation.current) setImageFailure(projectImageFailure("set", { kind: "error", message: failure instanceof Error ? failure.message : String(failure) })); }
    finally { if (live.current) setImageWork(null); }
  }
  // A drop and Remove Image write at once, with no confirmation: the file is a 256 px copy, and adding the image again
  // restores it.
  async function changeImage(request: ProjectImageWrite) {
    if (imageBlocked) return;
    const stale = generation.current;
    imageFocus.current = true; setImageFailure(null); setImageMenu({ open: false, at: null });
    try { await writeImage(request, stale); }
    catch (failure) { if (live.current && stale === generation.current) setImageFailure(projectImageFailure(request.op === "clearThumbnail" ? "clear" : "set", { kind: "error", message: failure instanceof Error ? failure.message : String(failure) })); }
    finally { if (live.current) setImageWork(null); }
  }
  async function writeImage(request: ProjectImageWrite, stale: number) {
    setImageWork("write");
    const reply = await window.doan.writeProjectImage(request);
    // The page moved to another worktree meanwhile: its well is not the one pressed.
    if (stale !== generation.current) imageFocus.current = false;
    if (live.current && stale === generation.current && reply.kind !== "thumbnail") setImageFailure(projectImageFailure(request.op === "clearThumbnail" ? "clear" : "set", reply));
    return reply;
  }
  // An agent's image change writes as the well does, once main admits it (and checks the agent's file again); the well
  // shows the write and its failure line, and focus stays where it is.
  async function controlImage(request: ProjectImageWrite, active: ProjectConfigControlRequest) {
    if (imageBlocked) { finishControl({ status: "blocked", data: { reason: "image_unavailable" } }, active); return; }
    const stale = generation.current;
    controlWriting.current = true; setImageFailure(null); setImageMenu({ open: false, at: null }); setImageWork("write");
    try {
      const accepted = await active.begin().catch(() => false);
      if (!accepted || !live.current || controlActive.current !== active || stale !== generation.current || !config$.current || stateOf(config$.current) !== active.expectedState) {
        finishControl({ status: "blocked", data: { reason: "request_expired_or_changed" } }, active); return;
      }
      const reply = await writeImage(request, stale);
      finishControl({ status: reply.kind === "thumbnail" ? "completed" : "failed", data: reply }, active);
    } catch (failure) {
      finishControl({ status: "failed" }, active);
      if (live.current && stale === generation.current) setImageFailure(projectImageFailure(request.op === "clearThumbnail" ? "clear" : "set", { kind: "error", message: failure instanceof Error ? failure.message : String(failure) }));
    } finally { if (live.current) setImageWork(null); }
  }
  // Focus goes back to the well once its pick or write ends, also after a cancelled pick.
  useEffect(() => {
    if (imageWork !== null || !imageFocus.current) return;
    imageFocus.current = false;
    const frame = requestAnimationFrame(() => handFocus(() => imageWell.current?.focus()));
    return () => cancelAnimationFrame(frame);
  }, [imageWork, handFocus]);
  // A file changed outside while the menu is open closes it: its items were for the image it showed.
  const imageHash = entry?.projectImage?.kind === "available" ? entry.projectImage.hash ?? "" : null;
  const shownHash = useRef(imageHash);
  useEffect(() => {
    if (shownHash.current === imageHash) return;
    shownHash.current = imageHash;
    setImageMenu({ open: false, at: null });
  }, [imageHash]);
  // The whole header takes one dragged image file; the highlight is the well's. Anything else is refused while it is
  // still dragged (App's window handler leaves an event this one prevented alone).
  const dragItems = (event: DragEvent) => Array.from(event.dataTransfer.items, item => ({ kind: item.kind, type: item.type }));
  const draggingFiles = (event: DragEvent) => Array.from(event.dataTransfer.types).includes("Files");
  const imageDropHandlers = {
    onDragEnter: (event: DragEvent) => {
      if (!draggingFiles(event)) return;
      event.preventDefault(); dragDepth.current++;
      setImageDrop(imageDragAccepted(dragItems(event), imageBlocked));
    },
    onDragOver: (event: DragEvent) => {
      if (!draggingFiles(event)) return;
      event.preventDefault();
      const accepted = imageDragAccepted(dragItems(event), imageBlocked);
      event.dataTransfer.dropEffect = accepted ? "copy" : "none";
      setImageDrop(accepted);
    },
    onDragLeave: (event: DragEvent) => { if (draggingFiles(event) && --dragDepth.current <= 0) { dragDepth.current = 0; setImageDrop(false); } },
    onDrop: (event: DragEvent) => {
      if (!draggingFiles(event)) return;
      event.preventDefault(); dragDepth.current = 0; setImageDrop(false);
      const items = dragItems(event), fileItems = Array.from(event.dataTransfer.items).filter(item => item.kind === "file");
      const files = Array.from(event.dataTransfer.files, (file, index) => ({ type: file.type, isDirectory: !!fileItems[index]?.webkitGetAsEntry()?.isDirectory, path: window.doan.droppedPath(file) ?? "" }));
      const path = imageDropFile(files, items, imageBlocked);
      if (path !== null) void changeImage({ root, op: "setThumbnail", path });
    },
  };
  function openImageMenu(open: boolean, at: MenuPoint | null) {
    if (open && imageBlocked) return;
    if (open) setImageFailure(null);
    setImageMenu({ open, at: open ? at : null });
  }

  const title = projectCard?.name ?? root.split("/").filter(Boolean).at(-1) ?? root;
  const branch = entry ? cardRow(entry, null, null).summary?.branch : undefined;
  const status = (section: Section) => busy === section ? <span className="settings-saved pending" role="status">Saving</span>
    : saved === section ? <span className="settings-saved" role="status"><Check aria-hidden="true" />Saved</span> : null;
  const message = (section: Section) => error?.section === section && <div className="doan-preference-row-extra settings-msg-row project-settings-msg"><p className="settings-msg error selectable" role="alert"><AlertIcon /><span>{withChips(error.message, [`${root}/.git`])}</span></p></div>;
  const shared = choice && sharedPathLabel(root, choice.path, listedSources);
  const addButton$ = <button ref={sourceAdd} type="button" className="doan-button" data-ui-variant="subtle" data-ui-size="sm" disabled={disabled} onClick={() => void choose("source")}>Add repository</button>;
  const sourceAddControl = sourcePick ? <SourceRepositoryMenu repositories={sourcePick.repositories ?? []} linked={linkedRepositories(sourcePick.repositories ?? [], config?.sources ?? [])} open trigger={addButton$}
    onOpenChange={open => { if (!open) { setSourcePick(null); if (!controlWriting.current) finishControl({ status: "cancelled" }); } }} choose={remote => void addSource(sourcePick, remote)} /> : addButton$;
  const serveAdd$ = <button ref={addButton} type="button" className="doan-button" data-ui-variant="subtle" data-ui-size="sm" disabled={disabled}
    {...(picksFileOrFolder() ? { onClick: () => void choose("serve") } : {})}>Add file or folder</button>;
  // Where one dialog cannot pick both, the button opens File… and Folder…. The pick waits for the menu to give focus back
  // to the button, which the page then returns focus to after the dialog; a close with no pick ends an agent's request.
  const serveAddControl = picksFileOrFolder() ? serveAdd$ : <DropdownMenu.Root open={serveMenu}
    onOpenChange={open => { setServeMenu(open); if (!open && servePick.current === null && !controlWriting.current) finishControl({ status: "cancelled" }); }}>
    <DropdownMenu.Trigger asChild>{serveAdd$}</DropdownMenu.Trigger>
    <DropdownMenu.Portal>
      <DropdownMenu.Content className="doan-floating doan-menu doan-folder-menu" aria-label="Add to Shared with canvases" align="end" sideOffset={4} collisionPadding={8}
        onCloseAutoFocus={event => {
          const pick = servePick.current;
          if (pick === null) return;
          servePick.current = null; event.preventDefault(); addButton.current?.focus(); void choose("serve", undefined, pick);
        }}>
        <DropdownMenu.Item className="doan-menu-item" onSelect={() => { servePick.current = "file"; }}><FileIcon aria-hidden="true" />File…</DropdownMenu.Item>
        <DropdownMenu.Item className="doan-menu-item" onSelect={() => { servePick.current = "folder"; }}><FolderIcon aria-hidden="true" />Folder…</DropdownMenu.Item>
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  </DropdownMenu.Root>;
  const sourceRow = (row: SourceRow) => {
    const id = sourceId(row), view = sourceRowView(row, homeDirectory), names = sourceActionLabels(row);
    // One element for Change and Locate folder, so focus stays on it when a relink turns the row healthy.
    const actions = <>
      <button type="button" className="doan-button" data-ui-variant="subtle" data-ui-size="sm" aria-label={view.problem ? names.locate : names.change} disabled={disabled}
        onClick={() => void choose("source", { kind: "set", row })}>{view.problem ? "Locate folder" : "Change"}</button>
      <button type="button" className="doan-button" data-ui-variant="ghost" data-ui-size="sm" aria-label={names.remove} disabled={disabled}
        ref={node => { if (node) sourceRemoveButtons.current.set(id, node); else sourceRemoveButtons.current.delete(id); }} onClick={() => removeSource(row)}>Remove</button>
    </>;
    return <div className="project-settings-token" key={id}>
      {view.problem ? <CircleAlert className="source-row-icon warn" aria-hidden="true" /> : <FolderIcon className="source-row-icon" aria-hidden="true" />}
      <span className="source-row-copy selectable"><span className="source-row-name">{view.name}</span><span className={`source-row-sub${view.problem ? " warn" : ""}`}>{view.line}</span></span>
      <span className="source-row-actions">{actions}</span>
    </div>;
  };
  const removing = removingSource === null ? undefined : sourceRows.find(row => sameSource(row, removingSource));
  const removeCopy = removing && config && removeSourceCopy(removing, config);
  const storage = config && storageSectionView(config, writingStorage, home);
  // The settings radio rows, as the thread draws them.
  const controlId = control?.id, handledControl = useRef<string | null>(null);
  // A request not yet taken (the read still out, or the problem view) settles when the page goes (POSTMORTEM 2026-12-05).
  useEffect(() => () => { if (control && handledControl.current !== control.id) control.finish({ status: "cancelled" }); },
  // eslint-disable-next-line react-hooks/exhaustive-deps -- request identity owns the pickup; new callback props keep that request.
  [controlId]);
  const imageState = projectImageState(entry?.projectImage);
  const controlDispatch = useRef({ control, config, root, reading, readError, busy, picking, confirming, imageWork, sourceRows, storage, choose, write, removeSource, writeStorage, controlImage });
  controlDispatch.current = { control, config, root, reading, readError, busy, picking, confirming, imageWork, sourceRows, storage, choose, write, removeSource, writeStorage, controlImage };
  useEffect(() => {
    const current = controlDispatch.current, request = current.control, active = controlActive.current;
    if (active && !controlWriting.current && (request?.id !== active.id || current.root !== active.root || !current.config || stateOf(current.config) !== active.expectedState)) {
      setChoice(null); setCreating(false); setSourcePick(null); setServeMenu(false); servePick.current = null; setRemovingSource(null); finishControl({ status: "blocked", data: { reason: "config_changed_or_closed" } }, active);
    }
    if (!request || handledControl.current === request.id || current.reading || (!current.config && !current.readError)) return;
    handledControl.current = request.id;
    if (current.root !== request.root || !current.config || stateOf(current.config) !== request.expectedState || current.busy || current.picking || current.confirming || current.imageWork !== null) {
      request.finish({ status: "blocked", data: { reason: "config_changed_or_busy" } }); return;
    }
    controlActive.current = request; request.waiting();
    const change = request.change;
    if (change.kind === "token_choose") void current.choose("tokenCss");
    else if (change.kind === "token_clear") void current.write({ root: current.root, op: "clearTokenCss" }, "tokenCss");
    else if (change.kind === "serve_add") { if (picksFileOrFolder()) void current.choose("serve"); else setServeMenu(true); }
    else if (change.kind === "serve_remove") {
      if (!current.config.serve.includes(change.path)) { finishControl({ status: "blocked", data: { reason: "path_changed" } }); return; }
      void current.write({ root: current.root, op: "removeServe", path: change.path }, "serve", change.path);
    } else if (change.kind === "source_add") void current.choose("source");
    else if (change.kind === "thumbnail_set") void current.controlImage({ root: current.root, op: "setThumbnail", path: change.path }, request);
    else if (change.kind === "thumbnail_clear") void current.controlImage({ root: current.root, op: "clearThumbnail" }, request);
    else if (change.kind === "source_relink" || change.kind === "source_remove") {
      const row = current.sourceRows.find(row => sameSource(row, change.source));
      if (!row) { finishControl({ status: "blocked", data: { reason: "source_changed" } }); return; }
      if (change.kind === "source_remove") current.removeSource(row); else void current.choose("source", { kind: "set", row });
    } else {
      const input = storageInputs.current.get(change.value);
      if (!input || !current.storage || current.storage.disabled[change.value]) { finishControl({ status: "blocked", data: { reason: "storage_unavailable" } }); return; }
      if (current.storage.checked === change.value) { finishControl({ status: "completed", data: { changed: false, storage: change.value } }); return; }
      current.writeStorage(change.value, input);
    }
  }, [controlId, config, root, reading, readError, imageState, finishControl]);
  const storageSection = storage && <section>
    <div className="settings-section-header"><div>
      <h2 className="settings-section-title" id="project-settings-storage-title">Doan files</h2>
      <p className="settings-section-description">Applies to every worktree of this project.</p>
    </div></div>
    <div className="doan-settings-group" data-layout="rows" role="radiogroup" aria-labelledby="project-settings-storage-title">
      {STORAGE_CHOICES.map(value => {
        const off = storage.disabled[value] || disabled;
        return <label key={value} className="doan-preference-row storage-pref" data-has-icon="" data-disabled={off ? "" : undefined}>
          <input type="radio" name="project-settings-storage" checked={storage.checked === value} disabled={off}
            ref={node => { if (node) storageInputs.current.set(value, node); else storageInputs.current.delete(value); }}
            onChange={event => { if (storage.checked !== value) writeStorage(value, event.currentTarget); }} />
          <span className="doan-preference-row-icon"><span className="ob-radio" aria-hidden="true" /></span>
          <span className="doan-preference-row-content"><span className="doan-preference-row-label">{STORAGE_LABELS[value]}</span>
            <span className="doan-preference-row-description"><StorageDescription choice={value} /></span></span>
        </label>;
      })}
      {storage.reason && <div className="doan-preference-row-extra"><p className={storage.reason.tone === "warning" ? "storage-reason warn" : "storage-reason"}>{storage.reason.tone !== "info" && <AlertIcon />}<span>{STORAGE_REASONS[storage.reason.text]}</span></p></div>}
      {(busy === "storage" || saved === "storage") && <div className="doan-preference-row-extra storage-result" role="status">
        {busy === "storage" ? <span className="settings-saved pending">Saving</span> : <><span className="settings-saved"><Check aria-hidden="true" />Saved</span>
          {switched && <span className="storage-result-text">{SWITCH_NOTES[switched]}</span>}</>}
      </div>}
      {message("storage")}
      {storage.guidance && <div className="doan-preference-row-extra"><div className="doan-notice storage-guidance" role="status"><AlertIcon />
        <div className="storage-guidance-body">
          <span>If <code>.doan/</code> was committed before, Git keeps tracking those files. To stop, run this in this project folder, then commit:</span>
          <div className="storage-command"><code className="selectable">{UNTRACK_COMMAND}</code>
            <button type="button" className="doan-button" data-ui-variant="panel" data-ui-size="sm" aria-label="Copy command" aria-live="polite" onClick={copyCommand}>
              {copied === "copied" ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}{copied === "copied" ? "Copied" : "Copy"}</button></div>
          {copied === "failed" && <span role="alert" className="selectable">Couldn’t copy the command. Select it and copy it yourself.</span>}
          <span>When teammates pull that commit, Git deletes <code>.doan/</code> from their checkouts too.</span>
        </div>
      </div></div>}
    </div>
  </section>;
  const removeSection = page?.removeSection && <section>
    <div className="settings-section-header"><div><h2 className="settings-section-title">Remove from Doan</h2></div></div>
    <div className="doan-settings-group" data-layout="rows"><div className="doan-preference-row">
      <div className="doan-preference-row-content"><span className="doan-preference-row-description">Doan stops listing {title} and its worktrees. Files and Git worktrees stay on disk.</span></div>
      <div className="doan-preference-row-trailing"><button type="button" className="doan-button" data-ui-variant="subtle" data-ui-size="sm" onClick={() => onRemove()}>Remove from Doan</button></div>
    </div></div>
  </section>;
  return <div className="app-shell home-shell settings-shell">
    {header}
    {sidebar}
    <main className="home-panel settings-panel doan-scroll" aria-labelledby="project-settings-title">
      <div className="settings-page">
        <header className="settings-header" {...imageDropHandlers}>
          <div className="settings-header-copy">
            <div className="project-settings-title-row">
              <ProjectImageWell name={title} root={imageEntry?.path ?? root} view={imageView} dropping={imageDrop} menu={imageMenu} onMenu={openImageMenu}
                onChoose={() => void chooseImage()} onRemove={() => void changeImage({ root, op: "clearThumbnail" })} wellRef={node => { imageWell.current = node; }} />
              <h1 className="settings-title project-settings-title" id="project-settings-title" tabIndex={-1} ref={node => { heading.current = node; }}>
                {title}
                {branch && <span className="doan-chip shell-branch" data-ui-variant="translucent"><GitBranch aria-hidden="true" /><span className="selectable">{branch}</span></span>}
              </h1>
            </div>
            {entry && <p className="settings-lead selectable">{displayPath(entry.path, homeDirectory)}{page?.storedNote && STORED_NOTES[storedNote(config?.storage)]}</p>}
            {imageFailure && <p className="settings-msg error project-image-msg selectable" role="alert"><AlertIcon /><span>{imageFailure}</span></p>}
          </div>
          <div className="settings-header-actions">
            {page?.showInFinder && <button type="button" className="doan-button" data-ui-variant="subtle" data-ui-size="sm" onClick={() => void window.doan.revealProject(root).catch(console.error)}>Show in {FILE_MANAGER}</button>}
          </div>
        </header>
        {page?.body === "reading" && <p className="settings-loading project-settings-loading" role="status"><span className="doan-spinner" aria-hidden="true" />Reading settings</p>}
        {page?.notice && <>
          <div className={`doan-notice ${page.notice.tone}`} role="status">
            <AlertIcon />
            <span className="project-settings-grow selectable">{page.notice.text}{page.notice.reason && <span className="project-settings-notice-reason">{page.notice.reason}</span>}</span>
            <div className="project-settings-notice-actions">{page.notice.actions.map(action => <button key={action} type="button" className="doan-button"
              // Details is a disclosure: its label shows the state with ▸/▾ (as ErrorDetails), its name stays the word.
              data-ui-variant={action === "details" ? "ghost" : "panel"} data-ui-size="sm" aria-expanded={action === "details" ? details : undefined} aria-label={action === "details" ? LABELS.details : undefined}
              // A running retry read is busy, not unavailable: Retry keeps its fill and focus with the spinner inside.
              aria-disabled={(reading && action === "retry") || undefined} aria-busy={(reading && action === "retry") || undefined}
              disabled={!reading && disabled && action === "retry"} onClick={() => recover(action)}>{reading && action === "retry" && <span className="doan-spinner" aria-hidden="true" />}{action === "details" ? `${LABELS.details} ${details ? "▾" : "▸"}` : LABELS[action]}</button>)}</div>
          </div>
          {details && page.notice.detail && <pre className="project-settings-details selectable">{page.notice.detail}</pre>}
          {notice && <p className="settings-msg error project-settings-msg selectable" role="alert"><AlertIcon /><span>{notice}</span></p>}
        </>}
        {page && page.body !== "reading" && <div className="settings-sections">
          {page.body === "sections" && config && <>
            <section>
              <div className="settings-section-header"><div className="settings-header-copy">
                <h2 className="settings-section-title">Source repositories</h2>
                <p className="settings-section-description">Canvases can use token CSS and assets from these repositories. Each {DEVICE} links its own copy.</p>
              </div>
              {sourceRows.length > 0 && <div className="settings-header-actions">{status("source")}{sourceAddControl}</div>}</div>
              <div className="doan-settings-group" data-layout="rows">
                {sourceRows.length > 0 ? sourceRows.map(sourceRow) : <div className="doan-preference-row">
                  <div className="doan-preference-row-content"><span className="project-settings-empty">No source repositories.</span></div>
                  <div className="doan-preference-row-trailing">{status("source")}{sourceAddControl}</div>
                </div>}
                {sourceError && <div className="doan-preference-row-extra settings-msg-row project-settings-msg">
                  <p ref={sourceErrorLine} className="settings-msg error selectable" role="alert" tabIndex={-1}><AlertIcon /><span>{sourceError}</span></p></div>}
                {guidance !== null && <div className="doan-preference-row-extra settings-msg-row project-settings-msg">
                  <p className="doan-notice selectable" role="status"><span className="grow-text">Source paths are now under <code>{`.doan/sources/${guidance}/`}</code>. Token CSS and Shared with canvases were updated. Canvases still use <code>../source/</code> and <code>.doan/source/</code>; change them to <code>{`../sources/${guidance}/`}</code> and <code>{`.doan/sources/${guidance}/`}</code>.</span>
                    <button type="button" className="doan-button" data-ui-variant="panel" data-ui-size="sm" disabled={disabled} onClick={dismissGuidance}>Dismiss</button></p></div>}
              </div>
            </section>
            <section>
              <div className="settings-section-header"><div>
                <h2 className="settings-section-title">Token CSS</h2>
                <p className="settings-section-description">The stylesheet canvases link for tokens.</p>
              </div></div>
              <div className="doan-settings-group" data-layout="rows">
                <div className="project-settings-token">
                  {config.tokenCss ? <>
                    <FileIcon aria-hidden="true" /><span className="project-settings-token-name selectable">{config.tokenCss}</span><span className="project-settings-grow" />
                    {status("tokenCss")}
                    <button ref={tokenButton} type="button" className="doan-button" data-ui-variant="subtle" data-ui-size="sm" disabled={disabled} onClick={() => void choose("tokenCss")}>Change</button>
                    <button type="button" className="doan-button" data-ui-variant="ghost" data-ui-size="sm" disabled={disabled} onClick={() => { if (!confirming) void write({ root, op: "clearTokenCss" }, "tokenCss"); }}>Clear</button>
                  </> : <>
                    <span className="project-settings-empty project-settings-grow">No token CSS. <code>doan check</code> won’t flag hardcoded colors.</span>
                    {status("tokenCss")}
                    <button ref={tokenButton} type="button" className="doan-button" data-ui-variant="subtle" data-ui-size="sm" disabled={disabled} onClick={() => void choose("tokenCss")}>Choose</button>
                  </>}
                </div>
                {message("tokenCss")}
              </div>
            </section>
            <section>
              <div className="settings-section-header"><div>
                <h2 className="settings-section-title">Shared with canvases</h2>
                <p className="settings-section-description">Files canvases in this worktree can read, besides .doan/canvases/, .doan/ds/, .doan/assets/ and the token CSS.</p>
              </div></div>
              <div className="doan-settings-group" data-layout="rows">
                {config.serve.map(path => <div className="doan-preference-row" key={path}>
                  <div className="doan-preference-row-content"><span className="doan-preference-row-label project-settings-path selectable"><FolderIcon aria-hidden="true" />{path}</span></div>
                  <div className="doan-preference-row-trailing"><button type="button" className="doan-button" data-ui-variant="ghost" data-ui-size="sm" aria-label={`Remove ${path} from Shared with canvases`}
                    ref={node => { if (node) removeButtons.current.set(path, node); else removeButtons.current.delete(path); }}
                    disabled={disabled} onClick={() => { if (!confirming) void write({ root, op: "removeServe", path }, "serve", path); }}>Remove</button></div>
                </div>)}
                <div className="doan-preference-row">
                  <div className="doan-preference-row-content" />
                  <div className="doan-preference-row-trailing">{status("serve")}{serveAddControl}</div>
                </div>
                {message("serve")}
              </div>
            </section>
            {storageSection}
          </>}
          {removeSection}
        </div>}
        {choice && <SettingsDialog title={<>Share <code>{shared}</code> with canvases?</>} label={`Share ${shared} with canvases?`} verb="Share" description={<>Canvases in this worktree will be able to read <code className="selectable">{shared}</code>.</>}
          answer={allow => { const selected = choice; setChoice(null); if (allow) void write({ root, op: "addServe", choiceId: selected.choiceId }, "serve"); else finishControl({ status: "cancelled" }); }} />}
        {creating && entry && <SettingsDialog title={<>Create a Git repository in <code>{displayPath(entry.path, homeDirectory)}</code>?</>} label={`Create a Git repository in ${displayPath(entry.path, homeDirectory)}?`} verb="Create repository"
          description={withChips("Keep out of Git needs a Git repository. Doan will run git init here, then keep .doan/ out of it. Doan makes no commit, branch or remote, and the repository stays if you switch back to Include in Git.")}
          answer={createRepository} />}
        {removing && removeCopy && <SettingsDialog title={removeCopy.title} verb="Remove" description={removeCopy.description}
          answer={allow => { setRemovingSource(null); if (allow) void send({ root, op: "removeSource", source: sourceId(removing) }, "source"); else finishControl({ status: "cancelled" }); }} />}
      </div>
    </main>
  </div>;
}
