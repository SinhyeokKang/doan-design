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
	for _, e := range []error{windows.ERROR_FILE_NOT_FOUND, windows.ERROR_PIPE_BUSY} {
		if !appGone(&os.PathError{Op: "open", Path: `\\.\pipe\doan-x`, Err: e}) {
			t.Errorf("%v does not count as no app", e)
		}
	}
	if appGone(windows.ERROR_ACCESS_DENIED) || appGone(errors.New("other")) {
		t.Error("a denied pipe counts as no app")
	}
}

func TestDialAppIsNotSupportedYetOnWindows(t *testing.T) {
	if _, err := dialApp(`\\.\pipe\doan-0123456789abcdef0123456789abcdef`, time.Now().Add(time.Second)); !errors.Is(err, errPipeUnsupported) {
		t.Fatalf("dial = %v", err)
	}
}
