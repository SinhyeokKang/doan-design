import { expect, test } from "vitest";
import { pipeName } from "./runtime";

// The runtime schema's Windows socket pattern: `\\.\pipe\doan-` and 32 lower-case hex digits.
const PIPE = /^\\\\\.\\pipe\\doan-[0-9a-f]{32}$/;

test("names a local pipe from 16 random bytes in lower-case hex", () => {
  const name = pipeName(Uint8Array.from({ length: 16 }, (_, i) => i * 17));
  expect(name).toBe("\\\\.\\pipe\\doan-00112233445566778899aabbccddeeff");
  expect(name).toMatch(PIPE);
});

test("two random draws give two names", () => {
  expect(pipeName(new Uint8Array(16).fill(1))).not.toBe(pipeName(new Uint8Array(16).fill(2)));
});

test("refuses anything but 16 bytes, so the name always matches the schema", () => {
  expect(() => pipeName(new Uint8Array(15))).toThrow();
  expect(() => pipeName(new Uint8Array(17))).toThrow();
  expect(() => pipeName(new Uint8Array(0))).toThrow();
});
