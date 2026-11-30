import { lstatSync, rmSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { ACP_PROTOCOL_VERSION } from "../conversation/acp";
import { object } from "../conversation/sessions";

export function acceptsAcpServer(init: unknown, expected: { agent: string; method: string }): boolean {
  return object(init) && init.protocolVersion === ACP_PROTOCOL_VERSION && object(init.agentInfo) && init.agentInfo.name === expected.agent &&
    Array.isArray(init.authMethods) && init.authMethods.some(method => object(method) && method.id === expected.method);
}

export function removeLegacyAntigravity(userData: string): void {
  const runtimes = join(userData, "agent-runtimes");
  if (lstatSync(userData, { throwIfNoEntry: false })?.isDirectory() && lstatSync(runtimes, { throwIfNoEntry: false })?.isDirectory()) {
    rmSync(join(runtimes, "antigravity-acp"), { recursive: true, force: true });
  }
}

// $BROWSER is an executable path, never a command line: some webbrowser paths do not split arguments, and a failing hook
// falls through to the default browser. Claude drops the hook's output, so AUTH_LINK_FILE also receives the link.
export const AUTH_LINK_MARKER = "__DOAN_AUTH_URL__";
export const AUTH_LINK_FILE = "DOAN_AUTH_LINK";
export const BROWSER_HOOK = { name: "browser-hook", script: `#!/bin/sh\nprintf '%s%s\\n' '${AUTH_LINK_MARKER}' "$1" >&2\n[ -z "$${AUTH_LINK_FILE}" ] || printf '%s\\n' "$1" >> "$${AUTH_LINK_FILE}"\nexit 0\n` } as const;

// agy resolves open on PATH and discards its output. Its Google sign-in (returning to a loopback port) is recorded and
// never opened: a conversation must not sign in. Every other call is the agent's own and reaches the system open.
export const AGY_OPEN = { name: "agy-bin/open", script: [
  "#!/bin/sh",
  'case "$1" in',
  "  https://accounts.google.com/o/oauth2/auth\\?*redirect_uri=http%3A%2F%2Flocalhost%3A*|https://accounts.google.com/o/oauth2/auth\\?*redirect_uri=http%3A%2F%2F127.0.0.1%3A*)",
  `    [ -z "$${AUTH_LINK_FILE}" ] || printf '%s\\n' "$1" >> "$${AUTH_LINK_FILE}"; exit 0 ;;`,
  "esac",
  'exec /usr/bin/open "$@"',
  "",
].join("\n") } as const;

export interface SignInLink { url: string; redirect: URL; state: string }
// Only a Google OAuth request that returns to the server's own loopback listener is a sign-in link.
export function signInLink(raw: string): SignInLink | null {
  if (raw.length > 16384 || /\s/.test(raw) || !URL.canParse(raw)) return null;
  const url = new URL(raw);
  const one = (name: string) => url.searchParams.getAll(name).length === 1 ? url.searchParams.get(name) ?? "" : "";
  const redirect = URL.canParse(one("redirect_uri")) ? new URL(one("redirect_uri")) : null;
  if (url.origin !== "https://accounts.google.com" || url.pathname !== "/o/oauth2/auth" || url.username || url.password || url.hash ||
      one("response_type") !== "code" || !/^\S{1,512}$/.test(one("state")) || !redirect || !loopback(redirect) || redirect.pathname !== "/auth/callback" || redirect.search || redirect.hash) return null;
  return { url: raw, redirect, state: one("state") };
}
function loopback(url: URL): boolean {
  const port = Number(url.port);
  return url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1") && Number.isInteger(port) && port >= 1024 && port <= 65535 && !url.username && !url.password;
}
// The browser normally reaches the loopback listener itself. When it cannot (another device, a blocked port), the
// user pastes the address the browser ended on; it must be the same listener and the same OAuth state.
export function callbackAddress(link: SignInLink, pasted: string): URL | null {
  const text = pasted.trim();
  if (!URL.canParse(text)) return null;
  const url = new URL(text);
  if (!loopback(url) || url.origin !== link.redirect.origin || url.pathname !== link.redirect.pathname || url.hash) return null;
  if (url.searchParams.getAll("state").length !== 1 || url.searchParams.get("state") !== link.state) return null;
  return url.searchParams.has("code") || url.searchParams.has("error") ? url : null;
}
export function forwardCallback(url: URL, timeoutMs = 10_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const sent = request(url, { hostname: "127.0.0.1", method: "GET", timeout: timeoutMs }, response => { response.resume(); response.once("end", () => resolve()); });
    sent.once("timeout", () => sent.destroy(new Error("The sign-in callback timed out")));
    sent.once("error", reject); sent.end();
  });
}
