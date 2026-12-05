import { useEffect, useRef, useState } from "react";
import type { ConversationStore, RestoreRequestOutcome } from "./conversationStore";
import type { ReplaceDraftConfirm } from "./homeConversations";
import { ReplaceDraftDialog } from "./ReplaceDraftDialog";

// Shares the person-owned replacement decision across both conversation surfaces. The restoration belongs to the
// conversation it was asked in, so moving elsewhere only withholds the focus.
export function useEditAndResend(store: ConversationStore, root: string, key: string, focus: () => void) {
  const [confirm, setConfirm] = useState<ReplaceDraftConfirm | null>(null);
  const pending = useRef<((accepted: boolean) => void) | null>(null);
  const shown = useRef(key); shown.current = key;
  const mounted = useRef(true);
  const focusNow = useRef(focus); focusNow.current = focus;
  // Settles the displayed decision once; a closed screen cannot approve it later.
  const decide = (accepted: boolean) => { const resolve = pending.current; pending.current = null; setConfirm(null); resolve?.(accepted); };
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; const resolve = pending.current; pending.current = null; resolve?.(false); };
  }, []);
  // Restores into the editable composer without sending; control admission occurs after human consent.
  const request = async (conversationId: string, begin: () => Promise<boolean> = async () => true, signal?: AbortSignal): Promise<RestoreRequestOutcome> => {
    if (pending.current || signal?.aborted) return "unavailable";
    const target = shown.current;
    // An aborted request rejects its outstanding replacement decision.
    const cancel = () => decide(false);
    signal?.addEventListener("abort", cancel, { once: true });
    try {
      const outcome = await store.restoreFailedRequest(root, conversationId, {
        replace: value => new Promise(resolve => { pending.current = resolve; setConfirm(value); }),
        begin, current: () => !signal?.aborted,
      });
      if (mounted.current && shown.current === target && outcome === "restored") focusNow.current();
      return outcome;
    } finally { signal?.removeEventListener("abort", cancel); }
  };
  return { request, dialog: confirm ? <ReplaceDraftDialog confirm={confirm} onKeep={() => { decide(false); focusNow.current(); }} onReplace={() => decide(true)} /> : null };
}
