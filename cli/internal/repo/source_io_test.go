package repo

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
)

func TestSourceConfigPublishRollback(t *testing.T) {
	root := t.TempDir()
	home := t.TempDir()
	put(t, root, ".git/config", "[core]\nrepositoryformatversion=0\n")
	mapping := SourceMapping{Remote: "github.com/acme/studio", Path: "/tmp/source"}
	refusal := errors.New("synthetic publish refusal")
	if _, err := WriteSourceConfig(root, home, mapping, nil, func() error { return refusal }); !errors.Is(err, refusal) {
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
	if _, err := WriteSourceConfig(root, home, mapping, nil, func() error { return refusal }); !errors.Is(err, refusal) {
		t.Fatal(err)
	}
	bytes, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	got, err := ParseSourceMappings(bytes)
	if err != nil || len(got.Sources) != 1 || got.Sources[0] != previous {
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
	mapping, err := PrepareSource(root, folder, home, filepath.Join(temp, "userdata"), "", "", nil)
	if err != nil {
		t.Fatal(err)
	}
	config := Config{V: 2, Sources: []Source{{Remote: mapping.Remote}}, TokenCSS: ".doan/source/tokens.css"}
	info, err := readFirstSource(root, home, "", config)
	if err != nil || info.State != "not_mapped" {
		t.Fatalf("%+v %v", info, err)
	}
	if _, err := WriteSourceMapping(root, home, mapping); err != nil {
		t.Fatal(err)
	}
	info, err = readFirstSource(root, home, "", config)
	if err != nil || info.State != "mapped" || len(info.Scope) != 1 {
		t.Fatalf("%+v %v", info, err)
	}
	if err := os.Rename(folder, folder+"-away"); err != nil {
		t.Fatal(err)
	}
	info, err = readFirstSource(root, home, "", config)
	if err != nil || info.State != "missing" {
		t.Fatalf("%+v %v", info, err)
	}
	if err := os.Rename(folder+"-away", folder); err != nil {
		t.Fatal(err)
	}
	put(t, folder, ".git/config", "[remote \"origin\"]\nurl=https://github.com/other/repo\n")
	info, err = readFirstSource(root, home, "", config)
	if err != nil || info.State != "mismatch" {
		t.Fatalf("%+v %v", info, err)
	}
	put(t, root, ".git/info/doan-source", "broken")
	info, err = readFirstSource(root, home, "", config)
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
	mapping, err := PrepareSource(root, alias, home, "", "", "", nil)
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
	info, err := readFirstSource(root, home, "", Config{V: 2, Sources: []Source{{Remote: mapping.Remote}}})
	if err != nil || info.State != "mapped" {
		t.Fatalf("%+v %v", info, err)
	}
	for _, folder := range []string{root, filepath.Dir(root), filepath.Join(source, "nested")} {
		if err := os.MkdirAll(folder, 0755); err != nil {
			t.Fatal(err)
		}
		if _, err := PrepareSource(root, folder, home, "", "", "", nil); err == nil {
			t.Fatalf("accepted %s", folder)
		}
	}
	if _, err := PrepareSource(root, source, home, temp, "", "", nil); err == nil {
		t.Fatal("accepted userData source")
	}
}

func TestSourceCanonicalDiskSpelling(t *testing.T) {
	base := t.TempDir()
	folder := filepath.Join(base, "Source")
	put(t, folder, ".git/config", "[remote \"test\"]\nurl=https://github.com/acme/studio\n")
	alias := filepath.Join(base, "source")
	if _, err := os.Stat(alias); os.IsNotExist(err) {
		t.Skip("volume distinguishes case")
	}
	m, err := PrepareSource(t.TempDir(), alias, t.TempDir(), "", "", "", nil)
	want, errCanonical := canonical(folder)
	if errCanonical != nil {
		t.Fatal(errCanonical)
	}
	if err != nil || m.Path != want {
		t.Fatalf("path %q want %q: %v", m.Path, want, err)
	}
}

func TestSourcePublishOwnsCommonDirectory(t *testing.T) {
	root, home := t.TempDir(), t.TempDir()
	put(t, root, ".git/config", "[core]\nrepositoryformatversion=0\n")
	worktree := t.TempDir()
	put(t, root, ".git/worktrees/second/commondir", "../..\n")
	put(t, worktree, ".git", "gitdir: "+filepath.Join(root, ".git/worktrees/second")+"\n")
	_, err := WriteSourceConfig(worktree, home, SourceMapping{Remote: "github.com/acme/studio", Path: t.TempDir()}, nil, func() error {
		for _, dir := range []string{worktree, filepath.Join(root, ".git")} {
			f, err := os.Open(dir)
			if err != nil {
				return err
			}
			defer f.Close()
			if err := syscall.Flock(int(f.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); !errors.Is(err, syscall.EWOULDBLOCK) {
				t.Errorf("publication must hold the lock on %s: %v", dir, err)
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}

func TestSourceKnownAbsentAndUnreadableGit(t *testing.T) {
	folder, home := t.TempDir(), t.TempDir()
	if facts := sourceFacts(folder, home, ""); facts.GitTop || facts.Uncertain {
		t.Errorf("confirmed ordinary folder: %+v", facts)
	}
	put(t, folder, ".git/config", "[incomplete")
	_, err := PrepareSource(t.TempDir(), folder, home, "", "github.com/acme/studio", "", nil)
	if err == nil || strings.Contains(err.Error(), "does not match") {
		t.Errorf("expected indeterminate identity: %v", err)
	}
}

func readFirstSource(root, home, userData string, config Config) (*SourceInfo, error) {
	sources, err := ReadSources(root, home, userData, config)
	if err != nil || len(sources) == 0 {
		return nil, err
	}
	return sources[0], nil
}
