package cli

import (
	"os"
	"path/filepath"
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
