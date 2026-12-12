import type { ReactElement, ReactNode } from "react";
import { DropdownMenu } from "radix-ui";
import { Tooltip, TooltipContent, TooltipTrigger } from "./components/ui/tooltip";

// A point in window (client) coordinates; a menu in a frame converts its own before it opens one.
export interface MenuPoint { x: number; y: number }

export interface ContextMenuProps {
  open: boolean;
  // null: opened from the trigger; a point: opened there by a right-click.
  at: MenuPoint | null;
  // Radix's open and close; a right-click sets `open` and `at` itself.
  setOpen(open: boolean): void;
  // Opens nothing, from the trigger or a point; the trigger stays in the focus order, aria-disabled. A lock that comes
  // while it is open closes it through `setOpen(false)`, so an unlock never reopens it.
  locked?: boolean;
  // The `…` button, its tooltip and its own description, which stands in for the tooltip's. Without one an unseen anchor
  // stands in.
  trigger?: { button: ReactElement; tooltip: ReactNode; describedBy?: string | undefined };
  // The menu's accessible name; without it the trigger names the menu, which an unseen anchor cannot.
  label?: string;
  // Classes after the shared opaque surface's (`context-menu`); `compact` is the shared compact size.
  className: string;
  compact?: boolean;
  // Where a menu its trigger opens lines up with the trigger: its end (default) or its start.
  align?: "start" | "end";
  // Replaces the default close focus (returnFocus, else the trigger, scrolled only as far as it takes).
  onCloseAutoFocus?(event: Event): void;
  returnFocus?(): HTMLElement | null;
  children: ReactNode;
}

export function menuPlacement(at: MenuPoint | null, align: "start" | "end" = "end"): { side: "bottom"; align: "start" | "end"; sideOffset: number } {
  return at ? { side: "bottom", align: "start", sideOffset: 0 } : { side: "bottom", align, sideOffset: 4 };
}

// Radix places the menu by its trigger's rect, so a point menu gives the trigger a zero-size rect at the point while it
// is open; floating-ui flips and shifts it inside the window from there. Radix offers no other anchor for a dropdown.
function anchorAt(node: HTMLElement | null, at: MenuPoint | null) {
  if (!node) return;
  if (at) node.getBoundingClientRect = () => new DOMRect(at.x, at.y, 0, 0);
  else Reflect.deleteProperty(node, "getBoundingClientRect");
}

// Focus to `target` without Chromium's centring of a partly hidden element (POSTMORTEM 2026-11-29).
export function returnMenuFocus(event: Event, target: HTMLElement | null | undefined) {
  event.preventDefault();
  target?.focus({ preventScroll: true });
  target?.scrollIntoView({ block: "nearest" });
}

// One item list for both openers. Called as a function, so a row's tree keeps its Radix parts in place.
export function contextMenu(props: ContextMenuProps): ReactElement {
  const { open, at, locked = false, trigger } = props;
  const shown = open && !locked;
  let triggerNode: HTMLElement | null = null;
  const ref = (node: HTMLElement | null) => {
    if (node) triggerNode = node;
    anchorAt(node, shown ? at : null);
    if (node && open && locked) props.setOpen(false);
  };
  const placement = menuPlacement(at, props.align);
  return <DropdownMenu.Root open={shown} onOpenChange={value => { if (!value || !locked) props.setOpen(value); }}>
    {/* The unavailable state sits on Radix's trigger, the tooltip trigger's direct child, so the tooltip keeps the reason
        as the button's only description (components/ui/tooltip.tsx 'OwnDescription'). */}
    {trigger
      ? <Tooltip><TooltipTrigger asChild><DropdownMenu.Trigger asChild ref={ref} aria-disabled={locked || undefined} aria-describedby={trigger.describedBy} data-own-description={trigger.describedBy === undefined ? undefined : ""}>{trigger.button}</DropdownMenu.Trigger></TooltipTrigger>
        <TooltipContent>{trigger.tooltip}</TooltipContent></Tooltip>
      : <DropdownMenu.Trigger asChild ref={ref}><span className="context-anchor" aria-hidden="true" /></DropdownMenu.Trigger>}
    <DropdownMenu.Portal><DropdownMenu.Content className={`menu doan-floating doan-menu context-menu ${props.className}`} {...(props.compact ? { "data-ui-size": "compact" } : {})}
      {...(props.label === undefined ? {} : { "aria-label": props.label, "aria-labelledby": undefined })}
      side={placement.side} align={placement.align} sideOffset={placement.sideOffset} collisionPadding={8} onClick={event => event.stopPropagation()}
      // The portal is in the opener's React tree: a right-click inside must not reach the row and reopen the menu there.
      onContextMenu={event => { event.preventDefault(); event.stopPropagation(); }}
      onCloseAutoFocus={props.onCloseAutoFocus ?? (event => returnMenuFocus(event, props.returnFocus?.() ?? triggerNode))}>
      {props.children}
    </DropdownMenu.Content></DropdownMenu.Portal>
  </DropdownMenu.Root>;
}
