import { validateControlRequest } from "../formats/validate";
import { createServer, type Socket } from "node:net";
import { unlinkSync } from "node:fs";
import { chmod } from "node:fs/promises";
import { PLATFORM } from "./platform";
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio, StdioServerTransport, type StdioServerHandle } from "@modelcontextprotocol/server/stdio";
import type { ControlAuthority, ControlCaller } from "./controlAuthority";

export const INTERNAL_CONTROL_SERVER = "__doan_control";
// Grok Build 1.0.98 skips every tool of a server whose name starts with "__" ("invalid or ambiguous qualified name"), so
// its runs name the server without them; every other provider keeps the name its tools and records already carry.
export const controlServerName = (provider: string): string => provider === "grok" ? "doan_control" : INTERNAL_CONTROL_SERVER;
export interface ControlTransport { socket: string; close(): Promise<void> }

// Hosts MCP separately from the CLI's one-request socket; each accepted connection keeps a fixed credential.
export async function startControlTransport(socketPath: string, authority: ControlAuthority,
  register: (server: McpServer, caller: () => Readonly<ControlCaller>) => void): Promise<ControlTransport> {
  const connections = new Map<Socket, StdioServerHandle | undefined>();
  const server = createServer(socket => {
    if (connections.size >= 64) { socket.destroy(); return; }
    connections.set(socket, undefined);
    let bytes = Buffer.alloc(0);
    const timer = setTimeout(() => socket.destroy(), 2_000);
    socket.on("error", () => socket.destroy());
    socket.once("close", () => { clearTimeout(timer); connections.delete(socket); });
    // The preamble is private transport authentication, never MCP data or an agent-supplied actor.
    const opening = (chunk: Buffer): void => {
      bytes = Buffer.concat([bytes, chunk]); const end = bytes.indexOf(10);
      if (end < 0) { if (bytes.length > 1024) socket.destroy(); return; }
      if (end > 1024) { socket.destroy(); return; }
      socket.pause(); socket.off("data", opening); clearTimeout(timer);
      let value: unknown;
      try { value = JSON.parse(bytes.subarray(0, end).toString("utf8")); } catch { socket.destroy(); return; }
      if (!validateControlRequest(value)) { socket.destroy(); return; }
      const key = value.key, connection = authority.connection(key);
      if (!connection) { socket.destroy(); return; }
      // Revocation closes the socket carrying this exact issuing credential.
      const revoked = (): void => { socket.destroy(); };
      connection.signal.addEventListener("abort", revoked, { once: true });
      socket.once("close", () => connection.signal.removeEventListener("abort", revoked));
      const remaining = bytes.subarray(end + 1); if (remaining.length) socket.unshift(remaining);
      socket.write('{"ok":true}\n');
      const transport = new StdioServerTransport(socket, socket);
      const handle = serveStdio(() => {
        const mcp = new McpServer({ name: INTERNAL_CONTROL_SERVER, version: "1.0.0" });
        register(mcp, () => authority.authorize(key));
        return mcp;
      }, { transport, onerror: () => { socket.destroy(); } });
      connections.set(socket, handle); socket.resume();
    };
    socket.on("data", opening);
  });
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(socketPath, () => { server.off("error", reject); resolve(); }); });
  // A named pipe has no file mode or file to remove.
  const file = PLATFORM !== "win32";
  if (file) await chmod(socketPath, 0o600);
  return {
    socket: socketPath,
    // Quitting cancels outstanding MCP work and releases this instance's owned socket. The file goes before the first
    // await: will-quit removes the socket directory synchronously right after calling this.
    async close() {
      for (const socket of connections.keys()) socket.destroy();
      const closed = new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      let unlinked: unknown;
      if (file) try { unlinkSync(socketPath); } catch (error) { if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) unlinked = error; }
      for (const handle of connections.values()) await handle?.close();
      await closed;
      if (unlinked !== undefined) throw unlinked;
    },
  };
}
