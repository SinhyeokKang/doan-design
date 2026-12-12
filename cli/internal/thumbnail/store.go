package thumbnail

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"time"

	"github.com/SinhyeokKang/doan-design/cli/internal/repo"
)

const FileName = "thumbnail.png"

const renameAttempts = 10

// Write publishes data as root's .doan/thumbnail.png through a temporary file and a rename, so readers never see a
// partial image and the last writer wins. A thumbnail.png that is a link is replaced, never written through.
func Write(root string, data []byte) (string, error) {
	dir, err := doanDirectory(root)
	if err != nil {
		return "", err
	}
	sweep(dir)
	path := filepath.Join(dir, FileName)
	rename := renameRetrying(os.Rename, time.Sleep, runtime.GOOS == "windows")
	err = repo.WriteStaged(dir, ".thumbnail-*.tmp", 0644, data, func(temp string) error { return rename(temp, path) })
	return path, err
}

// Clear removes root's .doan/thumbnail.png; a missing file is already cleared.
func Clear(root string) (path string, removed bool, err error) {
	dir, err := doanDirectory(root)
	if err != nil {
		return "", false, err
	}
	sweep(dir)
	path = filepath.Join(dir, FileName)
	err = os.Remove(path)
	if errors.Is(err, fs.ErrNotExist) {
		return path, false, nil
	}
	return path, err == nil, err
}

// doanDirectory refuses a .doan that resolves outside root, as config writes do.
func doanDirectory(root string) (string, error) {
	state, relative, err := repo.Resolve(root, root, ".doan")
	if err != nil {
		return "", err
	}
	if state != repo.Inside || relative != ".doan" {
		return "", errors.New(".doan must be a directory inside the project")
	}
	dir := filepath.Join(root, ".doan")
	if info, err := os.Lstat(dir); err != nil || !info.IsDir() {
		return "", errors.New(".doan must be a directory inside the project")
	}
	return dir, nil
}

// sweep deletes temporary files an interrupted write left. A fresh one may belong to a write still running in another
// worktree, so only files older than a minute go.
func sweep(dir string) {
	cutoff := time.Now().Add(-time.Minute)
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	for _, entry := range entries {
		name := entry.Name()
		if strings.HasPrefix(name, ".thumbnail-") && strings.HasSuffix(name, ".tmp") && entry.Type().IsRegular() {
			if info, err := entry.Info(); err != nil || info.ModTime().After(cutoff) {
				continue
			}
			os.Remove(filepath.Join(dir, name))
		}
	}
}

// busy is access denied, or ERROR_SHARING_VIOLATION (32) from a reader that did not share deletion; only meaningful on
// Windows, where 32 is not EPIPE.
func busy(err error) bool {
	var errno syscall.Errno
	return errors.Is(err, fs.ErrPermission) || (errors.As(err, &errno) && errno == 32)
}

// On Windows a rename over a file another process has open fails for a moment.
func renameRetrying(rename func(string, string) error, sleep func(time.Duration), windows bool) func(string, string) error {
	return func(from, to string) error {
		err := rename(from, to)
		for attempt := 1; windows && attempt < renameAttempts && busy(err); attempt++ {
			sleep(50 * time.Millisecond)
			err = rename(from, to)
		}
		return err
	}
}
