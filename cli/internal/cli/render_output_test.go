package cli

import (
	"bytes"
	"image"
	"image/png"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
	"unicode/utf8"
)

func samplePNG(t *testing.T, w, h int) []byte {
	t.Helper()
	var b bytes.Buffer
	if err := png.Encode(&b, image.NewRGBA(image.Rect(0, 0, w, h))); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

func checkPNG(data []byte, w, h int) error { return checkPNGReader(bytes.NewReader(data), w, h) }
func TestRenderOutputBoundaries(t *testing.T) {
	for _, target := range []string{"a/:\t\x7fb", strings.Repeat("😀", 200), ""} {
		name := renderOutputName(target, 1)
		if !utf8.ValidString(name) || len(name) > 255 || strings.ContainsAny(name, "/:\t\x7f") || !strings.HasSuffix(name, "-1.png") || name == "-1.png" || name == renderOutputName(target, 2) {
			t.Fatal(name)
		}
	}
	data := samplePNG(t, 3, 2)
	if checkPNG(data, 3, 2) != nil || checkPNG(data, 2, 2) == nil || checkPNG(data[:len(data)-4], 3, 2) == nil || checkPNG([]byte("bad"), 1, 1) == nil {
		t.Fatal("PNG size or completeness")
	}
}

func TestRenderDirectoryPruning(t *testing.T) {
	root := t.TempDir()
	now := time.Now().Truncate(time.Second)
	for i, age := range []time.Duration{time.Hour - time.Millisecond, time.Hour, time.Hour + time.Millisecond} {
		dir := filepath.Join(root, []string{"render-aaaaaaaaaaaaaaaa", "render-bbbbbbbbbbbbbbbb", "render-cccccccccccccccc"}[i])
		if err := os.Mkdir(dir, 0700); err != nil {
			t.Fatal(err)
		}
		stamp := now.Add(-age)
		if err := os.Chtimes(dir, stamp, stamp); err != nil {
			t.Fatal(err)
		}
	}
	other := filepath.Join(root, "other")
	os.Mkdir(other, 0700)
	old := now.Add(-2 * time.Hour)
	os.Chtimes(other, old, old)
	link := filepath.Join(root, "render-ffffffffffffffff")
	os.Symlink(other, link)
	pruneRenderDirs(root, now)
	entries, err := os.ReadDir(root)
	if err != nil || len(entries) != 4 {
		t.Fatal(entries, err)
	}
	if _, err := os.Lstat(filepath.Join(root, "render-cccccccccccccccc")); !os.IsNotExist(err) {
		t.Fatal(err)
	}
}
