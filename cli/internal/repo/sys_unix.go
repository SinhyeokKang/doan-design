//go:build !windows

package repo

import (
	"errors"
	"os"
	"syscall"

	"golang.org/x/sys/unix"
)

func executable(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.Mode().IsRegular() && unix.Access(path, unix.X_OK) == nil
}

func writable(path string) bool { return unix.Access(path, unix.W_OK) == nil }

func writableDir(path string) bool { return unix.Access(path, unix.W_OK|unix.X_OK) == nil }

func readableDir(path string) bool { return unix.Access(path, unix.R_OK|unix.X_OK) == nil }

// openNonblock keeps a FIFO swapped in for the file from hanging the read.
func openNonblock(path string) (*os.File, error) {
	fd, err := unix.Open(path, unix.O_RDONLY|unix.O_NONBLOCK, 0)
	if err != nil {
		return nil, err
	}
	return os.NewFile(uintptr(fd), path), nil
}

func openNoFollow(path string) (*os.File, error) {
	fd, err := unix.Open(path, unix.O_RDONLY|unix.O_NOFOLLOW|unix.O_NONBLOCK, 0)
	if err != nil {
		return nil, err
	}
	return os.NewFile(uintptr(fd), path), nil
}

// openAppendNoFollow creates path exclusively when create is set; an existing file fails with an error that is os.ErrExist.
func openAppendNoFollow(path string, create bool) (*os.File, error) {
	flags := unix.O_WRONLY | unix.O_APPEND | unix.O_NOFOLLOW | unix.O_NONBLOCK
	if create {
		flags |= unix.O_CREAT | unix.O_EXCL
	}
	fd, err := unix.Open(path, flags, 0644)
	if err != nil {
		return nil, err
	}
	return os.NewFile(uintptr(fd), path), nil
}

// openLockedDirectory returns the locked handle and the directory it locked.
func openLockedDirectory(path string) (*os.File, os.FileInfo, error) {
	lock, err := os.OpenFile(path, os.O_RDONLY|syscall.O_DIRECTORY, 0)
	if err != nil {
		return nil, nil, err
	}
	for {
		err = syscall.Flock(int(lock.Fd()), syscall.LOCK_EX)
		if !errors.Is(err, syscall.EINTR) {
			break
		}
	}
	if err != nil {
		lock.Close()
		return nil, nil, err
	}
	opened, err := lock.Stat()
	if err != nil {
		lock.Close()
		return nil, nil, err
	}
	return lock, opened, nil
}
