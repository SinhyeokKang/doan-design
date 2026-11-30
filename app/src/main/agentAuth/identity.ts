import { object } from "../conversation/sessions";
import { label } from "./providers";
import type { AccountIdentity } from "./types";

// Codex app-server `account/read`: only a ChatGPT account carries an email.
export function codexAccountEmail(reply: unknown): string | undefined {
  if (!object(reply) || !object(reply.account) || reply.account.type !== "chatgpt") return undefined;
  return label(reply.account.email);
}

// A failed lookup keeps the email already shown (previous); id, workspace and display name stay the status's own.
export function withIdentity(account: AccountIdentity, found: { email: string } | null, previous: AccountIdentity | null): AccountIdentity {
  const { email: _, ...status } = account;
  const email = found ? found.email : previous?.email;
  return { ...status, ...(email ? { email } : {}) };
}
