//go:build windows

package repo

import (
	"os"
	"path/filepath"
	"testing"
)

func TestInitGitFindsGitExeOnWindowsPath(t *testing.T) {
	bin := t.TempDir()
	git := filepath.Join(bin, "git.exe")
	if err := os.WriteFile(git, nil, 0644); err != nil {
		t.Fatal(err)
	}
	root := t.TempDir()
	var ran string
	host := SystemGitHost([]string{"Path=" + bin, `SystemRoot=C:\Windows`})
	host.Run = func(path, dir string, args, env []string) error {
		ran = path
		return os.ErrInvalid
	}
	if _, err := InitGit(root, t.TempDir(), host); err == nil {
		t.Fatal("a failed git init succeeded")
	}
	if ran != git {
		t.Fatalf("ran %q, want %q", ran, git)
	}
}
