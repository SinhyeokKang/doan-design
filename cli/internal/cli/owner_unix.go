//go:build !windows

package cli

import (
	"os"
	"syscall"

	"golang.org/x/sys/unix"
)

func ownedBy(info os.FileInfo, uid int) bool {
	stat, ok := info.Sys().(*syscall.Stat_t)
	return ok && int(stat.Uid) == uid
}

func ownedByUser(_ string, info os.FileInfo) bool { return ownedBy(info, os.Geteuid()) }

// privateToUser: this user owns it and no one else can write it.
func privateToUser(_ string, info os.FileInfo) bool {
	return ownedBy(info, os.Geteuid()) && info.Mode().Perm()&0o022 == 0
}

func writable(path string) bool { return unix.Access(path, unix.W_OK) == nil }

func mkdirPrivate(path string) error { return os.Mkdir(path, 0o700) }
