//go:build windows

package repo

import (
	"errors"
	"os"
	"path/filepath"
	"strings"

	"golang.org/x/sys/windows"
)

// Windows has no execute bit: a regular file with an executable extension counts.
func executable(path string) bool {
	info, err := os.Stat(path)
	if err != nil || !info.Mode().IsRegular() {
		return false
	}
	switch strings.ToLower(filepath.Ext(path)) {
	case ".exe", ".com", ".bat", ".cmd":
		return true
	}
	return false
}

// The read-only attribute is the only write bit Go reports on Windows; ACLs are left to the write itself.
func writable(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.Mode().Perm()&0o200 != 0
}

func writableDir(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.IsDir()
}

func readableDir(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.IsDir()
}

// Windows has no FIFOs, so a plain open cannot hang.
func openNonblock(path string) (*os.File, error) { return os.Open(path) }

var errReparsePoint = errors.New("path is a link or another reparse point")

// noReparse stands in for O_NOFOLLOW: a path swapped between the check and the open is a known limit.
func noReparse(path string) error {
	info, err := os.Lstat(path)
	if err != nil {
		return err
	}
	if info.Mode()&(os.ModeSymlink|os.ModeIrregular) != 0 {
		return &os.PathError{Op: "open", Path: path, Err: errReparsePoint}
	}
	return nil
}

func openNoFollow(path string) (*os.File, error) {
	if err := noReparse(path); err != nil {
		return nil, err
	}
	return os.Open(path)
}

// openAppendNoFollow creates path exclusively when create is set; an existing file fails with an error that is os.ErrExist.
func openAppendNoFollow(path string, create bool) (*os.File, error) {
	if create {
		// CREATE_NEW fails on any existing entry, a link included, without following it.
		return os.OpenFile(path, os.O_WRONLY|os.O_APPEND|os.O_CREATE|os.O_EXCL, 0644)
	}
	if err := noReparse(path); err != nil {
		return nil, err
	}
	return os.OpenFile(path, os.O_WRONLY|os.O_APPEND, 0)
}

// lockRoot holds the lock files that stand in for directory locks; tests point it at a temporary folder.
var lockRoot = func() (string, error) {
	cache, err := os.UserCacheDir()
	return filepath.Join(cache, "doan", "locks"), err
}

// openLockedDirectory locks a per-user lock file named for the directory, since LockFileEx refuses a directory handle.
// The file lives outside the project so it never shows in Git, a canvas listing or doan check. It returns the
// directory as it was before the wait, for LockDirectory's identity check.
func openLockedDirectory(path string) (*os.File, os.FileInfo, error) {
	opened, err := os.Stat(path)
	if err != nil {
		return nil, nil, err
	}
	if !opened.IsDir() {
		return nil, nil, &os.PathError{Op: "lock", Path: path, Err: errors.New("not a directory")}
	}
	dir, err := canonical(path)
	if err != nil {
		return nil, nil, err
	}
	root, err := lockRoot()
	if err != nil {
		return nil, nil, err
	}
	if err := os.MkdirAll(root, 0o700); err != nil {
		return nil, nil, err
	}
	lock, err := os.OpenFile(filepath.Join(root, windowsLockName(dir)), os.O_RDWR|os.O_CREATE, 0o600)
	if err != nil {
		return nil, nil, err
	}
	var overlapped windows.Overlapped
	if err := windows.LockFileEx(windows.Handle(lock.Fd()), windows.LOCKFILE_EXCLUSIVE_LOCK, 0, 1, 0, &overlapped); err != nil {
		lock.Close()
		return nil, nil, err
	}
	return lock, opened, nil
}
