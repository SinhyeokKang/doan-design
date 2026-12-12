// Whether focus is inside `selector`'s element. Removing the focused element drops focus to the body before any effect
// can look (POSTMORTEM 2026-10-24 "Focus did not return to the row when Set Up… closed from outside", UX N recurrence),
// and focus into a cross-origin iframe fires no event here. So `capture` records the active element during render, and
// `inside` falls back to that record, or to where focus last landed, once focus is on the body.
export function trackFocusWithin(doc: Document, selector: string): { capture(): void; inside(): boolean; dispose(): void } {
  let last = false;
  // Read by shape: App's render calls `capture` where tests run without DOM globals.
  const within = (node: unknown) => node !== doc.body && typeof (node as Partial<Element> | null)?.closest === "function" && (node as Element).closest(selector) !== null;
  const focusin = (event: FocusEvent) => { last = within(event.target); };
  doc.addEventListener("focusin", focusin, true);
  return {
    capture() {
      const active = doc.activeElement;
      if (active !== null && active !== doc.body) last = within(active);
    },
    inside() {
      const active = doc.activeElement;
      return active === null || active === doc.body ? last : within(active);
    },
    dispose() { doc.removeEventListener("focusin", focusin, true); },
  };
}
