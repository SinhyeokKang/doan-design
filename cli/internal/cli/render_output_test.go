package cli

import (
	"bytes"
	"image"
	"image/png"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"
	"unicode/utf8"
)

func TestCaptureDeniedTemporaryDirectory(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("root can write to a read-only directory")
	}
	for _, command := range []string{"render", "play"} {
		t.Run(command, func(t *testing.T) {
			root, _ := webpProject(t)
			tmp := shortTempDir(t)
			app := startRemoveApp(t)
			t.Setenv("TMPDIR", tmp)
			if err := os.Chmod(tmp, 0500); err != nil {
				t.Fatal(err)
			}
			args := []string{"render", "--repo", root, checkPath, "--frame", "hero"}
			if command == "play" {
				args = []string{"play", "session-1", "click", "button", "--render"}
				app.replies <- jobReply
				app.replies <- fixture11(t, "valid/acted")
				app.replies <- jobReply
				app.replies <- fixture11(t, "valid/render-done")
			} else {
				app.replies <- jobReply13
				app.replies <- fixture13(t, "valid/render-done-scale-1")
			}
			e := wantCheckError(t, "internal_error", 1, args...)
			message := e["message"].(string)
			for _, want := range []string{"mkdir", syscall.EACCES.Error(), "Permission denied while writing the temporary PNG.", "If the conversation's permission mode restricts writes, switch to Accept edits or Full access and ask again."} {
				if !strings.Contains(message, want) {
					t.Errorf("missing %q in %q", want, message)
				}
			}
			if strings.Contains(message, "action succeeded") != (command == "play") {
				t.Error(message)
			}
			if command == "play" && !strings.Contains(e["nextSteps"].([]any)[0].(string), "doan play session-1 render") {
				t.Error(e)
			}
		})
	}
}

func TestTemporaryPNGWriteErrors(t *testing.T) {
	for _, errno := range []syscall.Errno{syscall.EPERM, syscall.EACCES, syscall.ENOSPC} {
		err := &os.PathError{Op: "write", Path: "frame-1.png", Err: errno}
		failure := renderOutputError(err)
		if failure.Code != "internal_error" || !strings.Contains(failure.Message, err.Error()) {
			t.Fatal(failure)
		}
		if errno == syscall.ENOSPC {
			if failure.Message != err.Error() {
				t.Error(failure.Message)
			}
		} else if !strings.Contains(failure.Message, "Accept edits or Full access") {
			t.Error(failure.Message)
		}
	}
}

func TestCaptureDeniedOpeningTile(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("root can write to a read-only directory")
	}
	dir := t.TempDir()
	if err := os.Chmod(dir, 0500); err != nil {
		t.Fatal(err)
	}
	tile := checkTile{Path: filepath.Join(dir, "frame-1.png")}
	failure := (checkClient{}).readTile("job", 0, tile, 1)
	if failure == nil || failure.Code != "internal_error" ||
		!strings.Contains(failure.Message, "open "+tile.Path) ||
		!strings.Contains(failure.Message, "Accept edits or Full access") {
		t.Fatal(failure)
	}
}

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
