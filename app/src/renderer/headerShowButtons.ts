// The canvas header's Show buttons for folded right panels, after Reload. Pure; CanvasHeader draws them.

export const NO_ROOM_FOR_INSPECTOR = "No room for the inspector. Widen the window, or narrow or hide the conversation.";
// The same while the documents panel is open, which takes the room too. Kept out of inspectorShowButton, which the
// export viewer bundles (scripts/viewerInspect.mjs) and which has no documents panel to name.
export const NO_ROOM_WITH_DOCUMENTS = "No room for the inspector. Widen the window, or narrow or hide the conversation or documents.";
export function roomReason<T extends { disabled?: string }>(item: T, documentsOpen: boolean): T {
  return documentsOpen && item.disabled === NO_ROOM_FOR_INSPECTOR ? { ...item, disabled: NO_ROOM_WITH_DOCUMENTS } : item;
}

export interface HeaderShowButton {
  target: "inspector" | "conversation";
  // Set when the button cannot open its panel; the reason is its tooltip and description.
  disabled?: string;
}

export function inspectorShowButton({ inspectorOpen, inspectorFits }: { inspectorOpen: boolean; inspectorFits: boolean }): HeaderShowButton | null {
  if (!inspectorFits) return { target: "inspector", disabled: NO_ROOM_FOR_INSPECTOR };
  return inspectorOpen ? null : { target: "inspector" };
}

// `separator`: the one divider after Reload, drawn only with a button after it. An inspector saved open but yielding
// to a narrow window is not shown, so its Show button stays, unavailable, to say why.
export function headerShowButtons({ inspectorOpen, conversationOpen, inspectorFits, documentsOpen = false }: { inspectorOpen: boolean; conversationOpen: boolean; inspectorFits: boolean; documentsOpen?: boolean }): { separator: boolean; buttons: HeaderShowButton[] } {
  const buttons: HeaderShowButton[] = [];
  const show = inspectorShowButton({ inspectorOpen, inspectorFits });
  if (show) buttons.push(roomReason(show, documentsOpen));
  if (!conversationOpen) buttons.push({ target: "conversation" });
  return { separator: buttons.length > 0, buttons };
}
