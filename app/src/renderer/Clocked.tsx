import { cloneElement, type ReactElement } from "react";
import { useVisibleClock, type VisibleCalls } from "./visibleClock";

// Draws its one child again each second with the props `at` gives for the time, so only that child renders for the
// clock, not its host: an App render takes milliseconds.
export function Clocked<P>({ calls, at, children }: { calls: VisibleCalls; at: (now: number) => Partial<P>; children: ReactElement<P> }) {
  return cloneElement(children, at(useVisibleClock(1000, calls)));
}
