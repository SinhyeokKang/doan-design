import { expect, test } from "vitest";
import { runtimeSockets } from "./runtime";

const random = (fill: number) => new Uint8Array(16).fill(fill);

test("macOS keeps both sockets in the private temp folder", () => {
  expect(runtimeSockets("darwin", "/tmp/doan-x", () => random(1))).toEqual({ socket: "/tmp/doan-x/app.sock", control: "/tmp/doan-x/control.sock" });
});

test("Windows uses two named pipes with separate random names", () => {
  let n = 0;
  const sockets = runtimeSockets("win32", null, () => random(++n));
  expect(sockets).toEqual({ socket: `\\\\.\\pipe\\doan-${"01".repeat(16)}`, control: `\\\\.\\pipe\\doan-${"02".repeat(16)}` });
});
