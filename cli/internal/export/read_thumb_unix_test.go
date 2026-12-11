//go:build !windows

package export

import (
	"os"
	"path/filepath"
	"testing"
)

func TestReadThumbnailRefusesALink(t *testing.T) {
	dir := t.TempDir()
	target := filepath.Join(dir, "real.png")
	if err := os.WriteFile(target, thumbPNG(t), 0o644); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(dir, "thumbnail.png")
	if err := os.Symlink(target, link); err != nil {
		t.Fatal(err)
	}
	if got := ReadThumbnail(link); got != nil {
		t.Error("a link was followed")
	}
}
