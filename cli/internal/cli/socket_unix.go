//go:build !windows

package cli

import (
	"errors"
	"net"
	"os"
	"path/filepath"
	"syscall"
	"time"
)

// ownSocket accepts only a socket this user owns, in a directory this user owns and no one else can write: the runtime file can
// outlive the app's 0700 directory, and the directory check pins the socket until the dial. A missing socket stays not-exist.
func ownSocket(socket string, uid int) error {
	info, e := os.Lstat(socket)
	if e != nil {
		return e
	}
	if info.Mode().Type() != os.ModeSocket || !ownedBy(info, uid) {
		return errors.New("the app socket does not belong to this user")
	}
	dir, e := os.Lstat(filepath.Dir(socket))
	if e != nil {
		return e
	}
	if !dir.IsDir() || !ownedBy(dir, uid) || dir.Mode().Perm()&0o022 != 0 {
		return errors.New("the app socket's directory does not belong to this user alone")
	}
	return nil
}

// dialApp connects to the app socket after checking that it is this user's.
func dialApp(socket string, deadline time.Time) (net.Conn, error) {
	if e := ownSocket(socket, os.Geteuid()); e != nil {
		return nil, e
	}
	return (&net.Dialer{Deadline: deadline}).Dial("unix", socket)
}

// appGone reports a dial error that means no app is listening: a removed or unbound socket.
func appGone(e error) bool {
	return errors.Is(e, syscall.ENOENT) || errors.Is(e, syscall.ECONNREFUSED)
}
