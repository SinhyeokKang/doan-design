//go:build !windows

package repo

import (
	"errors"
	"os"
	"path/filepath"
	"syscall"
	"testing"
)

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
