// Scrub provider records before they are committed as self-test fixtures: accounts, emails,
// org/account ids, token-shaped strings and home paths.

export interface RedactOptions {
  // Exact strings to replace as well (private project names and the like).
  literals?: Record<string, string>;
}

export const REDACTED = "REDACTED";
export const PLACEHOLDER_EMAIL = "user@example.test";
export const PLACEHOLDER_HOME = "/Users/user";

// Keys whose value is account-shaped whatever it looks like.
const ACCOUNT_KEYS = new Set([
  "email", "emailaddress", "accountuuid", "accountid", "account_id", "account", "organizationuuid", "organizationid",
  "organization_id", "organizationname", "orgid", "org_id", "orgname", "displayname", "username", "userid", "user_id",
  "credits", "plantype", "balance", "subscriptiontype", "ratelimittier", "apikeysource", "authtoken", "accesstoken",
  "refreshtoken", "token", "password", "secret",
]);

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const HOME = /\/(?:Users|home)\/(?!user(?:\/|\b))[^/\s"'`\\:)]+/g;
const BEARER = /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/g;
const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*)?/g;
const PREFIXED_TOKEN = /\b(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}|\bgh[pousr]_[A-Za-z0-9]{20,}|\bxox[abprs]-[A-Za-z0-9-]{10,}|\bAKIA[0-9A-Z]{16}\b/g;
// A long run of word characters that mixes letters and digits. Provider call ids are long
// too, so the known id prefixes are kept.
const LONG_TOKEN = /(?<![A-Za-z0-9_-])(?!(?:toolu|msg|exec|req|call|item|rs)[_-])[A-Za-z0-9_-]{32,}(?![A-Za-z0-9_-])/g;
const KEEP_ID_PREFIX = /^(?:toolu|msg|exec|req|call|item|rs)[_-]/;

export function redactText(text: string, options: RedactOptions = {}, uuids = new Map<string, string>()): string {
  let out = text;
  for (const [literal, replacement] of Object.entries(options.literals ?? {})) if (literal) out = out.split(literal).join(replacement);
  out = out
    .replace(EMAIL, PLACEHOLDER_EMAIL)
    .replace(BEARER, `Bearer ${REDACTED}`)
    .replace(JWT, REDACTED)
    .replace(PREFIXED_TOKEN, REDACTED)
    .replace(HOME, PLACEHOLDER_HOME)
    .replace(UUID, id => {
      const key = id.toLowerCase();
      let mapped = uuids.get(key);
      if (!mapped) {
        mapped = `00000000-0000-4000-8000-${String(uuids.size + 1).padStart(12, "0")}`;
        uuids.set(key, mapped);
      }
      return mapped;
    });
  return out.replace(LONG_TOKEN, token => (KEEP_ID_PREFIX.test(token) || !/[A-Za-z]/.test(token) || !/\d/.test(token) ? token : REDACTED));
}

export function redactValue(value: unknown, options: RedactOptions = {}, uuids = new Map<string, string>()): unknown {
  if (typeof value === "string") return redactText(value, options, uuids);
  if (Array.isArray(value)) return value.map(item => redactValue(item, options, uuids));
  if (typeof value === "object" && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      out[key] = ACCOUNT_KEYS.has(key.toLowerCase()) && item !== null && typeof item !== "boolean" ? REDACTED : redactValue(item, options, uuids);
    }
    return out;
  }
  return value;
}

// JSONL in, JSONL out. The id map is shared across lines so references stay consistent.
export function redactJsonl(text: string, options: RedactOptions = {}): string {
  const uuids = new Map<string, string>();
  const lines: string[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let parsed: unknown;
    try { parsed = JSON.parse(line); } catch { lines.push(redactText(line, options, uuids)); continue; }
    lines.push(JSON.stringify(redactValue(parsed, options, uuids)));
  }
  return lines.length ? `${lines.join("\n")}\n` : "";
}

// What a committed fixture must never contain. Shared with the fixture test.
export function findSensitive(text: string): string[] {
  const hits: string[] = [];
  for (const email of text.match(EMAIL) ?? []) if (email !== PLACEHOLDER_EMAIL) hits.push(`email: ${email}`);
  for (const bearer of text.match(BEARER) ?? []) if (!bearer.endsWith(REDACTED)) hits.push(`bearer: ${bearer}`);
  for (const jwt of text.match(JWT) ?? []) hits.push(`jwt: ${jwt}`);
  for (const token of text.match(PREFIXED_TOKEN) ?? []) hits.push(`token: ${token}`);
  for (const home of text.match(HOME) ?? []) hits.push(`home path: ${home}`);
  for (const token of text.replace(UUID, "").match(LONG_TOKEN) ?? []) if (/[A-Za-z]/.test(token) && /\d/.test(token)) hits.push(`long token: ${token}`);
  for (const id of text.match(UUID) ?? []) if (!id.startsWith("00000000-0000-4000-8000-")) hits.push(`uuid: ${id}`);
  return hits;
}
