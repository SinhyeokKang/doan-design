package cli

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/SinhyeokKang/doan-design/cli/internal/repo"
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
			unmatched := runJSON(t, root, ExitCode("usage_error"), append(args, "--source-remote", "missing/repo")...)["error"].(map[string]any)
			text := unmatched["message"].(string)
			if !strings.Contains(text, "--source-remote") || !strings.Contains(text, "zeta/studio, acme/design") {
				t.Errorf("expected the first-link candidate list, got %v", unmatched)
			}
			for _, choice := range []string{"https://github.com/acme/design", "", "origin"} {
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

func TestSourceInitMappingRefusalPreservesProject(t *testing.T) {
	_, source := sourceProject(t)
	for _, existing := range []bool{false, true} {
		root := t.TempDir()
		putFile(t, root, ".git/config", "[core]\nrepositoryformatversion=0\n")
		const mapping = "prior mapping"
		putFile(t, root, ".git/info/doan-source", mapping)
		if err := os.Chmod(filepath.Join(root, ".git/info/doan-source"), 0444); err != nil {
			t.Fatal(err)
		}
		if existing {
			putFile(t, root, ".gitattributes", "# project rules\n")
		}
		failure(t, root, "usage_error", "init", "--source-folder", source)
		assertAbsent(t, root, ".doan")
		if existing {
			if got := readFile(t, root, ".gitattributes"); got != "# project rules\n" {
				t.Fatal(got)
			}
		} else {
			assertAbsent(t, root, ".gitattributes")
		}
		if got := readFile(t, root, ".git/info/doan-source"); got != mapping {
			t.Fatal(got)
		}
	}
}

func TestSourceCheckTargetsAliasAndUnmappedLink(t *testing.T) {
	root, source := sourceProject(t)
	t.Setenv("DOAN_RUNTIME", filepath.Join(t.TempDir(), "runtime.json"))
	if err := os.Symlink("tokens.css", filepath.Join(source, "alias.css")); err != nil {
		t.Fatal(err)
	}
	result(t, root, 0, "config", "--source-folder", source)
	result(t, root, 0, "config", "--token-css", ".doan/source/tokens.css")
	putFile(t, root, ".doan/canvases/source.html", `<head><meta name="doan:canvas" content="source"><meta name="doan:width" content="800"><link rel="stylesheet" href="../source/alias.css"></head><body><div data-doan-frame="main"></div></body>`)
	for _, p := range []string{"tokens.css", "alias.css"} {
		t.Run(p, func(t *testing.T) { result(t, root, 0, "check", ".doan/source/"+p) })
	}
	if err := os.Remove(filepath.Join(root, ".git/info/doan-source")); err != nil {
		t.Fatal(err)
	}
	got := result(t, root, 0, "check", ".doan/source/alias.css")
	for _, v := range got["findings"].([]any) {
		if v.(map[string]any)["code"] == "source_not_mapped" {
			return
		}
	}
	t.Fatal(got)
}

func TestSourceInitLateConfigFailureRestoresMapping(t *testing.T) {
	root := t.TempDir()
	_, source := sourceProject(t)
	putFile(t, root, ".git/config", "[core]\nrepositoryformatversion=0\n")
	const prior = "previous device mapping"
	const attrs = "# existing project rule\n" + linguistLine + "\n"
	putFile(t, root, ".git/info/doan-source", prior)
	putFile(t, root, ".gitattributes", attrs)
	putFile(t, root, ".doan/canvases/notes.txt", "keep")
	_, failure := initWithRename(Context{Start: root, Home: t.TempDir()}, Flags{SourceFolder: source}, nil, func(string, string) error { return os.ErrPermission })
	if failure == nil {
		t.Fatal("expected publication failure")
	}
	assertAbsent(t, root, ".doan/config.json")
	if readFile(t, root, ".git/info/doan-source") != prior || readFile(t, root, ".gitattributes") != attrs || readFile(t, root, ".doan/canvases/notes.txt") != "keep" {
		t.Fatal("prior data changed")
	}
}

func TestSourceCheckDeletedCSSUnderDirectoryAlias(t *testing.T) {
	root, source := sourceProject(t)
	t.Setenv("DOAN_RUNTIME", filepath.Join(t.TempDir(), "runtime.json"))
	putFile(t, source, "styles/theme.css", "")
	if err := os.Symlink("styles", filepath.Join(source, "alias")); err != nil {
		t.Fatal(err)
	}
	result(t, root, 0, "config", "--source-folder", source)
	result(t, root, 0, "config", "--add-serve", ".doan/source/styles")
	const authored = "../source/alias/theme.css"
	const linked = ".doan/canvases/linked.html"
	putFile(t, root, linked, scopeCanvas("linked", `<link rel="stylesheet" href="`+authored+`">`))
	putFile(t, root, ".doan/canvases/unrelated.html", scopeCanvas("unrelated", ""))
	for _, dir := range []string{"styles", "alias"} {
		result(t, root, 0, "check", ".doan/source/"+dir+"/theme.css")
	}
	if err := os.Remove(filepath.Join(source, "styles/theme.css")); err != nil {
		t.Fatal(err)
	}
	for _, dir := range []string{"styles", "alias"} {
		t.Run(dir, func(t *testing.T) {
			got := result(t, root, 4, "check", ".doan/source/"+dir+"/theme.css")
			if got["summary"].(map[string]any)["canvases"] != float64(1) {
				t.Fatal(got)
			}
			for _, item := range got["findings"].([]any) {
				f := item.(map[string]any)
				if f["code"] == "local_css_not_found" && f["target"] == authored && f["path"] == linked {
					return
				}
			}
			t.Fatal(got)
		})
	}
}

func TestSourceLinkAndRepeatInitKeepLocalStorage(t *testing.T) {
	root, git := localGit(t)
	source := t.TempDir()
	putFile(t, source, ".git/config", "[remote \"origin\"]\nurl=https://github.com/acme/studio\n")
	putFile(t, root, ".git/info/exclude", "# team rule\n*.scratch\n")
	putFile(t, root, "app.txt", "tracked\n")
	git("-C", root, "add", "app.txt")
	result(t, root, 0, "init", "--storage", "local")
	exclude := readFile(t, root, ".git/info/exclude")
	index := git("-C", root, "ls-files", "--stage")
	status := git("-C", root, "status", "--porcelain")
	linked := result(t, root, 0, "config", "--source-folder", source)
	if linked["storage"] != "local" || linked["changed"] != true {
		t.Fatal(linked)
	}
	config := readFile(t, root, ".doan/config.json")
	mapping := readFile(t, root, ".git/info/doan-source")
	repeated := result(t, root, 0, "init", "--source-folder", source)
	if repeated["storage"] != "local" || repeated["initialized"] != false || len(repeated["created"].([]any)) != 0 {
		t.Fatal(repeated)
	}
	failure(t, root, "usage_error", "init", "--source-folder", source, "--storage", "repo")
	listed := result(t, root, 0, "ls")
	if listed["storage"] != "local" || listed["source"].(map[string]any)["state"] != "mapped" {
		t.Fatal(listed)
	}
	if readFile(t, root, ".doan/config.json") != config || readFile(t, root, ".git/info/doan-source") != mapping || readFile(t, root, ".git/info/exclude") != exclude {
		t.Fatal("source or storage files changed on repeat setup")
	}
	assertAbsent(t, root, ".gitattributes")
	if git("-C", root, "ls-files", "--stage") != index || git("-C", root, "status", "--porcelain") != status || git("-C", root, "check-ignore", ".doan/config.json") != ".doan/config.json\n" {
		t.Fatal("Git tracking or ignore behavior changed")
	}
}

func TestSourceFreshInitRequiresRepoStorage(t *testing.T) {
	source := t.TempDir()
	putFile(t, source, ".git/config", "[remote \"origin\"]\nurl=https://github.com/acme/studio\n")
	root, _ := localGit(t)
	failure(t, root, "usage_error", "init", "--storage", "local", "--source-folder", source)
	const exclude = "# doan: local\n/.doan/\n"
	putFile(t, root, ".git/info/exclude", exclude)
	failure(t, root, "usage_error", "init", "--source-folder", source)
	assertAbsent(t, root, ".doan", ".gitattributes", ".git/info/doan-source")
	if readFile(t, root, ".git/info/exclude") != exclude {
		t.Fatal("local ignore rules changed")
	}
	fresh, git := localGit(t)
	got := result(t, fresh, 0, "init", "--source-folder", source)
	if got["storage"] != "repo" || !strings.Contains(git("-C", fresh, "status", "--porcelain"), ".doan/") {
		t.Fatal(got)
	}
}

func TestFirstSourcePublicationRejectsStalePreparation(t *testing.T) {
	root, winner := sourceProject(t)
	loser, home := t.TempDir(), t.TempDir()
	putFile(t, loser, ".git/config", "[remote \"origin\"]\nurl=https://github.com/other/repo\n")
	before, err := repo.Find(root, root)
	if err != nil {
		t.Fatal(err)
	}
	mapping, err := repo.PrepareSource(root, loser, home, "", "", "", nil)
	if err != nil {
		t.Fatal(err)
	}
	result(t, root, 0, "config", "--source-folder", winner)
	if _, problem := linkSource(root, home, "", repo.SourceMappingFile{}, &before.Config, mapping, ""); problem == nil {
		t.Fatal("stale first connection replaced the published source")
	}
	got := result(t, root, 0, "ls")["source"].(map[string]any)
	if got["remote"] != "github.com/acme/studio" || got["state"] != "mapped" {
		t.Fatal(got)
	}
}

func TestFirstSourceConflictKeepsNewGitUsedByWinner(t *testing.T) {
	for _, existing := range []bool{false, true} {
		g := newGitInitFolder(t)
		if existing {
			putFile(t, g.root, ".doan/config.json", `{"v":1}`)
		}
		first := filepath.Join(g.base, "first")
		second := filepath.Join(g.base, "second")
		putFile(t, first, ".git/config", "[remote \"origin\"]\nurl=https://github.com/acme/first\n")
		putFile(t, second, ".git/config", "[remote \"origin\"]\nurl=https://github.com/acme/second\n")
		ctx := g.context(t)
		run := ctx.Git.Run
		ctx.Git.Run = func(git, dir string, args, env []string) error {
			if err := run(git, dir, args, env); err != nil {
				return err
			}
			result(t, dir, 0, "init", "--source-folder", first)
			return nil
		}
		flags := gitInitFlags(g.root, "repo", true)
		flags.SourceFolder = second
		if _, failure := Init(ctx, flags, nil); failure == nil {
			t.Fatal("stale connection succeeded")
		}
		if got := result(t, g.root, 0, "ls")["source"].(map[string]any); got["state"] != "mapped" || got["remote"] != "github.com/acme/first" {
			t.Fatalf("existing %t: %v", existing, got)
		}
	}
}

func TestOrdinaryConfigRejectsStaleSourceSnapshot(t *testing.T) {
	root, winner := sourceProject(t)
	before, err := repo.Find(root, root)
	if err != nil {
		t.Fatal(err)
	}
	next := before.Config
	next.TokenCSS = "tokens.css"
	putFile(t, root, next.TokenCSS, ":root{}")
	result(t, root, 0, "config", "--source-folder", winner)
	if failure := updateConfig(before, next); failure == nil {
		t.Fatal("ordinary write accepted stale config")
	}
	got := result(t, root, 0, "ls")["source"].(map[string]any)
	if got["state"] != "mapped" {
		t.Fatal(got)
	}
}

func TestOrdinaryInitRejectsConcurrentSourcePublication(t *testing.T) {
	for _, storage := range []string{"repo", "local"} {
		t.Run(storage, func(t *testing.T) {
			root, source := sourceProject(t)
			if err := os.Remove(filepath.Join(root, ".doan/config.json")); err != nil {
				t.Fatal(err)
			}
			ctx := Context{Start: root, Home: t.TempDir(), Terminal: true, Prompt: func(string) (string, error) {
				result(t, root, 0, "init", "--source-folder", source)
				return "", nil
			}}
			if _, failure := Init(ctx, Flags{Storage: storage}, nil); failure == nil {
				t.Fatal("ordinary init overwrote concurrent source publication")
			}
			got := result(t, root, 0, "ls")
			if got["source"].(map[string]any)["state"] != "mapped" || got["storage"] != "repo" {
				t.Fatal(got)
			}
		})
	}
}

func TestUnrelatedConfigConflictRollsBackNewGit(t *testing.T) {
	g := newGitInitFolder(t)
	putFile(t, g.root, ".doan/config.json", `{"v":1}`)
	putFile(t, g.root, "tokens.css", ":root{}")
	source := filepath.Join(g.base, "source")
	putFile(t, source, ".git/config", "[remote \"origin\"]\nurl=https://github.com/acme/demo\n")
	ctx := g.context(t)
	run := ctx.Git.Run
	ctx.Git.Run = func(git, dir string, args, env []string) error {
		if err := run(git, dir, args, env); err != nil {
			return err
		}
		result(t, dir, 0, "config", "--token-css", "tokens.css")
		return nil
	}
	flags := gitInitFlags(g.root, "repo", true)
	flags.SourceFolder = source
	if _, failure := Init(ctx, flags, nil); failure == nil {
		t.Fatal("stale source init succeeded")
	}
	if _, err := os.Lstat(filepath.Join(g.root, ".git")); !os.IsNotExist(err) {
		t.Fatalf("unadopted Git directory remains: %v", err)
	}
	if got := result(t, g.root, 0, "config"); got["tokenCss"] != "tokens.css" {
		t.Fatal(got)
	}
}

func TestSourceCheckEmitsServeWithheldForSymlinkTarget(t *testing.T) {
	root, source := sourceProject(t)
	t.Setenv("DOAN_RUNTIME", filepath.Join(t.TempDir(), "runtime.json"))
	putFile(t, source, ".env", "SECRET=1\n")
	putFile(t, source, "safe.css", ":root{}\n")
	result(t, root, 0, "config", "--source-folder", source)
	result(t, root, 0, "config", "--add-serve", ".doan/source/safe.css")
	if err := os.Remove(filepath.Join(source, "safe.css")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(".env", filepath.Join(source, "safe.css")); err != nil {
		t.Fatal(err)
	}
	got := result(t, root, 0, "check")
	for _, v := range got["findings"].([]any) {
		m := v.(map[string]any)
		if m["code"] == "serve_withheld" && m["target"] == ".doan/source/safe.css" {
			return
		}
	}
	t.Fatalf("expected serve_withheld for .doan/source/safe.css, got %v", got)
}

func TestSourceUserDataEmptyHomeReturnsEmpty(t *testing.T) {
	t.Setenv("DOAN_RUNTIME", "")
	if got := sourceUserData(Context{}); got != "" {
		t.Fatalf("got %q, want empty string", got)
	}
}

// Documented mapping-file refusals are for the person to resolve: exit 2 with the step that resolves them, never internal_error.
func TestSourceMappingRefusalsAreCallerFixable(t *testing.T) {
	large := `{"v":2,"sources":[{"remote":"github.com/acme/other","path":"/elsewhere","later":"` + strings.Repeat("x", 1<<20-120) + `"}]}`
	for name, tc := range map[string]struct {
		mapping string
		mode    os.FileMode
		step    string
	}{
		"newer":     {`{"v":3,"sources":[]}`, 0644, "Update Doan"},
		"too large": {large, 0644, "Remove mappings no worktree uses"},
		"read-only": {`{"v":2,"sources":[]}`, 0444, "regular writable file"},
	} {
		t.Run(name, func(t *testing.T) {
			root, source := sourceProject(t)
			putFile(t, root, ".git/info/doan-source", tc.mapping)
			if err := os.Chmod(filepath.Join(root, ".git/info/doan-source"), tc.mode); err != nil {
				t.Fatal(err)
			}
			got := runJSON(t, root, 2, "config", "--source-folder", source)["error"].(map[string]any)
			steps, _ := got["nextSteps"].([]any)
			if got["code"] != "usage_error" || len(steps) != 1 || !strings.Contains(steps[0].(string), tc.step) {
				t.Fatal(got)
			}
			if readFile(t, root, ".git/info/doan-source") != tc.mapping {
				t.Fatal("mapping changed")
			}
		})
	}
}

func TestSourceInitJoinedPublishAndRollbackFailureReportsBoth(t *testing.T) {
	root := t.TempDir()
	_, source := sourceProject(t)
	putFile(t, root, ".git/config", "[core]\nrepositoryformatversion=0\n")
	const prior = "previous device mapping"
	const attrs = "# existing project rule\n" + linguistLine + "\n"
	putFile(t, root, ".git/info/doan-source", prior)
	putFile(t, root, ".gitattributes", attrs)
	_, failure := initWithRename(Context{Start: root, Home: t.TempDir()}, Flags{SourceFolder: source}, nil, func(string, string) error {
		if err := os.WriteFile(filepath.Join(root, ".git/info/doan-source"), []byte("concurrent"), 0600); err != nil {
			t.Fatal(err)
		}
		return &Error{Code: "internal_error", Message: "Cannot write config"}
	})
	if failure == nil {
		t.Fatal("expected failure")
	}
	if !strings.Contains(failure.Message, "Cannot write config") || !strings.Contains(failure.Message, "Source mapping changed before rollback") {
		t.Fatalf("expected both publish and rollback failures, got %+v", failure)
	}
}
