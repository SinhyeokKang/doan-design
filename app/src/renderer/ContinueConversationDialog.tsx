import { useId, useState } from "react";
import { CONTINUATION_CONTEXT_LIMIT, type ConversationContinuation } from "../main/conversation/continuation";

// Lets the person edit the historical text before sending it to the current sign-in.
export function ContinueConversationDialog({ offer, provider, disabled, waiting, cancel, confirm }: {
  offer: ConversationContinuation; provider: string; disabled: boolean; waiting: "turn" | "background" | null; cancel(): void; confirm(continuation: ConversationContinuation): void;
}) {
  const id = useId();
  const [context, setContext] = useState(offer.context);
  return <dialog className="doan-dialog doan-scroll" data-ui-size="compact" aria-labelledby={`${id}-title`} aria-describedby={`${id}-description`}
    ref={node => { if (node && !node.open) node.showModal(); }} onCancel={event => { event.preventDefault(); cancel(); }}>
    <div className="doan-dialog-header"><div className="doan-dialog-heading">
      <h3 className="doan-dialog-title" id={`${id}-title`}>Continue with the current sign-in</h3>
      <p className="doan-dialog-description" id={`${id}-description`}>Your draft and the text below will go to the current {provider} account. Edit or remove any excerpts you don’t want to share.</p>
    </div></div>
    <textarea className="doan-textarea doan-scroll" aria-label="Earlier conversation to share" rows={7} maxLength={CONTINUATION_CONTEXT_LIMIT} value={context}
      onChange={event => setContext(event.currentTarget.value)} />
    {waiting && <p className="doan-dialog-description" role="status">{waiting === "turn" ? "Wait for the current turn to finish before sending." : "Wait for the background work to finish before sending."}</p>}
    <div className="doan-dialog-actions">
      <button type="button" className="doan-button" data-ui-variant="subtle" autoFocus onClick={cancel}>Cancel</button>
      <button type="button" className="doan-button" data-ui-variant="prominent" disabled={disabled} onClick={() => confirm({ token: offer.token, context })}>Continue and send</button>
    </div>
  </dialog>;
}
