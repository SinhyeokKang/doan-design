//go:build windows

package repo

import (
	"errors"
	"os"
	"path/filepath"
	"testing"

	"golang.org/x/sys/windows"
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

// Windows answers a path through a file with its own codes, which localAdoption reads as ENOTDIR.
func TestNotDirectoryReadsWindowsCodes(t *testing.T) {
	for _, code := range []error{windows.ERROR_PATH_NOT_FOUND, windows.ERROR_DIRECTORY} {
		if !notDirectory(&os.PathError{Op: "lstat", Path: "x", Err: code}) {
			t.Errorf("%v is not a path through a file", code)
		}
	}
	if notDirectory(&os.PathError{Op: "lstat", Path: "x", Err: windows.ERROR_ACCESS_DENIED}) {
		t.Error("a denied path counts as a path through a file")
	}
	file := filepath.Join(t.TempDir(), "info")
	if err := os.WriteFile(file, nil, 0644); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Lstat(filepath.Join(file, "exclude")); !notDirectory(err) && !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("a path through a file: %v", err)
	}
}
