//go:build windows

package cli

import (
	"errors"
	"os"
	"testing"
	"time"

	"golang.org/x/sys/windows"
)

func TestOwnedByUserOnWindows(t *testing.T) {
	dir := t.TempDir()
	info, err := os.Lstat(dir)
	if err != nil {
		t.Fatal(err)
	}
	if !ownedByUser(dir, info) || !privateToUser(dir, info) {
		t.Fatal("a directory this user made does not count as theirs")
	}
	// The Windows directory belongs to TrustedInstaller, never to a test user.
	system := os.Getenv("SystemRoot")
	if info, err := os.Lstat(system); err == nil && ownedByUser(system, info) {
		t.Fatalf("%s counts as this user's", system)
	}
}

func TestAppGoneOnWindows(t *testing.T) {
	if !appGone(&os.PathError{Op: "open", Path: `\\.\pipe\doan-x`, Err: windows.ERROR_FILE_NOT_FOUND}) {
		t.Error("a missing pipe does not count as no app")
	}
	for _, e := range []error{windows.ERROR_PIPE_BUSY, windows.ERROR_SEM_TIMEOUT, windows.ERROR_ACCESS_DENIED, errors.New("other")} {
		if appGone(&pipeBusyError{err: e}) || appGone(e) {
			t.Errorf("%v counts as no app", e)
		}
	}
}
