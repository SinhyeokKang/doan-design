//go:build !windows

package repo

import (
	"path/filepath"
	"syscall"
	"testing"
)

func TestGitInfoRejectsFIFO(t *testing.T) {
	root := t.TempDir()
	put(t, root, ".git/config", "")
	if err := syscall.Mkfifo(filepath.Join(root, ".git/HEAD"), 0600); err != nil {
		t.Fatal(err)
	}
	if got := ReadGit(root, ""); got != nil {
		t.Fatal(got)
	}
}
