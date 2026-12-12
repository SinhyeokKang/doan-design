//go:build !windows

package cli

import (
	"path/filepath"
	"syscall"
	"testing"
	"time"
)

// Opening a FIFO waits for a writer, so the source must be judged before it is opened.
func TestConfigThumbnailRefusesAFIFOWithoutWaiting(t *testing.T) {
	root := initialized(t)
	fifo := filepath.Join(t.TempDir(), "pipe.png")
	if err := syscall.Mkfifo(fifo, 0644); err != nil {
		t.Skip("mkfifo unavailable:", err)
	}
	done := make(chan struct{})
	go func() {
		defer close(done)
		failure(t, root, "image_unreadable", "config", "--thumbnail", fifo)
	}()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("config --thumbnail waited on a FIFO")
	}
}
