package cli

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func sourceProject(t *testing.T) (string, string) {
	t.Helper()
	root := initialized(t)
	source := t.TempDir()
	putFile(t, root, ".git/config", "[core]\nrepositoryformatversion=0\n")
	putFile(t, source, ".git/config", "[remote \"origin\"]\nurl=https://github.com/acme/studio\n")
	putFile(t, source, "tokens.css", ":root { --color: red; }")
	return root, source
}

func TestSourceConfigListCheckAndExport(t *testing.T) {
	root, source := sourceProject(t)
	result(t, root, 0, "config", "--source-folder", source)
	result(t, root, 0, "config", "--token-css", ".doan/source/tokens.css")
	got := result(t, root, 0, "ls")["source"].(map[string]any)
	if got["state"] != "mapped" || got["remote"] != "github.com/acme/studio" {
		t.Fatal(got)
	}
	putFile(t, root, ".doan/canvases/source.html", `<!doctype html><html><head><meta name="doan:canvas" content="source"><meta name="doan:width" content="800"><link rel="stylesheet" href="../source/tokens.css"></head><body><div data-doan-frame="main" style="color:var(--color)"></div></body></html>`)
	result(t, root, 0, "check")
	output := filepath.Join(t.TempDir(), "canvas.html")
	result(t, root, 0, "export", ".doan/canvases/source.html", "-o", output)
	if err := os.Remove(filepath.Join(root, ".git/info/doan-source")); err != nil {
		t.Fatal(err)
	}
	got = result(t, root, 0, "ls")["source"].(map[string]any)
	if got["state"] != "not_mapped" {
		t.Fatal(got)
	}
	check := result(t, root, 0, "check")
	seen := false
	for _, f := range check["findings"].([]any) {
		if f.(map[string]any)["code"] == "source_not_mapped" {
			seen = true
		}
	}
	if !seen {
		t.Fatal(check)
	}
	failure(t, root, "export_refused", "export", ".doan/canvases/source.html", "-o", filepath.Join(t.TempDir(), "blocked.html"))
	result(t, root, 0, "config", "--clear-source")
	if _, exists := result(t, root, 0, "ls")["source"]; exists {
		t.Fatal("source remained")
	}
}

func TestSourceListMissingAndMismatch(t *testing.T) {
	root, source := sourceProject(t)
	result(t, root, 0, "config", "--source-folder", source)
	if err := os.Rename(source, source+"-away"); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := os.RemoveAll(source + "-away"); err != nil {
			t.Error(err)
		}
	})
	if got := result(t, root, 0, "ls")["source"].(map[string]any)["state"]; got != "missing" {
		t.Fatal(got)
	}
	if err := os.Rename(source+"-away", source); err != nil {
		t.Fatal(err)
	}
	putFile(t, source, ".git/config", "[remote \"upstream\"]\nurl=https://github.com/other/repo\n")
	if got := result(t, root, 0, "ls")["source"].(map[string]any)["state"]; got != "mismatch" {
		t.Fatal(got)
	}
}

func TestSourceInitAndUnreachedExport(t *testing.T) {
	root, source := sourceProject(t)
	fresh := t.TempDir()
	putFile(t, fresh, ".git/config", "[core]\nrepositoryformatversion=0\n")
	result(t, fresh, 0, "init", "--source-folder", source)
	if got := result(t, fresh, 0, "ls")["source"].(map[string]any)["state"]; got != "mapped" {
		t.Fatal(got)
	}
	putFile(t, root, ".doan/config.json", `{"v":2,"sources":[{"remote":"github.com/acme/studio"}]}`)
	putFile(t, root, ".doan/canvases/plain.html", `<!doctype html><html><head><meta name="doan:canvas" content="plain"><meta name="doan:width" content="800"></head><body><div data-doan-frame="main"></div></body></html>`)
	result(t, root, 0, "export", ".doan/canvases/plain.html", "-o", filepath.Join(t.TempDir(), "plain.html"))
}

func TestSourceConfigRefusalDoesNotWriteMapping(t *testing.T) {
	root, source := sourceProject(t)
	outside := filepath.Join(t.TempDir(), "config.json")
	if err := os.WriteFile(outside, []byte(`{"v":1}`), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(filepath.Join(root, ".doan/config.json")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(root, ".doan/config.json")); err != nil {
		t.Fatal(err)
	}
	failure(t, root, "usage_error", "config", "--source-folder", source)
	if _, err := os.Lstat(filepath.Join(root, ".git/info/doan-source")); !os.IsNotExist(err) {
		t.Fatalf("mapping was written before config refusal: %v", err)
	}
}

func TestSourceExistingInitWithConsent(t *testing.T) {
	g := newGitInitFolder(t)
	putFile(t, g.root, ".doan/config.json", `{"v":1}`)
	source := filepath.Join(g.base, "source")
	putFile(t, source, ".git/config", "[remote \"test\"]\nurl=https://github.com/acme/studio\n")
	f := gitInitFlags(g.root, "repo", true)
	f.SourceFolder = source
	withoutConsent := f
	withoutConsent.GitInit = false
	if _, failure := Init(g.context(t), withoutConsent, nil); failure == nil || len(g.calls) != 0 {
		t.Fatal(failure, g.calls)
	}
	out, err := Init(g.context(t), f, nil)
	if err != nil {
		t.Fatal(err)
	}
	want := []string{".doan/config.json", ".git/", ".git/info/doan-source"}
	if got := out.Result.(map[string]any)["created"]; !reflect.DeepEqual(got, want) {
		t.Fatalf("created %v", got)
	}
	out, err = Init(g.context(t), f, nil)
	if err != nil || len(out.Result.(map[string]any)["created"].([]string)) != 0 || len(g.calls) != 1 {
		t.Fatal(out, err)
	}
}

func TestSourceConfigDotSpelling(t *testing.T) {
	root, source := sourceProject(t)
	result(t, root, 0, "config", "--source-folder", source)
	got := result(t, root, 0, "config", "--token-css", "./.doan/source/tokens.css")
	if got["tokenCss"] != ".doan/source/tokens.css" {
		t.Fatal(got)
	}
}

func TestSourceExistingInitRollsBackGit(t *testing.T) {
	g := newGitInitFolder(t)
	putFile(t, g.root, ".doan/config.json", `{"v":1}`)
	source := filepath.Join(g.base, "source")
	putFile(t, source, ".git/config", "[remote \"test\"]\nurl=https://github.com/acme/studio\n")
	ctx := g.context(t)
	run := ctx.Git.Run
	ctx.Git.Run = func(git, dir string, args, env []string) error {
		if err := run(git, dir, args, env); err != nil {
			return err
		}
		putFile(t, dir, ".git/info", "synthetic file")
		return nil
	}
	flags := gitInitFlags(g.root, "repo", true)
	flags.SourceFolder = source
	_, failure := Init(ctx, flags, nil)
	if failure == nil || len(g.calls) != 1 {
		t.Fatal(failure, g.calls)
	}
	assertAbsent(t, g.root, ".git")
	if got := readFile(t, g.root, ".doan/config.json"); got != `{"v":1}` {
		t.Fatal(got)
	}
}

func TestSourceRemoteFirstLink(t *testing.T) {
	const remotes = `[remote "upstream"]
url=https://github.com/Zeta/Studio.git
[remote "mirror"]
url=https://gitlab.com/other/repository.git
[remote "duplicate"]
url=git@github.com:zeta/studio.git
[remote "origin"]
url=https://github.com/Acme/Design.git
`
	for _, command := range []string{"config", "init"} {
		t.Run(command, func(t *testing.T) {
			root, source := t.TempDir(), t.TempDir()
			putFile(t, source, ".git/config", remotes)
			putFile(t, root, ".git/config", "[core]\nrepositoryformatversion=0\n")
			if command == "config" {
				putFile(t, root, ".doan/config.json", `{"v":1}`)
			}
			args := []string{command, "--source-folder", source}
			errObj := runJSON(t, root, ExitCode("usage_error"), args...)["error"].(map[string]any)
			msg := errObj["message"].(string)
			if errObj["code"] != "usage_error" || !strings.Contains(msg, "--source-remote") || strings.Count(msg, "zeta/studio") != 1 || strings.Count(msg, "acme/design") != 1 || strings.Index(msg, "zeta/studio") > strings.Index(msg, "acme/design") || strings.Contains(msg, "other/repository") {
				t.Errorf("ambiguous identities: %v", errObj)
			}
			for _, choice := range []string{"missing/repo", "https://github.com/acme/design", "", "origin"} {
				failure(t, root, "usage_error", append(args, "--source-remote", choice)...)
			}
			assertAbsent(t, root, ".git/info/doan-source")
			if command == "init" {
				assertAbsent(t, root, ".doan", ".gitattributes")
			} else if got := readFile(t, root, ".doan/config.json"); got != `{"v":1}` {
				t.Fatal(got)
			}
			result(t, root, 0, append(args, "--source-remote", "Acme/Design")...)
			linked := result(t, root, 0, "ls")["source"].(map[string]any)
			if linked["state"] != "mapped" || linked["remote"] != "github.com/acme/design" {
				t.Fatal(linked)
			}
			mapping := readFile(t, root, ".git/info/doan-source")
			config := readFile(t, root, ".doan/config.json")
			result(t, root, 0, args...)
			failure(t, root, "usage_error", append(args, "--source-remote", "zeta/studio")...)
			if readFile(t, root, ".git/info/doan-source") != mapping || readFile(t, root, ".doan/config.json") != config {
				t.Fatal("configured identity changed")
			}
		})
	}
}

func TestSourceRemoteConsentAndFlagPair(t *testing.T) {
	g := newGitInitFolder(t)
	// Check refusal before the consented Git initialization can create any output.
	source := filepath.Join(g.base, "source")
	putFile(t, source, ".git/config", "[remote \"upstream\"]\nurl=https://github.com/acme/design\n")
	failure(t, g.root, "usage_error", "init", "--git-init", "--source-folder", source, "--source-remote", "other/repo")
	failure(t, g.root, "usage_error", "init", "--source-remote", "acme/design")
	assertAbsent(t, g.root, ".git", ".doan", ".gitattributes")
}
