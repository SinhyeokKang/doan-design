import { Clock, Hand, MessageCircle } from "lucide-react";
import type { SidebarSlot as Slot } from "./canvasNotice";

export function SlotMark({ slot, described = false }: { slot: Slot | undefined; described?: boolean }) {
  if (!slot) return null;
  // A canvas notice is the accent dot; an unread finished conversation is a speech bubble, so the two never read alike.
  const cls = slot.kind === "canvas" ? "unseen" : slot.kind === "unseen" ? "ended" : slot.kind;
  return <span className={`row-slot ${cls}`} {...(described ? { "aria-hidden": true } : { role: "img", "aria-label": slot.label })}>{slot.kind === "permission" ? <Hand aria-hidden="true" /> : slot.kind === "working" ? <span className="doan-spinner" aria-hidden="true" /> : slot.kind === "scheduled" ? <Clock aria-hidden="true" /> : slot.kind === "unseen" ? <MessageCircle aria-hidden="true" /> : <i />}</span>;
}
