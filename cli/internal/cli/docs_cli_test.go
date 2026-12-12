package cli

import (
	"fmt"
	"reflect"
	"sort"
	"strings"
	"testing"

	"github.com/SinhyeokKang/doan-design/cli/internal/canvas"
)

func lsCanvas(t *testing.T, root, path string) map[string]any {
	t.Helper()
	for _, raw := range result(t, root, 0, "ls")["canvases"].([]any) {
		if c := raw.(map[string]any); c["path"] == path {
			return c
		}
	}
	t.Fatalf("ls does not list %s", path)
	return nil
}

func TestListDocs(t *testing.T) {
	root := initialized(t)
	putFile(t, root, ".doan/canvases/a.spec.md", "# Spec\n")
	putFile(t, root, ".doan/assets/brief.md", "# Brief\n")
	putFile(t, root, ".doan/canvases/a.html", docCanvas("a", `
<meta name="doan:doc" content="a.spec.md" data-doan-title=" Spec
 and states ">
<meta name="doan:doc" content="../assets/brief.md">
<meta name="doan:doc" content="./a.spec.md" data-doan-title="Again">
<meta name="doan:doc" content="gone.md" data-doan-title="Gone">
<meta name="doan:doc" content="a.html">`))
	putFile(t, root, ".doan/canvases/plain.html", docCanvas("plain", ""))
	putFile(t, root, ".doan/canvases/notes.md", "# Not a canvas\n")
	got := lsCanvas(t, root, ".doan/canvases/a.html")["docs"]
	want := []any{
		map[string]any{"path": ".doan/canvases/a.spec.md", "title": "Spec and states"},
		map[string]any{"path": ".doan/assets/brief.md", "title": "brief.md"},
		map[string]any{"path": ".doan/canvases/gone.md", "title": "Gone", "problem": "missing"},
		map[string]any{"path": ".doan/canvases/a.html", "title": "a.html", "problem": "not_markdown"},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("docs = %#v\nwant %#v", got, want)
	}
	if docs := lsCanvas(t, root, ".doan/canvases/plain.html")["docs"]; !reflect.DeepEqual(docs, []any{}) {
		t.Fatalf("a canvas without documents lists %#v", docs)
	}
	// A .md file is never a canvas.
	for _, raw := range result(t, root, 0, "ls")["canvases"].([]any) {
		if p := raw.(map[string]any)["path"].(string); strings.HasSuffix(p, ".md") {
			t.Fatalf("ls lists %s as a canvas", p)
		}
	}
}

func TestCheckDocPath(t *testing.T) {
	root := initialized(t)
	putFile(t, root, ".doan/canvases/a.spec.md", "# Spec\n")
	putFile(t, root, ".doan/canvases/lonely.md", "# Lonely\n")
	putFile(t, root, ".doan/canvases/a.html", docCanvas("a", `<meta name="doan:doc" content="a.spec.md"><meta name="doan:doc" content="gone.md">`))
	canvases := func(got map[string]any) []string {
		paths := map[string]bool{}
		for _, raw := range got["findings"].([]any) {
			paths[raw.(map[string]any)["path"].(string)] = true
		}
		out := []string{}
		for p := range paths {
			out = append(out, p)
		}
		sort.Strings(out)
		return out
	}
	// Every canvas that attaches the document is checked, and only those; each has a warning so it shows in findings.
	putFile(t, root, ".doan/canvases/c.html", docCanvas("c", "")+"<p style=\"height:1vh\"></p>")
	putFile(t, root, ".doan/canvases/b.html", docCanvas("b", `<meta name="doan:doc" content="a.spec.md">`)+"<p style=\"height:1vh\"></p>")
	got := result(t, root, 4, "check", ".doan/canvases/a.spec.md")
	if s := got["summary"].(map[string]any); s["canvases"] != float64(2) {
		t.Fatalf("summary %v", s)
	}
	if paths := canvases(got); !reflect.DeepEqual(paths, []string{".doan/canvases/a.html", ".doan/canvases/b.html"}) {
		t.Fatalf("checked %v", paths)
	}
	// A missing attached document still names the canvas that attaches it.
	got = result(t, root, 4, "check", ".doan/canvases/gone.md")
	if paths := canvases(got); !reflect.DeepEqual(paths, []string{".doan/canvases/a.html"}) {
		t.Fatalf("checked %v", paths)
	}
	// A document no canvas attaches checks nothing, without a warning.
	got = result(t, root, 0, "check", ".doan/canvases/lonely.md")
	if len(got["findings"].([]any)) != 0 || got["summary"].(map[string]any)["canvases"] != float64(0) {
		t.Fatalf("%v", got)
	}
	failure(t, root, "usage_error", "check", ".doan/canvases/a.spec.MD")
	failure(t, root, "usage_error", "check", "../outside.md")
}

func TestListDocCap(t *testing.T) {
	root := initialized(t)
	var metas strings.Builder
	for i := 0; i <= canvas.MaxDocs; i++ {
		putFile(t, root, fmt.Sprintf(".doan/canvases/d%d.md", i), "# d\n")
		fmt.Fprintf(&metas, `<meta name="doan:doc" content="d%d.md">`, i)
	}
	putFile(t, root, ".doan/canvases/a.html", docCanvas("a", metas.String()))
	if docs := lsCanvas(t, root, ".doan/canvases/a.html")["docs"].([]any); len(docs) != canvas.MaxDocs {
		t.Fatalf("ls lists %d docs, want %d", len(docs), canvas.MaxDocs)
	}
}

// ls lists what it can: a document whose folder cannot be read is unreadable on its row, not a failed listing.
func TestListDocInAnUnreadableFolder(t *testing.T) {
	root := initialized(t)
	putFile(t, root, "notes/locked/x.md", "# x\n")
	putFile(t, root, ".doan/config.json", `{"v":1,"serve":["notes"]}`)
	putFile(t, root, ".doan/canvases/a.html", docCanvas("a", `<meta name="doan:doc" content="../../notes/locked/x.md">`))
	unreadable(t, root, "notes/locked")
	want := []any{map[string]any{"path": "notes/locked/x.md", "title": "x.md", "problem": "unreadable"}}
	if docs := lsCanvas(t, root, ".doan/canvases/a.html")["docs"]; !reflect.DeepEqual(docs, want) {
		t.Fatalf("docs = %#v", docs)
	}
}
