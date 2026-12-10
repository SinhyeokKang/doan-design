//go:build windows

package repo

import (
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"golang.org/x/sys/windows"
)

func useTempLocks(t *testing.T) {
	t.Helper()
	locks := t.TempDir()
	saved := lockRoot
	lockRoot = func() (string, error) { return locks, nil }
	t.Cleanup(func() { lockRoot = saved })
}

// RollbackGit removes the claimed .git under its own lock and with the project locked by another writer: no lock
// holds a handle on the directory it removes.
func TestRollbackGitDeletesGitWhileLocksAreHeldOnWindows(t *testing.T) {
	useTempLocks(t)
	root := t.TempDir()
	claimed, err := ClaimGitDir(root)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(claimed.Path, "HEAD"), []byte("ref: refs/heads/main\n"), 0644); err != nil {
		t.Fatal(err)
	}
	project, err := LockDirectory(root)
	if err != nil {
		t.Fatal(err)
	}
	defer project.Close()
	removed, err := RollbackGit(claimed)
	if err != nil || !removed {
		t.Fatalf("rollback: removed %v, %v", removed, err)
	}
	if _, err := os.Lstat(claimed.Path); !os.IsNotExist(err) {
		t.Fatalf(".git is still there: %v", err)
	}
}

// junction makes a directory junction, which needs no administrator or Developer Mode.
func junction(t *testing.T, link, target string) {
	t.Helper()
	if out, err := exec.Command("cmd", "/c", "mklink", "/J", link, target).CombinedOutput(); err != nil {
		t.Fatalf("mklink /J: %v\n%s", err, out)
	}
}

func TestOpenNoFollowRefusesAJunctionOnWindows(t *testing.T) {
	dir := t.TempDir()
	target := filepath.Join(dir, "target")
	if err := os.Mkdir(target, 0755); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(dir, "link")
	junction(t, link, target)
	if f, err := openNoFollow(link); err == nil {
		f.Close()
		t.Fatal("opened a junction")
	}
	if f, err := openAppendNoFollow(link, false); err == nil {
		f.Close()
		t.Fatal("appended through a junction")
	}
}

// Names Windows cannot hold or resolve are missing paths, as their macOS counterparts are.
func TestIsMissingPathOnWindowsErrors(t *testing.T) {
	_, err := os.Lstat(filepath.Join(t.TempDir(), "a*b.png"))
	if err == nil || !IsMissingPath(err) {
		t.Fatalf("invalid name: %v", err)
	}
	for _, e := range []error{windows.ERROR_INVALID_NAME, windows.ERROR_CANT_RESOLVE_FILENAME, windows.ERROR_FILENAME_EXCED_RANGE, windows.ERROR_DIRECTORY} {
		if !IsMissingPath(&os.PathError{Op: "lstat", Path: "x", Err: e}) {
			t.Errorf("%v is not a missing path", e)
		}
	}
	if IsMissingPath(&os.PathError{Op: "open", Path: "x", Err: windows.ERROR_ACCESS_DENIED}) {
		t.Error("a denied path counts as missing")
	}
}
