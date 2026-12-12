package cli

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/SinhyeokKang/doan-design/cli/internal/export/exporttest"
)

const docsCanvasHTML = `<!doctype html><html><head><meta name="doan:canvas" content="docs"><meta name="doan:width" content="800">
<meta name="doan:doc" content="spec.md" data-doan-title="Spec"><meta name="doan:doc" content="spec.md"><meta name="doan:doc" content="gone.md">
</head><body><div data-doan-frame="a"></div></body></html>`

func TestExportCarriesTheCanvasDocuments(t *testing.T) {
	root := exporttest.Seed(t)
	exporttest.Put(t, root, ".doan/canvases/docs.html", docsCanvasHTML)
	exporttest.Put(t, root, ".doan/canvases/spec.md", "# Spec\n\n![logo](../assets/logo.svg) ![gone](gone.png)\n")
	exporttest.Put(t, root, ".doan/assets/logo.svg", `<svg xmlns="http://www.w3.org/2000/svg"/>`)
	out := filepath.Join(exportOutput(t), "docs.html")
	got := exportRun(t, root, 0, ".doan/canvases/docs.html", "-o", out)
	result := got["result"].(map[string]any)
	if result["path"] != ".doan/canvases/docs.html" {
		t.Fatal(got)
	}
	// A document image the file cannot carry is named, as other export notes are; the export still succeeds.
	skipped := []any{map[string]any{"doc": ".doan/canvases/spec.md", "image": "gone.png", "reason": "not found"}}
	if !reflect.DeepEqual(result["skippedDocImages"], skipped) {
		t.Fatalf("skippedDocImages = %v", result["skippedDocImages"])
	}
	page, err := os.ReadFile(out)
	if err != nil {
		t.Fatal(err)
	}
	// The repeated meta goes in once; the missing document keeps its title, path and problem.
	if !strings.Contains(string(page), `{"canvas":"docs","docs":[{"title":"Spec","path":".doan/canvases/spec.md"},{"title":"gone.md","path":".doan/canvases/gone.md","problem":"missing"}],`) {
		t.Fatal("the panel list is not in the page")
	}
	if !strings.Contains(string(page), `"frame":"\u003c!doctype html\u003e`) || !strings.Contains(string(page), "data:image/svg+xml,") {
		t.Fatal("the document srcdoc or its image is not in the page")
	}
}

// Documents and their images count toward the limit, and the message names them.
func TestExportTooLargeNamesADocumentImage(t *testing.T) {
	root := exporttest.Seed(t)
	exporttest.Put(t, root, ".doan/canvases/docs.html", docsCanvasHTML)
	exporttest.Put(t, root, ".doan/canvases/spec.md", "![big](../assets/big.png)\n")
	sparse(t, root, ".doan/assets/big.png", 60<<20)
	dir := exportOutput(t)
	e := exportFailure(t, root, "export_too_large", ".doan/canvases/docs.html", "-o", filepath.Join(dir, "x.html"))
	if items := tooLargeItems(e.Message); len(items) == 0 || items[0] != "- .doan/assets/big.png: 60.0 MiB" {
		t.Fatalf("largest: %q", items)
	}
	noOutputFiles(t, dir)
}

// The canvas is one of the files the limit counts: the message names it once, not once per list it joined.
func TestExportTooLargeNamesTheCanvasOnce(t *testing.T) {
	root := exporttest.Seed(t)
	exporttest.Put(t, root, ".doan/canvases/docs.html", docsCanvasHTML)
	exporttest.Put(t, root, ".doan/canvases/spec.md", "![big](../assets/big.png)\n")
	sparse(t, root, ".doan/assets/big.png", 60<<20)
	dir := exportOutput(t)
	e := exportFailure(t, root, "export_too_large", ".doan/canvases/docs.html", "-o", filepath.Join(dir, "x.html"))
	seen := map[string]bool{}
	for _, item := range tooLargeItems(e.Message) {
		path := strings.SplitN(strings.TrimPrefix(item, "- "), ":", 2)[0]
		if seen[path] {
			t.Errorf("%s is named twice: %q", path, e.Message)
		}
		seen[path] = true
	}
	if !seen[".doan/canvases/docs.html"] {
		t.Errorf("the canvas is not named: %q", e.Message)
	}
}

func TestExportTextNamesSkippedDocumentImages(t *testing.T) {
	root := exporttest.Seed(t)
	exporttest.Put(t, root, ".doan/canvases/docs.html", docsCanvasHTML)
	exporttest.Put(t, root, ".doan/canvases/spec.md", "![gone](gone.png)\n")
	out := filepath.Join(exportOutput(t), "docs.html")
	o, failure := Export(Context{Start: root}, Flags{Repo: root, Output: out}, []string{".doan/canvases/docs.html"})
	if failure != nil {
		t.Fatal(failure.Message)
	}
	lines := strings.Split(o.Text, "\n")
	if len(lines) != 3 || !strings.HasPrefix(lines[0], "Exported .doan/canvases/docs.html to ") ||
		lines[1] != "Left out 1 document image, which shows as a broken image:" || lines[2] != "- gone.png: not found (in .doan/canvases/spec.md)" {
		t.Fatalf("text = %q", o.Text)
	}
}

func TestExportWithoutDocumentsHasNoSkippedImagesKey(t *testing.T) {
	root := exporttest.Seed(t)
	got := exportRun(t, root, 0, exporttest.Full, "-o", filepath.Join(exportOutput(t), "full.html"))
	if _, ok := got["result"].(map[string]any)["skippedDocImages"]; ok {
		t.Fatal("a canvas without documents reports skipped document images")
	}
}
