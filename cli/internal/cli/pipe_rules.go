package cli

import (
	"errors"
	"io/fs"
	"regexp"
	"time"
)

var localAppPipe = regexp.MustCompile(`^\\\\\.\\pipe\\doan-[0-9a-f]{32}$`)

// errNotLocalPipe is a runtime socket that is not this machine's app pipe; it is refused before any open, since
// opening a UNC-style name already reaches (and authenticates to) a remote host.
var errNotLocalPipe = errors.New("the app pipe is not a local Doan pipe")

// checkLocalPipe accepts only \\.\pipe\doan-<32 hex>.
func checkLocalPipe(name string) error {
	if !localAppPipe.MatchString(name) {
		return errNotLocalPipe
	}
	return nil
}

// pipeBusyError is a Windows app pipe that stayed busy until the deadline: an app is there, only slow to accept.
type pipeBusyError struct{ err error }

func (e *pipeBusyError) Error() string { return "the Doan app pipe stayed busy: " + e.err.Error() }
func (e *pipeBusyError) Unwrap() error { return e.err }

// retryBusyPipe opens until open succeeds or fails for another reason; while busy it waits up to the time left, and
// at the deadline it returns a pipeBusyError.
func retryBusyPipe[T any](deadline time.Time, now func() time.Time, open func() (T, error), busy func(error) bool, wait func(time.Duration) error) (T, error) {
	for {
		conn, err := open()
		if err == nil || !busy(err) {
			return conn, err
		}
		remaining := deadline.Sub(now())
		if remaining <= 0 {
			return conn, &pipeBusyError{err: err}
		}
		if werr := wait(remaining); werr != nil && !now().Before(deadline) {
			return conn, &pipeBusyError{err: werr}
		}
	}
}

// pipeGone is the stale-runtime rule for a pipe: only a missing one means no app. A busy pipe never counts, even when
// its wait ended in a missing-file error.
func pipeGone(err error) bool {
	var busy *pipeBusyError
	return errors.Is(err, fs.ErrNotExist) && !errors.As(err, &busy)
}
