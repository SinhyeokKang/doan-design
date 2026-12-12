package thumbnail

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"syscall"
	"testing"
	"time"
)

func doanRoot(t *testing.T) string {
	t.Helper()
	root := t.TempDir()
	if err := os.MkdirAll(filepath.Join(root, ".doan"), 0755); err != nil {
		t.Fatal(err)
	}
	return root
}

func TestWriteReplacesAtomicallyAndSweepsLeftovers(t *testing.T) {
	root := doanRoot(t)
	leftover := filepath.Join(root, ".doan/.thumbnail-123.tmp")
	running := filepath.Join(root, ".doan/.thumbnail-456.tmp")
	unrelated := filepath.Join(root, ".doan/.config-1")
	old := time.Now().Add(-2 * time.Minute)
	for _, p := range []string{leftover, running, unrelated} {
		if err := os.WriteFile(p, []byte("x"), 0644); err != nil {
			t.Fatal(err)
		}
		if p != running {
			if err := os.Chtimes(p, old, old); err != nil {
				t.Fatal(err)
			}
		}
	}
	path, err := Write(root, []byte("first"))
	if err != nil || path != filepath.Join(root, ".doan", FileName) {
		t.Fatal(path, err)
	}
	if _, err := Write(root, []byte("second")); err != nil {
		t.Fatal(err)
	}
	if data, err := os.ReadFile(path); err != nil || string(data) != "second" {
		t.Fatal(string(data), err)
	}
	if _, err := os.Stat(leftover); !os.IsNotExist(err) {
		t.Fatal("leftover temporary file stayed", err)
	}
	if _, err := os.Stat(unrelated); err != nil {
		t.Fatal("swept a file that is not a thumbnail temporary file", err)
	}
	if _, err := os.Stat(running); err != nil {
		t.Fatal("swept a fresh temporary file another write may own", err)
	}
	entries, _ := os.ReadDir(filepath.Join(root, ".doan"))
	if len(entries) != 3 {
		t.Fatal(entries)
	}
}

func TestWriteAndClearReplaceASymlinkWithoutTouchingItsTarget(t *testing.T) {
	root := doanRoot(t)
	target := filepath.Join(t.TempDir(), "elsewhere.png")
	if err := os.WriteFile(target, []byte("keep"), 0644); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(root, ".doan", FileName)
	if err := os.Symlink(target, link); err != nil {
		t.Skip("symlinks unavailable:", err)
	}
	if _, err := Write(root, []byte("new")); err != nil {
		t.Fatal(err)
	}
	if info, err := os.Lstat(link); err != nil || !info.Mode().IsRegular() {
		t.Fatal("thumbnail is still a link", info, err)
	}
	if err := os.Remove(link); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(target, link); err != nil {
		t.Fatal(err)
	}
	if _, removed, err := Clear(root); err != nil || !removed {
		t.Fatal(removed, err)
	}
	if data, err := os.ReadFile(target); err != nil || string(data) != "keep" {
		t.Fatal("link target changed", string(data), err)
	}
}

func TestClearMissingSucceeds(t *testing.T) {
	root := doanRoot(t)
	path, removed, err := Clear(root)
	if err != nil || removed || path != filepath.Join(root, ".doan", FileName) {
		t.Fatal(path, removed, err)
	}
	if _, err := Write(root, []byte("x")); err != nil {
		t.Fatal(err)
	}
	if _, removed, err := Clear(root); err != nil || !removed {
		t.Fatal(removed, err)
	}
	if _, err := os.Lstat(filepath.Join(root, ".doan", FileName)); !os.IsNotExist(err) {
		t.Fatal(err)
	}
}

func TestWriteRefusesALinkedDoanDirectory(t *testing.T) {
	root := t.TempDir()
	outside := t.TempDir()
	if err := os.Symlink(outside, filepath.Join(root, ".doan")); err != nil {
		t.Skip("symlinks unavailable:", err)
	}
	if _, err := Write(root, []byte("x")); err == nil {
		t.Fatal("wrote through a linked .doan")
	}
	if entries, _ := os.ReadDir(outside); len(entries) != 0 {
		t.Fatal(entries)
	}
	if _, _, err := Clear(root); err == nil {
		t.Fatal("cleared through a linked .doan")
	}
}

func TestWriteFailsInAReadOnlyDoanDirectory(t *testing.T) {
	if runtime.GOOS == "windows" || os.Geteuid() == 0 {
		t.Skip("directory permissions do not stop this user")
	}
	root := doanRoot(t)
	dir := filepath.Join(root, ".doan")
	if err := os.Chmod(dir, 0555); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.Chmod(dir, 0755) })
	if _, err := Write(root, []byte("x")); err == nil {
		t.Fatal("wrote into a read-only .doan")
	}
	if entries, _ := os.ReadDir(dir); len(entries) != 0 {
		t.Fatal(entries)
	}
}

func TestRenameRetriesPermissionErrorsOnWindows(t *testing.T) {
	denied := &fs.PathError{Op: "rename", Path: "x", Err: fs.ErrPermission}
	for _, tt := range []struct {
		name    string
		windows bool
		fails   int
		calls   int
		ok      bool
	}{
		{"windows succeeds after a busy reader", true, 2, 3, true},
		{"windows gives up", true, 100, renameAttempts, false},
		{"elsewhere no retry", false, 1, 1, false},
	} {
		t.Run(tt.name, func(t *testing.T) {
			calls, slept := 0, time.Duration(0)
			rename := func(string, string) error {
				calls++
				if calls <= tt.fails {
					return denied
				}
				return nil
			}
			err := renameRetrying(rename, func(d time.Duration) { slept += d }, tt.windows)("a", "b")
			if (err == nil) != tt.ok || calls != tt.calls || (err != nil && !errors.Is(err, fs.ErrPermission)) {
				t.Fatal(err, calls)
			}
			if !tt.windows && slept != 0 {
				t.Fatal(slept)
			}
		})
	}
	// ERROR_SHARING_VIOLATION is not a permission error, but a reader holding the file causes it too.
	sharing := &os.LinkError{Op: "rename", Old: "a", New: "b", Err: syscall.Errno(32)}
	calls := 0
	err := renameRetrying(func(string, string) error {
		calls++
		if calls < 3 {
			return sharing
		}
		return nil
	}, func(time.Duration) {}, true)("a", "b")
	if err != nil || calls != 3 {
		t.Fatal("did not retry a sharing violation on Windows", err, calls)
	}
	calls = 0
	if err := renameRetrying(func(string, string) error { calls++; return sharing }, func(time.Duration) {}, false)("a", "b"); err != sharing || calls != 1 {
		t.Fatal("errno 32 is EPIPE outside Windows; never retried there", err, calls)
	}
	other := errors.New("other")
	calls = 0
	err = renameRetrying(func(string, string) error { calls++; return other }, func(time.Duration) {}, true)("a", "b")
	if err != other || calls != 1 {
		t.Fatal("retried an error other than permission", err, calls)
	}
}
