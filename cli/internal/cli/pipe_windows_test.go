//go:build windows

package cli

import (
	"bufio"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"net"
	"os"
	"strings"
	"testing"
	"time"

	"golang.org/x/sys/windows"
)

func testPipeName(t *testing.T) string {
	t.Helper()
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		t.Fatal(err)
	}
	return `\\.\pipe\doan-` + hex.EncodeToString(b)
}

// servePipe creates one pipe instance as this user and hands each connected client to serve, one at a time, on the
// same instance so the name never disappears between clients.
func servePipe(t *testing.T, name string, clients int, serve func(*os.File)) {
	t.Helper()
	p, err := windows.UTF16PtrFromString(name)
	if err != nil {
		t.Fatal(err)
	}
	h, err := windows.CreateNamedPipe(p, windows.PIPE_ACCESS_DUPLEX, windows.PIPE_TYPE_BYTE|windows.PIPE_WAIT, 1, 4096, 4096, 0, nil)
	if err != nil {
		t.Fatal(err)
	}
	f := os.NewFile(uintptr(h), name)
	go func() {
		defer f.Close()
		for i := 0; i < clients; i++ {
			if err := windows.ConnectNamedPipe(h, nil); err != nil && !errors.Is(err, windows.ERROR_PIPE_CONNECTED) {
				return
			}
			serve(f)
			// Flushing waits until the client has read everything. The last client then sees the handle close, which
			// reads as EOF (ERROR_BROKEN_PIPE) like the app's; DisconnectNamedPipe would read as an error instead.
			windows.FlushFileBuffers(h)
			if i+1 < clients {
				windows.DisconnectNamedPipe(h)
			}
		}
	}()
}

func TestDialAppRoundTripsALineOverAPipe(t *testing.T) {
	name := testPipeName(t)
	servePipe(t, name, 1, func(f *os.File) {
		line, _ := bufio.NewReader(f).ReadString('\n')
		f.WriteString(strings.ToUpper(line))
	})
	conn, err := dialApp(name, time.Now().Add(2*time.Second))
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if err := conn.SetDeadline(time.Now().Add(2 * time.Second)); err != nil {
		t.Fatal(err)
	}
	if _, err := conn.Write([]byte("{\"text\":\"홍길동 hello\"}\n")); err != nil {
		t.Fatal(err)
	}
	got, err := bufio.NewReader(conn).ReadString('\n')
	if err != nil || got != "{\"TEXT\":\"홍길동 HELLO\"}\n" {
		t.Fatalf("got %q, %v", got, err)
	}
}

func TestDialAppReadHonorsTheDeadline(t *testing.T) {
	name := testPipeName(t)
	held := make(chan struct{})
	t.Cleanup(func() { close(held) })
	servePipe(t, name, 1, func(*os.File) { <-held })
	conn, err := dialApp(name, time.Now().Add(2*time.Second))
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	conn.SetDeadline(time.Now().Add(200 * time.Millisecond))
	_, err = conn.Read(make([]byte, 1))
	var ne net.Error
	if !errors.As(err, &ne) || !ne.Timeout() {
		t.Fatalf("read past the deadline: %v", err)
	}
}

func TestDialAppMissingPipeMeansNoApp(t *testing.T) {
	_, err := dialApp(testPipeName(t), time.Now().Add(time.Second))
	if err == nil || !appGone(err) || !errors.Is(err, windows.ERROR_FILE_NOT_FOUND) {
		t.Fatalf("missing pipe: %v, gone %v", err, appGone(err))
	}
}

// A remote name is refused before CreateFile, which would already authenticate to that host.
func TestDialAppRefusesARemotePipeBeforeOpening(t *testing.T) {
	hex := strings.Repeat("0123456789abcdef", 2)
	for _, name := range []string{`//srv/pipe/doan-` + hex, `\\srv\pipe\doan-` + hex} {
		if _, err := dialApp(name, time.Now().Add(time.Second)); !errors.Is(err, errNotLocalPipe) || appGone(err) {
			t.Errorf("dialApp(%q) = %v", name, err)
		}
		var output, diagnostic strings.Builder
		if code := controlProxy(strings.NewReader(""), &output, &diagnostic, name, strings.Repeat("a", 64)); code != 1 {
			t.Errorf("controlProxy(%q) = %d", name, code)
		}
	}
}

func TestDialAppWaitsForABusyPipe(t *testing.T) {
	name := testPipeName(t)
	release := make(chan struct{})
	servePipe(t, name, 2, func(f *os.File) {
		select {
		case <-release:
		case <-time.After(5 * time.Second):
		}
	})
	first, err := dialApp(name, time.Now().Add(2*time.Second))
	if err != nil {
		t.Fatal(err)
	}
	// Still busy at the deadline: an app is there, so bootstrap must not open another one.
	_, err = dialApp(name, time.Now().Add(300*time.Millisecond))
	if err == nil || appGone(err) {
		t.Fatalf("busy pipe: %v, gone %v", err, appGone(err))
	}
	go func() {
		time.Sleep(300 * time.Millisecond)
		close(release)
		first.Close()
	}()
	second, err := dialApp(name, time.Now().Add(3*time.Second))
	if err != nil {
		t.Fatalf("a pipe freed within the deadline: %v", err)
	}
	second.Close()
}

// The pipe has no half-close: after stdin ends the proxy keeps the connection until the app's answer is copied out.
func TestControlProxyKeepsThePipeOpenAfterInputEnds(t *testing.T) {
	name := testPipeName(t)
	key := strings.Repeat("a", 64)
	servePipe(t, name, 1, func(f *os.File) {
		r := bufio.NewReader(f)
		if line, _ := r.ReadString('\n'); line != "{\"key\":\""+key+"\"}\n" {
			return
		}
		f.WriteString("{\"ok\":true}\n")
		request, _ := r.ReadString('\n')
		time.Sleep(200 * time.Millisecond)
		f.WriteString("reply to " + request)
	})
	var output, diagnostic strings.Builder
	if code := controlProxy(strings.NewReader("{\"id\":1}\n"), &output, &diagnostic, name, key); code != 0 {
		t.Fatalf("exit %d: %s", code, diagnostic.String())
	}
	if output.String() != "reply to {\"id\":1}\n" {
		t.Fatalf("output %q", output.String())
	}
}

// The app keeps a control connection open until the client ends it, and a pipe cannot half-close: after stdin ends the
// proxy waits only a grace period after the last answer, then exits.
func TestControlProxyEndsAfterInputEndsWhenTheAppKeepsThePipeOpen(t *testing.T) {
	name := testPipeName(t)
	key := strings.Repeat("a", 64)
	held := make(chan struct{})
	t.Cleanup(func() { close(held) })
	servePipe(t, name, 1, func(f *os.File) {
		r := bufio.NewReader(f)
		if line, _ := r.ReadString('\n'); line != "{\"key\":\""+key+"\"}\n" {
			return
		}
		f.WriteString("{\"ok\":true}\n")
		request, _ := r.ReadString('\n')
		f.WriteString("reply to " + request)
		<-held
	})
	var output, diagnostic strings.Builder
	done := make(chan int, 1)
	go func() { done <- controlProxy(strings.NewReader("{\"id\":1}\n"), &output, &diagnostic, name, key) }()
	select {
	case code := <-done:
		if code != 0 {
			t.Fatalf("exit %d: %s", code, diagnostic.String())
		}
	case <-time.After(10 * time.Second):
		t.Fatal("the proxy never ended after its input did")
	}
	if output.String() != "reply to {\"id\":1}\n" {
		t.Fatalf("output %q", output.String())
	}
}
