package cli

import (
	"fmt"
	"reflect"
	"sort"
	"strings"
	"testing"

	"github.com/SinhyeokKang/doan-design/cli/internal/canvas"
)

func docCanvas(id, head string) string {
	return `<head><meta name="doan:canvas" content="` + id + `"><meta name="doan:width" content="800">` + head + `</head><body><div data-doan-frame="main"></div></body>`
}

// docFindings returns "code target" for each doc finding of check's result.
func docFindings(t *testing.T, got map[string]any) []string {
	t.Helper()
	out := []string{}
	for _, raw := range got["findings"].([]any) {
		f := raw.(map[string]any)
		code := f["code"].(string)
		if !strings.HasPrefix(code, "doc_") && code != "duplicate_doc" && code != "too_many_docs" {
			continue
		}
		if f["severity"] != "error" {
			t.Errorf("%s is %s, want error", code, f["severity"])
		}
		target, _ := f["target"].(string)
		out = append(out, code+" "+target)
	}
	sort.Strings(out)
	return out
}

func TestCheckDocRules(t *testing.T) {
	root := initialized(t)
	putFile(t, root, ".doan/canvases/a.spec.md", "# Spec\n")
	putFile(t, root, ".doan/canvases/a.html", docCanvas("a", `
<meta name="doan:doc" content="a.spec.md" data-doan-title="Spec">
<meta name="doan:doc" content="./a.spec.md">
<meta name="doan:doc" content="gone.md">
<meta name="doan:doc" content="../../docs/private.md">
<meta name="doan:doc" content="a.html">
<meta name="doan:doc" content="big.md">
<meta name="doan:doc">`))
	putFile(t, root, "docs/private.md", "# Private\n")
	putFile(t, root, ".doan/canvases/big.md", strings.Repeat("a", docMaxBytes+1))
	putFile(t, root, ".doan/canvases/body.html", docCanvas("body", "")+`<meta name="doan:doc" content="a.spec.md">`)
	putFile(t, root, ".doan/canvases/ok.html", docCanvas("ok", `<meta name="doan:doc" content="a.spec.md">`))
	got := result(t, root, 4, "check")
	want := []string{
		"doc_meta_in_body ",
		"doc_not_found ",
		"doc_not_found gone.md",
		"doc_not_markdown a.html",
		"doc_not_served ../../docs/private.md",
		"doc_unreadable big.md",
		"duplicate_doc ./a.spec.md",
	}
	if findings := docFindings(t, got); !reflect.DeepEqual(findings, want) {
		t.Fatalf("doc findings %v\nwant %v", findings, want)
	}
	for _, raw := range got["findings"].([]any) {
		f := raw.(map[string]any)
		if f["code"] == "doc_unreadable" && !strings.Contains(f["message"].(string), "1 MiB") {
			t.Errorf("doc_unreadable does not name the limit: %v", f["message"])
		}
		if f["code"] == "doc_meta_in_body" && f["path"] != ".doan/canvases/body.html" {
			t.Errorf("doc_meta_in_body on %v", f["path"])
		}
	}
}

func TestCheckDocCap(t *testing.T) {
	root := initialized(t)
	var metas strings.Builder
	for i := 0; i <= canvas.MaxDocs; i++ {
		putFile(t, root, fmt.Sprintf(".doan/canvases/d%d.md", i), "# d\n")
		fmt.Fprintf(&metas, `<meta name="doan:doc" content="d%d.md">`, i)
	}
	putFile(t, root, ".doan/canvases/a.html", docCanvas("a", metas.String()))
	got := result(t, root, 4, "check")
	if findings := docFindings(t, got); !reflect.DeepEqual(findings, []string{"too_many_docs "}) {
		t.Fatalf("doc findings %v", findings)
	}
}
