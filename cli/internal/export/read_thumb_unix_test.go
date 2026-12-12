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

func TestReadProjectThumbnailRefusesALinkedDoanFolder(t *testing.T) {
	outside := t.TempDir()
	if err := os.WriteFile(filepath.Join(outside, "thumbnail.png"), thumbPNG(t), 0o644); err != nil {
		t.Fatal(err)
	}
	shared := t.TempDir()
	if err := os.Symlink(outside, filepath.Join(shared, ".doan")); err != nil {
		t.Fatal(err)
	}
	if got := ReadProjectThumbnail(shared); got != nil {
		t.Error("the image behind a linked .doan was read")
	}
	// The same image in a real .doan folder is read.
	real := t.TempDir()
	if err := os.Mkdir(filepath.Join(real, ".doan"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(real, ".doan", "thumbnail.png"), thumbPNG(t), 0o644); err != nil {
		t.Fatal(err)
	}
	if ReadProjectThumbnail(real) == nil {
		t.Error("the image in a real .doan was not read")
	}
}
