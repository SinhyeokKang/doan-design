import assert from "node:assert/strict";
import { test } from "node:test";
import { cliThumbnailClear, cliThumbnailPath, projectPath } from "./checks.ts";

const ROOT = "/Users/user/seed";

test("a relative or in-root absolute path is named as the project names it", () => {
  assert.equal(projectPath(ROOT, "assets/icon.png"), "assets/icon.png");
  assert.equal(projectPath(ROOT, "./assets/icon.png"), "assets/icon.png");
  assert.equal(projectPath(ROOT, `${ROOT}/assets/icon.png`), "assets/icon.png");
  assert.equal(projectPath(ROOT, `${ROOT}/.doan/thumbnail.png`), ".doan/thumbnail.png");
});

test("a path that leaves the root is outside", () => {
  assert.equal(projectPath(ROOT, "../icon.png"), null);
  assert.equal(projectPath(ROOT, "assets/../../icon.png"), null);
  assert.equal(projectPath(ROOT, "/tmp/icon.png"), null);
  assert.equal(projectPath(ROOT, `${ROOT}-other/icon.png`), null);
});

test("the image a shell command sets with doan config --thumbnail is read, quoted or not, in a Codex wrapper too", () => {
  assert.equal(cliThumbnailPath("doan config --thumbnail assets/icon.png --json"), "assets/icon.png");
  assert.equal(cliThumbnailPath("python3 gen.py && doan config --thumbnail=assets/icon.png"), "assets/icon.png");
  assert.equal(cliThumbnailPath("doan config --json --thumbnail 'my icon.png'"), "my icon.png");
  assert.equal(cliThumbnailPath(`/bin/zsh -c "python3 -c 'x' && doan config --thumbnail \\"/a/b c.png\\" --json"`), "/a/b c.png");
  assert.equal(cliThumbnailPath(`/bin/zsh -c "doan config --thumbnail .doan/assets/project-image.png --json"`), ".doan/assets/project-image.png");
});

test("a clear, another flag or another command is no set", () => {
  assert.equal(cliThumbnailPath("doan config --thumbnail-clear"), null);
  assert.equal(cliThumbnailPath("doan config --json"), null);
  assert.equal(cliThumbnailPath("doan config --help | grep --thumbnail"), null);
  assert.equal(cliThumbnailPath("echo doan; ls --thumbnail x"), null);
});

test("an unquoted path stops at the wrapper's closing quote", () => {
  assert.equal(cliThumbnailPath(`/bin/zsh -c "cat > a.svg <<'EOF'\nx\nEOF\ndoan config --thumbnail .doan/assets/project-image.svg"`), ".doan/assets/project-image.svg");
});

test("a CLI clear is read in a Codex wrapper too, and a set or another command is no clear", () => {
  assert.equal(cliThumbnailClear("doan config --thumbnail-clear --json"), true);
  assert.equal(cliThumbnailClear(`/bin/zsh -c "doan config --json --thumbnail-clear"`), true);
  assert.equal(cliThumbnailClear("doan config --thumbnail assets/icon.png --json"), false);
  assert.equal(cliThumbnailClear("doan config --help | grep thumbnail-clear"), false);
});
