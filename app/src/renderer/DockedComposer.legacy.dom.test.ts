import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, test } from "vitest";
import { build } from "vite";
import { launchElectronDom, type ElectronDom } from "../../runtime/electronDom";

let dom: ElectronDom;
let script: string;

beforeAll(async () => {
  const entry = fileURLToPath(new URL("./legacy-conversation-probe.tsx", import.meta.url));
  const result = await build({
    configFile: false, logLevel: "silent",
    define: { __DOAN_BUILD_YEAR__: "2026", "process.env.NODE_ENV": JSON.stringify("development") },
    plugins: [{
      name: "legacy-conversation-probe",
      resolveId(id) { if (id === entry) return entry; },
      load(id) {
        if (id !== entry) return;
        return `
          import { createRoot } from "react-dom/client";
          import { useState } from "react";
          import { ConversationThread, focusConversation } from "./ConversationThread";
          import { DockedComposer } from "./DockedComposer";
          import { ConversationDeleteDialog } from "./ConversationDeleteDialog";
          import { deleteDialogView } from "./conversationDelete";
          import { TooltipProvider } from "./components/ui/tooltip";
          import { modelPickerView } from "./homeComposer";

          const noop = () => {};
          const at = "2026-11-28T12:00:00Z";
          const user = { kind: "user", key: "u1", seq: 1, parts: [{ text: "Review the checkout" }], anchors: [], preset: null, attachments: [] };
          const reply = { kind: "agent", key: "a1", messageId: "m1", text: "The checkout is ready.", streaming: false };
          const failed = { kind: "end", key: "e1", seq: 4, end: { kind: "failed", code: "not_logged_in" } };
          const permission = { kind: "permission", key: "p1", requestId: "r1", status: "pending", summary: "Run doan check",
            options: [{ id: "allow", label: "Allow once", kind: "allow" }] };
          const handoffs = ["handoff", "send"].map(via => ({ kind: "handoffCard", key: via, seq: 2, at, text: "Checkout notes",
            origin: { conversationId: "source", provider: "cursor", via } }));
          const items = [user, reply, permission, failed, ...handoffs];
          const picker = modelPickerView(null, {}, { provider: null, model: null, effort: null });
          const preventRun = () => { document.body.dataset.ran = "true"; };
          function Probe() {
            const [deleting, setDeleting] = useState(false);
            return <TooltipProvider>
              <ConversationThread conversationId="legacy" provider="cursor" items={items} project="example"
                visibility={{ onWindowVisible: () => noop }} now={Date.parse(at)} liveAfter={Number.MAX_SAFE_INTEGER}
                turn={{ turnId: "t", at, status: { kind: "none" } }} background={{ turnId: "t" }} onStopBackground={preventRun}
                canvasListed={() => true} onAnswer={preventRun} onStop={preventRun} onEditAndResend={preventRun}
                onSignIn={preventRun} onQuote={preventRun} onRetry={noop} onOpenCanvas={noop} onOpenLink={noop}
                onCopy={async text => { document.body.dataset.copied = text; return true; }} />
              <DockedComposer mode={{ kind: "existing", conversationId: "legacy", provider: "cursor" }}
                project="example" homeDirectory={null} placeholder="Reply" drafts={new Map()} onDrafts={noop}
                auth={null} picker={picker} provider={null} effort={null} onPickerOpen={noop} onPickModel={noop}
                onPickEffort={noop} onPickFast={noop} onSettings={noop} skills={[]} onSkillsWanted={noop}
                presets={undefined} suggested={[]} onPresetsOpen={noop} onPresetsRetry={async () => false}
                thumbnails={{}} onAttach={noop} onFiles={noop} onAttachmentRemoved={noop}
                onPastedText={async () => false} turn="idle" canvasGone={false} queued={[]}
                onSend={preventRun} onQueue={preventRun} onStop={preventRun} onRemoveQueued={async () => false} />
              <button type="button" onClick={() => setDeleting(true)}>Delete history</button>
              {deleting && <ConversationDeleteDialog view={deleteDialogView("Checkout", "cursor", false)}
                reason={null} pending={false} cancel={() => setDeleting(false)}
                confirm={() => { document.body.dataset.deleted = "true"; setDeleting(false); }} />}
            </TooltipProvider>;
          }
          // A conversation that ran on the person's own Claude Code setup: the upgrade cut its last turn off.
          const stopped = { kind: "end", key: "e2", seq: 4, end: { kind: "interrupted", reason: "crashed" } };
          function LegacyProbe() {
            return <TooltipProvider>
              <ConversationThread conversationId="terminal" provider="claude" readOnly items={[user, reply, stopped]} project="example"
                visibility={{ onWindowVisible: () => noop }} now={Date.parse(at)} liveAfter={Number.MAX_SAFE_INTEGER}
                turn={{ turnId: "t", at, status: { kind: "none" } }} background={{ turnId: "t" }} onStopBackground={preventRun}
                canvasListed={() => true} onAnswer={preventRun} onStop={preventRun} onEditAndResend={preventRun}
                onSignIn={preventRun} onQuote={preventRun} onRetry={noop} onOpenCanvas={noop} onOpenLink={noop}
                onCopy={async text => { document.body.dataset.copied = text; return true; }} />
              <DockedComposer mode={{ kind: "existing", conversationId: "terminal", provider: "claude", owner: "legacy-external" }}
                project="example" homeDirectory={null} placeholder="Reply" drafts={new Map()} onDrafts={noop}
                auth={null} picker={picker} provider={null} effort={null} onPickerOpen={noop} onPickModel={noop}
                onPickEffort={noop} onPickFast={noop} onSettings={noop} skills={[]} onSkillsWanted={noop}
                presets={undefined} suggested={[]} onPresetsOpen={noop} onPresetsRetry={async () => false}
                thumbnails={{}} onAttach={noop} onFiles={noop} onAttachmentRemoved={noop}
                onPastedText={async () => false} turn="idle" canvasGone={false} queued={[]}
                onSend={preventRun} onQueue={preventRun} onStop={preventRun} onRemoveQueued={async () => false} />
            </TooltipProvider>;
          }
          // The same conversation opened while its history is still read: focus is asked for before any item draws.
          function LoadingProbe() {
            const [items, setItems] = useState(null);
            window.showHistory = () => setItems([user, reply, stopped]);
            return <TooltipProvider>
              <ConversationThread conversationId="terminal" provider="claude" readOnly items={items} project="example"
                visibility={{ onWindowVisible: () => noop }} now={Date.parse(at)} liveAfter={Number.MAX_SAFE_INTEGER} turn={null}
                canvasListed={() => true} onAnswer={preventRun} onStop={preventRun} onEditAndResend={preventRun}
                onSignIn={preventRun} onRetry={noop} onOpenCanvas={noop} onOpenLink={noop} onCopy={async () => true} />
              <DockedComposer mode={{ kind: "existing", conversationId: "terminal", provider: "claude", owner: "legacy-external" }}
                project="example" homeDirectory={null} placeholder="Reply" drafts={new Map()} onDrafts={noop}
                auth={null} picker={picker} provider={null} effort={null} onPickerOpen={noop} onPickModel={noop}
                onPickEffort={noop} onPickFast={noop} onSettings={noop} skills={[]} onSkillsWanted={noop}
                presets={undefined} suggested={[]} onPresetsOpen={noop} onPresetsRetry={async () => false}
                thumbnails={{}} onAttach={noop} onFiles={noop} onAttachmentRemoved={noop}
                onPastedText={async () => false} turn="idle" canvasGone={false} queued={[]}
                onSend={preventRun} onQueue={preventRun} onStop={preventRun} onRemoveQueued={async () => false} />
            </TooltipProvider>;
          }
          window.focusConversation = focusConversation;
          const main = document.querySelector("main");
          createRoot(main).render(main.dataset.case === "legacy-external" ? <LegacyProbe /> : main.dataset.case === "legacy-loading" ? <LoadingProbe /> : <Probe />);
        `;
      },
    }],
    build: { write: false, lib: { entry, formats: ["iife"], name: "LegacyConversationProbe" } },
  });
  const output = Array.isArray(result) ? result[0] : result;
  const chunk = output && "output" in output ? output.output.find(item => item.type === "chunk") : undefined;
  if (!chunk) throw new Error("Could not bundle the mounted conversation fixture.");
  script = chunk.code;
  dom = await launchElectronDom();
}, 60_000);
afterAll(async () => { await dom?.close(); }, 30_000);

test("a mounted Cursor history allows copy and delete and shows historical requests without controls", async () => {
  const frame = await dom.load('<meta charset="utf-8"><main></main>');
  const errors: string[] = [];
  frame.page().on("pageerror", error => { errors.push(error.message); });
  await frame.addScriptTag({ content: script });
  const notice = frame.locator(".doan-notice").getByText("Cursor was replaced by Grok Build, so this conversation can’t continue.");
  await notice.waitFor({ timeout: 3_000 }).catch(error => { throw new Error(errors.join("\n"), { cause: error }); });
  expect(await frame.locator(".composer-input").count()).toBe(0);
  expect(await frame.locator('.doan-notice[role="status"] img[src$="cursor.svg"]').count()).toBe(1);

  const copy = frame.getByRole("button", { name: "Copy message" });
  expect(await copy.count()).toBe(2);
  await copy.last().click({ timeout: 2_000 });
  expect(await frame.locator("body").getAttribute("data-copied")).toBe("The checkout is ready.");

  expect(await frame.getByRole("button", { name: "Quote in message" }).count()).toBe(0);
  expect(await frame.getByRole("button", { name: "Edit and resend" }).count()).toBe(0);
  expect(await frame.getByRole("button", { name: "Sign in again" }).count()).toBe(0);
  expect(await frame.getByRole("button", { name: "Stop background work" }).count()).toBe(0);
  expect(await frame.getByRole("button", { name: "Allow once" }).count()).toBe(0);
  expect(await frame.getByText("Expired without an answer · Run doan check").count()).toBe(1);
  expect(await frame.locator('.ask-answered img[alt="Cursor"][src$="cursor.svg"]').count()).toBe(1);
  expect(await frame.locator('.ho-meta img[alt="Cursor"][src$="cursor.svg"]').count()).toBe(2);
  expect(await frame.locator("body").getAttribute("data-ran")).toBeNull();

  await frame.getByRole("button", { name: "Delete history" }).click({ timeout: 2_000 });
  const dialog = frame.getByRole("alertdialog", { name: "Delete “Checkout”?" });
  await dialog.waitFor({ timeout: 2_000 });
  expect(await dialog.locator('img[alt=""][src$="cursor.svg"]').count()).toBe(1);
  expect(await dialog.textContent()).toContain("Cursor’s own session files stay.");
  await dialog.getByRole("button", { name: "Delete", exact: true }).click({ timeout: 2_000 });
  expect(await frame.locator("body").getAttribute("data-deleted")).toBe("true");
});

// A conversation that ran on the person's own Claude Code or Codex setup reads as a retired provider's does.
test("a mounted legacy external history shows its notice and Claude Code's mark, and nothing that would send", async () => {
  const frame = await dom.load('<meta charset="utf-8"><main data-case="legacy-external"></main>');
  const errors: string[] = [];
  frame.page().on("pageerror", error => { errors.push(error.message); });
  await frame.addScriptTag({ content: script });
  const text = "This conversation ran with your own Claude Code or Codex setup, which Doan no longer uses, so it can’t continue. Start a new conversation to keep working.";
  await frame.locator(".doan-notice").getByText(text).waitFor({ timeout: 3_000 }).catch(error => { throw new Error(errors.join("\n"), { cause: error }); });
  expect(await frame.locator('.doan-notice[role="status"] img[src$="claude.png"]').count()).toBe(1);
  expect(await frame.locator(".composer-input").count()).toBe(0);
  expect(await frame.locator(".composer-tray").count()).toBe(0);
  expect(await frame.locator(".docked-buddy-slot").count()).toBe(0);
  // The cut-off turn ends in Stopped, with the provider's mark where the stop icon would be and no way to send again.
  const end = frame.locator(".thread-notice").filter({ hasText: "Stopped" });
  expect(await end.locator('img[alt="Claude Code"][src$="claude.png"]').count()).toBe(1);
  expect(await end.locator(".lucide-circle-stop").count()).toBe(0);
  for (const name of ["Quote in message", "Edit and resend", "Resend", "Stop background work"]) expect(await frame.getByRole("button", { name }).count(), name).toBe(0);
  const copy = frame.getByRole("button", { name: "Copy message" });
  await copy.last().click({ timeout: 2_000 });
  expect(await frame.locator("body").getAttribute("data-copied")).toBe("The checkout is ready.");
  expect(await frame.locator("body").getAttribute("data-ran")).toBeNull();
  // With no field, opening focuses the thread's newest item (here the Stopped line), outside the Tab order.
  const focused = await frame.evaluate(() => {
    (window as unknown as { focusConversation(scope: ParentNode | null): void }).focusConversation(document.querySelector("main"));
    const items = [...document.querySelectorAll(".conversation-thread .thread > .thread-item")];
    const active = document.activeElement as HTMLElement | null;
    return { newest: active === items.at(-1), tabIndex: active?.tabIndex, text: active?.textContent ?? "" };
  });
  expect(focused).toMatchObject({ newest: true, tabIndex: -1 });
  expect(focused.text).toContain("Stopped");
});

// Opening asks for focus before the history draws; the thread takes it once its items are there.
test("a read-only conversation opened while its history is read focuses its newest item once the history draws", async () => {
  const frame = await dom.load('<meta charset="utf-8"><main data-case="legacy-loading"></main>');
  const errors: string[] = [];
  frame.page().on("pageerror", error => { errors.push(error.message); });
  await frame.addScriptTag({ content: script });
  await frame.locator(".doan-notice").waitFor({ timeout: 3_000 }).catch(error => { throw new Error(errors.join("\n"), { cause: error }); });
  const before = await frame.evaluate(() => {
    (window as unknown as { focusConversation(scope: ParentNode | null): void }).focusConversation(document.querySelector("main"));
    return document.activeElement === document.body;
  });
  expect(before).toBe(true);
  await frame.evaluate(() => { (window as unknown as { showHistory(): void }).showHistory(); });
  await frame.waitForFunction(() => !!document.activeElement?.closest(".conversation-thread"), undefined, { timeout: 2_000 });
  const focused = await frame.evaluate(() => {
    const items = [...document.querySelectorAll(".conversation-thread .thread > .thread-item")];
    return { newest: document.activeElement === items.at(-1), text: document.activeElement?.textContent ?? "" };
  });
  expect(focused.newest).toBe(true);
  expect(focused.text).toContain("Stopped");
});
