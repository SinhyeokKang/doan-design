<h1 align="center">
  <img src="web/assets/apple-touch-icon.png" alt="" width="64" /><br />
  <a href="https://doan.design">Doan</a>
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

<h3 align="center">Download for<br/><a href="https://github.com/SinhyeokKang/doan-design/releases/latest/download/Doan-macos-arm64.dmg"><ins>macOS (Apple silicon)</ins></a> · <a href="https://github.com/SinhyeokKang/doan-design/releases/latest/download/Doan-windows-x64-setup.exe"><ins>Windows (x64)</ins></a></h3>

<p align="center"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/readme/hero.poster.webp" /><img src="docs/assets/readme/hero.webp" alt="A request typed in Doan becomes a canvas with three screens; a button is pointed at and turns green, then the flow is clicked through as a prototype" width="100%" /></picture></p>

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
<td width="40%" valign="middle">

### Talk on the canvas

Click a frame, an element or a spot and say what should change. It joins your message as a chip, so the agent knows exactly which one you mean. A canvas can hold several conversations, and they all run at once.

</td>
<td width="60%">
  <picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/readme/point.poster.webp" /><img src="docs/assets/readme/point.webp" alt="A button on a canvas is clicked, joins the message as a chip, and turns black after “make this black” is sent" width="100%" /></picture>
</td>
</tr>
<tr>
<td width="40%" valign="middle">

### A buddy for every project

Tell your buddy what you want to make. It sketches two or three rough directions, and an agent draws the one you start as a real canvas. It also gathers the questions and permission requests of all your projects in one place. Tell it to run the tests, fix a line, or commit, merge and push, in one project or several, and it does. It starts with Full access, so it does this without asking; you can have it ask first. Tell it to do something every weekday at 9, and it does that by itself while Doan is open, with what you allowed once. It is off until you turn it on, and runs on your Claude Code, Codex or Antigravity account.

</td>
<td width="60%">
  <picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/readme/buddy.poster.webp" /><img src="docs/assets/readme/buddy.webp" alt="The buddy is asked for a screen to split a bill, sketches three directions, and the chosen one becomes a canvas" width="100%" /></picture>
</td>
</tr>
<tr>
<td width="40%" valign="middle">

### Prototypes

Click through the flow before any code is written. The agent marks frames as prototypes and links them to each other; play one in its own window and keep talking to the agent beside it.

</td>
<td width="60%">
  <picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/readme/prototype.poster.webp" /><img src="docs/assets/readme/prototype.webp" alt="A flow plays in the prototype window: a receipt is photographed, checked and attached" width="100%" /></picture>
</td>
</tr>
<tr>
<td width="40%" valign="middle">

### Your design system, in your repo

A canvas is an HTML file next to your code that uses its real tokens. Change the brand color, and every canvas that uses it follows. The inspector shows the sizes, colors and tokens of anything you select, and `doan check` finds undefined tokens.

</td>
<td width="60%">
  <picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/readme/design-system.poster.webp" /><img src="docs/assets/readme/design-system.webp" alt="The brand color is changed to teal on the color canvas, and another canvas shows the new color too" width="100%" /></picture>
</td>
</tr>
<tr>
<td width="40%" valign="middle">

### The agents you already use

Claude Code, Codex, Grok Build, Antigravity and GitHub Copilot, each with your own account. Pick one for each conversation, let several work at once and see your usage. In a terminal they work with the same canvases through the `doan` command and skill.

</td>
<td width="60%">
  <picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/readme/agents.poster.webp" /><img src="docs/assets/readme/agents.webp" alt="Another agent is chosen on Home, and three agents work on different canvases at the same time" width="100%" /></picture>
</td>
</tr>
<tr>
<td width="40%" valign="middle">

### Share it as one file

Export a canvas as one HTML file. It opens in a browser without Doan or your repo, and keeps the inspector and the prototypes. External URLs a canvas links still load from the internet.

</td>
<td width="60%">
  <picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/readme/export.poster.webp" /><img src="docs/assets/readme/export.webp" alt="A canvas is exported and opens in a browser, where a selected heading shows its styles" width="100%" /></picture>
</td>
</tr>
</table>

Also in Doan:

- **Decks.** Ask for a review deck and present it full screen. Its slides show the screens of your other canvases as they are now, and it goes out as an HTML file or a PDF.
- **MCP connectors.** Claude Code, Codex and Grok Build conversations can use remote MCP servers — Notion, Atlassian, Figma, Linear or any HTTPS server — so the agent reads the spec behind a canvas. Every agent, Antigravity and GitHub Copilot included, also brings the instructions, skills and URL servers you already set up for it in your terminal, unless you turn that off.
- **Design presets.** Pick a brief such as shape, critique, harden or clarify, and the agent works with it ([Design presets](#design-presets)).
- **Measure and find.** Hold Option (Alt on Windows) to measure the distance to another element, and search the text on the board.
- **Agents that run Doan.** When you ask, the agent opens a canvas, exports it or tidies the sidebar for you.

## The `doan` CLI

Your agent works in its terminal, and Doan follows: it marks the canvas the agent is on, shows each change as the file is saved, and comes to the front when the agent opens it for you.

<p align="center"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/readme/terminal.poster.webp" /><img src="docs/assets/readme/terminal.webp" alt="In a terminal an agent runs doan work, check and open; Doan marks the canvas, shows the new frame and comes to the front" width="100%" /></picture></p>

`doan` is what your agent uses to work with canvases. Doan links it into your agents' sessions when you open the app from Applications, and it ships inside the app. Every command takes `--json`, and every command except `onboarding` takes `--repo <path>`; everything except `active`, `control`, `onboarding`, `open`, `remove`, `render`, `play`, `export --webp` and `export --pdf` works without the app running.

| Command | What it does |
|---|---|
| `doan init` · `doan config` | Set up a repo for Doan: the token CSS canvases use, extra paths canvases may load, whether Doan's files go in Git, and the source repositories a separate Doan folder reads |
| `doan ls` | List the repo's canvases and design-system canvases with their frames |
| `doan check [<path>...]` | Check canvases for Doan's conventions, undefined tokens and external resources; with paths, report only the canvases those files affect |
| `doan active` | Read what you selected in the app: canvas, frame and element |
| `doan control` | Use the app from the terminal: read this project's conversations and what is on screen, and move the view or the panels when you ask |
| `doan work start` · `update` · `done` | Show in the app that an agent is working on a canvas, and on which frame |
| `doan open <canvas> --frame <id>` | Open a canvas in the app, at a frame; with `--prototype`, play that frame alone in the prototype window |
| `doan remove` | Take this project out of Doan's list when you ask; its files and Git worktrees stay on disk |
| `doan render <canvas> --frame <id>` | Check a frame as temporary PNG tiles from the running app. Use `--element` for an element or `--prototype` for a marked frame at its viewport size |
| `doan play open <canvas> --frame <id>` | Start a hidden prototype session to follow links, interact with controls and render the resulting state |
| `doan export <canvas> -o <file>` | Save a canvas as one HTML file that opens in a browser; with `--pdf`, a deck as a PDF, made by the running app; with `--frame <id> --prototype`, a file that plays that frame and the frames linked to it; with `--webp` and `--frame <id>` or `--element <doan-id>`, a 2× WebP image of that frame or element, rendered by the running app |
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

Twenty-one design briefs that the agent follows for a focused pass: twenty adapted from [Impeccable](https://github.com/pbakaus/impeccable), and `deck` from [power-design](https://github.com/ItsssssJack/power-design) and [frontend-slides](https://github.com/zarazhangrui/frontend-slides). Pick one from the composer's Presets list or type `/` and its name; agents in a terminal read them with `doan design-skill <id>`.

<p align="center"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/readme/presets.poster.webp" /><img src="docs/assets/readme/presets.webp" alt="The Polish the details preset is picked and sent; an unrefined trip screen gets even gaps, a clear type scale and one style of cards and buttons" width="100%" /></picture></p>

Here `polish` corrects a first draft: the content stays, and the spacing, type and buttons fall into line.

| Group | Presets |
|---|---|
| Start | `context` gather design context · `shape` shape a feature · `document` document the design system · `extract` extract reusable patterns |
| Review | `critique` critique the design · `audit` check accessibility, responsiveness and theming |
| Refine | `polish` · `bolder` · `quieter` · `layout` · `typeset` · `colorize` |
| Content | `clarify` clarify copy · `distill` simplify · `harden` add real-world states · `onboard` design first use |
| Explore | `adapt` other contexts · `animate` purposeful motion · `delight` moments of delight · `generate` design alternatives · `deck` design slides |

## Supported agents

| Agent | Conversations in Doan | Your buddy | Terminal sessions (`doan` skill) | MCP connectors |
|---|---|---|---|---|
| Claude Code | ✓ | ✓ | ✓ | ✓ |
| Codex | ✓ | ✓ | ✓ | ✓ |
| Grok Build | ✓ | — | ✓ | ✓ |
| Antigravity | ✓ | ✓ | ✓ | Reuses your terminal's URL servers |
| GitHub Copilot | ✓ | — | ✓ | Reuses your terminal's URL servers |

Every agent runs through its installed CLI (Antigravity through `agy`), which first run offers to install or update. You can continue first run with one ready agent and connect the others later in Settings.

## Install

### Install on macOS

- macOS on Apple silicon.
- Download [`Doan-macos-arm64.dmg`](https://github.com/SinhyeokKang/doan-design/releases/latest/download/Doan-macos-arm64.dmg) from the [latest release](https://github.com/SinhyeokKang/doan-design/releases/latest), move Doan to Applications and open it. Each launch from Applications links the `doan` command and the skill for the five agents, with no setup screen; Settings > About shows anything that could not be set up.
- Or with [Homebrew](https://brew.sh): `brew install --cask sinhyeokkang/tap/doan`. If you already installed the dmg, add `--adopt`.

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

Doan's source is not public for now, so this repository holds its releases and website and does not take pull requests. Issues are welcome: report bugs and suggest features in [GitHub Issues](https://github.com/SinhyeokKang/doan-design/issues). Please read the [Code of Conduct](https://github.com/SinhyeokKang/doan-design/blob/public/CODE_OF_CONDUCT.md), and report security issues as described in [SECURITY.md](https://github.com/SinhyeokKang/doan-design/blob/public/SECURITY.md).

## Background

Doan comes from building [malmoi](https://github.com/SinhyeokKang/malmoi) and [BugShot](https://github.com/SinhyeokKang/bugshot-2) with coding agents in 2026, where the design process itself kept getting in the way. Doan is built the same way: every screen of the app was drafted as a Doan canvas by Claude Code and Codex and reviewed in Doan before it was implemented.

## License

Copyright 2026 Sinhyeok Kang. Licensed under the Apache License 2.0 ([LICENSE](./LICENSE)); see [NOTICE](./NOTICE) for the attribution a redistribution must keep and for the Doan name and logo, which the license does not grant as trademarks.
