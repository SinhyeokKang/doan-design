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

// openLockedDirectory takes an exclusive LockFileEx lock on the directory handle itself, so no lock file is created.
func openLockedDirectory(path string) (*os.File, error) {
	lock, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	info, err := lock.Stat()
	if err == nil && !info.IsDir() {
		err = &os.PathError{Op: "lock", Path: path, Err: errors.New("not a directory")}
	}
	if err == nil {
		var overlapped windows.Overlapped
		err = windows.LockFileEx(windows.Handle(lock.Fd()), windows.LOCKFILE_EXCLUSIVE_LOCK, 0, 1, 0, &overlapped)
	}
	if err != nil {
		lock.Close()
		return nil, err
	}
	return lock, nil
}
