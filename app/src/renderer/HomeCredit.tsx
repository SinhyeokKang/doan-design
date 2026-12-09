import { CREDIT_LINKS, type CreditLink } from "../main/credit";
import { Tooltip, TooltipContent, TooltipTrigger } from "./components/ui/tooltip";

// Set by electron-vite (and Vitest) at build time, so the copyright follows the build, not a year written here.
declare const __DOAN_BUILD_YEAR__: number;
export const BUILD_YEAR: number = __DOAN_BUILD_YEAR__;

// Each link asks main to open its own fixed address by key; a browser or mail app that does not open shows nothing.
function anchor(link: CreditLink, label: string) {
  return <a className="home-credit-link" href={CREDIT_LINKS[link]} onClick={event => { event.preventDefault(); void window.doan.openCreditLink(link).catch(() => false); }}>{label}</a>;
}

// A label that is not its address shows the address in the shared tooltip, which also describes the link.
function tipped(link: CreditLink, label: string) {
  return <Tooltip><TooltipTrigger asChild>{anchor(link, label)}</TooltipTrigger>
    <TooltipContent>{CREDIT_LINKS[link].replace(/^(https:\/\/|mailto:)/, "")}</TooltipContent></Tooltip>;
}

const bar = <span aria-hidden="true"> | </span>;

// Home's quiet footer.
export function HomeCredit() {
  return <footer className="home-credit"><p className="home-credit-line">
    {`© ${BUILD_YEAR} `}{tipped("owner", "SinhyeokKang")}{bar}{anchor("site", "doan.design")}{bar}{tipped("repository", "GitHub")}{bar}{tipped("contact", "Contact")}
  </p></footer>;
}
