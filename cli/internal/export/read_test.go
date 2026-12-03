package export

import (
	"errors"
	"os"
	"path/filepath"
	"syscall"
	"testing"

	"github.com/SinhyeokKang/doan-design/cli/internal/export/exporttest"
)

func TestReadFileReadsARegularFile(t *testing.T) {
	root := exporttest.Seed(t)
	got, err := ReadFile(root, ".doan/assets/images/hero.png")
	if err != nil || string(got) != string(exporttest.HeroPNG) {
		t.Fatalf("ReadFile = %q, %v", got, err)
	}
}

// A segment replaced by a link after resolution must not lead the read
// elsewhere, whichever segment it is.
func TestReadFileRefusesLinkedSegments(t *testing.T) {
	root := exporttest.Seed(t)
	exporttest.Link(t, "styles", filepath.Join(root, "alias"))
	exporttest.Link(t, "tokens.css", filepath.Join(root, "styles/alias.css"))
	for _, p := range []string{"alias/tokens.css", "styles/alias.css", "../outside.png", "styles/../styles/a.css", "", "styles//a.css"} {
		if _, err := ReadFile(root, p); err == nil {
			t.Errorf("ReadFile(%q) succeeded", p)
		}
	}
}

func TestReadFileRefusesNonRegularFiles(t *testing.T) {
	root := exporttest.Seed(t)
	if err := syscall.Mkfifo(filepath.Join(root, "styles/pipe.css"), 0o644); err != nil {
		t.Fatal(err)
	}
	for _, p := range []string{"styles", "styles/pipe.css"} {
		if _, err := ReadFile(root, p); err == nil {
			t.Errorf("ReadFile(%q) succeeded", p)
		}
	}
}

func TestReadFileBoundedSizesTheFileItOpens(t *testing.T) {
	root := t.TempDir()
	canvas := filepath.Join(root, "canvas.html")
	if err := os.WriteFile(canvas, []byte("1234"), 0600); err != nil {
		t.Fatal(err)
	}
	before, err := os.Stat(canvas)
	if err != nil {
		t.Fatal(err)
	}
	replacement := filepath.Join(root, "edited.html")
	if err = os.WriteFile(replacement, []byte("12345"), 0600); err != nil {
		t.Fatal(err)
	}
	if err = os.Rename(replacement, canvas); err != nil {
		t.Fatal(err)
	}
	data, size, err := ReadFileBounded(root, "canvas.html", before.Size())
	if !errors.Is(err, ErrOverLimit) || size != 5 || len(data) != 0 {
		t.Fatal(data, size, err)
	}
	data, size, err = ReadFileBounded(root, "canvas.html", 5)
	if err != nil || size != 5 || string(data) != "12345" {
		t.Fatal(data, size, err)
	}
}
