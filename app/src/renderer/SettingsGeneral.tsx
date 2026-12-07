import { cloneElement, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PreferencesPatch, PreferencesSnapshot, PreferencesWriteReply } from "../main/preferences";
import { AlertIcon } from "./AlertIcon";
import { buddyChoiceOff, buddyFailureText } from "./buddyChoice";
import { cooldownClock, cooldownRemaining, nextTick } from "./buddyCooldown";
import type { BuddyFailure, BuddySelection } from "./buddySelection";
import { buddy as registry, type BuddyId } from "./buddies";
import { BuddyFailureNotice, BuddyRows, focusChecked } from "./BuddyPicker";
import { Buddy } from "./Doany";
import { retryButton, useRetry } from "./ListRetryButton";
import { SettingsDialog } from "./SettingsDialog";
import { preferencesNotice } from "./SettingsNotifications";

const ROWS = ".settings-panel .buddy-rows";
const LOCK = ".settings-panel .buddy-lock";
const TIME_ID = "settings-buddy-time", RULE_ID = "settings-buddy-rule";
const LABELS = "Show frame labels";
const LABELS_ERROR = "Couldn’t save your frame label choice. Your last saved choice still applies.";
export interface BuddyControlRequest { id: string; buddy: BuddyId; shown(): void; begin(): Promise<boolean>; finish(status: "completed" | "cancelled" | "blocked" | "failed", data: unknown): void }

// A switch asks first, then saves with its change time through App's buddy selection, so Home and the accent follow without a
// restart; the page is locked while the alert is open. A saved switch covers the rows for 24 hours (PRODUCT §5 item 0 'General').
export function SettingsGeneral({ preferences, buddy, onLock, save, control }: { preferences: PreferencesSnapshot | null; buddy: BuddySelection; onLock(locked: boolean): void; save(patch: PreferencesPatch): Promise<PreferencesWriteReply | null>; control?: BuddyControlRequest }) {
  // The selection object is new on every render; the latest dismiss is the one to call on leaving.
  const dismiss = useRef(buddy.dismiss);
  dismiss.current = buddy.dismiss;
  const [asking, setAsking] = useState<{ id: BuddyId; pending: boolean } | null>(null);
  const controlActive = useRef<BuddyControlRequest | null>(null), controlSeen = useRef<string | null>(null), controlShown = useRef<string | null>(null);
  // Leaving with the alert open must not leave the page locked, as Agents and MCP Connectors release theirs.
  const release = useRef(() => {});
  release.current = () => { if (asking) onLock(false); };
  useEffect(() => () => { dismiss.current(); release.current(); }, []);
  // A Retry save out: main does not enforce the lock, so a second switch confirmed now could land inside the lock that
  // save starts.
  const retrying = useRef(false);
  // Bumped to redraw the countdown; the time itself is read on each render, so a late timer still shows the right one.
  const [, setTick] = useState(0);
  // Where focus goes once the alert has closed: the buddy over the lock (once the lock is drawn) or the row pressed.
  // Explicitly, or it would fall to <body> with the alert (POSTMORTEM 2026-11-03).
  const landing = useRef<"lock" | BuddyId | null>(null);
  // Focus was on the buddy when the lock ran out, so it goes to the checked row rather than falling to <body>.
  const leftLock = useRef(false);
  const off = buddyChoiceOff(preferences);
  const remaining = off || buddy.lockedUntil === null ? null : cooldownRemaining(buddy.lockedUntil, Date.now());
  const locked = remaining !== null;

  // The saved snapshot and the closed alert can land in separate renders, in either order, so this runs after every
  // render and moves focus once both are in: the page behind a modal alert cannot take it.
  const settled = asking === null;
  useEffect(() => {
    const target = landing.current;
    if (settled && target !== null && (target !== "lock" || locked)) {
      landing.current = null;
      document.querySelector<HTMLElement>(target === "lock" ? `${LOCK} .doany` : `${ROWS} input[value="${target}"]`)?.focus();
    }
    if (!locked && leftLock.current) { leftLock.current = false; focusChecked(document.querySelector(ROWS)); }
  });
  // A redraw on each second boundary, and at once when the window shows or takes focus: a timer can wake late after
  // sleep. A hidden window still redraws on its timer; nothing reads it until it shows.
  useEffect(() => {
    if (remaining === null) return;
    const redraw = () => { leftLock.current = !!document.activeElement?.closest(LOCK); setTick(tick => tick + 1); };
    const timer = setTimeout(redraw, nextTick(remaining));
    document.addEventListener("visibilitychange", redraw);
    window.addEventListener("focus", redraw);
    return () => { clearTimeout(timer); document.removeEventListener("visibilitychange", redraw); window.removeEventListener("focus", redraw); };
  });

  const request = useCallback((id: BuddyId) => {
    if (asking || locked || retrying.current) return;
    setAsking({ id, pending: false });
    onLock(true);
  }, [asking, locked, onLock]);
  useEffect(() => {
    if (!control) {
      if (controlActive.current && asking && !asking.pending) { setAsking(null); onLock(false); }
      controlActive.current = null; return;
    }
    if (controlSeen.current === control.id) return;
    controlSeen.current = control.id;
    if (asking || locked || off || retrying.current) { control.finish("blocked", { reason: "buddy_unavailable" }); return; }
    if (buddy.shown === control.buddy) { control.finish("completed", { buddy: control.buddy }); return; }
    controlActive.current = control; request(control.buddy);
  }, [control, asking, locked, off, buddy.shown, onLock, request]);
  useLayoutEffect(() => {
    const active = controlActive.current;
    if (active && asking?.id === active.buddy && !asking.pending && controlShown.current !== active.id) { controlShown.current = active.id; active.shown(); }
  });
  // Settles the current Buddy confirmation without admitting an unrelated request.
  const answer = (allow: boolean) => {
    if (!asking || asking.pending) return;
    const { id } = asking;
    const active = controlActive.current;
    if (!allow) { landing.current = id; setAsking(null); onLock(false); controlActive.current = null; active?.finish("cancelled", { buddy: id }); return; }
    setAsking({ id, pending: true });
    // Reports the actual saved Buddy choice before finishing its owning control request.
    const save = () => buddy.select(id, new Date().toISOString()).then(saved => {
      landing.current = saved ? "lock" : id;
      setAsking(null);
      onLock(false);
      controlActive.current = null; active?.finish(saved ? "completed" : "failed", { buddy: id });
    });
    // An admission that fails to answer (a reload) is one not given.
    if (active) void active.begin().catch(() => false).then(accepted => {
      if (accepted) return save();
      landing.current = id; setAsking(null); onLock(false); controlActive.current = null; active.finish("cancelled", { reason: "request_expired" });
    }); else void save();
  };
  // Retry saves the confirmed pick again without asking; a Settings switch sends a fresh change time.
  const retry = (failed: BuddyFailure) => {
    const saving = failed.cooldown ? buddy.select(failed.picked, new Date().toISOString()) : buddy.select(failed.picked);
    retrying.current = true;
    void saving.then(saved => {
      retrying.current = false;
      if (!saved) return;
      if (failed.cooldown) landing.current = "lock";
      else requestAnimationFrame(() => focusChecked(document.querySelector(ROWS)));
    });
  };
  // Unread preferences show the default: labels on.
  const frameLabels = preferences?.preferences.canvas.frameLabels ?? true;
  const labelsOff = preferences === null || preferences.notice === "newer";
  const savingLabels = useRetry();
  // The value whose save failed; the switch keeps showing the saved one.
  const [failedLabels, setFailedLabels] = useState<boolean | null>(null);
  const saveLabels = async (on: boolean) => {
    const reply = await save({ canvas: { frameLabels: on } });
    setFailedLabels(reply?.ok || reply?.reason === "newer" ? null : on);
    return reply?.ok === true;
  };
  const failure = buddy.failure;
  const name = asking ? registry(asking.id).name : "";
  return <>
    {preferencesNotice(preferences?.notice)}
    <section className="settings-section" aria-labelledby="settings-general-buddy">
      <div className="settings-section-header"><div className="settings-header-copy"><h2 className="settings-section-title" id="settings-general-buddy">Buddy</h2>
        <p className="settings-section-description">Shown on Home and while an agent works on a canvas. It also sets the accent color.</p></div></div>
      {failure && <BuddyFailureNotice failure={failure} id="settings-buddy-error" className="settings-notice buddy-notice" running={buddy.saving} retry={() => retry(failure)} />}
      <div className={locked ? "doan-settings-group buddy-locked" : "doan-settings-group"} data-layout="rows">
        <BuddyRows name="settings-buddy" labelledBy="settings-general-buddy" selected={buddy.shown} disabled={off} inert={locked} request={request} />
        {/* The countdown and its line describe the buddy, so they are read once when focus reaches it; a live role on
            the countdown would read it every second. */}
        {locked && <div className="buddy-lock">
          <Buddy buddy={buddy.shown} size={96} describedBy={`${TIME_ID} ${RULE_ID}`} />
          <div className="ob-heading problem-heading">
            <h3 id={TIME_ID}>{cooldownClock(remaining)}</h3>
            <p id={RULE_ID}>Until you can change your buddy again. Your buddy stays for 24 hours after each change.</p>
          </div>
        </div>}
      </div>
    </section>
    <section className="settings-section" aria-labelledby="settings-general-canvas">
      <div className="settings-section-header"><div className="settings-header-copy"><h2 className="settings-section-title" id="settings-general-canvas">Canvas</h2></div></div>
      <div className="doan-settings-group" data-layout="rows">
        <div className="doan-preference-row" data-disabled={labelsOff ? "" : undefined}>
          <div className="doan-preference-row-content">
            <span className="doan-preference-row-label">{LABELS}</span>
            <span className="doan-preference-row-description">The number and name above each frame on a canvas. Exported canvases still show them.</span>
          </div>
          <div className="doan-preference-row-trailing">
            <button type="button" className="doan-switch" role="switch" aria-checked={frameLabels} aria-label={LABELS} disabled={labelsOff} aria-busy={savingLabels.running || undefined}
              onClick={() => { if (!labelsOff && !savingLabels.running) { setFailedLabels(null); savingLabels.run(() => saveLabels(!frameLabels)); } }} />
          </div>
          {failedLabels !== null && <div className="doan-preference-row-extra settings-msg-row">
            <p className="settings-msg error selectable" id="settings-frame-labels-error"><AlertIcon /><span>{LABELS_ERROR}</span></p>
            {cloneElement(retryButton({ running: savingLabels.running, variant: "subtle", describedBy: "settings-frame-labels-error",
              onRetry: pressed => savingLabels.run(() => saveLabels(failedLabels), pressed) }), { "aria-label": "Retry saving frame labels" })}
          </div>}
        </div>
      </div>
    </section>
    {asking && <SettingsDialog title={`Switch to ${name}?`} description="You can’t change your buddy again for 24 hours." verb={`Switch to ${name}`} pending={asking.pending} answer={answer} />}
    <p className="ob-live" role="status">{failure ? buddyFailureText(failure) : failedLabels !== null ? LABELS_ERROR : ""}</p>
  </>;
}
