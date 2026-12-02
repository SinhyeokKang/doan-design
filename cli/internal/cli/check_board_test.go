package cli

import (
	"os"
	"path/filepath"
	"reflect"
	"sort"
	"testing"

	"github.com/SinhyeokKang/doan-design/cli/internal/repo"
)

func boardCanvas(id, head, body string) string {
	return `<head><meta name="doan:canvas" content="` + id + `"><meta name="doan:width" content="800">` + head + `</head><body>` + body + `</body>`
}

func boardFindings(t *testing.T, root string) map[string][]string {
	t.Helper()
	got := result(t, root, 0, "check", "--json")
	out := map[string][]string{}
	for _, raw := range got["findings"].([]any) {
		f := raw.(map[string]any)
		if f["code"] == "board_click_control" {
			out[f["path"].(string)] = append(out[f["path"].(string)], f["value"].(string))
		}
	}
	for _, v := range out {
		sort.Strings(v)
	}
	return out
}

func TestCheckReadsServedLocalScripts(t *testing.T) {
	root := initialized(t)
	listener := `document.addEventListener("click", (e) => show(e.target.dataset.preview));`
	putFile(t, root, ".doan/assets/preview.js", listener)
	putFile(t, root, "lib/outside.js", listener)
	putFile(t, root, ".doan/assets/data.json", `addEventListener("click", f)`)
	putFile(t, root, ".doan/assets/keys.js", `addEventListener("keydown", f)`)
	if e := os.Mkdir(filepath.Join(root, ".doan/assets/dir.js"), 0755); e != nil {
		t.Fatal(e)
	}
	frame := `<div data-doan-frame="main"></div>`
	playable := `<div data-doan-frame="main" data-doan-prototype="390x844"></div>`
	// The draft that started this rule: its frame plays, so only the buttons outside it are reported.
	putFile(t, root, ".doan/canvases/preview.html", boardCanvas("preview", `<script src="../assets/preview.js"></script>`,
		`<div class="draft-actions"><button data-preview="loading">Loading</button></div>`+playable))
	putFile(t, root, ".doan/canvases/served.html", boardCanvas("served", `<script type="module" src="../assets/preview.js?v=1"></script>`, frame))
	putFile(t, root, ".doan/canvases/none.html", boardCanvas("none", `<script src="../assets/preview.js"></script>`, ""))
	putFile(t, root, ".doan/canvases/skipped.html", boardCanvas("skipped",
		`<script src="../assets/gone.js"></script><script src="../../lib/outside.js"></script><script src="../assets/dir.js"></script>`+
			`<script type="application/json" src="../assets/data.json"></script><script src="../assets/keys.js"></script><script src="https://cdn.example/x.js"></script>`, frame))

	got := boardFindings(t, root)
	want := map[string][]string{
		".doan/canvases/preview.html": {"<button>"},
		".doan/canvases/served.html":  {"click listener in .doan/assets/preview.js"},
		".doan/canvases/none.html":    {"click listener in .doan/assets/preview.js"},
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("board_click_control = %v; want %v", got, want)
	}

	// Skipped scripts add no finding of any kind.
	all := result(t, root, 0, "check", ".doan/canvases/skipped.html", "--json")
	if fs := all["findings"].([]any); len(fs) != 1 || fs[0].(map[string]any)["code"] != "external_url" {
		t.Errorf("skipped.html findings = %v; want only external_url", fs)
	}
}

func TestCheckInputReadsScriptsOnlyWithoutPlayableFrame(t *testing.T) {
	root := initialized(t)
	putFile(t, root, ".doan/assets/a.js", `x.onclick = f`)
	putFile(t, root, ".doan/canvases/p.html", boardCanvas("p", `<script src="../assets/a.js"></script>`, `<div data-doan-frame="main" data-doan-prototype="390x844"></div>`))
	putFile(t, root, ".doan/canvases/q.html", boardCanvas("q", `<script src="../assets/a.js"></script><script src="../assets/a.js"></script>`, `<div data-doan-frame="main"></div>`))
	r, e := repo.Find(root, "")
	if e != nil {
		t.Fatal(e)
	}
	in, e := checkInput(r, repo.NewResolver(r.Root), nil)
	if e != nil {
		t.Fatal(e)
	}
	if _, ok := in.Scripts[".doan/canvases/p.html"]; ok {
		t.Errorf("scripts read for a canvas with a playable frame: %v", in.Scripts)
	}
	q := in.Scripts[".doan/canvases/q.html"]
	if len(q) != 1 || q[0].Path != ".doan/assets/a.js" || q[0].Text != `x.onclick = f` {
		t.Errorf("q.html scripts = %#v; want a.js once", q)
	}
}
