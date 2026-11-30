package repo

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestSourceConfigPublishRollback(t *testing.T) {
	root := t.TempDir()
	home := t.TempDir()
	put(t, root, ".git/config", "[core]\nrepositoryformatversion=0\n")
	mapping := SourceMapping{V: 1, Remote: "github.com/acme/studio", Path: "/tmp/source"}
	refusal := errors.New("synthetic publish refusal")
	if err := WriteSourceConfig(root, home, mapping, func() error { return refusal }); !errors.Is(err, refusal) {
		t.Fatal(err)
	}
	path := filepath.Join(root, ".git/info/doan-source")
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatalf("new mapping remained: %v", err)
	}
	previous := mapping
	previous.Path = "/tmp/prior"
	if _, err := WriteSourceMapping(root, home, previous); err != nil {
		t.Fatal(err)
	}
	if err := WriteSourceConfig(root, home, mapping, func() error { return refusal }); !errors.Is(err, refusal) {
		t.Fatal(err)
	}
	bytes, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	got, err := parseSourceMapping(bytes)
	if err != nil || got != previous {
		t.Fatalf("%+v %v", got, err)
	}
}

func TestSourceMappingIOAndStates(t *testing.T) {
	temp := t.TempDir()
	root := filepath.Join(temp, "design")
	folder := filepath.Join(temp, "source")
	home := filepath.Join(temp, "home")
	put(t, root, ".git/config", "[core]\nrepositoryformatversion=0\n")
	put(t, folder, ".git/config", "[remote \"origin\"]\nurl=https://github.com/acme/studio\n")
	put(t, folder, "tokens.css", ":root{}")
	mapping, err := PrepareSource(root, folder, home, filepath.Join(temp, "userdata"), "")
	if err != nil {
		t.Fatal(err)
	}
	config := Config{V: 2, Sources: []Source{{Remote: mapping.Remote}}, TokenCSS: ".doan/source/tokens.css"}
	info, err := ReadSource(root, home, "", config)
	if err != nil || info.State != "not_mapped" {
		t.Fatalf("%+v %v", info, err)
	}
	if _, err := WriteSourceMapping(root, home, mapping); err != nil {
		t.Fatal(err)
	}
	info, err = ReadSource(root, home, "", config)
	if err != nil || info.State != "mapped" || len(info.Scope) != 1 {
		t.Fatalf("%+v %v", info, err)
	}
	if err := os.Rename(folder, folder+"-away"); err != nil {
		t.Fatal(err)
	}
	info, err = ReadSource(root, home, "", config)
	if err != nil || info.State != "missing" {
		t.Fatalf("%+v %v", info, err)
	}
	if err := os.Rename(folder+"-away", folder); err != nil {
		t.Fatal(err)
	}
	put(t, folder, ".git/config", "[remote \"origin\"]\nurl=https://github.com/other/repo\n")
	info, err = ReadSource(root, home, "", config)
	if err != nil || info.State != "mismatch" {
		t.Fatalf("%+v %v", info, err)
	}
	put(t, root, ".git/info/doan-source", "broken")
	info, err = ReadSource(root, home, "", config)
	if err != nil || info.State != "not_mapped" {
		t.Fatalf("%+v %v", info, err)
	}
}

func TestSourceMappingUsesCommonGitDirectoryAndCanonicalFolder(t *testing.T) {
	temp := t.TempDir()
	root := filepath.Join(temp, "design")
	worktree := filepath.Join(temp, "worktree")
	source := filepath.Join(temp, "source")
	home := filepath.Join(temp, "home")
	put(t, root, ".git/config", "[core]\nrepositoryformatversion=0\n")
	put(t, root, ".git/worktrees/design/commondir", "../..\n")
	put(t, worktree, ".git", "gitdir: ../design/.git/worktrees/design\n")
	put(t, source, ".git/config", "[remote \"upstream\"]\nurl=https://github.com/acme/studio\n")
	alias := filepath.Join(temp, "alias")
	if err := os.Symlink(source, alias); err != nil {
		t.Fatal(err)
	}
	mapping, err := PrepareSource(root, alias, home, "", "")
	if err != nil {
		t.Fatal(err)
	}
	real, err := filepath.EvalSymlinks(source)
	if err != nil || mapping.Path != real {
		t.Fatalf("mapping %+v %v", mapping, err)
	}
	if _, err := WriteSourceMapping(worktree, home, mapping); err != nil {
		t.Fatal(err)
	}
	info, err := ReadSource(root, home, "", Config{V: 2, Sources: []Source{{Remote: mapping.Remote}}})
	if err != nil || info.State != "mapped" {
		t.Fatalf("%+v %v", info, err)
	}
	for _, folder := range []string{root, filepath.Dir(root), filepath.Join(source, "nested")} {
		if err := os.MkdirAll(folder, 0755); err != nil {
			t.Fatal(err)
		}
		if _, err := PrepareSource(root, folder, home, "", ""); err == nil {
			t.Fatalf("accepted %s", folder)
		}
	}
	if _, err := PrepareSource(root, source, home, temp, ""); err == nil {
		t.Fatal("accepted userData source")
	}
}
