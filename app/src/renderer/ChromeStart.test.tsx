import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { ChromeStart } from "./ChromeStart";

test("macOS keeps the traffic lights' empty space", () => {
  expect(renderToStaticMarkup(<ChromeStart platform="darwin" popupMenu={vi.fn()} />)).toBe('<span class="traffic-space" aria-hidden="true"></span>');
});

test("Windows puts the menu button there; a press opens the menu under it", () => {
  const popupMenu = vi.fn();
  const markup = renderToStaticMarkup(<ChromeStart platform="win32" popupMenu={popupMenu} />);
  expect(markup).toContain('aria-label="Menu"');
  expect(markup).toContain('aria-haspopup="menu"');
  const space = ChromeStart({ platform: "win32", popupMenu }) as ReactElement<{ children: ReactElement<{ onClick(event: unknown): void }> }>;
  space.props.children.props.onClick({ currentTarget: { getBoundingClientRect: () => ({ left: 8, bottom: 44 }) } });
  expect(popupMenu).toHaveBeenCalledWith({ x: 8, y: 44 });
});
