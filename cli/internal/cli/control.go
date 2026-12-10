package cli

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"sync/atomic"
	"time"

	"github.com/SinhyeokKang/doan-design/cli/internal/formats"
)

// controlProxy authenticates an app-issued connection and forwards protocol bytes without the CLI request deadline.
func controlProxy(input io.Reader, output, diagnostic io.Writer, socket, key string) int {
	fail := func() int { fmt.Fprintln(diagnostic, "Doan's internal control connection is unavailable."); return 1 }
	if !filepath.IsAbs(socket) || formats.ValidateControlRequest(map[string]any{"key": key}) != nil {
		return fail()
	}
	conn, err := dialApp(socket, time.Now().Add(2*time.Second))
	if err != nil {
		return fail()
	}
	defer conn.Close()
	if err := conn.SetDeadline(time.Now().Add(2 * time.Second)); err != nil {
		return fail()
	}
	if err := json.NewEncoder(conn).Encode(struct {
		Key string `json:"key"`
	}{key}); err != nil {
		return fail()
	}
	reader := bufio.NewReaderSize(conn, 256)
	line, err := reader.ReadSlice('\n')
	var answer any
	if err != nil || len(line) > 256 || json.Unmarshal(line, &answer) != nil || formats.ValidateControlResponse(answer) != nil {
		return fail()
	}
	if err := conn.SetDeadline(time.Time{}); err != nil {
		return fail()
	}
	var inputEnded atomic.Bool
	go func() {
		if _, err := io.Copy(conn, input); err != nil {
			_ = conn.Close()
			return
		}
		if unix, ok := conn.(*net.UnixConn); ok {
			if err := unix.CloseWrite(); err != nil {
				_ = conn.Close()
			}
			return
		}
		// A Windows pipe has no half-close, and the app keeps a connection until its client ends it: once input
		// ends, answers get controlGrace after the last one, then the proxy ends.
		inputEnded.Store(true)
		_ = conn.SetReadDeadline(time.Now().Add(controlGrace))
	}()
	if _, err := io.Copy(output, graceReader{reader, conn, &inputEnded}); err != nil {
		if inputEnded.Load() && errors.Is(err, os.ErrDeadlineExceeded) {
			return 0
		}
		return fail()
	}
	return 0
}

const controlGrace = 2 * time.Second

// graceReader moves the read deadline after each answer once input has ended.
type graceReader struct {
	r     io.Reader
	conn  net.Conn
	ended *atomic.Bool
}

func (g graceReader) Read(p []byte) (int, error) {
	n, err := g.r.Read(p)
	if n > 0 && g.ended.Load() {
		_ = g.conn.SetReadDeadline(time.Now().Add(controlGrace))
	}
	return n, err
}
