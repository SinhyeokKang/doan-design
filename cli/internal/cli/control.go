package cli

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"path/filepath"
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
	go func() {
		if _, err := io.Copy(conn, input); err != nil {
			_ = conn.Close()
			return
		}
		// A Windows pipe has no half-close: it stays open until the app's answer is copied out below.
		if unix, ok := conn.(*net.UnixConn); ok {
			if err := unix.CloseWrite(); err != nil {
				_ = conn.Close()
			}
		}
	}()
	if _, err := io.Copy(output, reader); err != nil {
		return fail()
	}
	return 0
}
