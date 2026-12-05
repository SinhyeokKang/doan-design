import { expect, it, vi } from "vitest";
import { ControlMedia } from "./controlMedia";

it("keeps hidden sessions and rendered bytes private to their originating conversation", async () => {
  let open = true, now = 0;
  const play = { openPlay: vi.fn(async () => ({ ok: true as const, session: "session", frame: "f", viewport: { width: 800, height: 600 } })),
    actPlay: vi.fn(async () => ({ ok: false as const, code: "bad_action" as const })), closePlay: vi.fn(async () => {}),
    renderPlay: vi.fn(async () => ({ ok: true as const, width: 1, height: 1, scale: 1 as const, tiles: [{ x: 0, y: 0, width: 1, height: 1, png: Buffer.from("bytes") }] })), hasSession: () => true };
  const media = new ControlMedia({ play, registered: () => open, now: () => now });
  const result = await media.open("owner", "/repo", "a.html", "f", { width: 800, height: 600 }, new AbortController().signal);
  expect(result).toMatchObject({ ok: true, session: "session" });
  await expect(media.act("other", "session", {})).rejects.toThrow("session_not_found");
  expect(play.actPlay).not.toHaveBeenCalled();
  const rendered = await media.render("owner", "session");
  if (!rendered.ok) throw new Error("render refused");
  const artifact = rendered.tiles[0]!.artifact;
  expect(() => media.read("other", artifact, 0)).toThrow("result_expired");
  expect(media.read("owner", artifact, 0)).toMatchObject({ data: Buffer.from("bytes").toString("base64"), done: true });
  open = false;
  await expect(media.act("owner", "session", {})).rejects.toThrow("project_not_open");
  expect(play.actPlay).not.toHaveBeenCalled();
  now = 60001; expect(() => media.read("owner", artifact, 0)).toThrow("result_expired");
});

it("closes a newly opened hidden session if its tool request was cancelled during creation", async () => {
  const abort = new AbortController();
  const closePlay = vi.fn(async () => {});
  const play = { openPlay: async () => { abort.abort(); return { ok: true as const, session: "cancelled", frame: "f", viewport: { width: 1, height: 1 } }; },
    actPlay: vi.fn(), renderPlay: vi.fn(), closePlay, hasSession: () => true };
  const media = new ControlMedia({ play, registered: () => true });
  await expect(media.open("owner", "/repo", "a.html", "f", { width: 1, height: 1 }, abort.signal)).rejects.toThrow("cancelled");
  expect(closePlay).toHaveBeenCalledWith("cancelled");
});
