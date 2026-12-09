import { expect, test } from "vitest";
import { CREDIT_LINKS, creditLinkUrl } from "./credit";
import { REPOSITORY_URL } from "./repository";

test("the credit links are main's fixed addresses", () => {
  expect(CREDIT_LINKS).toEqual({
    owner: "https://github.com/SinhyeokKang",
    site: "https://doan.design",
    repository: REPOSITORY_URL,
    contact: "mailto:ox501501@gmail.com",
  });
});

test("a credit link resolves only by its own key", () => {
  expect(creditLinkUrl("owner")).toBe("https://github.com/SinhyeokKang");
  expect(creditLinkUrl("site")).toBe("https://doan.design");
  expect(creditLinkUrl("repository")).toBe(REPOSITORY_URL);
  expect(creditLinkUrl("contact")).toBe("mailto:ox501501@gmail.com");
});

test("anything else resolves to nothing, inherited keys and addresses included", () => {
  for (const value of [undefined, null, "", "Owner", "toString", "__proto__", "constructor", "hasOwnProperty",
    "https://evil.example", "mailto:someone@example.com", 0, {}, ["owner"], { toString: () => "owner" }]) {
    expect(creditLinkUrl(value), String(value)).toBeNull();
  }
});
