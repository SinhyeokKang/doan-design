<h1 align="center">
  <img src="app/resources/icon-rounded.png" alt="" width="64" /><br />
  Doan
</h1>

<p align="center">
  <a href="https://github.com/SinhyeokKang/doan-design/releases/latest"><img src="https://img.shields.io/github/v/release/SinhyeokKang/doan-design?style=flat-square&color=7c3aed&label=release" alt="Latest release" /></a>
  <img src="https://img.shields.io/badge/license-Apache--2.0-7c3aed?style=flat" alt="License: Apache-2.0" />
  <img src="https://img.shields.io/badge/macOS-Apple%20silicon-7c3aed?style=flat-square" alt="Supported platform: macOS on Apple silicon" />
  <img src="https://img.shields.io/badge/Windows-x64-7c3aed?style=flat-square" alt="Supported platform: Windows x64" />
  <img src="https://img.shields.io/badge/Claude%20Code%20%C2%B7%20Codex%20%C2%B7%20Grok%20Build%20%C2%B7%20Antigravity%20%C2%B7%20Copilot-supported-7c3aed?style=flat-square" alt="Supported agent CLIs: Claude Code, Codex, Grok Build, Antigravity and GitHub Copilot" />
</p>

<p align="center">
  <strong>The agent draws; you view and point.</strong><br/>
  An app and CLI for macOS and Windows where Claude Code, Codex, Grok Build, Antigravity or GitHub Copilot writes design drafts as HTML canvases inside your code repo, and you talk to the agent about them, pointing at frames and elements.
</p>

<h3 align="center"><a href="https://github.com/SinhyeokKang/doan-design/releases/latest/download/Doan-macos-arm64.dmg"><ins>Download for macOS (Apple silicon)</ins></a> · <a href="https://github.com/SinhyeokKang/doan-design/releases/latest/download/Doan-windows-x64-setup.exe"><ins>Download for Windows (x64)</ins></a></h3>

<p align="center">
  <img src="docs/assets/readme/hero.png" alt="Doan: a canvas in the repo, open beside its conversation" width="960" />
</p>

## Why Doan

- **Design first, then let the agent build.** Doan is a design app made for vibe coding with agents. Settle the screens on a canvas before any code, and the agent implements a design you already agreed on: results become predictable, revision rounds shrink, and fewer tokens go to rework.
- **Drafts live in your repo.** A canvas is an HTML file next to the code, versioned with it unless you keep Doan's files out of Git, not a page in someone else's service that can shut down.
- **Every agent can read it.** Claude Code, Codex, Grok Build, Antigravity and GitHub Copilot read the same file through the same `doan` skill, with no upload step.
- **It knows your code.** Canvases use the repo's real token CSS, frames name the files that implement them, screen elements name the design-system component they reuse, and `doan check` flags convention, token and external-resource problems.
- **The agent can check its own work.** While Doan runs, it renders a frame with `doan render` and clicks through a prototype with `doan play`.
- **Point instead of describing.** Put the exact frame, element or spot into your message, and the agent gets it as an anchor.
- **Click through before you build.** Play a marked frame as a prototype in its own window and follow its links to the next screen.
- **Share without the repo.** Export a canvas as one HTML file that a reviewer opens in a browser.

## Features

<table>
<tr>
<td width="50%" valign="top">

### Canvases in your repo

<a href="docs/assets/readme/canvases.png"><img src="docs/assets/readme/canvases.png" alt="The color canvas of a design system split into token and component canvases" width="100%" /></a>

The agent writes each canvas as an HTML file in your repo, next to the code, with the repo's real tokens, and sorts canvases into folders as the project grows. The `document` preset draws the design system in `.doan/ds/`, one canvas per token group or component, and a screen element can name the component it reuses. The agent checks each canvas with `doan check`, and Doan reloads it as the file changes.

</td>
<td width="50%" valign="top">

### Talk on the canvas

<a href="docs/assets/readme/talk.png"><img src="docs/assets/readme/talk.png" alt="Frames, elements and a captured area as chips in a message" width="100%" /></a>

A canvas can have several conversations, and they all run at once. Send a frame, element or spot as an anchor chip, select several with Shift-click, or attach an image of an area of the board.

</td>
</tr>
<tr>
<td width="50%" valign="top">

### Inspect and measure

<a href="docs/assets/readme/inspect.png"><img src="docs/assets/readme/inspect.png" alt="The inspector beside a landing page, with an element's tokens" width="100%" /></a>

Select a frame or element and the inspector shows the sizes, colors and tokens the canvas sets on it. Hold Option to measure the distance to another element, and press ⌘F to find text on the board.

</td>
<td width="50%" valign="top">

### Prototypes

<a href="docs/assets/readme/prototype.png"><img src="docs/assets/readme/prototype.png" alt="A mobile flow playing in the prototype window, with its conversation beside it" width="100%" /></a>

The agent marks frames as prototypes and links them to each other. Play one in its own window, click through to the linked frames, and keep talking to the agent beside it.

</td>
</tr>
<tr>
<td width="50%" valign="top">

### Agent conversations

<a href="docs/assets/readme/conversations.png"><img src="docs/assets/readme/conversations.png" alt="Home, where a conversation starts with a project, an agent and a model" width="100%" /></a>

Start from Home with a project, an agent, a model and a permission mode. Queue messages while the agent works, hand the work to a new canvas conversation, and pick up the same session later. When you ask, the agent also runs Doan for you: it opens a canvas, exports it or tidies the sidebar.

</td>
<td width="50%" valign="top">

### Your agents, your accounts

<a href="docs/assets/readme/agents.png"><img src="docs/assets/readme/agents.png" alt="Five agents connected in Settings, with the usage popover open" width="100%" /></a>

Sign in to Claude Code, Codex, Grok Build, Antigravity and GitHub Copilot with their official logins, separate from your terminal's, and see account usage for Claude Code, Codex, Antigravity and GitHub Copilot.

</td>
</tr>
<tr>
<td width="50%" valign="top">

### Works with terminal agents

<a href="docs/assets/readme/terminal.png"><img src="docs/assets/readme/terminal.png" alt="An agent in the terminal running doan work, marked in Doan's sidebar" width="100%" /></a>

Doan sets up the `doan` command and skill for all five agents. A terminal agent marks its canvas with `doan work` and opens the result with `doan open`.

</td>
<td width="50%" valign="top">

### Export

<a href="docs/assets/readme/export.png"><img src="docs/assets/readme/export.png" alt="The agent exports a landing page canvas, open as one HTML file in a browser" width="100%" /></a>

Save a canvas as one HTML file that opens in a browser without Doan, the repo or a network, and send it to a reviewer, or ask the agent to export it. The file keeps the inspector and plays the prototypes. External URLs a canvas links still load from the internet.

</td>
</tr>
<tr>
<td width="50%" valign="top">

### MCP connectors

<a href="docs/assets/readme/mcp.png"><img src="docs/assets/readme/mcp.png" alt="Notion, Atlassian and Figma connectors in Settings" width="100%" /></a>

Claude Code, Codex and Grok Build conversations can use remote MCP servers — Notion, Atlassian, Figma or any HTTPS server — so the agent reads the spec behind a canvas. Antigravity can also reuse the URL servers you already set up for it, if you turn that on.

</td>
<td width="50%" valign="top">

### Design presets

<a href="docs/assets/readme/presets.png"><img src="docs/assets/readme/presets.png" alt="The design presets list above the Overview composer" width="100%" /></a>

Pick a design preset — shape, critique, harden, clarify and more — and the agent works with that brief. Presets are adapted from Impeccable.

</td>
</tr>
</table>

## The `doan` CLI

`doan` is what your agent uses to work with canvases. Doan links it into your agents' sessions when you open the app from Applications, and it ships inside the app. Every command takes `--json`, and every command except `onboarding` takes `--repo <path>`; everything except `active`, `onboarding`, `open`, `remove`, `render`, `play` and `export --webp` works without the app running.

| Command | What it does |
|---|---|
| `doan init` · `doan config` | Set up a repo for Doan: the token CSS canvases use, extra paths canvases may load, whether Doan's files go in Git, and the source repositories a separate Doan folder reads |
| `doan ls` | List the repo's canvases and design-system canvases with their frames |
| `doan check [<path>...]` | Check canvases for Doan's conventions, undefined tokens and external resources; with paths, report only the canvases those files affect |
| `doan active` | Read what you selected in the app: canvas, frame and element |
| `doan work start` · `update` · `done` | Show in the app that an agent is working on a canvas, and on which frame |
| `doan open <canvas> --frame <id>` | Open a canvas in the app, at a frame; with `--prototype`, play that frame alone in the prototype window |
| `doan remove` | Take this project out of Doan's list when you ask; its files and Git worktrees stay on disk |
| `doan render <canvas> --frame <id>` | Check a frame as temporary PNG tiles from the running app. Use `--element` for an element or `--prototype` for a marked frame at its viewport size |
| `doan play open <canvas> --frame <id>` | Start a hidden prototype session to follow links, interact with controls and render the resulting state |
| `doan export <canvas> -o <file>` | Save a canvas as one HTML file that opens in a browser; with `--frame <id> --prototype`, a file that plays that frame and the frames linked to it; with `--webp` and `--frame <id>` or `--element <doan-id>`, a 2× WebP image of that frame or element, rendered by the running app |
| `doan skill` · `doan design-skill [<id>]` | Print the guide agents follow, and the design presets |
| `doan onboarding` | Let an agent guide first-time setup or add a project later |

A typical agent turn:

```sh
doan work start .doan/canvases/tasks.html --json
doan work update .doan/canvases/tasks.html --frame approval --note "Update the approval frame" --json
# … the agent edits the canvas …
doan check .doan/canvases/tasks.html --json
doan work done .doan/canvases/tasks.html --json
# Only when the person asks to open it:
doan open .doan/canvases/tasks.html --frame approval --json
```

## Design presets

Twenty design briefs, adapted from [Impeccable](https://github.com/pbakaus/impeccable), that the agent follows for a focused pass. Pick one from the composer's Presets list or type `/` and its name; agents in a terminal read them with `doan design-skill <id>`.

| Group | Presets |
|---|---|
| Start | `context` gather design context · `shape` shape a feature · `document` document the design system · `extract` extract reusable patterns |
| Review | `critique` critique the design · `audit` check accessibility, responsiveness and theming |
| Refine | `polish` · `bolder` · `quieter` · `layout` · `typeset` · `colorize` |
| Content | `clarify` clarify copy · `distill` simplify · `harden` add real-world states · `onboard` design first use |
| Explore | `adapt` other contexts · `animate` purposeful motion · `delight` moments of delight · `generate` design alternatives |

## Supported agents

| Agent | Conversations in Doan | Terminal sessions (`doan` skill) | MCP connectors |
|---|---|---|---|
| Claude Code | ✓ | ✓ | ✓ |
| Codex | ✓ | ✓ | ✓ |
| Grok Build | ✓ | ✓ | ✓ |
| Antigravity | ✓ | ✓ | Reuses your own URL servers (opt-in) |
| GitHub Copilot | ✓ | ✓ | — |

Every agent runs through its installed CLI (Antigravity through `agy`), which first run offers to install or update. You can continue first run with one ready agent and connect the others later in Settings.

## Install

### Install on macOS

- macOS on Apple silicon.
- Download [`Doan-macos-arm64.dmg`](https://github.com/SinhyeokKang/doan-design/releases/latest/download/Doan-macos-arm64.dmg) from the [latest release](https://github.com/SinhyeokKang/doan-design/releases/latest), move Doan to Applications and open it. Each launch from Applications links the `doan` command and the skill for the five agents, with no setup screen; Settings > About shows anything that could not be set up.

### Install on Windows

- Windows x64.
- Download [`Doan-windows-x64-setup.exe`](https://github.com/SinhyeokKang/doan-design/releases/latest/download/Doan-windows-x64-setup.exe) from the [latest release](https://github.com/SinhyeokKang/doan-design/releases/latest) and run it. The installer isn't code-signed yet, so Windows SmartScreen may stop it: choose **More info**, then **Run anyway**. Doan installs for your user account, with no administrator prompt, and opens from the Start menu.
- Each launch of the installed copy adds the `doan` command to your user PATH and links the skill for the five agents. Terminals that were already open don't see the new PATH, so open a new one to use `doan`.

### First run and updates

- First run picks your buddy, signs in to your agents and adds a project: a local folder or a GitHub repository URL. Doan's files can live in the code repo or in a separate repository that links the code's checkouts.
- Doan updates itself. An installed copy (on macOS, the one in Applications) checks GitHub Releases at launch and every 6 hours, downloads a new version in the background, and installs it when you press Restart to Update or quit Doan. Settings > About shows the version, checks on demand and can turn automatic checks off.

## Example prompts

Ask your agent, in Doan or in a terminal:

- *"Draw the checkout flow as a Doan canvas: the default form, the card error and the receipt."*
- *"Use our tokens in `src/styles/tokens.css` for the canvas and run `doan check` before you finish."*
- *"Turn this Notion spec into a canvas, one frame per state."* (with the Notion MCP connector)
- *"Export the checkout canvas so I can send it to a reviewer."*

For the best drafts, **give the agent design context**: the repo's tokens and components, a screenshot of the screen as it is, or the spec behind it.

## Community & Support

Pull requests are paused for now; issues are welcome. Report bugs and suggest features in [GitHub Issues](https://github.com/SinhyeokKang/doan-design/issues). See [docs/CONTRIBUTING.md](./docs/CONTRIBUTING.md). Please read the [Code of Conduct](./docs/CODE_OF_CONDUCT.md), and report security issues as described in [docs/SECURITY.md](./docs/SECURITY.md).

## Developing

### Build from source

Requirements: macOS on Apple silicon, Node.js with npm (see `.node-version`), Go (see `go.mod`), and Xcode 26 or later for packaging (its `actool` compiles the app icon). The Windows installer is cross-built on a Mac too; there is no build on Windows.

```sh
npm --prefix app ci
(cd app && node -e "require('electron')")   # downloads the Electron binary once
go test ./... && npm --prefix app test      # Go and TypeScript tests
npm --prefix app run package                # unsigned app/dist/mac-arm64/Doan.app with the bundled CLI
```

To list a test repository’s canvases with the development CLI, run `go run ./cli/cmd/doan ls --repo <path> --json`. Development and verification commands are listed in [AGENTS.md](./AGENTS.md) 'Commands'.

### Documents

| Document | Contents |
|---|---|
| [docs/PRODUCT.md](./docs/PRODUCT.md) | Problem, users, scope, core loop, MVP — the source of truth for product decisions |
| [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) | Conventions, formats, rendering, CLI ↔ app, skills, stack — the source of truth for structure |
| [docs/BACKLOG.md](./docs/BACKLOG.md) | Open product questions, unverified surfaces, known defects |
| [docs/DESIGN.md](./docs/DESIGN.md) | Measured values of the app UI |
| [docs/DIRECTORY.md](./docs/DIRECTORY.md) | Directory layout |
| [docs/USABILITY-EVAL.md](./docs/USABILITY-EVAL.md) | How agents fare writing and reading Doan designs |
| [docs/POSTMORTEM.md](./docs/POSTMORTEM.md) | Pitfalls recorded from bugs and regressions |
| [AGENTS.md](./AGENTS.md) | How agents work in this repo |

## Background

Doan comes from building [malmoi](https://github.com/SinhyeokKang/malmoi) and [BugShot](https://github.com/SinhyeokKang/bugshot-2) with coding agents in 2026, where the design process itself kept getting in the way. Doan is built the same way: every screen of the app was drafted as a Doan canvas by Claude Code and Codex and reviewed in Doan before it was implemented, and those canvases are in this repo under [`.doan/canvases/`](./.doan/canvases/). The problems Doan answers, and the evidence behind them, are in [docs/PRODUCT.md §1](./docs/PRODUCT.md#1-problem).

## License

Copyright 2026 Sinhyeok Kang. Licensed under the Apache License 2.0 ([LICENSE](./LICENSE)); see [NOTICE](./NOTICE) for the attribution a redistribution must keep and for the Doan name and logo, which the license does not grant as trademarks.
