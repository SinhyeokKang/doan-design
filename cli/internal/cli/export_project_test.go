package cli

import (
	"bytes"
	"encoding/base64"
	"image"
	"image/png"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/SinhyeokKang/doan-design/cli/internal/export/exporttest"
	"github.com/SinhyeokKang/doan-design/cli/internal/repo"
	"github.com/SinhyeokKang/doan-design/cli/internal/thumbnail"
)

func TestExportProjectName(t *testing.T) {
	for _, c := range []struct {
		git  *repo.GitInfo
		want string
	}{
		{&repo.GitInfo{Main: "/projects/store"}, "store"},
		{&repo.GitInfo{}, "checkout"},
		{nil, "checkout"},
	} {
		if got := exportProjectName("/work/checkout", c.git); got != c.want {
			t.Errorf("project name with git %v = %q, want %q", c.git, got, c.want)
		}
	}
}

func TestExportWritesProjectNameFromRepository(t *testing.T) {
	main, git := localGit(t)
	linked := filepath.Join(filepath.Dir(main), "checkout")
	git("-C", main, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", "commit", "--allow-empty", "-m", "fixture")
	git("-C", main, "worktree", "add", "--detach", linked)

	for _, c := range []struct{ name, root, want string }{
		{"linked worktree", linked, filepath.Base(main)},
		{"non-Git root", filepath.Join(t.TempDir(), "standalone"), "standalone"},
	} {
		t.Run(c.name, func(t *testing.T) {
			const canvas = ".doan/canvases/board.html"
			exporttest.Put(t, c.root, ".doan/config.json", `{"v":1}`)
			exporttest.Put(t, c.root, canvas, `<!doctype html><head><meta name="doan:canvas" content="board"><meta name="doan:width" content="800"></head>`)
			output := exportOutput(t)
			exportRun(t, c.root, 0, canvas, "-o", filepath.Join(output, "viewer.html"))
			page := readFile(t, output, "viewer.html")
			_, rest, ok := strings.Cut(page, "<header ")
			header, _, closed := strings.Cut(rest, "</header>")
			if !ok || !closed || !strings.Contains(header, `<span class="doan-canvas-project-name">`+c.want+`</span>`) {
				t.Errorf("viewer header does not show project %q", c.want)
			}
		})
	}
}

func crumbPNG(t *testing.T) []byte {
	t.Helper()
	var out bytes.Buffer
	if err := png.Encode(&out, image.NewNRGBA(image.Rect(0, 0, 4, 4))); err != nil {
		t.Fatal(err)
	}
	return out.Bytes()
}

func exportedCrumb(t *testing.T, root string) string {
	t.Helper()
	const canvas = ".doan/canvases/board.html"
	exporttest.Put(t, root, ".doan/config.json", `{"v":1}`)
	exporttest.Put(t, root, canvas, `<!doctype html><head><meta name="doan:canvas" content="board"><meta name="doan:width" content="800"></head>`)
	output := exportOutput(t)
	exportRun(t, root, 0, canvas, "-o", filepath.Join(output, "viewer.html"))
	page := readFile(t, output, "viewer.html")
	_, rest, _ := strings.Cut(page, "<header ")
	header, _, _ := strings.Cut(rest, "</header>")
	return header
}

func TestExportShowsTheMainCheckoutsProjectImage(t *testing.T) {
	main, git := localGit(t)
	linked := filepath.Join(filepath.Dir(main), "checkout")
	git("-C", main, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", "commit", "--allow-empty", "-m", "fixture")
	git("-C", main, "worktree", "add", "--detach", linked)
	exporttest.Put(t, main, ".doan/config.json", `{"v":1}`)
	data := crumbPNG(t)
	image := `<img class="shell-thumbnail" alt="" aria-hidden="true" style="object-fit:cover;background:var(--surface-panel)" src="data:image/png;base64,` + base64.StdEncoding.EncodeToString(data) + `">`

	if header := exportedCrumb(t, linked); strings.Contains(header, "<img") || !strings.Contains(header, "hue-") {
		t.Errorf("crumb without an image file does not draw the initial")
	}
	if err := os.WriteFile(filepath.Join(main, ".doan", "thumbnail.png"), data, 0o644); err != nil {
		t.Fatal(err)
	}
	if header := exportedCrumb(t, linked); !strings.Contains(header, image) {
		t.Errorf("a linked worktree's crumb does not hold the main checkout's image")
	}
	if err := os.WriteFile(filepath.Join(main, ".doan", "thumbnail.png"), []byte("not an image"), 0o644); err != nil {
		t.Fatal(err)
	}
	if header := exportedCrumb(t, linked); strings.Contains(header, "<img") || !strings.Contains(header, "hue-") {
		t.Errorf("an unusable image file does not leave the initial")
	}
}

func TestExportShowsAFolderOutsideGitsOwnProjectImage(t *testing.T) {
	root := filepath.Join(t.TempDir(), "standalone")
	exporttest.Put(t, root, ".doan/config.json", `{"v":1}`)
	if err := os.WriteFile(filepath.Join(root, ".doan", "thumbnail.png"), crumbPNG(t), 0o644); err != nil {
		t.Fatal(err)
	}
	if header := exportedCrumb(t, root); !strings.Contains(header, `<img class="shell-thumbnail"`) {
		t.Errorf("crumb does not hold the folder's own image")
	}
}

func TestExportPrototypeHasNoProjectImage(t *testing.T) {
	root := filepath.Join(t.TempDir(), "standalone")
	exporttest.Put(t, root, ".doan/config.json", `{"v":1}`)
	if err := os.WriteFile(filepath.Join(root, ".doan", "thumbnail.png"), crumbPNG(t), 0o644); err != nil {
		t.Fatal(err)
	}
	const canvas = ".doan/canvases/board.html"
	exporttest.Put(t, root, canvas, `<!doctype html><head><meta name="doan:canvas" content="board"><meta name="doan:width" content="800"></head><body><div data-doan-frame="a" data-doan-prototype="100x100"></div></body>`)
	output := exportOutput(t)
	exportRun(t, root, 0, canvas, "--frame", "a", "--prototype", "-o", filepath.Join(output, "proto.html"))
	if page := readFile(t, output, "proto.html"); strings.Contains(page, "data:image/png") {
		t.Error("a prototype file holds the project image")
	}
}

// The CLI stores a small square, so a stored file past the stored cap is not its own: the crumb keeps the initial
// and the export still succeeds.
func TestExportLeavesTheInitialForAStoredFileOverTheCap(t *testing.T) {
	var wide bytes.Buffer
	if err := png.Encode(&wide, image.NewNRGBA(image.Rect(0, 0, thumbnail.StoredMaxSide+1, 1))); err != nil {
		t.Fatal(err)
	}
	padded := append(crumbPNG(t), make([]byte, thumbnail.StoredMaxBytes)...)
	for name, data := range map[string][]byte{"wider than the side cap": wide.Bytes(), "larger than the byte cap": padded} {
		t.Run(name, func(t *testing.T) {
			root := filepath.Join(t.TempDir(), "standalone")
			exporttest.Put(t, root, ".doan/config.json", `{"v":1}`)
			if err := os.WriteFile(filepath.Join(root, ".doan", "thumbnail.png"), data, 0o644); err != nil {
				t.Fatal(err)
			}
			if header := exportedCrumb(t, root); strings.Contains(header, "<img") || !strings.Contains(header, "hue-") {
				t.Errorf("a stored file over the cap does not leave the initial")
			}
		})
	}
}
