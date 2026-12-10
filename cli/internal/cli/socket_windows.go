//go:build windows

package cli

import (
	"errors"
	"net"
	"syscall"
	"time"

	"golang.org/x/sys/windows"
)

var errPipeUnsupported = errors.New("connecting to Doan over a named pipe is not supported yet")

// dialApp is a stub until the named pipe dial lands; every call fails without touching the pipe.
func dialApp(string, time.Time) (net.Conn, error) { return nil, errPipeUnsupported }

// appGone reports a dial error that means no app is listening: a missing pipe, a busy one that never freed, or the
// errors a socket would give.
func appGone(e error) bool {
	return errors.Is(e, windows.ERROR_FILE_NOT_FOUND) || errors.Is(e, windows.ERROR_PIPE_BUSY) ||
		errors.Is(e, syscall.ENOENT) || errors.Is(e, syscall.ECONNREFUSED)
}
