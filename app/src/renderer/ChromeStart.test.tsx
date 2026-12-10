import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";

// Tooltips drawn inline after their trigger, as tooltipSites.test.tsx draws them.
vi.mock("./components/ui/tooltip", async original => ({
  ...await original<typeof import("./components/ui/tooltip")>(),
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipContent: ({ children, className }: { children: ReactNode; className?: string }) => <span data-tip={className ?? ""}>{children}</span>,
}));
const { ChromeStart, openMenu } = await import("./ChromeStart");

test("macOS keeps the traffic lights' empty space", () => {
  expect(renderToStaticMarkup(<ChromeStart platform="darwin" popupMenu={vi.fn()} />)).toBe('<span class="traffic-space" aria-hidden="true"></span>');
});

test("Windows puts the menu button there, not hidden, with Menu and F10 in its tooltip", () => {
  const markup = renderToStaticMarkup(<ChromeStart platform="win32" popupMenu={vi.fn()} />);
  expect(markup).toMatch(/^<span class="traffic-space menu-space"><button[^>]*class="doan-icon-button menu-button"/);
  expect(markup).not.toContain("aria-hidden=\"true\"><button");
  expect(markup).toContain('aria-label="Menu"');
  expect(markup).toContain('aria-haspopup="menu"');
  expect(markup).toContain('aria-expanded="false"');
  expect(markup).toContain('<span data-tip="has-key">Menu<span class="doan-kbd" data-ui-variant="on-prominent" data-ui-size="sm">F10</span></span>');
});

test("a press opens the menu 4 below the button and reads open until the menu closes", async () => {
  let close: () => void = () => {};
  const popupMenu = vi.fn(() => new Promise<void>(resolve => { close = resolve; }));
  const states: boolean[] = [];
  const pressed = openMenu({ left: 16, bottom: 44 }, popupMenu, open => states.push(open));
  expect(popupMenu).toHaveBeenCalledWith({ x: 16, y: 48 });
  expect(states).toEqual([true]);
  close();
  await pressed;
  expect(states).toEqual([true, false]);
});
