//go:build !windows

package cli

import (
	"net"
	"path/filepath"
	"syscall"
	"testing"
	"time"
)

func TestActiveRuntimeFIFODoesNotBlock(t *testing.T) {
	root := initialized(t)
	dial := func(string, time.Time) (net.Conn, error) { t.Error("dialed"); return nil, nil }
	ctx := activeContext(t, root, dial)
	fifo := filepath.Join(t.TempDir(), "runtime.fifo")
	if e := syscall.Mkfifo(fifo, 0600); e != nil {
		t.Fatal(e)
	}
	ctx.RuntimePath = fifo
	done := make(chan *Error, 1)
	go func() {
		_, failure := Active(ctx, Flags{Repo: root}, nil)
		done <- failure
	}()
	select {
	case failure := <-done:
		if failure == nil || failure.Code != "app_not_running" {
			t.Fatal(failure)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("reading a FIFO runtime file blocked")
	}
}
