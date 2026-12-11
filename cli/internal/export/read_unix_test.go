//go:build !windows

package export

import (
	"path/filepath"
	"syscall"
	"testing"

	"github.com/SinhyeokKang/doan-design/cli/internal/export/exporttest"
)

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
