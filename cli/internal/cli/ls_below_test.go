package cli

import (
	"bytes"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func TestListBelowResults(t *testing.T) {
	root := initialized(t)
	root, err := filepath.EvalSymlinks(root)
	if err != nil {
		t.Fatal(err)
	}
	putFile(t, root, ".git/HEAD", "ref: refs/heads/main")
	paths := []any{}
	for _, state := range []string{"empty", "found", "truncated"} {
		if state == "found" {
			putFile(t, root, "a/.doan/config.json", `{"v":1}`)
			paths = append(paths, map[string]any{"path": filepath.Join(root, "a")})
		}
		if state == "truncated" {
			putFile(t, root, "a/b/c/d/e/f/g/h/i/.doan/config.json", `{"v":1}`)
		}
		want := result(t, root, 0, "ls")
		if _, ok := want["below"]; ok {
			t.Fatal(want)
		}
		want["worktreeRoot"] = root
		want["below"] = paths
		if state == "truncated" {
			want["belowTruncated"] = true
		}
		if got := result(t, root, 0, "ls", "--below"); !reflect.DeepEqual(got, want) {
			t.Fatalf("%s: got %v want %v", state, got, want)
		}
	}
}
func TestListBelowErrors(t *testing.T) {
	root, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	putFile(t, root, ".git/HEAD", "ref: refs/heads/main")
	putFile(t, root, "bad/.doan/config.json", "{")
	want := []any{map[string]any{"path": filepath.Join(root, "bad"), "code": "invalid_config"}}
	for _, code := range []string{"repo_not_found", "invalid_config", "unsupported_version"} {
		switch code {
		case "invalid_config":
			putFile(t, root, ".doan/config.json", "{")
		case "unsupported_version":
			putFile(t, root, ".doan/config.json", `{"v":99}`)
		}
		got := runJSON(t, root, 2, "ls", "--below")["error"].(map[string]any)
		if got["code"] != code || got["worktreeRoot"] != root || !reflect.DeepEqual(got["below"], want) {
			t.Fatal(got)
		}
	}
}
func TestListBelowSkipped(t *testing.T) {
	for _, reason := range []string{"outside", "unreadable", "home", "above", "home-dotfiles"} {
		t.Run(reason, func(t *testing.T) {
			root := t.TempDir()
			home := t.TempDir()
			switch reason {
			case "unreadable":
				putFile(t, root, ".git", "broken")
			case "home":
				home = root
				putFile(t, root, ".git/HEAD", "")
			case "above":
				home = filepath.Join(root, "home")
				putFile(t, root, "home/file", "")
				putFile(t, root, ".git/HEAD", "")
			case "home-dotfiles":
				home = root
				putFile(t, root, ".git/HEAD", "")
				root = filepath.Join(root, "child")
			}
			t.Setenv("HOME", home)
			putFile(t, root, "below/.doan/config.json", `{"v":1}`)
			got := runJSON(t, root, 2, "ls", "--below")["error"].(map[string]any)
			if got["code"] != "repo_not_found" || got["below"] != nil || got["belowTruncated"] != nil {
				t.Fatal(got)
			}
		})
	}
}
func TestListBelowFlagIsJSONOnlyAndHidden(t *testing.T) {
	var out, stderr bytes.Buffer
	code := Run([]string{"ls", "--below", "--repo", t.TempDir()}, strings.NewReader(""), &out, &stderr)
	if code != 2 || !strings.Contains(stderr.String(), "--json") {
		t.Fatal(code, out.String(), stderr.String())
	}
	out.Reset()
	stderr.Reset()
	if Run([]string{"ls", "--help"}, strings.NewReader(""), &out, &stderr) != 0 || strings.Contains(out.String()+stderr.String(), "--below") {
		t.Fatal(out.String(), stderr.String())
	}
}

func TestListBelowStaysInPickedWorktree(t *testing.T) {
	outer, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	putFile(t, outer, ".git/HEAD", "ref: refs/heads/main")
	putFile(t, outer, ".doan/config.json", `{"v":1}`)
	putFile(t, outer, "sibling/.doan/config.json", `{"v":1}`)
	inner := filepath.Join(outer, "vendor", "inner")
	putFile(t, inner, ".git/HEAD", "ref: refs/heads/main")
	putFile(t, inner, "a/.doan/config.json", `{"v":1}`)
	t.Chdir(inner)
	ordinary := cliEnvelope(t, "ls")
	if ordinary["result"].(map[string]any)["root"] != outer {
		t.Fatal(ordinary)
	}
	got := cliEnvelope(t, "ls", "--below")
	want := []any{map[string]any{"path": filepath.Join(inner, "a")}}
	failure, ok := got["error"].(map[string]any)
	if !ok || failure["worktreeRoot"] != inner || failure["code"] != "repo_not_found" || !reflect.DeepEqual(failure["below"], want) {
		t.Fatal(got)
	}
}
