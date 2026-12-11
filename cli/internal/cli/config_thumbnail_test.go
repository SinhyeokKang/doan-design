package cli

import (
	"bytes"
	"image"
	"image/color"
	"image/png"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func thumbnailSource(t *testing.T) string {
	t.Helper()
	img := image.NewNRGBA(image.Rect(0, 0, 40, 30))
	for i := range img.Pix {
		img.Pix[i] = 200
	}
	img.Set(0, 0, color.NRGBA{255, 0, 0, 255})
	var b bytes.Buffer
	if err := png.Encode(&b, img); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "logo.png")
	if err := os.WriteFile(path, b.Bytes(), 0644); err != nil {
		t.Fatal(err)
	}
	return path
}

func storedThumbnail(t *testing.T, root string) image.Image {
	t.Helper()
	data, err := os.ReadFile(filepath.Join(root, ".doan/thumbnail.png"))
	if err != nil {
		t.Fatal(err)
	}
	img, err := png.Decode(bytes.NewReader(data))
	if err != nil || img.Bounds() != image.Rect(0, 0, 256, 256) {
		t.Fatal(err, img)
	}
	return img
}

func noThumbnail(t *testing.T, root string) {
	t.Helper()
	if _, err := os.Lstat(filepath.Join(root, ".doan/thumbnail.png")); !os.IsNotExist(err) {
		t.Fatal("unexpected thumbnail in", root, err)
	}
}

// gitWorktrees lays out a main checkout and a linked worktree, with the Doan root at rel in each.
func gitWorktrees(t *testing.T, rel string) (main, linked string) {
	t.Helper()
	base, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	main, linked = filepath.Join(base, "main"), filepath.Join(base, "linked")
	putFile(t, main, ".git/HEAD", "ref: refs/heads/main\n")
	putFile(t, linked, ".git", "gitdir: ../main/.git/worktrees/topic\n")
	putFile(t, main, ".git/worktrees/topic/HEAD", "ref: refs/heads/topic\n")
	putFile(t, main, ".git/worktrees/topic/commondir", "../..\n")
	putFile(t, main, ".git/worktrees/topic/gitdir", filepath.Join(linked, ".git")+"\n")
	main, linked = filepath.Join(main, rel), filepath.Join(linked, rel)
	putFile(t, linked, ".doan/config.json", `{"v":1}`)
	return main, linked
}

func TestConfigThumbnailRoots(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	for _, tt := range []struct {
		name string
		rel  string
	}{{"top level", "."}, {"Doan root in a subfolder", "apps/doan"}} {
		t.Run(tt.name, func(t *testing.T) {
			main, linked := gitWorktrees(t, tt.rel)
			putFile(t, main, ".doan/config.json", `{"v":1}`)
			got := result(t, linked, 0, "config", "--thumbnail", thumbnailSource(t))
			if got["thumbnail"] != filepath.Join(main, ".doan/thumbnail.png") || got["cleared"] != false || got["changed"] != true || got["storage"] != "repo" || got["repo"] != linked {
				t.Fatal("other worktree must write to the main checkout", got)
			}
			storedThumbnail(t, main)
			noThumbnail(t, linked)

			got = result(t, main, 0, "config", "--thumbnail", thumbnailSource(t))
			if got["thumbnail"] != filepath.Join(main, ".doan/thumbnail.png") {
				t.Fatal("main checkout itself", got)
			}
			got = result(t, linked, 0, "config", "--thumbnail-clear")
			if got["cleared"] != true || got["changed"] != true {
				t.Fatal(got)
			}
			noThumbnail(t, main)
		})
	}
}

func TestConfigThumbnailReportsKeepOutOfGit(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	main, linked := gitWorktrees(t, ".")
	putFile(t, main, ".doan/config.json", `{"v":1}`)
	putFile(t, main, ".git/info/exclude", "# doan: local\n/.doan/\n")
	got := result(t, linked, 0, "config", "--thumbnail", thumbnailSource(t))
	if got["storage"] != "local" {
		t.Fatal(got)
	}
}

func TestConfigThumbnailMainNotSetUp(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	main, linked := gitWorktrees(t, ".")
	failure(t, linked, "thumbnail_unavailable", "config", "--thumbnail", thumbnailSource(t))
	failure(t, linked, "thumbnail_unavailable", "config", "--thumbnail-clear")
	noThumbnail(t, linked)
	if _, err := os.Stat(filepath.Join(main, ".doan")); !os.IsNotExist(err) {
		t.Fatal("wrote into the main checkout that is not set up", err)
	}
}

func TestConfigThumbnailMainWithoutTheFolder(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	_, linked := gitWorktrees(t, "apps/doan")
	// The main checkout has no apps/doan folder: it is not set up there.
	failure(t, linked, "thumbnail_unavailable", "config", "--thumbnail", thumbnailSource(t))
	noThumbnail(t, linked)
}

func TestConfigThumbnailWithoutGitUsesItsOwnRoot(t *testing.T) {
	root := initialized(t)
	got := result(t, root, 0, "config", "--thumbnail", thumbnailSource(t))
	if got["thumbnail"] != filepath.Join(got["repo"].(string), ".doan/thumbnail.png") || got["storageReason"] != "not_git" {
		t.Fatal(got)
	}
	storedThumbnail(t, root)
	got = result(t, root, 0, "config", "--thumbnail-clear")
	if got["changed"] != true {
		t.Fatal(got)
	}
	got = result(t, root, 0, "config", "--thumbnail-clear")
	if got["cleared"] != true || got["changed"] != false {
		t.Fatal("clearing a missing image succeeds", got)
	}
}

func TestConfigThumbnailSeparateFolder(t *testing.T) {
	root, source := sourceProject(t)
	putFile(t, root, ".git/HEAD", "ref: refs/heads/main\n")
	result(t, root, 0, "config", "--source-folder", source)
	got := result(t, root, 0, "config", "--thumbnail", thumbnailSource(t))
	if got["thumbnail"] != filepath.Join(got["repo"].(string), ".doan/thumbnail.png") {
		t.Fatal(got)
	}
	storedThumbnail(t, root)
	noThumbnail(t, source)
}

func TestConfigThumbnailRelativeSourceIsFromTheWorkingDirectory(t *testing.T) {
	root := initialized(t)
	source := thumbnailSource(t)
	t.Chdir(filepath.Dir(source))
	got := cliEnvelope(t, "config", "--repo", root, "--thumbnail", filepath.Base(source))
	if got["ok"] != true {
		t.Fatal(got)
	}
	storedThumbnail(t, root)
}

func TestConfigThumbnailRefusals(t *testing.T) {
	root := initialized(t)
	dir := t.TempDir()
	write := func(name, body string) string {
		path := filepath.Join(dir, name)
		if err := os.WriteFile(path, []byte(body), 0644); err != nil {
			t.Fatal(err)
		}
		return path
	}
	big, err := os.Create(filepath.Join(dir, "big.png"))
	if err != nil {
		t.Fatal(err)
	}
	if err := big.Truncate(20<<20 + 1); err != nil {
		t.Fatal(err)
	}
	big.Close()
	animated := "RIFF\x16\x00\x00\x00WEBPVP8X\x0a\x00\x00\x00\x02\x00\x00\x00\x09\x00\x00\x09\x00\x00"
	huge := "\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR\x00\x00\x75\x30\x00\x00\x75\x30\x08\x06\x00\x00\x00\x00\x00\x00\x00"
	for code, args := range map[string][]string{
		"image_unsupported":     {"--thumbnail", write("logo.svg", `<svg xmlns="http://www.w3.org/2000/svg"/>`)},
		"image_too_large":       {"--thumbnail", big.Name()},
		"image_too_many_pixels": {"--thumbnail", write("huge.png", huge)},
		"image_animated":        {"--thumbnail", write("moving.webp", animated)},
		"image_unreadable":      {"--thumbnail", write("cut.png", "\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR\x00\x00\x00\x10\x00\x00\x00\x10\x08\x06\x00\x00\x00")},
	} {
		failure(t, root, code, append([]string{"config"}, args...)...)
	}
	failure(t, root, "image_unreadable", "config", "--thumbnail", filepath.Join(dir, "missing.png"))
	failure(t, root, "image_unreadable", "config", "--thumbnail", dir)
	for _, args := range [][]string{
		{"--thumbnail", ""},
		{"--thumbnail", thumbnailSource(t), "--thumbnail-clear"},
		{"--thumbnail", thumbnailSource(t), "--add-serve", root},
		{"--thumbnail-clear", "--clear-token-css"},
		{"--thumbnail-clear", "--storage", "repo"},
		{"--thumbnail-clear=false"},
	} {
		failure(t, root, "usage_error", append([]string{"config"}, args...)...)
	}
	noThumbnail(t, root)
	failure(t, root, "usage_error", "ls", "--thumbnail-clear")
}

func TestConfigThumbnailReadOnlyDoan(t *testing.T) {
	if runtime.GOOS == "windows" || os.Geteuid() == 0 {
		t.Skip("directory permissions do not stop this user")
	}
	root := initialized(t)
	putFile(t, root, ".doan/thumbnail.png", "old")
	dir := filepath.Join(root, ".doan")
	if err := os.Chmod(dir, 0555); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.Chmod(dir, 0755) })
	var out, errout bytes.Buffer
	Run([]string{"config", "--repo", root, "--json", "--thumbnail", thumbnailSource(t)}, strings.NewReader(""), &out, &errout)
	if !strings.Contains(out.String(), `"thumbnail_write_failed"`) || strings.Contains(out.String(), root) {
		t.Fatal("want thumbnail_write_failed without an absolute path:", out.String())
	}
	failure(t, root, "thumbnail_write_failed", "config", "--thumbnail-clear")
	if readFile(t, root, ".doan/thumbnail.png") != "old" {
		t.Fatal("previous image changed")
	}
}

func TestConfigThumbnailReplacesASymlink(t *testing.T) {
	root := initialized(t)
	target := filepath.Join(t.TempDir(), "elsewhere.png")
	if err := os.WriteFile(target, []byte("keep"), 0644); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(target, filepath.Join(root, ".doan/thumbnail.png")); err != nil {
		t.Skip("symlinks unavailable:", err)
	}
	result(t, root, 0, "config", "--thumbnail", thumbnailSource(t))
	if info, err := os.Lstat(filepath.Join(root, ".doan/thumbnail.png")); err != nil || !info.Mode().IsRegular() {
		t.Fatal(info, err)
	}
	if data, _ := os.ReadFile(target); string(data) != "keep" {
		t.Fatal("wrote through the link")
	}
	storedThumbnail(t, root)
}

// Image and main-checkout refusals are the caller's to fix (exit 2); a failed write is a local output failure (exit 1).
func TestConfigThumbnailExitCodes(t *testing.T) {
	for code, want := range map[string]int{
		"image_unsupported": 2, "image_too_large": 2, "image_too_many_pixels": 2, "image_animated": 2, "image_unreadable": 2,
		"thumbnail_unavailable": 2, "thumbnail_write_failed": 1,
	} {
		if got := ExitCode(code); got != want {
			t.Errorf("%s exits %d, want %d", code, got, want)
		}
	}
}
