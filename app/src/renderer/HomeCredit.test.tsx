import { readFileSync } from "node:fs";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { BUILD_YEAR, HomeCredit } from "./HomeCredit";
import { TooltipContent, TooltipProvider } from "./components/ui/tooltip";

let openCreditLink: ReturnType<typeof vi.fn>;
beforeEach(() => {
  openCreditLink = vi.fn(async () => true);
  vi.stubGlobal("window", { doan: { openCreditLink } });
});
afterEach(() => { vi.unstubAllGlobals(); });

type Anchor = ReactElement<{ href: string; children: ReactNode; onClick(event: { preventDefault(): void }): void }>;

// Elements of the component's own tree, so a click can be run and a tooltip's text read without a DOM.
function collect(match: (node: ReactElement) => boolean): ReactElement[] {
  const found: ReactElement[] = [];
  const walk = (node: ReactNode): void => {
    if (Array.isArray(node)) { for (const child of node) walk(child); return; }
    if (!isValidElement(node)) return;
    if (match(node)) found.push(node);
    walk((node.props as { children?: ReactNode }).children);
  };
  walk(HomeCredit());
  return found;
}
const links = () => collect(node => node.type === "a") as Anchor[];
const link = (label: string) => {
  const found = links().find(anchor => anchor.props.children === label);
  if (!found) throw new Error(`no link ${label}`);
  return found;
};
const html = () => renderToStaticMarkup(<TooltipProvider><HomeCredit /></TooltipProvider>);

// Vitest defines its own year, so this checks the app's build config: without the renderer's define the Home module
// throws a ReferenceError on load, which typecheck and the tests here cannot see.
test("the year is the build's, not a written one", () => {
  expect(Number.isInteger(BUILD_YEAR) && BUILD_YEAR >= 2026).toBe(true);
  const config = readFileSync(new URL("../../electron.vite.config.ts", import.meta.url), "utf8");
  const renderer = config.slice(config.indexOf("  renderer: {"));
  expect(renderer).toContain("define: { __DOAN_BUILD_YEAR__: JSON.stringify(new Date().getFullYear()) },");
});

test("the line reads © <year> SinhyeokKang | doan.design | GitHub | Contact, with hidden bar separators", () => {
  const markup = html();
  expect(markup.startsWith(`<footer class="home-credit"><p class="home-credit-line">© ${BUILD_YEAR} <a `)).toBe(true);
  expect(markup.replace(/<[^>]+>/g, "")).toBe(`© ${BUILD_YEAR} SinhyeokKang | doan.design | GitHub | Contact`);
  expect(markup.match(/<span aria-hidden="true"> \| <\/span>/g)).toHaveLength(3);
  expect(markup.endsWith("</a></p></footer>")).toBe(true);
});

test("four links in order, each to its own address, in the credit link style", () => {
  expect(links().map(anchor => [anchor.props.children, anchor.props.href])).toEqual([
    ["SinhyeokKang", "https://github.com/SinhyeokKang"],
    ["doan.design", "https://doan.design"],
    ["GitHub", "https://github.com/SinhyeokKang/doan-design"],
    ["Contact", "mailto:ox501501@gmail.com"],
  ]);
  expect(html().match(/<a [^>]*class="home-credit-link"/g)).toHaveLength(4);
});

test("the email is no longer selectable text", () => {
  expect(html()).not.toContain("selectable");
  expect(html().replace(/<[^>]+>/g, "")).not.toContain("ox501501@gmail.com");
});

test("SinhyeokKang, GitHub and Contact show their address in the shared tooltip; doan.design has none", () => {
  const tips = collect(node => node.type === TooltipContent).map(tip => (tip.props as { children: ReactNode }).children);
  expect(tips).toEqual(["github.com/SinhyeokKang", "github.com/SinhyeokKang/doan-design", "ox501501@gmail.com"]);
  const triggers = [...html().matchAll(/<a [^>]*>([^<]*)<\/a>/g)].filter(([tag]) => tag.includes('data-slot="tooltip-trigger"')).map(([, label]) => label);
  expect(triggers).toEqual(["SinhyeokKang", "GitHub", "Contact"]);
  // Named by their labels: the address describes them through the tooltip, never as a label.
  expect(html()).not.toContain("aria-label");
});

test("each link asks main to open its own key: the renderer sends no URL and the window does not navigate", () => {
  const expected = [["SinhyeokKang", "owner"], ["doan.design", "site"], ["GitHub", "repository"], ["Contact", "contact"]] as const;
  for (const [label, key] of expected) {
    openCreditLink.mockClear();
    const preventDefault = vi.fn();
    link(label).props.onClick({ preventDefault });
    expect(preventDefault, label).toHaveBeenCalledOnce();
    expect(openCreditLink, label).toHaveBeenCalledExactlyOnceWith(key);
  }
});

test("a browser or mail app that did not open shows nothing and leaves no unhandled rejection", async () => {
  openCreditLink.mockRejectedValueOnce(new Error("refused"));
  link("Contact").props.onClick({ preventDefault: () => {} });
  openCreditLink.mockResolvedValueOnce(false);
  link("SinhyeokKang").props.onClick({ preventDefault: () => {} });
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(openCreditLink).toHaveBeenCalledTimes(2);
});
