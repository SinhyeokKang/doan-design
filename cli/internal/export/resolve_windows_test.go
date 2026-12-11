//go:build windows

package export

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

// A junction inside the repository would lead the export to a file outside it; it is refused like a symlink.
func TestReadFileRefusesAJunctionOnWindows(t *testing.T) {
	root, outside := t.TempDir(), t.TempDir()
	if err := os.WriteFile(filepath.Join(outside, "secret.css"), []byte("x"), 0644); err != nil {
		t.Fatal(err)
	}
	if out, err := exec.Command("cmd", "/c", "mklink", "/J", filepath.Join(root, "styles"), outside).CombinedOutput(); err != nil {
		t.Fatalf("mklink /J: %v\n%s", err, out)
	}
	if _, err := ReadFile(root, "styles/secret.css"); err == nil {
		t.Fatal("read through a junction")
	}
	var pathErr *os.PathError
	if _, err := ReadFile(root, "styles/secret.css"); !errors.As(err, &pathErr) {
		t.Fatalf("err %v, want a PathError", err)
	}
}

func TestReadFileReadsAPlainFileOnWindows(t *testing.T) {
	root := t.TempDir()
	if err := os.MkdirAll(filepath.Join(root, "홍길동 styles"), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "홍길동 styles", "a.css"), []byte("a{}"), 0644); err != nil {
		t.Fatal(err)
	}
	data, err := ReadFile(root, "홍길동 styles/a.css")
	if err != nil || string(data) != "a{}" {
		t.Fatalf("got %q, %v", data, err)
	}
}
