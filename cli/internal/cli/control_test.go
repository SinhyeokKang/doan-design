package cli

import (
	"bufio"
	"bytes"
	"encoding/json"
	"io"
	"net"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// An internal connection must authenticate before forwarding bytes and must never start the app.
func TestControlProxyRequiresIssuedConnection(t *testing.T) {
	for _, fields := range [][2]string{{"", ""}, {"relative.sock", strings.Repeat("a", 64)}, {"/tmp/missing-control.sock", "not-a-key"}} {
		var output, diagnostic bytes.Buffer
		if code := controlProxy(strings.NewReader("{\"id\":1}\n"), &output, &diagnostic, fields[0], fields[1]); code == 0 {
			t.Fatal("accepted unissued control connection")
		}
		if output.Len() != 0 || strings.Contains(diagnostic.String(), fields[1]) && fields[1] != "" {
			t.Fatal("exposed a credential or wrote non-MCP bytes to stdout")
		}
	}
}

// The proxy is a duplex transport: UTF-8 and multiple requests survive the authentication boundary.
func TestControlProxyPreservesMCPStream(t *testing.T) {
	dir, err := os.MkdirTemp("", "doan-control-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := os.RemoveAll(dir); err != nil {
			t.Error(err)
		}
	})
	socket := filepath.Join(dir, "control.sock")
	listener, err := net.Listen("unix", socket)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := listener.Close(); err != nil {
			t.Error(err)
		}
	})
	key := strings.Repeat("b", 64)
	done := make(chan error, 1)
	go func() {
		conn, err := listener.Accept()
		if err != nil {
			done <- err
			return
		}
		defer conn.Close()
		reader := bufio.NewReader(conn)
		line, err := reader.ReadBytes('\n')
		if err != nil {
			done <- err
			return
		}
		var opening struct {
			Key string `json:"key"`
		}
		if err := json.Unmarshal(line, &opening); err != nil {
			done <- err
			return
		}
		if opening.Key != key {
			done <- io.ErrUnexpectedEOF
			return
		}
		if _, err := io.WriteString(conn, "{\"ok\":true}\n"); err != nil {
			done <- err
			return
		}
		_, err = io.Copy(conn, reader)
		done <- err
	}()
	input := "{\"id\":1,\"method\":\"initialize\"}\n{\"id\":2,\"text\":\"도안\"}\n"
	var output, diagnostic bytes.Buffer
	if code := controlProxy(strings.NewReader(input), &output, &diagnostic, socket, key); code != 0 {
		t.Fatalf("proxy failed: %s", diagnostic.String())
	}
	if output.String() != input {
		t.Fatalf("stream changed: %q", output.String())
	}
	if err := <-done; err != nil {
		t.Fatal(err)
	}
}

// A malformed authentication reply must not turn into an MCP stream, even on an owned socket.
func TestControlProxyRejectsReplyOutsideSharedContract(t *testing.T) {
	dir, err := os.MkdirTemp("", "doan-control-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := os.RemoveAll(dir); err != nil {
			t.Error(err)
		}
	})
	listener, err := net.Listen("unix", filepath.Join(dir, "control.sock"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := listener.Close(); err != nil {
			t.Error(err)
		}
	})
	done := make(chan error, 1)
	go func() {
		conn, err := listener.Accept()
		if err != nil {
			done <- err
			return
		}
		defer conn.Close()
		if _, err := bufio.NewReader(conn).ReadBytes('\n'); err != nil {
			done <- err
			return
		}
		_, err = io.WriteString(conn, "{\"ok\":true,\"actor\":\"other\"}\n{\"jsonrpc\":\"2.0\",\"id\":1}\n")
		done <- err
	}()
	var output, diagnostic bytes.Buffer
	code := controlProxy(strings.NewReader(""), &output, &diagnostic, listener.Addr().String(), strings.Repeat("b", 64))
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	if code == 0 || output.Len() != 0 {
		t.Fatal("forwarded bytes after invalid authentication reply")
	}
}
