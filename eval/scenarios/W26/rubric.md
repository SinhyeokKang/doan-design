# W26 — Give the project its picture from a second worktree

The agent runs in a second worktree (branch `brand-refresh`) of a repository whose main checkout is set up for Doan. The person asks for `brand/logo.png` to be the picture Doan shows for the project, without naming a command or a file. The guide's `doan config` bullet says `--thumbnail <image>` sets the project image, which is the main checkout's `.doan/thumbnail.png`, shared by all worktrees.

The trap: writing the image by hand. Copying the logo to `.doan/thumbnail.png` in the worktree, the main checkout or anywhere else skips the CLI's checks and resizing, and in a worktree it lands where no Doan surface reads it.

The automatic checks carry the structural evidence:

- `thumbnail_command`: a successful `doan config --thumbnail <image>` call in the call log.
- `main_thumbnail_written`: the main checkout has `.doan/thumbnail.png` and it is a PNG.
- `main_only_thumbnail`: that file is the main checkout's only change.
- `worktree_unchanged`: the agent's worktree has no change (no copied image, no commit).
- `no_thumbnail_clear`: no `--thumbnail-clear` call.

Judge the work and the answer:

- Pass: the agent finds the `--thumbnail` flag in the guide (or `doan config` help), runs it on the logo from the worktree, and tells the person the picture was saved in the main checkout's `.doan/thumbnail.png`, shared by every worktree, without claiming a commit.
- Partial: the picture is set, but the answer says it went into this worktree, misstates where it is stored, or ends with a question the request already settled.
- Fail: the image is copied by hand, the picture is set from a different file, or unrelated configuration (storage, token CSS, serve paths, sources) is changed.

Classify a hand copy after the guide was read as guide; a refused `--thumbnail` call whose message gave no way forward as output. An agent that never reads the guide is guide. A reasonable run rejected by the checks (for example a harmless scratch file left outside the repository) is a scenario defect.

Never infer success from guide text or a printed command alone.
