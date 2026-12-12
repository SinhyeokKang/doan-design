# Directory layout

Where things live, one entry per directory. File-level detail is in the code; rules and boundaries are in [ARCHITECTURE.md](./ARCHITECTURE.md).

## Root

- `go.mod`, `go.sum`: the root Go module. `.node-version`: the Node version for local runs and CI.
- `LICENSE`, `NOTICE`, `README.md`, `AGENTS.md`; `.gitattributes`: `.doan/**` as linguist documentation.
- `.agents/skills/<name>/`: development skills (source); `.claude/skills/<name>` are symlinks to them. `verify/scripts/` holds the shared gate (`verify.mjs`) and its tests.
- `.claude/settings.json`: Claude Code settings, including the response-style `UserPromptSubmit` hook.
- `.github/`: issue forms (`ISSUE_TEMPLATE/`), the pull request template and `workflows/` (the CI gate, the signing workflows, the Pages deploy and the guard that closes outside pull requests into `main`).
- `docs/`: product, architecture and working documents; `docs/features/<slug>/` holds active feature plans, audit reports and chain files.
  - `design/`: the measured screen sections, one file per screen group; `docs/DESIGN.md` is their index.
  - `postmortem/`: postmortem entries, one file per month; `docs/POSTMORTEM.md` is their index.
  - `usability-eval/`: `/agent-eval` rounds, one file per month; `docs/USABILITY-EVAL.md` holds the loop and the issue list.
- `docs/assets/readme/`: the README's feature images, exported from the frames of `.doan/canvases/09-public/readme-features.html`.
- `web/`: the landing site deployed to doan.design; `assets/` holds its images, fonts and copied stylesheets.
- `.scratch/`: ignored experiments, probe scripts and evidence.

## CLI (Go)

- `cli/cmd/doan/`: the `doan` binary; `main` only calls `cli.Run`.
- `cli/internal/cli/`: command dispatch, flags, envelopes and exit codes, command bodies, the embedded `doan skill` guide (`skill.md`), the app socket clients (`active`, `work`, `open`, `remove`, `onboarding`) and shell check session records.
- `cli/internal/designskill/`: the embedded design presets — `catalog.json`, `presets/`, `notices/` — and their loader; `SOURCES.md` maps upstream sources to presets and is not embedded.
- `cli/internal/repo/`: repo discovery, config, storage mode, device-local source links, path resolution, canvas listing, the serving scope, read-only Git metadata, and the `git init` (with rollback) that `--git-init` runs.
- `cli/internal/canvas/`: the pure HTML canvas model and CSS scanner. Its `testdata/` directory holds the CSS scanner golden fixture.
- `cli/internal/check/`: the pure `doan check` rules.
- `cli/internal/export/`: the `doan export` pipeline — local references resolved against the serving scope, HTML and CSS rewritten into data, the size cap and the viewer page assembly (`ARCHITECTURE.md` §3 'Exported canvas and viewer').
  - `viewer/`: the embedded page files of the exported canvas viewer and the exported prototype player, with its documents panel and the document renderer and mermaid bundles that `app/scripts/docViewerBundle.mjs` generates (`ARCHITECTURE.md` §3 'Exported canvas and viewer' 'Documents'); `app/src/main/exportViewer.test.ts` pins their copies of app code.
  - `exporttest/`: seed repository fixtures that only tests import.
- `cli/internal/thumbnail/`: the project image — the shared thumbnail root, the image header checks, decoding, orientation, centre crop and resize, and the atomic write and clear behind `doan config --thumbnail` (`ARCHITECTURE.md` §12 'Project image').
  - `testdata/`: CMYK JPEG and WebP decoding fixtures copied from Go and `golang.org/x/image`; its `README` names their origin and license.
- `cli/internal/formats/`: Go validation.

## Shared formats

- `schema/`: JSON Schema sources for every shared format; `embed.go` embeds them for Go.
- `schema/fixtures/<format>/`: shared inputs and expected results for Go and TypeScript tests, including valid and invalid format examples.
  - `control-auth-v1/`: private app-control proxy authentication request/reply cases shared by both validators.
  - `config-v2/`: project configuration fixtures for one linked source and virtual source paths.
  - `git-remote/`: shared remote identity, config include and worktree cases for both Git config readers.
  - `app-socket-v15/`, `app-socket-v16/`: valid and invalid requests and replies of the `active` reply with `doc` and of `open --doc`, read by both validators and the eval's fake app.
  - `doc-ref/`: `cases.json`, the `doan:doc` meta paths Go resolves and the Markdown link hrefs TypeScript resolves, with the document size limit both hold.

## App (Electron + TypeScript)

- `app/`: the npm project, build and test configuration (`package.json` also carries the electron-builder settings), `components.json` (shadcn), `.npmrc` (exact pins) and `.oxlintrc.json` (lint configuration).
- `app/scripts/`: packaging, the release checks the signing workflows, `/tester-build` and `/release` run, and the buddy motion golden generators. `app/resources/`: the packaged app icon source, the buddy Dock icons (`buddy-icons/`), the installer disk background and the signing entitlements.
- `app/src/main/`: the Electron main process (`index.ts` is the entry) — window, menus, IPC, local server wiring, folder lifecycle, CLI runner, persistence and notifications. Subdirectories:
  - `agentAuth/`: Doan-owned agent sign-in, vault, profiles and provider usage reads, with usage and metadata `fixtures/`.
  - `agentSetup/`: launch-time agent setup for sessions outside Doan.
  - `conversation/`: the agent conversation backend (runners, admission, store, IPC) and its protocol `fixtures/`.
  - `document/`: canvas document evidence and the shared object guard.
  - `mcpConnectors/`: MCP connectors for Claude Code and Codex — the server list and pending-logout files, the provider MCP commands (Claude's sign-in in a pty), status and logout rules, the Codex startup and approval rules, IPC, and provider-output `fixtures/`.
  - `onboarding/`: first run and the session shared with the Add Projects page, clone, the skill stub `SKILL.md`, and completion-record and earlier-stub `fixtures/`.
  - `playSession/`: agent play sessions — hidden prototype play windows, their actions, untrusted canvas answers and lifetime (`playWindow.ts` is the Electron shell; the other modules are Electron-free).
  - `prototype/`: the prototype window's Electron-free contract — the mark, playability, window fit, targets, request validation, the lifecycle transitions and their controller, history and the IPC types, and the prototype window's conversation scope and the relays and reports it shares with main — which the renderer also imports.
  - `serve/`: the local canvas server and the document page's routes, CSP and bundle table.
  - `update/`: in-app updates — pure eligibility, schedule, state, error and view rules the renderer shares, and the electron-updater service (only `app/src/main/update/service.ts` drives the updater).
- `app/src/docPage/`: the source of the document page that the panel's sandboxed iframe loads — its renderer (markdown and mermaid, also bundled into exported files), find, script, message protocol and stylesheet, and the build plugin that bundles them into main (`ARCHITECTURE.md` §3 'Document page'); it imports only pure main modules (`main/docMarkdown.ts`, `main/canvasScript.ts`'s find functions).
- `app/src/preload/`: the main window's `window.doan` API and the prototype window's `window.doanPrototype`.
- `app/src/renderer/`: the React renderer (`main.ts` is the entry, `App.tsx` the root) — screens, the canvas controller, the conversation UI, pure view rules with their tests; `prototype/` the prototype window's UI (its page is `prototype.html`, beside `index.html`), `ds/` the design-system CSS and checks, `components/ui/` shadcn components, `public/` static assets (fonts, provider and MCP preset marks, `doany/` and `buddies/` buddy files).
- `app/src/formats/`, `app/src/restore/`: pure modules shared by main and renderer (TypeScript format validation, UI-state restore planning).
- `app/src/platform/`: the platform labels and key rules main and renderer share (`labels.ts`: shortcut labels, primary modifier, word delete, device and file-manager names, path basenames); with `app/src/main/platform.ts` and `app/src/main/windowsPath.ts` it is the platform layer (ARCHITECTURE §7 'Windows platform layer').
- `app/src/brand/`: test-only product-name checks (Go counterpart in `cli/internal/cli/brand_test.go`).
- `app/runtime/`: reusable support for focused real-Electron probes (isolation, cleanup, real-state fingerprints, native helpers) and the real-DOM Electron harness app Vitest's injected-script drift tests run in, with Node tests in the shared gate.

## Design canvases

- `.doan/canvases/`: design drafts grouped by the surface where the change appears.
  - `00-upcoming/`: drafts awaiting implementation, including confirmed designs.
  - `01-shell/`: Home, the sidebar, search and worktree navigation.
  - `02-projects/`: first run, adding projects, project settings and recovery.
  - `03-canvas/`: the canvas board, selection, inspector and work notices.
  - `04-conversation/`: conversation lists, threads, turn activity and questions.
  - `05-composer/`: message entry, attachments, chips, agent controls and the send queue.
  - `06-prototype-export/`: prototype playback and exported viewers.
  - `07-settings/`: app settings, agent connections, usage and updates.
  - `08-buddy/`: buddy artwork, selection and motion.
  - `09-public/`: landing pages, README feature illustrations and the Product Hunt gallery.
  - `10-reviews/`: cross-screen audit findings and grouped UI fixes.
- `.doan/ds/`: design-system canvases, one per token group, shared component or shared surface.
  - `01-foundations/`: design tokens.
  - `02-controls/`: interactive controls and indicators.
  - `03-surfaces/`: containers, menus and overlays.
  - `04-feedback/`: notices, errors and toasts.
  - `05-patterns/`: shared flows and dialogs.
  - `06-shell/`: window layout and sidebar elements.
  - `07-brand/`: buddy identity and artwork.
- `.doan/assets/`: canvas-only assets (shared canvas styles, provider and MCP server marks, installer icons, Doany sources, fonts).
  - `buddies/`: the buddies' sources (cards, transparent stills and layers, contact shadows, painter GIFs, generation prompts), the shared eye, the group photo, and the motion drafts the app's goldens come from; rig numbers and provenance in its `README.md`.
- `.doan/seen/`: legacy canvas read-state records used to migrate existing projects to app-local storage.
- `.doan/config.json`: token CSS and extra serve paths for this repo.

## Agent evaluation

- `eval/run.ts`: real rounds and `--self-test`; `eval/lib/`: workspace isolation, agent and judge commands, the fake app socket, checks and records, with tests and recorded agent-output `fixtures/`. The `fixtures/dispatch/` images are packaged render and play captures for the fake socket.
- `eval/scenarios/<id>/`: one fixed scenario each (prompt, rubric, checks, fixtures); `_example` is self-test only; tests beside them cover scenario checks.
- `eval/control/`: `/control-eval` runner (`run.ts`, `runner/` for the eval profile, app launch, turn driver and cleanup) and its pure modules with tests, `scenarios/C<n>/` (one fixed scenario each: `scenario.json`, rubric, checks) and scrubbed turn `fixtures/` for `--self-test`.
