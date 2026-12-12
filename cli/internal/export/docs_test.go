package export

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"path"
	"regexp"
	"slices"
	"strings"
	"testing"

	"github.com/SinhyeokKang/doan-design/cli/internal/canvas"
	"github.com/SinhyeokKang/doan-design/cli/internal/repo"
)

const docsCanvas = ".doan/canvases/flow.html"

// docsRepo has a canvas with three documents: one with images (in scope, out of scope, missing, not an image, an
// encoded separator) and a mermaid block, one plain, and one missing.
var docsRepo = map[string]string{
	".doan/config.json":       "{\"v\":1}\n",
	".doan/assets/logo.svg":   `<svg xmlns="http://www.w3.org/2000/svg"><circle r="1"/></svg>`,
	".doan/assets/data.json":  `{}`,
	"secret.png":              "x",
	".doan/canvases/flow.md":  "# Flow\n\n![logo](../assets/logo.svg#a) ![out](../../secret.png) ![gone](none.png) ![json](../assets/data.json) ![enc](..%2Fassets/logo.svg)\n\n<script>alert(1)</script>\n\n```mermaid\ngraph TD; A-->B\n```\n\n[x](https://example.com/x)\n",
	".doan/canvases/plain.md": "# Plain\n",
	docsCanvas:                "<!doctype html><html><head><meta name=\"doan:width\" content=\"640\"></head><body><div data-doan-frame=\"a\"></div></body></html>\n",
}

var docsList = []Doc{
	{Path: ".doan/canvases/flow.md", Title: "Flow <spec>"},
	{Path: ".doan/canvases/plain.md", Title: "plain.md"},
	{Path: ".doan/canvases/notes.md", Title: "Notes", Problem: "missing"},
}

func TestInlineDocsEmbedsOnlyServedImages(t *testing.T) {
	root := putFiles(t, docsRepo)
	docs, err := InlineDocs(root, repo.Config{V: 1}, nil, docsList, 0)
	if err != nil {
		t.Fatal(err)
	}
	if docs.TooLarge || len(docs.list) != 3 || !docs.mermaid {
		t.Fatalf("docs = %+v", docs)
	}
	flow := docs.list[0]
	if len(flow.Images) != 1 || !strings.HasPrefix(flow.Images["../assets/logo.svg#a"], "data:image/svg+xml,") || !strings.HasSuffix(flow.Images["../assets/logo.svg#a"], "#a") {
		t.Errorf("images = %v", flow.Images)
	}
	// Raw candidates, as docExternalLinks reads them; the viewer normalizes them.
	if strings.Join(flow.Links, " ") != "https://example.com/x https://example.com/x)" {
		t.Errorf("links = %v", flow.Links)
	}
	if docs.list[2].Problem != "missing" || docs.list[2].Text != "" {
		t.Errorf("missing doc = %+v", docs.list[2])
	}
	want := []SkippedImage{
		{Doc: ".doan/canvases/flow.md", Image: "../../secret.png", Reason: ReasonNotServed},
		{Doc: ".doan/canvases/flow.md", Image: "none.png", Reason: ReasonMissing},
		{Doc: ".doan/canvases/flow.md", Image: "../assets/data.json", Reason: ReasonNotImage},
		{Doc: ".doan/canvases/flow.md", Image: "..%2Fassets/logo.svg", Reason: ReasonEncodedSeparator},
	}
	if !slices.Equal(docs.Skipped, want) {
		t.Errorf("skipped = %+v, want %+v", docs.Skipped, want)
	}
	var paths []string
	for _, a := range docs.Assets {
		paths = append(paths, a.Path)
	}
	if strings.Join(paths, " ") != ".doan/assets/logo.svg .doan/canvases/flow.md .doan/canvases/plain.md" {
		t.Errorf("assets = %v", paths)
	}
}

func TestInlineDocsCountTowardTheSizeLimit(t *testing.T) {
	root := putFiles(t, docsRepo)
	docs, err := InlineDocs(root, repo.Config{V: 1}, nil, docsList, MaxBytes-20)
	if err != nil {
		t.Fatal(err)
	}
	if !docs.TooLarge || len(docs.Largest) == 0 || docs.Largest[0].Path != ".doan/canvases/flow.md" {
		t.Fatalf("docs = %+v", docs)
	}
}

func TestDocsWithoutMermaidLeaveItOut(t *testing.T) {
	root := putFiles(t, docsRepo)
	docs, err := InlineDocs(root, repo.Config{V: 1}, nil, docsList[1:], 0)
	if err != nil {
		t.Fatal(err)
	}
	value, err := docsValue("flow", docs)
	if err != nil {
		t.Fatal(err)
	}
	if docs.mermaid || strings.Contains(value, "notices for docMermaid.js") {
		t.Error("a file without a mermaid block carries mermaid")
	}
}

var scriptElement = regexp.MustCompile(`(?s)<script>(.*?)</script>`)
var cspMeta = regexp.MustCompile(`<meta http-equiv="Content-Security-Policy" content="([^"]*)">`)

// Only the document srcdoc has a CSP, and it allows exactly the scripts in it by hash.
func TestDocsPageAllowsOnlyItsOwnScripts(t *testing.T) {
	root := putFiles(t, docsRepo)
	page := exportDocsPage(t, root)
	m := regexp.MustCompile(`startDocs\((\{.*\})\);\n`).FindSubmatch(page)
	if m == nil {
		t.Fatal("no documents panel call")
	}
	var panel struct{ Frame string }
	if err := json.Unmarshal(m[1], &panel); err != nil {
		t.Fatal(err)
	}
	if outside := strings.Replace(string(page), string(m[1]), "", 1); strings.Contains(outside, `http-equiv`) {
		t.Fatal("the viewer page has a CSP meta of its own")
	}
	doc := panel.Frame
	if !strings.Contains(doc, "notices for docMermaid.js") {
		t.Error("a document with a mermaid block left mermaid out")
	}
	csp := cspMeta.FindStringSubmatch(doc)
	if csp == nil {
		t.Fatal("the document srcdoc has no CSP meta")
	}
	scripts := scriptElement.FindAllStringSubmatch(doc, -1)
	var hashes []string
	for _, s := range scripts {
		sum := sha256.Sum256([]byte(s[1]))
		hashes = append(hashes, "'sha256-"+base64.StdEncoding.EncodeToString(sum[:])+"'")
	}
	want := "default-src 'none'; script-src " + strings.Join(hashes, " ") + "; style-src 'unsafe-inline'; img-src data:; font-src data:"
	if len(scripts) != 3 || csp[1] != want {
		t.Errorf("csp = %q with %d scripts, want %q", csp[1], len(scripts), want)
	}
	if strings.Contains(doc, "<script>alert") || !strings.Contains(doc, `\u003cscript\u003ealert(1)`) {
		t.Error("the document's raw HTML is not held as data")
	}
	if !strings.Contains(string(page), `"title":"Flow \u003cspec\u003e"`) {
		t.Error("titles are not escaped in the panel list")
	}
}

func exportDocsPage(t *testing.T, root string) []byte {
	t.Helper()
	src, err := ReadFile(root, docsCanvas)
	if err != nil {
		t.Fatal(err)
	}
	model, err := canvas.Parse(docsCanvas, src)
	if err != nil {
		t.Fatal(err)
	}
	res, err := Inline(root, repo.Config{V: 1}, docsCanvas, src)
	if err != nil {
		t.Fatal(err)
	}
	docs, err := InlineDocs(root, repo.Config{V: 1}, nil, docsList, int64(len(res.HTML)))
	if err != nil {
		t.Fatal(err)
	}
	page, err := AssembleDocs(Meta{Project: "Store", Name: "pinned", Width: model.Width}, model, res.HTML, docs)
	if err != nil {
		t.Fatal(err)
	}
	return page
}

// The handwritten scripts go into the page inline, so neither may end its script element or open a comment.
func TestDocsScriptsAreSafeInline(t *testing.T) {
	for _, name := range []string{"docs.js", "docFrame.js"} {
		b, err := viewerFS.ReadFile("viewer/" + name)
		if err != nil {
			t.Fatal(err)
		}
		if lower := strings.ToLower(string(b)); strings.Contains(lower, "</script") || strings.Contains(lower, "<!--") {
			t.Errorf("%s holds </script or <!--", name)
		}
	}
}

// The doc page's CSP allows its scripts by hash, and the HTML parser turns CRLF into LF before the browser hashes them:
// a CRLF checkout (Windows core.autocrlf) of the embedded files would block every script. .gitattributes keeps the
// scripts, styles and pages LF; the third-party notices keep their licences' own bytes.
func TestEmbeddedViewerCodeHasNoCarriageReturn(t *testing.T) {
	entries, err := viewerFS.ReadDir("viewer")
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range entries {
		if ext := path.Ext(entry.Name()); ext != ".js" && ext != ".css" && ext != ".html" {
			continue
		}
		b, err := viewerFS.ReadFile("viewer/" + entry.Name())
		if err != nil {
			t.Fatal(err)
		}
		if slices.Contains(b, '\r') {
			t.Errorf("viewer/%s contains a carriage return", entry.Name())
		}
	}
}
