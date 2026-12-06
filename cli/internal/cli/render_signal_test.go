package cli

import (
	"bufio"
	"context"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"testing"
	"time"
)

func TestRenderSignalCleanup(t *testing.T) {
	if os.Getenv("DOAN_TEST_RENDER_CHILD") == "1" {
		base, e := renderBase(os.TempDir())
		if e != nil {
			t.Fatal(e)
		}
		failure := withRenderDir(base, func(dir string) *Error {
			fmt.Fprintln(os.Stdout, dir)
			_, err := io.Copy(io.Discard, os.Stdin)
			if err != nil {
				return internal(err)
			}
			return nil
		})
		t.Fatalf("held transfer returned %v", failure)
	}
	for _, sig := range []syscall.Signal{syscall.SIGINT, syscall.SIGTERM} {
		t.Run(sig.String(), func(t *testing.T) {
			tmp := t.TempDir()
			other := filepath.Join(tmp, "doan-render", "another")
			if err := os.MkdirAll(other, 0700); err != nil {
				t.Fatal(err)
			}
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			cmd := exec.CommandContext(ctx, os.Args[0], "-test.run=^TestRenderSignalCleanup$")
			cmd.Env = append(os.Environ(), "TMPDIR="+tmp, "DOAN_TEST_RENDER_CHILD=1")
			stdout, e := cmd.StdoutPipe()
			if e != nil {
				t.Fatal(e)
			}
			stdin, e := cmd.StdinPipe()
			if e != nil {
				t.Fatal(e)
			}
			defer stdin.Close()
			if e = cmd.Start(); e != nil {
				t.Fatal(e)
			}
			line, e := bufio.NewReader(stdout).ReadString('\n')
			if e != nil {
				t.Fatal(e)
			}
			dir := line[:len(line)-1]
			if filepath.Dir(dir) != realPath(t, filepath.Dir(other)) {
				t.Fatal(dir)
			}
			if e := cmd.Process.Signal(sig); e != nil {
				t.Fatal(e)
			}
			if e := cmd.Wait(); e == nil || cmd.ProcessState.ExitCode() != 128+int(sig) {
				t.Fatal(e)
			}
			if _, e := os.Lstat(dir); !os.IsNotExist(e) {
				t.Fatal(e)
			}
			if _, e := os.Lstat(other); e != nil {
				t.Fatal(e)
			}
		})
	}
}
