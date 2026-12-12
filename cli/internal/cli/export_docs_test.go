package cli

import (
	"os"
	"path/filepath"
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
	exporttest.Put(t, root, ".doan/canvases/spec.md", "# Spec\n\n![logo](../assets/logo.svg)\n")
	exporttest.Put(t, root, ".doan/assets/logo.svg", `<svg xmlns="http://www.w3.org/2000/svg"/>`)
	out := filepath.Join(exportOutput(t), "docs.html")
	got := exportRun(t, root, 0, ".doan/canvases/docs.html", "-o", out)
	if got["result"].(map[string]any)["path"] != ".doan/canvases/docs.html" {
		t.Fatal(got)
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
