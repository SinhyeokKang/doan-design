import { useLayoutEffect } from "react";
import type { ControlUiRequest } from "../main/controlOperations";
import { TRASH, TRASH_TARGET } from "./windowPlatform";

// Presents the fixed target set once and keeps native modal cancellation unavailable while its write is running.
export function ControlBatchDialog({ request, pending, confirm, cancel }: { request: ControlUiRequest; pending: boolean; confirm(): void; cancel(): void }) {
  useLayoutEffect(() => { void window.doan.controlDecision({ id: request.id, nonce: request.nonce, phase: "waiting" }); }, [request.id, request.nonce]);
  if (request.action.kind !== "confirm_batch") return null;
  const action = request.action, count = action.targets.length, conversations = action.resource === "conversation";
  const title = conversations ? `Delete ${count} conversation${count === 1 ? "" : "s"}?` : `Move ${count} canvas${count === 1 ? "" : "es"} to ${TRASH_TARGET}?`;
  const body = conversations ? "Doan deletes these conversations and their queued and unsent messages from this device. The agents’ own session files stay. You can’t undo this."
    : `This removes these files from the repository. You can restore them from the ${TRASH}. Doan doesn’t commit this change.`;
  // Native cancellation is effective only before domain execution begins.
  const dismiss = (): void => { if (!pending) cancel(); };
  return <dialog className="doan-dialog doan-scroll" data-ui-size="compact" role="alertdialog" aria-labelledby="control-batch-title" aria-describedby="control-batch-body"
    ref={node => { if (node && !node.open) { node.showModal(); node.querySelector<HTMLButtonElement>('button[data-ui-variant="subtle"]')?.focus(); } }} onCancel={event => { event.preventDefault(); dismiss(); }}
    onKeyDown={event => { if (event.key === "Escape" && !event.nativeEvent.isComposing) { event.preventDefault(); dismiss(); } }}>
    <div className="doan-dialog-header"><div className="doan-dialog-heading"><h3 className="doan-dialog-title" id="control-batch-title">{title}</h3>
      <p className="doan-dialog-description" id="control-batch-body">{body} Items that changed, are in use, or are missing are skipped.</p></div></div>
    <ul className="control-target-list doan-scroll" aria-label="Confirmed targets">{action.targets.map(target => <li key={target.id}>
      <div className="control-target-label">{target.label}</div><div className="control-target-detail">{target.detail}</div>
    </li>)}</ul>
    <div className="doan-dialog-actions"><button type="button" className="doan-button" data-ui-variant="subtle" autoFocus aria-disabled={pending || undefined} data-disabled={pending ? "" : undefined} onClick={dismiss}>Cancel</button>
      <button type="button" className="doan-button" data-ui-variant="prominent" aria-busy={pending || undefined} aria-disabled={pending || undefined} onClick={() => { if (!pending) confirm(); }}>
        {pending && <span className="doan-spinner" aria-hidden="true" />}{conversations ? "Delete" : `Move to ${TRASH}`}</button></div>
  </dialog>;
}
