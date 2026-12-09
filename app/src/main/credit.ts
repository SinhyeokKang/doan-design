import { REPOSITORY_URL } from "./repository";

// Home's credit line. The renderer shows these and names one by key; main opens its own copy, so no address crosses IPC.
export const CREDIT_LINKS = {
  owner: "https://github.com/SinhyeokKang",
  site: "https://doan.design",
  repository: REPOSITORY_URL,
  contact: "mailto:ox501501@gmail.com",
} as const;
export type CreditLink = keyof typeof CREDIT_LINKS;

function isCreditLink(value: unknown): value is CreditLink {
  return typeof value === "string" && Object.hasOwn(CREDIT_LINKS, value);
}

export function creditLinkUrl(value: unknown): string | null {
  return isCreditLink(value) ? CREDIT_LINKS[value] : null;
}
