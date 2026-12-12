import { READ_ONLY_REASON, type CanvasLoad } from "./canvasPicker";
import { MAX_ATTACHMENTS } from "./homeComposer";

export const CAPTURE_UNAVAILABLE = "Capture area isn’t available while the canvas can’t be shown.";
export const CAPTURE_LIMIT = `Only ${MAX_ATTACHMENTS} attachments can be added. Remove one to add another.`;

// readOnly: the shown conversation can't continue, described by its notice's first sentence. First match wins.
export function captureAvailability(input: { canvas: CanvasLoad; composer: string | null; readOnly: { description: string } | null; attachments: number }): { enabled: boolean; reason: string | null; description?: string } {
  if (input.canvas !== "loaded") return { enabled: false, reason: CAPTURE_UNAVAILABLE };
  if (input.composer !== null) return { enabled: false, reason: input.composer };
  if (input.readOnly) return { enabled: false, reason: READ_ONLY_REASON, description: input.readOnly.description };
  if (input.attachments >= MAX_ATTACHMENTS) return { enabled: false, reason: CAPTURE_LIMIT };
  return { enabled: true, reason: null };
}
