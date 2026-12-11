package cli

import (
	"errors"
	"io/fs"
	"os"
	"strings"
	"testing"
	"time"
)

var errTestBusy = errors.New("busy")

type fakeClock struct{ t time.Time }

func (c *fakeClock) now() time.Time { return c.t }

func TestRetryBusyPipeWaitsWithinTheDeadlineAndRetries(t *testing.T) {
	clock := &fakeClock{time.Unix(100, 0)}
	deadline := clock.t.Add(2 * time.Second)
	opens, waits := 0, []time.Duration{}
	got, err := retryBusyPipe(deadline, clock.now, func() (string, error) {
		opens++
		if opens < 3 {
			return "", errTestBusy
		}
		return "conn", nil
	}, func(e error) bool { return e == errTestBusy }, func(d time.Duration) error {
		waits = append(waits, d)
		clock.t = clock.t.Add(500 * time.Millisecond)
		return nil
	})
	if err != nil || got != "conn" || opens != 3 {
		t.Fatalf("got %q, %v after %d opens", got, err, opens)
	}
	if len(waits) != 2 || waits[0] != 2*time.Second || waits[1] != 1500*time.Millisecond {
		t.Fatalf("waits %v, want the remaining time each round", waits)
	}
}

func TestRetryBusyPipeGivesUpBusyAtTheDeadline(t *testing.T) {
	clock := &fakeClock{time.Unix(100, 0)}
	deadline := clock.t.Add(time.Second)
	timeout := errors.New("semaphore timeout")
	_, err := retryBusyPipe(deadline, clock.now, func() (string, error) { return "", errTestBusy },
		func(e error) bool { return e == errTestBusy }, func(d time.Duration) error {
			clock.t = clock.t.Add(d)
			return timeout
		})
	var busy *pipeBusyError
	if !errors.As(err, &busy) {
		t.Fatalf("err %v, want a pipeBusyError", err)
	}
	// A pipe that stayed busy has an app behind it: bootstrap must not open another one.
	if pipeGone(err) {
		t.Fatal("a busy pipe counts as no app")
	}
}

func TestRetryBusyPipeReturnsOtherErrorsAtOnce(t *testing.T) {
	clock := &fakeClock{time.Unix(100, 0)}
	missing := &os.PathError{Op: "open", Path: `\\.\pipe\doan-x`, Err: fs.ErrNotExist}
	_, err := retryBusyPipe(clock.t.Add(time.Second), clock.now, func() (string, error) { return "", missing },
		func(e error) bool { return e == errTestBusy }, func(time.Duration) error { t.Fatal("waited"); return nil })
	if err != missing || !pipeGone(err) {
		t.Fatalf("err %v, gone %v", err, pipeGone(err))
	}
}

// Only a missing pipe means a left-over runtime file; a busy or denied pipe has an app (or someone) behind it.
func TestPipeGoneIsOnlyAMissingPipe(t *testing.T) {
	for _, tt := range []struct {
		err  error
		gone bool
	}{
		{&os.PathError{Op: "open", Err: fs.ErrNotExist}, true},
		{&pipeBusyError{err: errTestBusy}, false},
		{&pipeBusyError{err: &os.PathError{Op: "open", Err: fs.ErrNotExist}}, false},
		{fs.ErrPermission, false},
		{errors.New("other"), false},
	} {
		if got := pipeGone(tt.err); got != tt.gone {
			t.Errorf("pipeGone(%v) = %v, want %v", tt.err, got, tt.gone)
		}
	}
}

// Only this machine's app pipe passes: a UNC-style name would reach a remote host on open.
func TestCheckLocalPipeAcceptsOnlyTheLocalAppPipe(t *testing.T) {
	hex := strings.Repeat("0123456789abcdef", 2)
	for _, tt := range []struct {
		name string
		ok   bool
	}{
		{`\\.\pipe\doan-` + hex, true},
		{`//srv/pipe/doan-` + hex, false},
		{`\\srv\pipe\doan-` + hex, false},
		{`//./pipe/doan-` + hex, false},
		{`\\?\pipe\doan-` + hex, false},
		{`\\.\pipe\doan-` + hex + "\n", false},
		{`\\.\pipe\doan-` + strings.ToUpper(hex), false},
		{`\\.\pipe\other-` + hex, false},
		{"/tmp/doan.sock", false},
	} {
		if err := checkLocalPipe(tt.name); (err == nil) != tt.ok {
			t.Errorf("checkLocalPipe(%q) = %v, want ok %v", tt.name, err, tt.ok)
		}
	}
}
