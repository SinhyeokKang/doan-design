import { afterEach, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createConnection } from "node:net";
import { once } from "node:events";
import { z } from "zod";
import { ControlAuthority } from "./controlAuthority";
import { startControlTransport } from "./controlTransport";

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close(); });

it("rejects unauthenticated connections without entering a domain handler", async () => {
  const dir = await mkdtemp(join(tmpdir(), "doan-control-"));
  cleanup.push(() => rm(dir, { recursive: true, force: true }));
  const authority = new ControlAuthority(); let calls = 0;
  const transport = await startControlTransport(join(dir, "control.sock"), authority, server => {
    server.registerTool("change", { inputSchema: z.object({}) }, () => { calls++; return { content: [] }; });
  });
  cleanup.push(() => transport.close());
  const socket = createConnection(transport.socket); await once(socket, "connect");
  const closed = once(socket, "close");
  socket.write(JSON.stringify({ key: "0".repeat(64) }) + "\n");
  await closed;
  expect(calls).toBe(0);
});

it("keeps a runner's connection across turns, judges each call by the turn then running and drops it when the runner is revoked", async () => {
  const dir = await mkdtemp(join(tmpdir(), "doan-control-"));
  cleanup.push(() => rm(dir, { recursive: true, force: true }));
  const authority = new ControlAuthority(); let calls = 0, turn: { turnId: string; permissionMode: "default" } | null = { turnId: "old", permissionMode: "default" };
  const turns: string[] = [];
  const grant = authority.issue({ root: "/repo", conversationId: "c", runnerId: "r", provider: "codex" }, () => turn);
  const transport = await startControlTransport(join(dir, "control.sock"), authority, (server, caller) => {
    server.registerTool("change", { inputSchema: z.object({}) }, () => {
      turns.push(caller().turnId); calls++; return { content: [{ type: "text", text: "changed" }] };
    });
  });
  cleanup.push(() => transport.close());
  const socket = createConnection(transport.socket); await once(socket, "connect");
  let bytes = ""; socket.on("data", chunk => { bytes += chunk; });
  socket.write(JSON.stringify({ key: grant.key }) + "\n");
  await once(socket, "data");
  socket.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } } }) + "\n");
  await once(socket, "data");
  socket.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
  socket.write(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "change", arguments: {} } }) + "\n");
  await once(socket, "data");
  expect(bytes).toContain("changed"); expect(calls).toBe(1);
  // Between turns the call fails and the connection stays.
  turn = null; bytes = "";
  socket.write(JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "change", arguments: {} } }) + "\n");
  await once(socket, "data");
  expect(bytes).toContain("caller_expired"); expect(calls).toBe(1);
  turn = { turnId: "next", permissionMode: "default" };
  socket.write(JSON.stringify({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "change", arguments: {} } }) + "\n");
  await once(socket, "data");
  expect(turns).toEqual(["old", "next"]);
  const closed = once(socket, "close");
  authority.revokeRunner("r");
  await closed;
  expect(calls).toBe(2);
});

// will-quit removes the socket directory synchronously right after starting close (ARCHITECTURE §4 'Cleanup').
it("removes its socket file before close yields, even with a connection still open", async () => {
  const dir = await mkdtemp(join(tmpdir(), "doan-control-"));
  cleanup.push(() => rm(dir, { recursive: true, force: true }));
  const transport = await startControlTransport(join(dir, "control.sock"), new ControlAuthority(), () => {});
  const socket = createConnection(transport.socket); await once(socket, "connect");
  await new Promise<void>(resolve => setImmediate(resolve));
  const closing = transport.close();
  expect(existsSync(transport.socket)).toBe(false);
  await closing;
});
