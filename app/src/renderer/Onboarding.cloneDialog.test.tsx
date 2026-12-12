import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { cloneDialogKey, dialogKeys, ProjectScreen, projectFocusNode, type ProjectScreenProps } from "./Onboarding";
import type { ProjectStepState } from "./projectStep";

const noop = () => {};
const on: ProjectScreenProps["on"] = new Proxy({} as ProjectScreenProps["on"], { get: () => noop });
const URL = "https://github.com/acme/platform";
const base: ProjectStepState = { phase: { kind: "choose" }, url: URL, inspectedUrl: URL, error: null, listChoice: null };
const screen = (state: Partial<ProjectStepState>, props: Partial<ProjectScreenProps> = {}) =>
  renderToStaticMarkup(<ProjectScreen use="addPage" state={{ ...base, ...state }} busy={false} agentReady projects={["/Users/ada/code/acme-web"]} home="/Users/ada" urlValid heading={noop} on={on} {...props} />);
const clone = { url: URL, destination: "/Users/ada/code/platform" };
const dialogOf = (html: string) => html.match(/<dialog[^>]*clone-dialog.*?<\/dialog>/)?.[0] ?? null;

test("confirm: the URL screen stays behind a dialog with the repository, Save to, Change, Use a copy on this Mac, Cancel and Clone", () => {
  const html = screen({ phase: { kind: "clone", ...clone, inspectionId: "i" } });
  expect(html).toContain('<h2 tabindex="-1">Add a project</h2>');
  expect(html).toContain('id="ob-project-url"');
  expect(html).not.toContain("Doan files");
  const dialog = dialogOf(html)!;
  expect(dialog).toMatch(/^<dialog class="doan-dialog doan-scroll clone-dialog" aria-labelledby="ob-clone-title" aria-describedby="ob-clone-url"/);
  expect(dialog).toContain('<h3 class="doan-dialog-title" id="ob-clone-title">Clone repository</h3><p class="doan-dialog-description clone-url selectable" id="ob-clone-url">https://github.com/acme/platform</p>');
  expect(dialog).toContain('<div class="clone-body"><div class="ob-field-label">Save to</div><div class="doan-panel ob-destination">');
  expect(dialog).toContain('<strong>platform</strong><p class="ob-path selectable">~/code/platform</p></div><button type="button" class="doan-button" data-ui-variant="subtle" data-ui-size="sm" aria-label="Change location">Change</button>');
  expect(dialog).toContain('<div class="ob-small-action"><button type="button" class="doan-button" data-ui-variant="subtle" data-ui-size="sm">Use a copy on this Mac</button></div>');
  expect(dialog).toMatch(/<div class="doan-dialog-actions"><button type="button" class="doan-button" data-ui-variant="subtle" data-clone-cancel="" autofocus="">Cancel<\/button><button type="button" class="doan-button" data-ui-variant="prominent" data-consent="">Clone<\/button><\/div><\/dialog>$/);
});

test("confirm: a destination problem is told in the dialog and holds Clone; its actions replace the card's", () => {
  const exists = dialogOf(screen({ phase: { kind: "clone", ...clone, inspectionId: null }, error: { code: "destination_exists" } }))!;
  expect(exists).toContain("A folder already exists at this destination. Choose another location or use the existing folder.");
  expect(exists).toContain(">Change location</button>");
  expect(exists).toContain(">Use existing folder</button>");
  expect(exists).not.toContain(">Change</button>");
  expect(exists).not.toContain("Use a copy on this Mac");
  expect(exists).toMatch(/data-consent="" disabled="">Clone<\/button>/);
  const inside = dialogOf(screen({ phase: { kind: "clone", url: URL, destination: "/Users/ada/code/acme-web/vendor/platform", inspectionId: null }, error: { code: "path_unavailable" } }))!;
  expect(inside).toContain("This location is inside the Doan project acme-web. Choose a location outside it.");
  expect(inside).toContain("Use a copy on this Mac");
});

test("download: progress in the dialog; Change and Use a copy are disabled, Clone keeps focus as aria-disabled, Cancel stays", () => {
  const dialog = dialogOf(screen({ phase: { kind: "cloning", ...clone, operationId: "o", cancelling: false } }, { busy: true }))!;
  expect(dialog).toContain('aria-busy="true"');
  expect(dialog).toContain('aria-label="Change location" disabled="">Change</button>');
  expect(dialog).toContain('<strong class="ob-notice-title">Cloning platform</strong><span class="ob-notice-body">~/code/platform</span>');
  expect(dialog).toContain('data-ui-size="sm" disabled="">Use a copy on this Mac</button>');
  expect(dialog).toContain('data-clone-cancel="" autofocus="">Cancel</button>');
  expect(dialog).toMatch(/data-consent="" aria-disabled="true" data-disabled="">Clone<\/button>/);
  const stopping = dialogOf(screen({ phase: { kind: "cloning", ...clone, operationId: "o", cancelling: true } }, { busy: true }))!;
  expect(stopping).toContain('<strong class="ob-notice-title">Stopping clone and cleaning up</strong><span class="ob-notice-body">Wait before starting another clone.</span>');
  expect(stopping).toContain('data-clone-cancel="" autofocus="" aria-disabled="true" data-disabled="">Cancel</button>');
  expect(screen({ phase: { kind: "cloning", ...clone, operationId: "o", cancelling: false } }, { busy: true })).not.toContain("Stay on this page until the clone finishes");
});

test("under the URL: a cancelled clone is a status with Choose local folder; Find repository opens the dialog again", () => {
  const html = screen({ phase: { kind: "cloneCancelled", ...clone } });
  expect(dialogOf(html)).toBeNull();
  expect(html).toMatch(/id="ob-project-url"[^>]*\/><div class="doan-notice ob-project-notice" role="status" tabindex="-1"><svg[^]*?<\/svg><span class="ob-notice-text selectable">Cloning was cancelled\. Choose a folder or try again\.<\/span><div class="ob-notice-actions"><button type="button" class="doan-button" data-ui-variant="panel" data-ui-size="sm">Choose local folder<\/button><\/div><\/div><div class="ob-url-action"><button type="button" class="doan-button" data-ui-variant="prominent" data-ui-size="sm" data-find="">Find repository/);
  // First run says the same, and its Retry is the same Find repository.
  expect(screen({ phase: { kind: "cloneCancelled", ...clone } }, { use: "onboarding" })).not.toContain(">Retry</button>");
});

test("under the URL: a failed clone keeps its copy and actions, and the dialog is closed", () => {
  const html = screen({ phase: { kind: "clone", ...clone, inspectionId: null }, error: { code: "clone_failed" } });
  expect(dialogOf(html)).toBeNull();
  expect(html).toMatch(/id="ob-project-url"[^>]*\/><div class="doan-notice error ob-project-notice stacked|id="ob-project-url"[^>]*\/><div class="doan-notice error stacked ob-project-notice/);
  expect(html).toContain("Couldn’t clone this repository. Check your connection and folder access, then retry.");
  expect(html).toContain('<span class="ob-notice-reason selectable">~/code/platform</span>');
  expect(html).toContain(">Change location</button>");
  expect(html).toContain(">Retry</button>");
});

test("under the URL: a check that failed after the download names the checkout and main's message, with Retry only", () => {
  const html = screen({ error: { code: "project_unreadable", message: "The project folder cannot be read.", checkout: "/Users/ada/code/platform", source: "url" } });
  expect(html).toContain('<strong class="ob-notice-title">Couldn’t check the cloned folder</strong><span class="ob-notice-body">platform was cloned to ~/code/platform. Retry checks it again without cloning.</span><span class="ob-notice-reason selectable">The project folder cannot be read.</span>');
  expect(html.match(/<div class="ob-notice-actions">.*?<\/div>/)?.[0]).toBe('<div class="ob-notice-actions"><button type="button" class="doan-button" data-ui-variant="panel" data-ui-size="sm" data-consent="">Retry</button></div>');
});

test("under the URL: a copy of another repository picked in the dialog offers Choose another folder only", () => {
  const html = screen({ phase: { kind: "clone", ...clone, inspectionId: "i" }, error: { code: "remote_mismatch", path: "/Users/ada/code/platform-old" } });
  expect(dialogOf(html)).toBeNull();
  expect(html).toContain("platform-old belongs to a different repository.");
  expect(html).toContain('<div class="ob-notice-actions"><button type="button" class="doan-button" data-ui-variant="panel" data-ui-size="sm">Choose another folder</button></div>');
  expect(html).not.toContain("Edit repository URL");
});

test("a URL match: the lead says the repository is on this Mac, or where to choose, and the small action is Use a copy on this Mac", () => {
  const roots = [{ path: "/Users/ada/code/platform/apps/b2e", registered: true }, { path: "/Users/ada/code/platform/apps/backoffice", registered: false }];
  const group = { worktreeRoot: "/Users/ada/code/platform", roots };
  const one = screen({ group, phase: { kind: "candidates", inspectionId: "i", url: URL, candidates: [{ path: roots[0]!.path, changes: [], ...group }], choice: roots[0]!.path } });
  expect(one).toContain('<h2 tabindex="-1">Already on your Mac</h2><p>This GitHub repository is on your Mac.</p>');
  expect(one).toContain('<div class="ob-roots ob-spaced"><h3 class="ob-field-label ob-roots-label"');
  expect(one).toContain('<p class="ob-path selectable">~/code/platform</p>');
  expect(one).toContain('>Use a copy on this Mac</button><button type="button" class="doan-button" data-ui-variant="subtle" data-ui-size="sm">Edit repository URL</button>');
  expect(one).not.toContain(">Choose another folder</button>");
  const two = screen({ group, phase: { kind: "candidates", inspectionId: "i", url: URL, candidates: [{ path: "/Users/ada/code/platform", changes: [] }, { path: "/Users/ada/work/platform-hotfix", changes: [] }], choice: "/Users/ada/code/platform", selected: { path: roots[0]!.path, changes: [], ...group } } });
  expect(two).toContain("<p>This GitHub repository is in 2 places on your Mac. Choose one.</p>");
  expect(two.match(/type="radio"/g)).toHaveLength(2);
});

test("after a download: the setup panel is the local one, and the clone result has no Doan files line", () => {
  const setup = screen({ phase: { kind: "setup", inspectionId: "i", url: URL, cloned: true, path: "/Users/ada/code/platform", changes: [".doan/config.json"] } });
  expect(setup).toContain('<h2 tabindex="-1">Add a project</h2>');
  expect(setup).not.toContain('id="ob-project-url"');
  expect(setup).toContain('<section class="ob-setup flat" aria-labelledby="ob-setup-title">');
  expect(setup).toContain("Separate folder");
  const roots = [{ path: "/Users/ada/code/platform/apps/b2e", registered: true }];
  const done = screen({ group: { worktreeRoot: "/Users/ada/code/platform", roots }, phase: { kind: "ready", root: roots[0]!.path } });
  expect(done).toContain("Doan found it in the repository you just cloned.");
  expect(done).not.toContain("already in Git");
});

test("Escape closes the dialog, Tab stays inside it, and a composing key is left alone", () => {
  const nodes = [0, 1, 2].map(() => ({ focus: vi.fn() }));
  const close = vi.fn();
  const key = (over: Record<string, unknown>) => ({ key: "Tab", shiftKey: false, nativeEvent: { code: "Tab", isComposing: false, keyCode: 9 }, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...over });
  const escape = key({ key: "Escape" });
  cloneDialogKey(escape, nodes, nodes[0], close);
  expect(close).toHaveBeenCalledOnce();
  expect(escape.preventDefault).toHaveBeenCalled();
  const forward = key({});
  cloneDialogKey(forward, nodes, nodes[2], close);
  expect(nodes[0]!.focus).toHaveBeenCalled();
  expect(forward.preventDefault).toHaveBeenCalled();
  cloneDialogKey(key({ shiftKey: true }), nodes, nodes[0], close);
  expect(nodes[2]!.focus).toHaveBeenCalled();
  cloneDialogKey(key({ key: "Escape", nativeEvent: { code: "Escape", isComposing: true, keyCode: 229 } }), nodes, nodes[0], close);
  expect(close).toHaveBeenCalledOnce();
});

test("focus: a closed dialog returns to Find repository; a cancelled folder panel returns to Change; a destination problem goes to its notice", () => {
  const find = { focus: vi.fn(), isConnected: true, matches: () => false };
  const change = { focus: vi.fn(), isConnected: true, matches: () => false };
  const alert = { focus: vi.fn(), isConnected: true, matches: () => false };
  const root = { querySelector: (selector: string) => selector.includes("data-find") ? find : selector.includes('role="alert"') ? alert : null };
  const st = (over: Partial<ProjectStepState>): ProjectStepState => ({ ...base, ...over });
  const input = { opened: null, asked: false, root, active: null, body: {}, heading: null, agentReady: true, busy: false };
  expect(projectFocusNode({ ...input, find: true, state: st({}) })).toBe(find);
  const plan = st({ phase: { kind: "clone", ...clone, inspectionId: "i" } });
  expect(projectFocusNode({ ...input, opened: { node: change, phase: "clone", error: null }, state: plan })).toBe(change);
  expect(projectFocusNode({ ...input, opened: { node: change, phase: "clone", error: null }, state: { ...plan, error: { code: "destination_exists" } } })).toBe(alert);
  // The dialog gone, focus fell to <body>: a cancel's status takes none, so Find repository does; a failure's notice does.
  expect(projectFocusNode({ ...input, state: st({ phase: { kind: "cloneCancelled", ...clone } }) })).toBe(find);
  expect(projectFocusNode({ ...input, state: st({ phase: { kind: "clone", ...clone, inspectionId: null }, error: { code: "clone_failed" } }) })).toBe(alert);
});

// POSTMORTEM 2026-12-06: macOS sends the Esc that cancelled a composition again as an ordinary keydown.
test("the Esc echoed after an IME composition leaves a child dialog open; the next Esc closes it", () => {
  const close = vi.fn(), keys = dialogKeys(close);
  const escape = (isComposing: boolean, keyCode: number) => {
    const event = { key: "Escape", nativeEvent: { code: "Escape", isComposing, keyCode }, preventDefault: vi.fn(), stopPropagation: vi.fn() };
    keys(event);
    return event;
  };
  escape(true, 229);
  const echo = escape(false, 27);
  expect(close).not.toHaveBeenCalled();
  expect(echo.preventDefault).toHaveBeenCalled();
  escape(false, 27);
  expect(close).toHaveBeenCalledOnce();
});

// Windows (Microsoft Korean IME): the composing keydown is "Process" with the physical key in code.
test("Windows: the Esc echoed after a composition leaves a child dialog open; the next Esc closes it", () => {
  const close = vi.fn(), keys = dialogKeys(close);
  const escape = (name: string, isComposing: boolean, keyCode: number) => {
    const event = { key: name, nativeEvent: { code: "Escape", isComposing, keyCode }, preventDefault: vi.fn(), stopPropagation: vi.fn() };
    keys(event);
    return event;
  };
  escape("Process", true, 229);
  escape("Escape", false, 27);
  expect(close).not.toHaveBeenCalled();
  escape("Escape", false, 27);
  expect(close).toHaveBeenCalledOnce();
});

test("Windows: the clone dialog's Esc echoed after a composition (keydown \"Process\") leaves it open; the next Esc closes it", () => {
  const nodes = [0, 1].map(() => ({ focus: vi.fn() }));
  const close = vi.fn();
  const key = (name: string, isComposing: boolean, keyCode: number) =>
    cloneDialogKey({ key: name, shiftKey: false, nativeEvent: { code: "Escape", isComposing, keyCode }, preventDefault: vi.fn(), stopPropagation: vi.fn() }, nodes, nodes[0], close);
  key("Process", true, 229);
  key("Escape", false, 27);
  expect(close).not.toHaveBeenCalled();
  key("Escape", false, 27);
  expect(close).toHaveBeenCalledOnce();
});
