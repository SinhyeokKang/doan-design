import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { ProjectScreen, projectFocusNode, projectNotice, type ProjectScreenProps } from "./Onboarding";
import type { ProjectStepState } from "./projectStep";

// The page shares onboarding's Project screen, with its own heading and footer because it adds a project without wizard steps.
const noop = () => {};
const on: ProjectScreenProps["on"] = { back: noop, backToAgents: noop, chooseFolder: noop, chooseExisting: noop, setUrl: noop, find: noop, cancelInspect: noop, edit: noop,
  pickListed: noop, useListed: noop, pickCandidate: noop, select: noop, setUp: noop, changeDestination: noop, useExisting: noop, clone: noop, cancelClone: noop, complete: noop, retry: noop, setStorage: noop,
  newFolder: noop, chooseAnotherName: noop, useExistingFolder: noop, newFolderElsewhere: noop, chooseSeparateFolder: noop, useExistingSeparateFolder: noop, chooseSourceRepository: noop };
const base: ProjectStepState = { phase: { kind: "choose" }, url: "", inspectedUrl: null, error: null, listChoice: null };
const page = (state: Partial<ProjectStepState>, busy = false) => renderToStaticMarkup(<ProjectScreen use="addPage" headingId="add-page-title" state={{ ...base, ...state }} busy={busy} agentReady projects={["/Users/ada/code/doan"]} home="/Users/ada" urlValid={false} heading={noop} on={on} />);

const separateSetup: Partial<ProjectStepState> = {
  phase: { kind: "setup", inspectionId: "i", url: null, path: "/code/app", changes: [] }, storage: "separate",
};

test("the separate Doan folder has a group name and its refusal takes the focusable alert slot", () => {
  const viewed = { repositories: [{ remote: "acme/app", names: ["origin"] }], folder: "/Users/ada/code/doan", error: "/Users/ada/code/doan already has Doan files." };
  const html = page({ ...separateSetup, separate: viewed });
  expect(html).toContain('class="doan-panel source-folder" role="group" aria-label="Doan folder"');
  expect(html).toMatch(/role="alert" tabindex="-1"[^>]*>.*<code>~\/code\/doan<\/code> already has Doan files\./);
  const opener = node(), heading = node(), alert = node();
  const state: ProjectStepState = { ...base, ...separateSetup, separate: viewed };
  const at = (next: ProjectStepState, previous?: ProjectStepState["separate"]) =>
    projectFocusNode({ opened: { node: opener as never, phase: "setup", error: null, separateFailure: previous }, asked: false,
      root: root({ 'role="alert"': alert }) as never, active: heading as never, body: body as never, heading: heading as never, state: next, agentReady: true, busy: false });
  expect(at(state)).toBe(alert);
  expect(at(state, viewed)).toBe(opener);
  expect(at({ ...state, separate: { repositories: viewed.repositories } }, viewed)).toBe(opener);
});

test.each([true, false])("the setup collision notice offers recovery appropriate to directory=%s", directory => {
  const html = page({ ...separateSetup, separate: {
    repositories: [{ remote: "acme/app", names: ["origin"] }], folder: "/code/taken", collision: { path: "/code/taken", directory },
  } });
  expect(html).toContain('role="alert" tabindex="-1"');
  expect(html).toContain(">Choose another name</button>");
  expect(html.includes(">Use existing folder</button>")).toBe(directory);
  expect(html).toMatch(/disabled="" data-consent="">Add project/);
});
const cloning = { kind: "cloning", url: "https://github.com/acme/tokens", destination: "/Users/ada/code/tokens", operationId: "op", cancelling: false } as const;

test("the page heading is 'Add a project', named for the landmark, without Your projects", () => {
  const html = page({});
  expect(html).toContain('<div class="ob-heading"><h2 tabindex="-1" id="add-page-title">Add a project</h2><p>Start with a folder on your Mac, or a GitHub repository.</p></div>');
  expect(html).not.toContain("Your projects");
  expect(html).toContain("Use a folder on your Mac");
  expect(html).toContain(">New folder</button>");
});

test("the chooser, candidate, clone and setup footers offer Cancel and Add project", () => {
  const footer = (disabled: boolean, describedBy = "") => new RegExp(`<div class="ob-footer add-footer"><button type="button" class="doan-button" data-ui-variant="subtle">Cancel</button><button type="button" class="doan-button" data-ui-variant="prominent"${disabled ? ' disabled=""' : ""} data-consent=""${describedBy}>Add project<svg`);
  expect(page({})).toMatch(footer(true));
  const candidates = page({ phase: { kind: "candidates", inspectionId: "i", url: null, candidates: [{ path: "/w/a", changes: [] }, { path: "/w/b", changes: [] }], choice: "/w/a" } });
  expect(candidates).toMatch(footer(false));
  const clone = page({ phase: { kind: "clone", url: "https://github.com/acme/tokens", inspectionId: "i", destination: "/Users/ada/code/tokens" } });
  expect(clone).toMatch(footer(false, ' aria-describedby="ob-clone-storage-note"'));
  const setup = page({ phase: { kind: "setup", inspectionId: "i", url: null, path: "/w/a", changes: [".doan/config.json"] } });
  expect(setup).toMatch(footer(false));
  // The panel holds no submit of its own on the page.
  expect(setup).not.toMatch(/<section class="doan-panel ob-setup">[^]*data-consent=""[^]*<\/section>/);
  expect(page({ phase: { kind: "inspecting", url: "https://github.com/acme/tokens" }, url: "https://github.com/acme/tokens" }, true)).toMatch(footer(true));
  expect(page({ phase: { kind: "checking", path: "/w/a" } }, true)).toMatch(footer(true));
  for (const html of [page({}), candidates, clone, setup, page({ phase: { kind: "cloneCancelled", url: "https://github.com/acme/tokens", destination: "/Users/ada/code/tokens" } })])
    expect(html).not.toMatch(/Use this folder|Clone and add|Set up and add/);
});

test("on the setup panel Add project is the consent, described by the git init line under Keep out of Git", () => {
  const setUp = vi.fn();
  const NEW_REPO: ProjectStepState["phase"] = { kind: "setup", inspectionId: "i-7", url: null, path: "/w/new", changes: [".doan/canvases/", ".doan/config.json", ".git/", ".git/info/exclude"], storage: "local" };
  const tree = <ProjectScreen use="addPage" state={{ ...base, storage: "local", phase: NEW_REPO }} busy={false} agentReady projects={[]} home={null} urlValid={false} heading={noop} on={{ ...on, setUp }} />;
  const html = renderToStaticMarkup(tree);
  expect(html).toContain('<p class="ob-provider-help storage-git-init" id="ob-setup-git-init">');
  expect(html).toMatch(/<div class="ob-footer add-footer"><button[^>]*>Cancel<\/button><button type="button" class="doan-button" data-ui-variant="prominent" data-consent="" aria-describedby="ob-setup-git-init">Add project<svg/);
  // Include in Git chosen: no line, no description.
  expect(page({ storage: "repo", phase: NEW_REPO })).not.toContain('aria-describedby="ob-setup-git-init"');
});

// A cancelled clone's Add project clones again, so its notice drops Retry.
test("a cancelled clone on the page offers Choose local folder in its notice and enables Add project", () => {
  const html = page({ url: "https://github.com/acme/tokens", phase: { kind: "cloneCancelled", url: "https://github.com/acme/tokens", destination: "/Users/ada/code/tokens" } });
  expect(html).toMatch(/<div class="doan-notice ob-project-notice" role="status" tabindex="-1"><svg[^>]*>.*?<\/svg><span class="ob-notice-text selectable">Cloning was cancelled\. Choose a folder or try again\.<\/span><div class="ob-notice-actions"><button type="button" class="doan-button" data-ui-variant="panel" data-ui-size="sm">Choose local folder<\/button><\/div><\/div>/);
  expect(html).not.toContain(">Retry</button>");
  expect(html).toMatch(/data-ui-variant="prominent" data-consent="">Add project<svg/);
});

test("a local folder's setup places Change app folder on the row in both entry points", () => {
  const setup: Partial<ProjectStepState> = { phase: { kind: "setup", inspectionId: "i", url: null, path: "/w/a", changes: [] } };
  expect(page(setup)).toContain('aria-label="Change app folder">Change</button>');
  expect(page(setup)).toContain('</section><div class="ob-footer add-footer">');
  const firstRun = renderToStaticMarkup(<ProjectScreen state={{ ...base, ...setup }} busy={false} agentReady projects={[]} home={null} urlValid={false} heading={noop} on={on} />);
  expect(firstRun).toContain("Set up and continue");
  expect(firstRun).toContain('aria-label="Change app folder">Change</button>');
  expect(firstRun).not.toContain("Choose another folder");
});

// a setup error whose recovery already offers Choose another folder does not repeat it underneath.
test("a failed local setup shows Choose another folder once, in its recovery", () => {
  for (const code of ["init_failed", "config_invalid"] as const) {
    const html = page({ phase: { kind: "setup", inspectionId: "i", url: null, path: "/w/a", changes: [] }, error: { code } });
    expect(html.match(/Choose another folder/g)).toHaveLength(1);
    expect(html).not.toContain("ob-small-action");
  }
});

test("selecting and cloning have no footer; cloning says why the page cannot be left", () => {
  expect(page({ phase: { kind: "selecting", path: "/w/a" } }, true)).not.toContain("ob-footer");
  const html = page({ phase: cloning }, true);
  expect(html).not.toContain("ob-footer");
  expect(html).toContain('<p class="ob-fine">Stay on this page until the clone finishes, or cancel it.</p>');
  expect(page({ phase: { ...cloning, cancelling: true } }, true)).not.toContain("ob-footer");
});

test("the inline Cancel of a repository check is named apart from the footer Cancel", () => {
  const html = page({ phase: { kind: "inspecting", url: "https://github.com/acme/tokens" }, url: "https://github.com/acme/tokens" }, true);
  expect(html).toContain('<button type="button" class="doan-button" data-ui-variant="subtle" data-ui-size="sm" aria-label="Cancel check">Cancel</button>');
  expect(html).toContain('<div class="ob-footer add-footer"><button type="button" class="doan-button" data-ui-variant="subtle">Cancel</button>');
});

test("every error code shows first run's copy; the page never shows the no-agent notice", () => {
  for (const code of ["project_unavailable", "remote_mismatch", "init_failed", "config_invalid", "git_missing", "destination_exists", "clone_failed"] as const) {
    // Commands in a notice read as code chips; the words are first run's.
    const html = page({ phase: { kind: "choose" }, error: { code } }).replace(/<\/?code>/g, "");
    expect(html).toContain(projectNotice(code, undefined, null).body);
  }
  expect(page({ phase: { kind: "choose" }, error: { code: "no_ready_agent" } })).not.toContain("Back to agents");
});

test("a refused drop's notice sits under the card as an alert", () => {
  const html = renderToStaticMarkup(<ProjectScreen use="addPage" state={base} busy={false} agentReady projects={[]} home={null} urlValid={false} heading={noop} on={on}
    drop={{ notice: "Drop one folder at a time.", allowed: () => true, started: noop, dropped: noop }} />);
  // The page sits on the white home panel, so its notice keeps the inset fill; first run's overlay takes the panel.
  expect(html).toMatch(/New folder<\/button><\/div><\/div><div class="doan-notice error ob-project-notice ob-drop-notice" role="alert" tabindex="-1"><svg[^>]*>.*?<\/svg><span class="ob-notice-text selectable">Drop one folder at a time\.<\/span><\/div>/);
});

test("first run's Project step takes the same card drop", () => {
  const html = renderToStaticMarkup(<ProjectScreen state={base} busy={false} agentReady projects={[]} home={null} urlValid={false} heading={noop} on={on}
    drop={{ notice: "Only folders can be added.", allowed: () => true, started: noop, dropped: noop }} />);
  expect(html).toContain("Choose your project");
  expect(html).toMatch(/New folder<\/button><\/div><\/div><div class="doan-notice error doan-panel ob-project-notice ob-drop-notice" role="alert" tabindex="-1">.*?<span class="ob-notice-text selectable">Only folders can be added\.<\/span>/);
});

// The shared focus hook's decision; the page and first run pass their own scene root.
interface Fake { isConnected: boolean; disabled: boolean; matches(selector: string): boolean; focus(): void; closest?(): null; dataset?: Record<string, string> }
const node = (over: Partial<Fake> = {}): Fake => { const n: Fake = { isConnected: true, disabled: false, matches: s => s === ":disabled" ? n.disabled : false, focus: vi.fn(), dataset: {}, ...over }; return n; };
function root(found: Record<string, Fake | null>) { return { querySelector: (selector: string) => Object.entries(found).find(([key]) => selector.includes(key))?.[1] ?? null }; }
const body = node();
test("focus: a closed folder sheet hands focus back to its button, else the alert, the status or the first action", () => {
  for (const use of ["page", "onboarding"]) {
    const opener = node(), heading = node(), alert = node(), status = node(), action = node();
    const scene = root({ 'role="alert"': alert, 'role="status"': status, "button:not(:disabled)": action });
    const at = (state: ProjectStepState, over: Partial<Parameters<typeof projectFocusNode>[0]> = {}) =>
      projectFocusNode({ opened: null, asked: false, root: scene as never, active: body as never, body: body as never, heading: heading as never, state, agentReady: true, busy: false, ...over });
    expect(at(base, { opened: { node: opener as never, phase: "choose", error: null } }), use).toBe(opener);
    // The screen changed while the sheet was open: the button is not where the person is any more.
    expect(at({ ...base, phase: { kind: "checking", path: "/w/a" } }, { opened: { node: opener as never, phase: "choose", error: null } })).toBe(status);
    expect(at({ ...base, error: { code: "project_unavailable" } })).toBe(alert);
    expect(at({ ...base, phase: cloning })).toBe(status);
    expect(at(base)).toBe(action);
    // Focus the person holds is never moved.
    expect(at(base, { active: node() as never })).toBeNull();
    expect(at(base, { root: root({}) as never })).toBe(heading);
  }
});

// The page's CSS lives in styles.css (POSTMORTEM 2026-10-25 'Production CSS extraction concealed missing
// development styles').
test("the panel scrolls whole, the card holds its drop target, and the lock takes the disabled ink", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
  expect(css).toMatch(/\.add-panel \{ display: flex; flex-direction: column; overflow-x: hidden; overflow-y: auto; overscroll-behavior: contain;/);
  expect(css).toMatch(/\.ob-local-option \{ position: relative;/);
  expect(css).toMatch(/\.drop-target \{ position: absolute; inset: 0;[^}]*outline: 2px dashed var\(--text-accent\);/);
  for (const selector of ['.shell-modes button[aria-disabled="true"]', '.shell-search[aria-disabled="true"]', '.shell-side .row[aria-disabled="true"]', '.shell-history .doan-icon-button[aria-disabled="true"]', '.doan-menu-item[aria-disabled="true"]'])
    expect(css).toMatch(new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[^{]*\\{ color: var\\(--text-disabled\\); cursor: default; \\}`));
  for (const source of ["./AddProjectsPage.tsx", "./Onboarding.tsx"]) expect(readFileSync(new URL(source, import.meta.url), "utf8")).not.toMatch(/import .*\.css/);
});

// The page's shared Project screen uses first run's 14/20 body text with plain numerals; the panel otherwise
// inherits the app body's 13px/normal and tabular numerals.
test("the page panel sets first run's body text and clips sideways", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
  const rule = /\.add-panel \{([^}]*)\}/.exec(css)?.[1] ?? "";
  for (const declaration of ["overflow-x: hidden;", "overflow-y: auto;", "font-size: var(--type-body-sm-size);", "line-height: var(--type-body-sm-line-height);", "font-variant-numeric: normal;"])
    expect(rule).toContain(declaration);
});

// A locked menu item gets no highlight fill and disabled ink; the selected worktree keeps its fill and check,
// and a busy row (a running list Retry) keeps its highlight.
test("locked project-menu items get no highlight fill and disabled ink on their icon and path", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
  expect(css).toContain('.doan-menu-item[aria-disabled="true"]:not([aria-current="true"], [aria-busy="true"]):is([data-highlighted], [data-state="open"]) { background: transparent; }');
  expect(css).toContain('.shell-project-menu .doan-menu-item[aria-disabled="true"] > svg:first-child, .shell-worktree[aria-disabled="true"] small { color: var(--text-disabled); }');
});

test("focus: the drop notice is never the alert focus goes to", () => {
  const dropNotice = node(), error = node(), heading = node();
  const scene = { querySelector: (selector: string) => !selector.includes('role="alert"') ? null : selector.includes(":not(.ob-drop-notice)") ? error : dropNotice };
  for (const _use of ["page", "onboarding"])
    expect(projectFocusNode({ opened: null, asked: false, root: scene as never, active: null, body: body as never, heading: heading as never, state: { ...base, error: { code: "remote_mismatch" } }, agentReady: true, busy: false })).toBe(error);
});

// The "Doan files" card sits above the button, or the fact for a project already kept out of Git; on the clone
// screen it sits under Save to, disabled while the clone runs.
test("the setup panel offers where the Doan files go, or says the project already keeps them out of Git", () => {
  const setup = (over: object, state: Partial<ProjectStepState> = {}) => page({ phase: { kind: "setup", inspectionId: "i", url: null, path: "/w/a", changes: [".doan/canvases/", ".doan/config.json", ".gitattributes"], ...over }, ...state });
  const html = setup({});
  expect(html).toMatch(/<div class="ob-field-label storage-label" id="ob-setup-storage-label">Doan files<\/div><div role="radiogroup" aria-labelledby="ob-setup-storage-label" class="doan-panel ob-provider-list storage-list">/);
  expect(html).toContain('<input type="radio" name="ob-setup-storage" checked=""/>');
  expect(html).toContain("<strong>Include in Git</strong><span>Git tracks these files. Commit them so your team gets your canvases and settings.</span>");
  expect(html).toContain("<strong>Keep out of Git (this Mac only)</strong><span>These files stay in this worktree on this Mac; other worktrees and Macs don’t get them. Git ignores them, so <code>git worktree remove</code> or <code>git clean -x</code> deletes them. To show someone a canvas, use Export in the canvas menu.</span>");
  expect(html.indexOf("Doan files")).toBeLessThan(html.indexOf("Add project"));
  const local = setup({}, { storage: "local" });
  expect(local.match(/<input type="radio" name="ob-setup-storage"( checked="")?\/>/g)).toEqual(['<input type="radio" name="ob-setup-storage"/>', '<input type="radio" name="ob-setup-storage" checked=""/>']);
  const kept = setup({ changes: [".doan/canvases/", ".doan/config.json"], storage: "local" });
  expect(kept).toContain('<div class="doan-panel ob-provider-list"><div class="ob-provider"><div class="ob-provider-label"><strong>Keep out of Git (this Mac only)</strong><span>This project already keeps its Doan files out of Git in every worktree. Change it in Project Settings.</span></div></div></div>');
  expect(kept).not.toContain('type="radio"');
});

test("a refused local setup says why in the panel's notice, with the choice still there", () => {
  const html = page({ storage: "local", phase: { kind: "setup", inspectionId: "i", url: null, path: "/w/a", changes: [".doan/canvases/", ".doan/config.json", ".git/info/exclude"], storage: "local" }, error: { code: "local_not_git" } });
  expect(html).toContain("This folder isn’t a Git repository, so Doan can’t keep its files out of Git. Choose Include in Git, or run <code>git init</code> here first.");
  expect(html).toContain('<input type="radio" name="ob-setup-storage" checked=""/>');
  expect(page({ phase: { kind: "setup", inspectionId: "i", url: null, path: "/w/a", changes: [] }, error: { code: "local_exclude_failed" } }))
    .toContain("Couldn’t add Doan’s lines to <code>.git/info/exclude</code>, so nothing was set up. Make sure the repository’s Git metadata and its exclude file can be read and written, then retry.");
});

// While the clone runs the choice is aria-disabled, not disabled, so a radio focused when the clone starts keeps focus
// (DESIGN 'Unavailable but focusable').
test("the clone screen asks under Save to, and keeps the choice unavailable but focusable while the clone runs", () => {
  const clone = page({ storage: "local", phase: { kind: "clone", url: "https://github.com/acme/tokens", inspectionId: "i", destination: "/Users/ada/code/tokens" } });
  expect(clone).toContain('Change</button></div><div class="ob-field-label ob-spaced" id="ob-clone-storage-label">Doan files</div><div role="radiogroup"');
  expect(clone.indexOf("Use a copy on this Mac")).toBeLessThan(clone.indexOf("Save to"));
  expect(clone).not.toContain("Already have this repository?");
  expect(clone).toContain('<input type="radio" name="ob-clone-storage" checked=""/>');
  const running = page({ storage: "local", phase: cloning }, true);
  expect(running).toContain('<input type="radio" aria-disabled="true" name="ob-clone-storage" checked=""/>');
  expect(running).toContain('<input type="radio" aria-disabled="true" name="ob-clone-storage"/>');
});

// After a clone landed, a storage or setup failure is told in main's words, which say the clone stayed.
test("a clone that landed but whose storage failed says so on the clone screen", () => {
  const message = "The repository was cloned and added, but Doan couldn’t keep its files out of Git, so they stay in Git for now. Choose Keep out of Git in its Project Settings to try again.";
  for (const code of ["local_exclude_failed", "local_not_git", "init_failed"] as const) {
    const html = page({ storage: "local", phase: { kind: "clone", url: "https://github.com/acme/tokens", inspectionId: null, destination: "/Users/ada/code/tokens" }, error: { code, message } });
    expect(html, code).toContain(message);
    expect(html, code).not.toContain("nothing was set up");
  }
});

// A failure after a sheet goes to its notice; a sheet opened from a notice's button and cancelled returns to
// that button while the notice stays, else to the card's Choose folder.
test("focus: an error after a sheet goes to the notice; a cancelled sheet from a notice's button returns to it, else to Choose folder", () => {
  const opener = node(), heading = node(), alert = node(), card = node(), action = node();
  const scene = root({ ".ob-local-option": card, 'role="alert"': alert, "button:not(:disabled)": action });
  const at = (state: ProjectStepState, opened: Parameters<typeof projectFocusNode>[0]["opened"]) =>
    projectFocusNode({ opened, asked: false, root: scene as never, active: body as never, body: body as never, heading: heading as never, state, agentReady: true, busy: false });
  const failure = { code: "project_unavailable" as const, source: "folder" as const };
  // Choose folder (no notice before) picked a folder that failed on the same screen.
  expect(at({ ...base, error: failure }, { node: opener as never, phase: "choose", error: null })).toBe(alert);
  // Change on the clone screen, and a radio whose new plan failed, the same.
  const clone = { kind: "clone", url: "u", inspectionId: null, destination: "/d" } as const;
  expect(at({ ...base, phase: clone, error: { code: "destination_exists" } }, { node: opener as never, phase: "clone", error: null })).toBe(alert);
  // The notice's own Choose folder opened the sheet and it was cancelled: the same notice stays, so focus goes back.
  expect(at({ ...base, error: failure }, { node: opener as never, phase: "choose", error: failure })).toBe(opener);
  // A new failure of the same code is a new notice.
  expect(at({ ...base, error: { ...failure } }, { node: opener as never, phase: "choose", error: failure })).toBe(alert);
  // The notice that held the button went away meanwhile: the card's Choose folder on the choose screen.
  const gone = node({ isConnected: false });
  expect(at(base, { node: gone as never, phase: "choose", error: failure })).toBe(card);
});

// Add project consents, so recovery never puts focus on it.
test("focus: lost focus on a page step never lands on Add project", () => {
  const consent = node({ matches: (s: string) => s === "[data-consent]" });
  const heading = node();
  const scene = root({ "button:not(:disabled)": consent });
  const candidates: ProjectStepState = { ...base, phase: { kind: "candidates", inspectionId: "i", url: null, candidates: [{ path: "/w/a", changes: [] }], choice: "/w/a" } };
  expect(projectFocusNode({ opened: null, asked: false, root: scene as never, active: null, body: body as never, heading: heading as never, state: candidates, agentReady: true, busy: false })).toBe(heading);
});

// A folder chosen from a cancelled clone's notice can fail its check: its alert replaces the cancelled status,
// with its own recoveries, focused, and Add project off while it shows.
test("after a cancelled clone, a chosen folder's failure shows its own alert instead of the cancelled status", () => {
  const url = "https://github.com/acme/tokens";
  const cancelled = { kind: "cloneCancelled", url, destination: "/Users/ada/code/tokens" } as const;
  const mismatch = page({ url, phase: cancelled, error: { code: "remote_mismatch", path: "/Users/ada/code/other", source: "folder" } });
  expect(mismatch).toMatch(/<div class="doan-notice error stacked ob-project-notice" role="alert" tabindex="-1"><svg[^>]*>.*?<\/svg><span class="ob-notice-text selectable">other belongs to a different repository\.<\/span><div class="ob-notice-actions"><button type="button" class="doan-button" data-ui-variant="panel" data-ui-size="sm">Edit repository URL<\/button><button type="button" class="doan-button" data-ui-variant="panel" data-ui-size="sm">Choose another folder<\/button><\/div><\/div>/);
  expect(mismatch).not.toContain("Cloning was cancelled");
  expect(mismatch).not.toContain('role="status"');
  // Edit repository URL is the notice's, so the screen does not repeat it.
  expect(mismatch.split(">Edit repository URL</button>").length - 1).toBe(1);
  expect(mismatch).toMatch(/data-ui-variant="prominent" disabled="" data-consent="">Add project<svg/);
  const gone = page({ url, phase: cancelled, error: { code: "project_unavailable", source: "folder" } });
  expect(gone).toMatch(/role="alert" tabindex="-1"><svg[^>]*>.*?<\/svg><span class="ob-notice-text selectable">This folder is no longer available\. Choose it again or select another folder\.<\/span><div class="ob-notice-actions"><button type="button" class="doan-button" data-ui-variant="panel" data-ui-size="sm">Choose folder<\/button><\/div>/);
  expect(gone).not.toContain("Cloning was cancelled");
});

test("focus: a failure after a sheet opened from the cancelled clone's notice goes to the new alert", () => {
  const opener = node(), heading = node(), alert = node(), action = node();
  const scene = root({ 'role="alert"': alert, "button:not(:disabled)": action });
  const cancelled = { kind: "cloneCancelled", url: "u", destination: "/d" } as const;
  expect(projectFocusNode({ opened: { node: opener as never, phase: "cloneCancelled", error: null }, asked: false, root: scene as never, active: heading as never, body: body as never,
    heading: heading as never, state: { ...base, phase: cancelled, error: { code: "remote_mismatch", source: "folder" } }, agentReady: true, busy: false })).toBe(alert);
});
