import { useEffect, useRef, useState } from "react";
import type { ConversationStore, RestoreRequestOutcome } from "./conversationStore";
import type { ReplaceDraftConfirm } from "./homeConversations";
import { ReplaceDraftDialog } from "./ReplaceDraftDialog";

// Shares the person-owned replacement decision and target lifetime across both conversation surfaces.
export function useEditAndResend(store: ConversationStore, root: string, key: string, focus: () => void) {
  const [confirm, setConfirm] = useState<ReplaceDraftConfirm | null>(null);
  const pending = useRef<((accepted: boolean) => void) | null>(null);
  const shown = useRef(key); shown.current = key;
  const lifetime = useRef({ key, active: true });
  if (lifetime.current.key !== key) lifetime.current = { key, active: true };
  const focusNow = useRef(focus); focusNow.current = focus;
  // Settles the displayed decision once; a closed or replaced target cannot approve it later.
  const decide = (accepted: boolean) => { const resolve = pending.current; pending.current = null; setConfirm(null); resolve?.(accepted); };
  useEffect(() => {
    const current = lifetime.current; current.active = true; setConfirm(null);
    return () => { current.active = false; const resolve = pending.current; pending.current = null; resolve?.(false); };
  }, [key]);
  // Restores into the editable composer without sending; control admission occurs after human consent.
  const request = async (conversationId: string, begin: () => Promise<boolean> = async () => true, signal?: AbortSignal): Promise<RestoreRequestOutcome> => {
    if (pending.current || signal?.aborted) return "unavailable";
    const target = shown.current, current = lifetime.current;
    // An aborted request rejects its outstanding replacement decision.
    const cancel = () => decide(false);
    signal?.addEventListener("abort", cancel, { once: true });
    try {
      const outcome = await store.restoreFailedRequest(root, conversationId, {
        replace: value => new Promise(resolve => { pending.current = resolve; setConfirm(value); }),
        begin, current: () => current.active && lifetime.current === current && shown.current === target && !signal?.aborted,
      });
      if (current.active && lifetime.current === current && shown.current === target && outcome === "restored") focusNow.current();
      return outcome;
    } finally { signal?.removeEventListener("abort", cancel); }
  };
  return { request, dialog: confirm ? <ReplaceDraftDialog confirm={confirm} onKeep={() => { decide(false); focusNow.current(); }} onReplace={() => decide(true)} /> : null };
}
