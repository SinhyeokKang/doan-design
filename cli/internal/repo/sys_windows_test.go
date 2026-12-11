//go:build windows

package repo

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// Windows cannot lock a directory handle: the lock is a per-user lock file, so a second writer waits for the first.
func TestLockDirectoryHoldsAnExclusiveLockOnWindows(t *testing.T) {
	useTempLocks(t)
	dir := filepath.Join(t.TempDir(), "홍길동 project")
	if err := os.Mkdir(dir, 0755); err != nil {
		t.Fatal(err)
	}
	lock, err := LockDirectory(dir)
	if err != nil {
		t.Fatal(err)
	}
	second := make(chan error, 1)
	go func() {
		other, err := LockDirectory(strings.ToLower(dir[:1]) + dir[1:])
		if err == nil {
			other.Close()
		}
		second <- err
	}()
	select {
	case err := <-second:
		t.Fatalf("a second lock while held: %v", err)
	case <-time.After(300 * time.Millisecond):
	}
	lock.Close()
	select {
	case err := <-second:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the second lock never came after release")
	}
	entries, err := os.ReadDir(dir)
	if err != nil || len(entries) != 0 {
		t.Fatalf("the locked directory gained entries: %v %v", entries, err)
	}
}

func TestLockDirectoryRefusesADirectoryReplacedWhileWaiting(t *testing.T) {
	useTempLocks(t)
	dir := filepath.Join(t.TempDir(), "project")
	if err := os.Mkdir(dir, 0755); err != nil {
		t.Fatal(err)
	}
	lock, err := LockDirectory(dir)
	if err != nil {
		t.Fatal(err)
	}
	second := make(chan error, 1)
	go func() {
		other, err := LockDirectory(dir)
		if err == nil {
			other.Close()
		}
		second <- err
	}()
	time.Sleep(200 * time.Millisecond)
	if err := os.Remove(dir); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(dir, 0755); err != nil {
		t.Fatal(err)
	}
	lock.Close()
	if err := <-second; err == nil {
		t.Fatal("a writer kept a lock on a directory replaced while it waited")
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

// A junction to a locked directory waits for the same lock, as a symlink does with flock on macOS.
func TestLockDirectoryThroughAJunctionWaitsOnWindows(t *testing.T) {
	useTempLocks(t)
	base := t.TempDir()
	dir := filepath.Join(base, "project")
	if err := os.Mkdir(dir, 0755); err != nil {
		t.Fatal(err)
	}
	alias := filepath.Join(base, "alias")
	junction(t, alias, dir)
	lock, err := LockDirectory(dir)
	if err != nil {
		t.Fatal(err)
	}
	second := make(chan error, 1)
	go func() {
		other, err := LockDirectory(alias)
		if err == nil {
			other.Close()
		}
		second <- err
	}()
	select {
	case err := <-second:
		t.Fatalf("the junction took its own lock: %v", err)
	case <-time.After(300 * time.Millisecond):
	}
	lock.Close()
	if err := <-second; err != nil {
		t.Fatal(err)
	}
}
