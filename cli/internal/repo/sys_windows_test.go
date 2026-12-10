//go:build windows

package repo

import (
	"errors"
	"os"
	"path/filepath"
	"testing"

	"golang.org/x/sys/windows"
)

func TestLockDirectoryHoldsAnExclusiveLockOnWindows(t *testing.T) {
	dir := t.TempDir()
	lock, err := LockDirectory(dir)
	if err != nil {
		t.Fatal(err)
	}
	other, err := os.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer other.Close()
	var overlapped windows.Overlapped
	err = windows.LockFileEx(windows.Handle(other.Fd()), windows.LOCKFILE_EXCLUSIVE_LOCK|windows.LOCKFILE_FAIL_IMMEDIATELY, 0, 1, 0, &overlapped)
	if !errors.Is(err, windows.ERROR_LOCK_VIOLATION) {
		t.Fatalf("a second lock while held: %v, want ERROR_LOCK_VIOLATION", err)
	}
	lock.Close()
	if err := windows.LockFileEx(windows.Handle(other.Fd()), windows.LOCKFILE_EXCLUSIVE_LOCK|windows.LOCKFILE_FAIL_IMMEDIATELY, 0, 1, 0, &overlapped); err != nil {
		t.Fatalf("lock after release: %v", err)
	}
}

func TestClaimedGitOwnsOnlyItsOwnDirectoryOnWindows(t *testing.T) {
	root := t.TempDir()
	claimed, err := ClaimGitDir(root)
	if err != nil {
		t.Fatal(err)
	}
	info, err := os.Lstat(claimed.Path)
	if err != nil || !claimed.Owns(info) {
		t.Fatalf("claim does not own its .git: %v", err)
	}
	if err := os.Remove(claimed.Path); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(claimed.Path, 0755); err != nil {
		t.Fatal(err)
	}
	if info, err := os.Lstat(claimed.Path); err != nil || claimed.Owns(info) {
		t.Fatalf("a replaced .git still counts as the claim: %v", err)
	}
}

func TestExecutableUsesTheExtensionOnWindows(t *testing.T) {
	dir := t.TempDir()
	for name, want := range map[string]bool{"git.exe": true, "tool.CMD": true, "readme.txt": false, "git": false} {
		path := filepath.Join(dir, name)
		if err := os.WriteFile(path, nil, 0644); err != nil {
			t.Fatal(err)
		}
		if got := executable(path); got != want {
			t.Errorf("executable(%s) = %v, want %v", name, got, want)
		}
	}
	if executable(dir) {
		t.Error("a directory counts as executable")
	}
}

func TestOpenNoFollowRefusesALinkOnWindows(t *testing.T) {
	dir := t.TempDir()
	target := filepath.Join(dir, "target")
	if err := os.WriteFile(target, []byte("x"), 0644); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(dir, "link")
	if err := os.Symlink(target, link); err != nil {
		t.Skipf("symlinks need Developer Mode here: %v", err)
	}
	if f, err := openNoFollow(link); err == nil {
		f.Close()
		t.Fatal("opened a link")
	}
	if f, err := openAppendNoFollow(link, false); err == nil {
		f.Close()
		t.Fatal("appended through a link")
	}
}
