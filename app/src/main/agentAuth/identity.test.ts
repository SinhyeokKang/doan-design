import { describe, expect, it } from "vitest";
import { codexAccountEmail, withIdentity } from "./identity";

// Shapes of the Codex app-server `account/read` (v2/GetAccountResponse.json; personal values replaced).
const chatgpt = { account: { type: "chatgpt", email: "ada@example.com", planType: "free" }, requiresOpenaiAuth: true };
describe("codexAccountEmail", () => {
  it("reads the email of a ChatGPT account only", () => {
    expect(codexAccountEmail(chatgpt)).toBe("ada@example.com");
    expect(codexAccountEmail({ account: { type: "apiKey" }, requiresOpenaiAuth: true })).toBeUndefined();
    expect(codexAccountEmail({ account: { type: "amazonBedrock", email: "ada@example.com" }, requiresOpenaiAuth: true })).toBeUndefined();
    expect(codexAccountEmail({ account: null, requiresOpenaiAuth: true })).toBeUndefined();
    for (const reply of [null, "x", [], {}]) expect(codexAccountEmail(reply)).toBeUndefined();
  });
  it("refuses an email the account line would not show", () => {
    for (const email of ["", "a".repeat(513), "ada\0@example.com", 42, null]) {
      expect(codexAccountEmail({ account: { ...chatgpt.account, email } })).toBeUndefined();
    }
    expect(codexAccountEmail({ account: { ...chatgpt.account, email: "a".repeat(512) } })).toBe("a".repeat(512));
  });
});

describe("withIdentity", () => {
  const account = { id: null, workspace: null, displayName: "Ada" };
  it("puts a found email on the status account", () => {
    expect(withIdentity(account, { email: "new@example.com" }, { id: null, workspace: null, email: "old@example.com" })).toEqual({ ...account, email: "new@example.com" });
  });
  it("keeps the previous email when the lookup found nothing", () => {
    expect(withIdentity(account, null, { id: null, workspace: null, email: "old@example.com" })).toEqual({ ...account, email: "old@example.com" });
  });
  it("has no email when nothing was found and there is no previous account", () => {
    expect(withIdentity(account, null, null)).toEqual(account);
    expect(withIdentity(account, null, { id: null, workspace: null })).toEqual(account);
  });
  it("takes id, workspace and display name from the status account only", () => {
    const status = { id: "s-id", workspace: "s-ws" };
    expect(withIdentity(status, null, { id: "p-id", workspace: "p-ws", displayName: "Prev", email: "old@example.com" })).toEqual({ ...status, email: "old@example.com" });
  });
});
