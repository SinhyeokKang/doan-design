package repo

import (
	"io/fs"
	"os"
	"path/filepath"
	"reflect"
	"testing"
	"testing/fstest"
	"time"
)

func TestBelowBoundariesAndConfig(t *testing.T) {
	for _, gitfile := range []bool{false, true} {
		dir := t.TempDir()
		if gitfile {
			put(t, dir, ".git", "gitdir: ../meta")
		} else {
			put(t, dir, ".git/HEAD", "")
		}
		for _, sub := range []string{".", "z", "a", "a/nested", ".hidden", "node_modules", "module", "worktree", "repository", "linkgit"} {
			put(t, dir, filepath.Join(sub, ".doan/config.json"), `{"v":1}`)
		}
		put(t, dir, "repository/.git/HEAD", "")
		put(t, dir, "module/.git", "gitdir: ../.git/modules/module")
		put(t, dir, "worktree/.git", "gitdir: ../meta")
		link(t, "missing", filepath.Join(dir, "linkgit/.git"))
		link(t, "a", filepath.Join(dir, "alias"))
		put(t, dir, "bad/.doan/config.json/child", "")
		put(t, dir, "future/.doan/config.json", `{"v":99}`)
		got, truncated := findBelow(os.DirFS(dir), defaultBelowLimits())
		want := []BelowRoot{{"a", ""}, {"a/nested", ""}, {"bad", "invalid_config"}, {"future", "unsupported_version"}, {"z", ""}}
		if truncated || !reflect.DeepEqual(got, want) {
			t.Fatalf("file marker %t: roots=%v truncated=%t", gitfile, got, truncated)
		}
	}
}

type unreadableBelow struct{ fstest.MapFS }

func (f unreadableBelow) ReadDir(path string) ([]fs.DirEntry, error) {
	if path == "b" {
		return nil, fs.ErrPermission
	}
	return f.MapFS.ReadDir(path)
}
func TestBelowLimitsAndReadFailure(t *testing.T) {
	tree := fstest.MapFS{"a/.doan/config.json": {Data: []byte(`{"v":1}`)}, "b/nested/.doan/config.json": {Data: []byte(`{"v":1}`)}}
	for _, name := range []string{"depth", "folders", "roots", "time", "permission"} {
		t.Run(name, func(t *testing.T) {
			var source fs.FS = tree
			limits := defaultBelowLimits()
			want := []BelowRoot{{"a", ""}}
			switch name {
			case "depth":
				limits.depth = 1
			case "folders":
				limits.dirs = 2
			case "roots":
				limits.roots = 1
			case "time":
				limits.timeout = -time.Nanosecond
				want = []BelowRoot{}
			case "permission":
				source = unreadableBelow{tree}
			}
			got, cut := findBelow(source, limits)
			if !cut || !reflect.DeepEqual(got, want) {
				t.Fatalf("roots=%v truncated=%t", got, cut)
			}
		})
	}
}
func TestBelowUnreadableDirectory(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("root can read mode 000")
	}
	dir := t.TempDir()
	put(t, dir, "hidden/root/.doan/config.json", `{"v":1}`)
	denied := filepath.Join(dir, "hidden")
	if err := os.Chmod(denied, 0); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(denied, 0700) })
	got, cut := findBelow(os.DirFS(dir), defaultBelowLimits())
	if len(got) != 0 || !cut {
		t.Fatal(got, cut)
	}
}

func TestBelowUsesTheFilesystemsSpellingOfTheConfigMarker(t *testing.T) {
	dir := t.TempDir()
	put(t, dir, "child/.DOAN/config.json", `{"v":1}`)
	_, err := os.Stat(filepath.Join(dir, "child/.doan/config.json"))
	want := []BelowRoot{}
	if err == nil {
		want = append(want, BelowRoot{Path: "child"})
	} else if !os.IsNotExist(err) {
		t.Fatal(err)
	}
	got, cut := findBelow(os.DirFS(dir), defaultBelowLimits())
	if !reflect.DeepEqual(got, want) || cut {
		t.Fatal(got, cut, "want", want)
	}
}
