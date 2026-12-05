import { expect, it } from "vitest";
import { publicConnectorFacts } from "./controlPublic";
import type { McpSnapshot } from "./mcpConnectors/service";

it("keeps connector readiness facts without exposing URL credentials, query secrets or command arguments", () => {
  const snapshot: McpSnapshot = { revision: 1, file: "ok", providers: [],
    servers: [{ name: "named", label: "Example", url: "https://example.test/mcp?api_key=private", preset: false, removable: true, removeFailed: false }],
    antigravity: { enabled: true, configState: "ok", configPath: "~/.gemini/config/mcp_config.json", servers: [
      { name: "command", transport: "stdio", target: "node server --secret private" },
      { name: "http", transport: "http", target: "https://user:private@example.test/mcp?token=private" },
    ] } };
  const result = publicConnectorFacts(snapshot), text = JSON.stringify(result);
  expect(text).not.toContain("private"); expect(text).not.toContain("--secret"); expect(text).not.toContain("user:");
  expect(result?.servers[0]).toMatchObject({ name: "named", url: "https://example.test/mcp", removable: true });
  expect(snapshot.antigravity.servers[0]?.target).toContain("--secret private");
});
