import { useEffect, useRef, useState } from "react";
import type { ProjectSource } from "../main/source";
import { AlertIcon } from "./AlertIcon";
import { sourceStatusText, sourceWriteError } from "./sourcePresentation";

export function ProjectSourceNotice({ root, source, home, onBusy }: {
  root: string; source: ProjectSource | undefined; home: string | null; onBusy?(busy: boolean): void;
}) {
  const [busy, setBusy] = useState<"picking" | "saving" | null>(null);
  const [failure, setFailure] = useState<{ remote: string; text: string } | null>(null);
  const live = useRef(true), working = useRef(false), current = useRef(source);
  current.current = source;
  const lock = useRef(onBusy); lock.current = onBusy;
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; if (working.current) lock.current?.(false); };
  }, []);

  const status = sourceStatusText(source, home);
  useEffect(() => {
    if (!source || !status) setFailure(null);
  }, [source, status]);
  if (!source || !status) return null;
  const remote = source.remote;
  const error = failure?.remote === remote ? failure.text : null;
  const stillLinkedTo = () => live.current && current.current?.remote === remote;
  async function locate() {
    if (working.current) return;
    working.current = true;
    lock.current?.(true);
    setBusy("picking"); setFailure(null);
    try {
      const picked = await window.doan.chooseConfigPath(root, "source");
      if (!stillLinkedTo() || current.current?.state === "mapped" || picked.kind === "cancelled") return;
      if (picked.kind === "unavailable") { setFailure({ remote, text: "This worktree changed. Choose again." }); return; }
      setBusy("saving");
      const reply = await window.doan.writeConfig({ root, op: "setSource", choiceId: picked.choiceId });
      if (!stillLinkedTo()) return;
      if (reply.kind !== "config") setFailure({ remote, text: reply.kind === "error" ? sourceWriteError(reply.message, picked.path, home, current.current) : "This worktree changed. Choose again." });
    } catch (failure) {
      if (stillLinkedTo() && current.current?.state !== "mapped") setFailure({ remote, text: failure instanceof Error ? failure.message : String(failure) });
    } finally {
      working.current = false;
      if (live.current) { setBusy(null); lock.current?.(false); }
    }
  }
  return <div className={`doan-notice ov-notice ${error ? "error" : "warning"}`} role={error ? "alert" : "status"}>
    <AlertIcon /><span className="grow-text selectable">{error ?? status}</span>
    {busy === "saving" && <span className="settings-saved pending" role="status">Saving</span>}
    <button type="button" className="doan-button" data-ui-variant="panel" data-ui-size="sm" aria-disabled={!!busy || undefined} onClick={() => void locate()}>Locate folder</button>
  </div>;
}
