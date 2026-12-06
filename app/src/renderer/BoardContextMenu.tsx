import { Fragment, useRef } from "react";
import { DropdownMenu } from "radix-ui";
import { Crosshair, Download, Focus, ImageDown, Play } from "lucide-react";
import { contextMenu, returnMenuFocus, type MenuPoint } from "./contextMenu";
import type { BoardMenuItem, BoardMenuItemId } from "./boardMenu";
import { selectionName } from "./InspectorPanel";
import type { SelectionView } from "./selection";

// The menu's accessible name: the target as the inspector's head names it.
export function boardMenuLabel(targets: SelectionView | readonly SelectionView[]): string {
  if (Array.isArray(targets)) {
    if (targets.length > 1) return `${targets.length} selected menu`;
    if (targets.length === 1) return `${selectionName(targets[0]!)} menu`;
    return "";
  }
  return `${selectionName(targets as SelectionView)} menu`;
}

const ICONS: Record<BoardMenuItemId, typeof Crosshair> = { add: Crosshair, zoom: Focus, play: Play, webp: ImageDown, prototype: Download };

export interface BoardContextMenuProps {
  open: boolean;
  at: MenuPoint | null;
  locked: boolean;
  label: string;
  items: readonly (readonly BoardMenuItem[])[];
  setOpen(open: boolean): void;
  // The canvas area, where Esc, an outside click and most items leave focus.
  returnFocus(): HTMLElement | null;
  // Runs an available item; what it returns runs once the menu has closed and owns focus instead (Add to message).
  choose(id: BoardMenuItemId): (() => void) | undefined;
}

// The board's menu on the shared context menu (ARCHITECTURE §7 'Shared context menu'), opened at a point with no trigger.
// Unavailable items keep `aria-disabled`, not Radix `disabled`, so arrows reach them and their reason is read, as in the
// canvas row menu.
export function BoardContextMenu(props: BoardContextMenuProps) {
  const after = useRef<(() => void) | null>(null);
  const item = (entry: BoardMenuItem) => {
    const Icon = ICONS[entry.id];
    const reasonId = `board-menu-${entry.id}-reason`;
    return <DropdownMenu.Item key={entry.id} className={`doan-menu-item${entry.reason ? " shell-menu-reasoned" : ""}`} aria-label={entry.reason ? entry.label : undefined}
      aria-disabled={entry.reason ? true : undefined} aria-describedby={entry.reason ? reasonId : undefined}
      onSelect={event => { if (entry.reason) { event.preventDefault(); return; } after.current = props.choose(entry.id) ?? null; }}>
      <Icon aria-hidden="true" />{entry.reason ? <span className="shell-menu-text"><span>{entry.label}</span><small id={reasonId} className="shell-menu-reason">{entry.reason}</small></span> : <span>{entry.label}</span>}
    </DropdownMenu.Item>;
  };
  return contextMenu({ open: props.open, at: props.at, setOpen: props.setOpen, locked: props.locked, label: props.label, className: "shell-canvas-menu board-menu", compact: true,
    onCloseAutoFocus: event => {
      const run = after.current;
      after.current = null;
      if (run) { event.preventDefault(); run(); return; }
      returnMenuFocus(event, props.returnFocus());
    },
    children: props.items.map((group, index) => <Fragment key={group[0]?.id ?? index}>{index > 0 && <DropdownMenu.Separator className="doan-menu-sep" />}{group.map(item)}</Fragment>) });
}
