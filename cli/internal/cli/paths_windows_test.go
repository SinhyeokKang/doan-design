//go:build windows

package cli

import (
	"os"
	"testing"
)

// The app's deep link reads a Windows root with / separators (C:/…), the same shape as on macOS.
func TestCanvasLinkRootUsesSlashesOnWindows(t *testing.T) {
	got := canvasLink(`C:\Users\홍길동\My Project`, ".doan/canvases/home.html")
	want := "doan://open?root=C%3A%2FUsers%2F%ED%99%8D%EA%B8%B8%EB%8F%99%2FMy%20Project&canvas=.doan%2Fcanvases%2Fhome.html"
	if got != want {
		t.Fatalf("got %s\nwant %s", got, want)
	}
}

func TestIsTerminalReadsTheConsoleModeOnWindows(t *testing.T) {
	f, err := os.CreateTemp(t.TempDir(), "stdin")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	if isTerminal(f) {
		t.Fatal("a file counts as a terminal")
	}
	r, w, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	defer r.Close()
	defer w.Close()
	if isTerminal(r) {
		t.Fatal("a pipe counts as a terminal")
	}
	if console, err := os.Open("CONIN$"); err == nil {
		defer console.Close()
		if !isTerminal(console) {
			t.Fatal("the console input does not count as a terminal")
		}
	}
}
