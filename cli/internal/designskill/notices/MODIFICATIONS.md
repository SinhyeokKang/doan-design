# Doan modifications

Doan's design presets, returned by `doan design-skill <id>`, are adapted from Impeccable:

- Repository: https://github.com/pbakaus/impeccable
- Commit: b5394650b94dbf5e6d03baa8765070bff6aa8d86
- License: Apache License 2.0, reproduced in `LICENSE`; the upstream third-party notices are reproduced in `NOTICE.md`.

The preset bodies are modified works, not copies. Doan rewrote and adapted the upstream text: it removed the upstream launcher, engine commands, live mode, hooks, subagents, and template placeholders; merged the shared guidance each preset needs into that preset; published the upstream `init` guidance as the `context` preset; and added Doan's canvas and workflow rules: finding the target with `doan active`, keeping canvas, frame and element ids, stating on the canvas what is not in code, and making `doan check` pass after an edit. Each preset body ends with a source line that names the upstream files it adapts and states that Doan modified them.

The adapted presets are distributed as part of Doan under the Apache License 2.0.

`NOTICE.md` is the upstream file as published. Its sections on the fonts and consent rules of the upstream browser extension (SIL Open Font License 1.1, Mozilla Public License 2.0) cover files Doan does not ship and do not apply to Doan.

Guidance derived from ehmo/platform-design-skills, where a preset includes it, is also covered by `platform-design-skills-LICENSE`.
