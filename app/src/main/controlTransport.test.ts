import { afterEach, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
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

it("pins a connected server to its issuing turn and drops it when that turn expires", async () => {
  const dir = await mkdtemp(join(tmpdir(), "doan-control-"));
  cleanup.push(() => rm(dir, { recursive: true, force: true }));
  const authority = new ControlAuthority(); let calls = 0, active = true;
  const grant = authority.issue({ root: "/repo", conversationId: "c", runnerId: "r", turnId: "old", provider: "codex" }, () => active ? "active" : "expired");
  const transport = await startControlTransport(join(dir, "control.sock"), authority, (server, caller) => {
    server.registerTool("change", { inputSchema: z.object({}) }, () => {
      expect(caller().turnId).toBe("old"); calls++; return { content: [{ type: "text", text: "changed" }] };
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
  active = false;
  const closed = once(socket, "close");
  socket.write(JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "change", arguments: {} } }) + "\n");
  await closed;
  expect(calls).toBe(1);
});
