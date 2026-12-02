package cli

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/SinhyeokKang/doan-design/cli/internal/repo"
)

// multiSourceProject returns a Doan project with Git and two source checkouts, web and mobile, not yet linked.
func multiSourceProject(t *testing.T) (root, web, mobile string) {
	t.Helper()
	root = initialized(t)
	base := t.TempDir()
	web, mobile = filepath.Join(base, "web"), filepath.Join(base, "mobile")
	putFile(t, root, ".git/config", "[core]\nrepositoryformatversion=0\n")
	putFile(t, web, ".git/config", "[remote \"origin\"]\nurl=https://github.com/acme/web\n")
	putFile(t, web, "tokens.css", ":root { --web: red; }")
	putFile(t, web, "public/logo.svg", "<svg/>")
	putFile(t, mobile, ".git/config", "[remote \"origin\"]\nurl=git@github.com:acme/mobile.git\n")
	putFile(t, mobile, "tokens.css", ":root { --mobile: blue; }")
	return root, web, mobile
}

func sourceRows(t *testing.T, root string) []map[string]any {
	t.Helper()
	rows := []map[string]any{}
	for _, row := range result(t, root, 0, "ls")["sources"].([]any) {
		rows = append(rows, row.(map[string]any))
	}
	return rows
}

func usageMessage(t *testing.T, root, want string, args ...string) {
	t.Helper()
	got := runJSON(t, root, 2, args...)["error"].(map[string]any)
	if got["code"] != "usage_error" || !strings.Contains(got["message"].(string), want) {
		t.Fatalf("%v: %v", args, got)
	}
}

func mappingFile(t *testing.T, root string) repo.SourceMappingFile {
	t.Helper()
	mappings, err := repo.ParseSourceMappings([]byte(readFile(t, root, ".git/info/doan-source")))
	if err != nil {
		t.Fatal(err)
	}
	return mappings
}

func TestSecondSourcePromotesConfigToVersionThree(t *testing.T) {
	root, web, mobile := multiSourceProject(t)
	first := result(t, root, 0, "config", "--add-source", web)
	if first["guidance"] != nil || !reflect.DeepEqual(first["sources"], []any{map[string]any{"remote": "github.com/acme/web"}}) {
		t.Fatal(first)
	}
	putFile(t, root, ".doan/assets/a.png", "")
	result(t, root, 0, "config", "--token-css", ".doan/source/tokens.css", "--add-serve", ".doan/source/public", "--add-serve", ".doan/assets")
	list := result(t, root, 0, "ls")
	if list["source"].(map[string]any)["remote"] != "github.com/acme/web" || len(list["sources"].([]any)) != 1 {
		t.Fatalf("v2 listing keeps source beside sources: %v", list)
	}

	got := result(t, root, 0, "config", "--add-source", mobile)
	if got["tokenCss"] != ".doan/sources/web/tokens.css" || !reflect.DeepEqual(got["serve"], []any{".doan/sources/web/public", ".doan/assets"}) {
		t.Fatalf("paths not moved: %v", got)
	}
	wantSources := []any{map[string]any{"name": "web", "remote": "github.com/acme/web"}, map[string]any{"name": "mobile", "remote": "github.com/acme/mobile"}}
	if !reflect.DeepEqual(got["sources"], wantSources) || got["changed"] != true {
		t.Fatal(got)
	}
	guidance, _ := got["guidance"].(string)
	if !strings.Contains(guidance, "../sources/web/") || !strings.Contains(guidance, ".doan/sources/web/") {
		t.Fatalf("guidance %q", guidance)
	}
	config := readFile(t, root, ".doan/config.json")
	if !strings.Contains(config, `"v": 3`) || strings.Contains(config, ".doan/source/") {
		t.Fatal(config)
	}

	list = result(t, root, 0, "ls")
	if _, ok := list["source"]; ok {
		t.Fatalf("v3 listing has a single source: %v", list)
	}
	rows := sourceRows(t, root)
	if len(rows) != 2 || rows[0]["name"] != "web" || rows[0]["state"] != "mapped" || !reflect.DeepEqual(rows[0]["scope"], []any{"public", "tokens.css"}) ||
		rows[1]["name"] != "mobile" || rows[1]["state"] != "mapped" || !reflect.DeepEqual(rows[1]["scope"], []any{}) || rows[1]["path"] != realPath(t, mobile) {
		t.Fatal(rows)
	}
	if !reflect.DeepEqual(list["scope"], []any{".doan/assets", ".doan/canvases"}) {
		t.Fatalf("source entries leaked into the Doan scope: %v", list["scope"])
	}
	if mappings := mappingFile(t, root); mappings.V != 2 || len(mappings.Sources) != 2 {
		t.Fatal(mappings)
	}
	result(t, root, 0, "config", "--add-serve", ".doan/sources/mobile/tokens.css")
	if rows := sourceRows(t, root); !reflect.DeepEqual(rows[1]["scope"], []any{"tokens.css"}) {
		t.Fatal(rows)
	}
}

func TestFirstSourceWithNameStartsAtVersionThree(t *testing.T) {
	root, web, _ := multiSourceProject(t)
	got := result(t, root, 0, "config", "--source-folder", web, "--source-name", "site")
	if !reflect.DeepEqual(got["sources"], []any{map[string]any{"name": "site", "remote": "github.com/acme/web"}}) || got["guidance"] != nil {
		t.Fatal(got)
	}
	result(t, root, 0, "config", "--token-css", ".doan/sources/site/tokens.css")
	usageMessage(t, root, "Config path does not exist", "config", "--token-css", ".doan/source/tokens.css")
	usageMessage(t, root, "Source path must exist", "config", "--token-css", ".doan/sources/other/tokens.css")
	if rows := sourceRows(t, root); len(rows) != 1 || rows[0]["name"] != "site" || rows[0]["state"] != "mapped" {
		t.Fatal(rows)
	}
}

func TestSourceAdditionRefusalsWriteNothing(t *testing.T) {
	root, web, mobile := multiSourceProject(t)
	result(t, root, 0, "config", "--add-source", web)
	config, mapping := readFile(t, root, ".doan/config.json"), readFile(t, root, ".git/info/doan-source")
	usageMessage(t, root, "Source repository is already linked", "config", "--add-source", web)
	usageMessage(t, root, "Source name is already used", "config", "--add-source", mobile, "--source-name", "web")
	usageMessage(t, root, "Source names use", "config", "--add-source", mobile, "--source-name", "Mobile")
	nested := filepath.Join(web, "packages", "tokens")
	putFile(t, nested, ".git/config", "[remote \"origin\"]\nurl=https://github.com/acme/tokens\n")
	usageMessage(t, root, "Source folder refused: source_overlap", "config", "--add-source", nested)
	alias := filepath.Join(t.TempDir(), "alias")
	if err := os.Symlink(nested, alias); err != nil {
		t.Fatal(err)
	}
	usageMessage(t, root, "Source folder refused: source_overlap", "config", "--add-source", alias)
	usageMessage(t, root, "cannot be combined", "config", "--add-source", mobile, "--clear-source")
	usageMessage(t, root, "cannot be combined", "config", "--add-source", mobile, "--remove-source", "web")
	usageMessage(t, root, "--source-name requires", "config", "--source-name", "web")
	usageMessage(t, root, "separately", "config", "--add-source", mobile, "--add-serve", ".doan/assets")
	if readFile(t, root, ".doan/config.json") != config || readFile(t, root, ".git/info/doan-source") != mapping {
		t.Fatal("a refused addition wrote")
	}
}

func TestSourceRelinkNeedsTargetAndKeepsOthers(t *testing.T) {
	root, web, mobile := multiSourceProject(t)
	result(t, root, 0, "config", "--add-source", web)
	result(t, root, 0, "config", "--add-source", mobile)
	moved := filepath.Join(t.TempDir(), "mobile-2")
	putFile(t, moved, ".git/config", "[remote \"origin\"]\nurl=https://github.com/acme/mobile\n")
	usageMessage(t, root, "Choose the source with --source-name", "config", "--source-folder", moved)
	usageMessage(t, root, "No configured source", "config", "--source-folder", moved, "--source-name", "tokens")
	usageMessage(t, root, "does not match", "config", "--source-folder", moved, "--source-name", "web")
	usageMessage(t, root, "several sources", "init", "--source-folder", moved)
	config := readFile(t, root, ".doan/config.json")
	got := result(t, root, 0, "config", "--source-folder", moved, "--source-name", "mobile")
	if got["changed"] != true || readFile(t, root, ".doan/config.json") != config {
		t.Fatal(got)
	}
	rows := sourceRows(t, root)
	if rows[0]["path"] != realPath(t, web) || rows[1]["path"] != realPath(t, moved) || rows[1]["state"] != "mapped" {
		t.Fatal(rows)
	}
	result(t, root, 0, "config", "--source-folder", mobile, "--source-remote", "acme/mobile")
	result(t, root, 0, "init", "--source-folder", moved, "--source-remote", "acme/mobile")
	if rows := sourceRows(t, root); rows[1]["path"] != realPath(t, moved) {
		t.Fatal(rows)
	}
}

func TestSourceRemovalKeepsVersionThreeUntilTheLast(t *testing.T) {
	root, web, mobile := multiSourceProject(t)
	result(t, root, 0, "config", "--add-source", web)
	result(t, root, 0, "config", "--add-source", mobile)
	result(t, root, 0, "config", "--token-css", ".doan/sources/mobile/tokens.css", "--add-serve", ".doan/sources/web/public")
	usageMessage(t, root, "No configured source", "config", "--remove-source", "tokens")
	got := result(t, root, 0, "config", "--remove-source", "acme/web")
	if !reflect.DeepEqual(got["sources"], []any{map[string]any{"name": "mobile", "remote": "github.com/acme/mobile"}}) || got["changed"] != true {
		t.Fatal(got)
	}
	if config := readFile(t, root, ".doan/config.json"); !strings.Contains(config, `"v": 3`) || !strings.Contains(config, ".doan/sources/web/public") {
		t.Fatal(config)
	}
	if rows := sourceRows(t, root); len(rows) != 1 || rows[0]["name"] != "mobile" || rows[0]["state"] != "mapped" {
		t.Fatal(rows)
	}
	got = result(t, root, 0, "config", "--remove-source", "mobile")
	if _, ok := got["sources"]; ok || got["tokenCss"] != ".doan/sources/mobile/tokens.css" {
		t.Fatal(got)
	}
	if config := readFile(t, root, ".doan/config.json"); !strings.Contains(config, `"v": 1`) {
		t.Fatal(config)
	}
	if len(mappingFile(t, root).Sources) != 2 {
		t.Fatal("removal dropped device mappings other worktrees may use")
	}
	list := result(t, root, 0, "ls")
	if _, ok := list["sources"]; ok {
		t.Fatal(list)
	}
}

const twoSourceCanvas = `<!doctype html><html><head><meta name="doan:canvas" content="%s"><meta name="doan:width" content="800"><link rel="stylesheet" href="../sources/%s/tokens.css"></head><body><div data-doan-frame="main" style="color:var(--%s)" data-doan-implements=".doan/sources/%s/tokens.css"></div></body></html>`

func sourceCanvas(name string) string {
	return strings.NewReplacer("%s", name).Replace(twoSourceCanvas)
}

func TestMixedSourceStatesCheckAndExport(t *testing.T) {
	root, web, mobile := multiSourceProject(t)
	result(t, root, 0, "config", "--add-source", web, "--source-name", "web")
	result(t, root, 0, "config", "--add-source", mobile)
	result(t, root, 0, "config", "--add-serve", ".doan/sources/web/tokens.css", "--add-serve", ".doan/sources/mobile/tokens.css")
	putFile(t, root, ".doan/canvases/web.html", sourceCanvas("web"))
	putFile(t, root, ".doan/canvases/mobile.html", sourceCanvas("mobile"))
	clean := result(t, root, 0, "check")
	if n := clean["summary"].(map[string]any)["warnings"]; n != float64(0) {
		t.Fatal(clean)
	}

	// Unlink mobile on this device only: web stays mapped.
	mappings := mappingFile(t, root)
	mappings.Sources = withoutRemote(mappings.Sources, "github.com/acme/mobile")
	data, err := repo.FormatSourceMappings(mappings)
	if err != nil {
		t.Fatal(err)
	}
	putFile(t, root, ".git/info/doan-source", string(data))
	rows := sourceRows(t, root)
	if rows[0]["state"] != "mapped" || rows[1]["state"] != "not_mapped" || rows[1]["name"] != "mobile" || rows[1]["remote"] != "github.com/acme/mobile" {
		t.Fatal(rows)
	}

	putFile(t, root, ".doan/canvases/web.html", strings.Replace(sourceCanvas("web"), "var(--web)", "var(--absent)", 1))
	check := result(t, root, 4, "check")
	codes := map[string]string{}
	for _, f := range check["findings"].([]any) {
		finding := f.(map[string]any)
		codes[finding["code"].(string)] = finding["path"].(string)
	}
	if codes["source_not_mapped"] != ".doan/sources/mobile/" || codes["undefined_token"] != ".doan/canvases/web.html" {
		t.Fatalf("mixed check %v", check)
	}
	scoped := result(t, root, 4, "check", ".doan/sources/web/tokens.css")
	if scoped["summary"].(map[string]any)["canvases"] != float64(1) {
		t.Fatal(scoped)
	}
	scoped = result(t, root, 0, "check", ".doan/sources/mobile/tokens.css")
	if scoped["summary"].(map[string]any)["canvases"] != float64(1) {
		t.Fatal(scoped)
	}
	usageMessage(t, root, "check takes paths", "check", ".doan/sources/Mobile/tokens.css")

	putFile(t, root, ".doan/canvases/web.html", sourceCanvas("web"))
	out := filepath.Join(t.TempDir(), "web.html")
	result(t, root, 0, "export", ".doan/canvases/web.html", "-o", out)
	if exported := readFile(t, filepath.Dir(out), "web.html"); !strings.Contains(exported, "--web:") {
		t.Fatal("web tokens were not inlined", exported[:min(len(exported), 3000)])
	}
	failure(t, root, "export_refused", "export", ".doan/canvases/mobile.html", "-o", filepath.Join(t.TempDir(), "mobile.html"))
}

func withoutRemote(mappings []repo.SourceMapping, remote string) []repo.SourceMapping {
	kept := []repo.SourceMapping{}
	for _, m := range mappings {
		if m.Remote != remote {
			kept = append(kept, m)
		}
	}
	return kept
}

func TestSameSnapshotSourceAdditionsKeepTheWinner(t *testing.T) {
	root, web, mobile := multiSourceProject(t)
	result(t, root, 0, "config", "--add-source", web)
	before, err := repo.Find(root, root)
	if err != nil {
		t.Fatal(err)
	}
	home := t.TempDir()
	mapping, err := repo.PrepareSource(root, mobile, home, "", "", "", nil)
	if err != nil {
		t.Fatal(err)
	}
	tokens := filepath.Join(t.TempDir(), "tokens")
	putFile(t, tokens, ".git/config", "[remote \"origin\"]\nurl=https://github.com/acme/tokens\n")
	result(t, root, 0, "config", "--add-source", tokens)
	next, _, err := repo.AddSource(before.Config, mapping.Remote, "")
	if err != nil {
		t.Fatal(err)
	}
	mappingBefore := readFile(t, root, ".git/info/doan-source")
	if _, problem := publishSource(root, home, "", repo.SourceMappingFile{}, &before.Config, next, mapping); problem == nil {
		t.Fatal("a stale addition replaced the published sources")
	}
	if readFile(t, root, ".git/info/doan-source") != mappingBefore {
		t.Fatal("the stale addition changed the device mapping")
	}
	rows := sourceRows(t, root)
	if len(rows) != 2 || rows[1]["remote"] != "github.com/acme/tokens" || rows[1]["state"] != "mapped" {
		t.Fatal(rows)
	}
	stale := before.Config
	stale.Serve = append(stale.Serve, ".doan/assets")
	putFile(t, root, ".doan/assets/a.png", "")
	if failure := updateConfig(before, stale); failure == nil {
		t.Fatal("an ordinary write accepted a stale source snapshot")
	}
	if rows := sourceRows(t, root); len(rows) != 2 {
		t.Fatal(rows)
	}
}

func TestOverlappingLinkPublishedMeanwhileIsRefused(t *testing.T) {
	root, web, _ := multiSourceProject(t)
	result(t, root, 0, "config", "--add-source", web, "--source-name", "web")
	nested := filepath.Join(t.TempDir(), "outer")
	inner := filepath.Join(nested, "inner")
	putFile(t, nested, ".git/config", "[remote \"origin\"]\nurl=https://github.com/acme/outer\n")
	putFile(t, inner, ".git/config", "[remote \"origin\"]\nurl=https://github.com/acme/inner\n")
	before, err := repo.Find(root, root)
	if err != nil {
		t.Fatal(err)
	}
	home := t.TempDir()
	mapping, err := repo.PrepareSource(root, inner, home, "", "", "", nil)
	if err != nil {
		t.Fatal(err)
	}
	next, _, err := repo.AddSource(before.Config, mapping.Remote, "")
	if err != nil {
		t.Fatal(err)
	}
	// Another worktree with the outer source configured already mapped it; its config is not this one's.
	other := next
	other.Sources = append(other.Sources, repo.Source{Name: "outer", Remote: "github.com/acme/outer"})
	if _, err := repo.WriteSourceMapping(root, home, repo.SourceMapping{Remote: "github.com/acme/outer", Path: realPath(t, nested)}); err != nil {
		t.Fatal(err)
	}
	if _, problem := publishSource(root, home, "", repo.SourceMappingFile{}, &before.Config, other, mapping); problem == nil || !strings.Contains(problem.Message, "source_overlap") {
		t.Fatalf("overlap published: %v", problem)
	}
	if _, problem := publishSource(root, home, "", repo.SourceMappingFile{}, &before.Config, next, mapping); problem != nil {
		t.Fatalf("an unconfigured mapping blocked the link: %v", problem)
	}
}

func TestPromotionWriteFailureRestoresMapping(t *testing.T) {
	root, web, mobile := multiSourceProject(t)
	result(t, root, 0, "config", "--add-source", web)
	config, mapping := readFile(t, root, ".doan/config.json"), readFile(t, root, ".git/info/doan-source")
	original, err := os.Stat(filepath.Join(root, ".git/info/doan-source"))
	if err != nil {
		t.Fatal(err)
	}
	doan := filepath.Join(root, ".doan")
	if err := os.Chmod(doan, 0555); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.Chmod(doan, 0755) })
	runJSON(t, root, 1, "config", "--add-source", mobile)
	if err := os.Chmod(doan, 0755); err != nil {
		t.Fatal(err)
	}
	if readFile(t, root, ".doan/config.json") != config || readFile(t, root, ".git/info/doan-source") != mapping {
		t.Fatal("a failed promotion left a partial write")
	}
	// The mapping was replaced and then restored, so the failure came after the mapping write.
	if restored, err := os.Stat(filepath.Join(root, ".git/info/doan-source")); err != nil || os.SameFile(original, restored) {
		t.Fatalf("the mapping was never written: %v", err)
	}
}

func TestStaleLinkKeepsGitAdoptedByAnotherSourceAddition(t *testing.T) {
	g := newGitInitFolder(t)
	putFile(t, g.root, ".doan/config.json", `{"v":1}`)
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
		result(t, dir, 0, "config", "--add-source", first, "--source-name", "first")
		return nil
	}
	flags := gitInitFlags(g.root, "repo", true)
	flags.SourceFolder = second
	if _, failure := Init(ctx, flags, nil); failure == nil {
		t.Fatal("stale connection succeeded")
	}
	if _, err := os.Lstat(filepath.Join(g.root, ".git")); err != nil {
		t.Fatalf("the winner's Git directory was removed: %v", err)
	}
	if rows := sourceRows(t, g.root); len(rows) != 1 || rows[0]["name"] != "first" || rows[0]["state"] != "mapped" {
		t.Fatal(rows)
	}
}

func TestFailedSourceInitKeepsGitAdoptedByLocalInit(t *testing.T) {
	g := newGitInitFolder(t)
	source := filepath.Join(g.base, "source")
	putFile(t, source, ".git/config", "[remote \"origin\"]\nurl=https://github.com/acme/demo\n")
	ctx := g.context(t)
	run := ctx.Git.Run
	ctx.Git.Run = func(git, dir string, args, env []string) error {
		if err := run(git, dir, args, env); err != nil {
			return err
		}
		result(t, dir, 0, "init", "--storage", "local")
		return nil
	}
	flags := gitInitFlags(g.root, "repo", true)
	flags.SourceFolder = source
	if _, failure := Init(ctx, flags, nil); failure == nil {
		t.Fatal("stale source init succeeded")
	}
	if _, err := os.Lstat(filepath.Join(g.root, ".git")); err != nil {
		t.Fatalf("the local init's Git directory was removed: %v", err)
	}
	if got := result(t, g.root, 0, "ls"); got["storage"] != "local" {
		t.Fatal(got)
	}
}

func TestSourceContainingUserDataIsRefusedAndNotMapped(t *testing.T) {
	root, web, _ := multiSourceProject(t)
	result(t, root, 0, "config", "--add-source", web)
	for _, userData := range []string{filepath.Join(web, "app-data"), filepath.Join(web, "absent", "deeper")} {
		if strings.HasSuffix(userData, "app-data") {
			if err := os.MkdirAll(userData, 0755); err != nil {
				t.Fatal(err)
			}
		}
		t.Setenv("DOAN_RUNTIME", filepath.Join(userData, "runtime.json"))
		if rows := sourceRows(t, root); rows[0]["state"] == "mapped" {
			t.Fatalf("%s: a source holding userData is mapped: %v", userData, rows)
		}
		usageMessage(t, root, "Source folder refused: protected", "config", "--source-folder", web)
		alias := filepath.Join(t.TempDir(), "alias")
		if err := os.Symlink(web, alias); err != nil {
			t.Fatal(err)
		}
		usageMessage(t, root, "Source folder refused: protected", "config", "--source-folder", alias)
	}
}

func TestStaleRelinkAndSourcePathWriteAreRefused(t *testing.T) {
	root, web, mobile := multiSourceProject(t)
	result(t, root, 0, "config", "--add-source", web)
	result(t, root, 0, "config", "--add-source", mobile)
	r, err := repo.Find(root, root)
	if err != nil {
		t.Fatal(err)
	}
	moved := filepath.Join(t.TempDir(), "web-2")
	putFile(t, moved, ".git/config", "[remote \"origin\"]\nurl=https://github.com/acme/web\n")
	other := filepath.Join(t.TempDir(), "web-3")
	putFile(t, other, ".git/config", "[remote \"origin\"]\nurl=https://github.com/acme/web\n")
	home := t.TempDir()
	seen := repo.ReadSourceMappings(root, home)
	mapping, err := repo.PrepareSource(root, other, home, "", "github.com/acme/web", "", nil)
	if err != nil {
		t.Fatal(err)
	}
	result(t, root, 0, "config", "--source-folder", moved, "--source-name", "web")
	if _, problem := linkSource(root, home, "", seen, &r.Config, mapping, ""); problem == nil {
		t.Fatal("a stale relink replaced the published one")
	}
	if rows := sourceRows(t, root); rows[0]["path"] != realPath(t, moved) {
		t.Fatal(rows)
	}

	// A token path resolved through the old link must not be published after the link moved.
	putFile(t, web, "only-here.css", ":root{}")
	result(t, root, 0, "config", "--source-folder", web, "--source-name", "web")
	r, err = repo.Find(root, root)
	if err != nil {
		t.Fatal(err)
	}
	seen = repo.ReadSourceMappings(root, home)
	next := r.Config
	next.TokenCSS = ".doan/sources/web/only-here.css"
	result(t, root, 0, "config", "--source-folder", moved, "--source-name", "web")
	if failure := updateSourceConfig(r, next, home, seen); failure == nil {
		t.Fatal("a source path resolved through a replaced link was published")
	}
	if got := result(t, root, 0, "config"); got["tokenCss"] != nil {
		t.Fatal(got)
	}
}

func TestCheckScopesUnmappedSourceCSSReachedByImport(t *testing.T) {
	root, web, mobile := multiSourceProject(t)
	result(t, root, 0, "config", "--add-source", web)
	result(t, root, 0, "config", "--add-source", mobile)
	putFile(t, root, ".doan/assets/main.css", `@import "../sources/mobile/tokens.css";`)
	putFile(t, root, ".doan/canvases/home.html", `<!doctype html><html><head><meta name="doan:canvas" content="home"><meta name="doan:width" content="800"><link rel="stylesheet" href="../assets/main.css"></head><body><div data-doan-frame="main"></div></body></html>`)
	mappings := mappingFile(t, root)
	mappings.Sources = withoutRemote(mappings.Sources, "github.com/acme/mobile")
	data, err := repo.FormatSourceMappings(mappings)
	if err != nil {
		t.Fatal(err)
	}
	putFile(t, root, ".git/info/doan-source", string(data))
	scoped := result(t, root, 0, "check", ".doan/sources/mobile/tokens.css")
	if scoped["summary"].(map[string]any)["canvases"] != float64(1) {
		t.Fatal(scoped)
	}
}

func TestUnreadableSourceScopeBlocksOnlyThatSource(t *testing.T) {
	root, web, mobile := multiSourceProject(t)
	result(t, root, 0, "config", "--add-source", web, "--source-name", "web")
	result(t, root, 0, "config", "--add-source", mobile)
	putFile(t, mobile, "shared/icons/a.svg", "<svg/>")
	result(t, root, 0, "config", "--add-serve", ".doan/sources/web/tokens.css", "--add-serve", ".doan/sources/mobile/shared/icons", "--add-serve", ".doan/sources/mobile/tokens.css")
	putFile(t, root, ".doan/canvases/web.html", sourceCanvas("web"))
	putFile(t, root, ".doan/canvases/mobile.html", sourceCanvas("mobile"))
	shared := filepath.Join(mobile, "shared")
	if err := os.Chmod(shared, 0); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.Chmod(shared, 0755) })
	rows := sourceRows(t, root)
	if rows[0]["state"] != "mapped" || rows[1]["state"] != "not_mapped" || rows[1]["path"] != realPath(t, mobile) {
		t.Fatal(rows)
	}
	check := result(t, root, 0, "check", ".doan/canvases/web.html")
	if check["summary"].(map[string]any)["errors"] != float64(0) {
		t.Fatal(check)
	}
	result(t, root, 0, "export", ".doan/canvases/web.html", "-o", filepath.Join(t.TempDir(), "web.html"))
	failure(t, root, "export_refused", "export", ".doan/canvases/mobile.html", "-o", filepath.Join(t.TempDir(), "mobile.html"))
}

// A nested project's local init adopts the Git a failing init created: its pair names another root.
func TestFailedInitKeepsGitAdoptedByNestedLocalInit(t *testing.T) {
	g := newGitInitFolder(t)
	source := filepath.Join(g.base, "source")
	putFile(t, source, ".git/config", "[remote \"origin\"]\nurl=https://github.com/acme/demo\n")
	nested := filepath.Join(g.root, "nested")
	if err := os.MkdirAll(nested, 0755); err != nil {
		t.Fatal(err)
	}
	ctx := g.context(t)
	run := ctx.Git.Run
	ctx.Git.Run = func(git, dir string, args, env []string) error {
		if err := run(git, dir, args, env); err != nil {
			return err
		}
		result(t, nested, 0, "init", "--storage", "local")
		return nil
	}
	flags := gitInitFlags(g.root, "repo", true)
	flags.SourceFolder = source
	if _, failure := initWithRename(ctx, flags, nil, func(string, string) error { return os.ErrPermission }); failure == nil {
		t.Fatal("expected the publication failure")
	}
	if _, err := os.Lstat(filepath.Join(g.root, ".git")); err != nil {
		t.Fatalf("the nested project's Git directory was removed: %v", err)
	}
	if got := result(t, nested, 0, "ls"); got["storage"] != "local" {
		t.Fatal(got)
	}
}

// A local init that wrote its own pair and then failed keeps the Git once another init published a config there
// relying on that pair (a waiting init reuses the pair after this one releases its locks).
func TestFailedLocalInitKeepsGitWhosePairAnotherConfigUses(t *testing.T) {
	g := newGitInitFolder(t)
	configPath := filepath.Join(g.root, ".doan/config.json")
	_, failure := initWithRename(g.context(t), gitInitFlags(g.root, "local", true), nil, func(string, string) error {
		if err := os.WriteFile(configPath, []byte(`{"v":1}`+"\n"), 0644); err != nil {
			t.Fatal(err)
		}
		return os.ErrPermission
	})
	if failure == nil {
		t.Fatal("expected the publication failure")
	}
	if _, err := os.Lstat(filepath.Join(g.root, ".git")); err != nil {
		t.Fatalf("the adopting init's Git directory was removed: %v", err)
	}
	if got := result(t, g.root, 0, "ls"); got["storage"] != "local" {
		t.Fatal(got)
	}
}

func TestSourceURLWithTrailingEmptySegmentIsOutside(t *testing.T) {
	root, web, mobile := multiSourceProject(t)
	result(t, root, 0, "config", "--add-source", web, "--source-name", "web")
	result(t, root, 0, "config", "--add-source", mobile)
	result(t, root, 0, "config", "--add-serve", ".doan/sources/web/public/", "--add-serve", ".doan/sources/web/tokens.css")
	putFile(t, root, ".doan/canvases/web.html", strings.Replace(sourceCanvas("web"), `tokens.css">`, `tokens.css/">`, 1))
	check := result(t, root, 4, "check", ".doan/canvases/web.html")
	found := false
	for _, f := range check["findings"].([]any) {
		found = found || f.(map[string]any)["code"] == "path_outside_repo"
	}
	if !found {
		t.Fatal(check)
	}
	failure(t, root, "export_refused", "export", ".doan/canvases/web.html", "-o", filepath.Join(t.TempDir(), "web.html"))
}
