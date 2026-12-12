package export

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"path"
	"regexp"
	"sort"
	"strings"
	"unicode/utf8"

	"github.com/SinhyeokKang/doan-design/cli/internal/repo"
)

// Doc is one document a canvas attaches, as `doan ls` resolves it: Path repo-relative, Problem "" when it can show.
type Doc struct {
	Path, Title, Problem string
}

// Docs is what an export carries of a canvas's documents. Its zero value is a canvas without documents, which exports
// exactly as before.
type Docs struct {
	list    []exportDoc
	mermaid bool
	// Assets holds each document and embedded image once, with its size, for the too-large message.
	Assets []Asset
	// TooLarge reports that the documents and images would take the export over its limit; Largest names the biggest.
	TooLarge bool
	Largest  []Asset
	// Skipped names each document image the file leaves out, in document order; the viewer shows it broken.
	Skipped []SkippedImage
}

// SkippedImage is a document image the export leaves out: Image as the renderer asks for it, Reason one of the
// refusal reasons or ReasonNotImage / ReasonEncodedSeparator.
type SkippedImage struct {
	Doc, Image, Reason string
}

const (
	ReasonNotImage         = "not an image"
	ReasonEncodedSeparator = "an encoded / or \\ in its path"
)

type exportDoc struct {
	Title   string            `json:"title"`
	Path    string            `json:"path"`
	Problem string            `json:"problem,omitempty"`
	Text    string            `json:"markdown,omitempty"`
	Images  map[string]string `json:"images,omitempty"`
	Links   []string          `json:"links,omitempty"`
	skipped []SkippedImage
}

// docMaxBytes is cli's: the largest document Doan reads.
const docMaxBytes = 1 << 20

// InlineDocs reads documents and their in-scope images by Inline's rules (POSTMORTEM 2026-12-07); used is what the canvas
// already takes of MaxBytes. Any other image is left out and named in Skipped.
func InlineDocs(root string, config repo.Config, sources []*repo.SourceInfo, docs []Doc, used int64) (Docs, error) {
	if len(docs) == 0 {
		return Docs{}, nil
	}
	resolver := repo.NewSourceResolver(root, sources)
	scope, err := repo.Scope(root, config)
	if err != nil {
		return Docs{}, err
	}
	scope = append(scope, resolver.SourceScope()...)
	in := &inliner{resolver: resolver, root: root, scope: scope, limit: MaxBytes - used, files: map[string]string{}, sizes: map[string]int64{}}
	out := Docs{list: []exportDoc{}, Assets: []Asset{}, Largest: []Asset{}, Skipped: []SkippedImage{}}
	for _, d := range docs {
		doc := exportDoc{Title: d.Title, Path: d.Path, Problem: d.Problem}
		if doc.Problem == "" {
			if err := in.inlineDoc(&doc); err != nil {
				return Docs{}, err
			}
			if in.tooLarge {
				break
			}
			out.mermaid = out.mermaid || docHasMermaid(doc.Text)
		}
		out.list = append(out.list, doc)
		out.Skipped = append(out.Skipped, doc.skipped...)
	}
	for p, b := range in.files {
		out.Assets = append(out.Assets, Asset{p, int64(len(b))})
	}
	sort.Slice(out.Assets, func(i, j int) bool { return out.Assets[i].Path < out.Assets[j].Path })
	if in.tooLarge {
		out.TooLarge = true
		for p, n := range in.sizes {
			out.Largest = append(out.Largest, Asset{p, n})
		}
		out.Largest = Largest(out.Largest)
	}
	return out, nil
}

// An encoded separator would name another file than the one a reader sees; the app's document page refuses it too.
var encodedSeparator = regexp.MustCompile(`(?i)%(2f|5c)`)

func (in *inliner) inlineDoc(doc *exportDoc) error {
	text, err := in.read(doc.Path)
	if err != nil || in.tooLarge {
		return err
	}
	// The file changed since it was listed.
	if len(text) > docMaxBytes || strings.IndexByte(text, 0) >= 0 || !utf8.ValidString(text) {
		doc.Problem = "unreadable"
		return nil
	}
	doc.Text, doc.Links = text, docExternalRefs(text)
	skip := func(src, reason string) { doc.skipped = append(doc.skipped, SkippedImage{doc.Path, src, reason}) }
	for _, src := range docImageRefs(text) {
		if encodedSeparator.MatchString(src) {
			skip(src, ReasonEncodedSeparator)
			continue
		}
		r, err := resolveAsset(in.resolver, in.root, in.scope, path.Dir(doc.Path), src)
		if err != nil {
			return err
		}
		mime := mimeType(r.Real)
		switch {
		case r.State == assetRefused:
			skip(src, r.Reason)
			continue
		case r.State == assetMissing:
			skip(src, ReasonMissing)
			continue
		case !strings.HasPrefix(mime, "image/"):
			skip(src, ReasonNotImage)
			continue
		}
		b, err := in.read(r.Real)
		if err != nil || in.tooLarge {
			return err
		}
		if doc.Images == nil {
			doc.Images = map[string]string{}
		}
		doc.Images[src] = dataURI(mime, []byte(b)) + fragment(src)
	}
	return nil
}

// docsValue goes before the shell's script (SCRIPT, so shell.html and a canvas without documents stay as they were):
// nothing for a canvas without documents, else the panel script called with its style, its list and the document srcdoc.
func docsValue(name string, docs Docs) (string, error) {
	if len(docs.list) == 0 {
		return "", nil
	}
	files := map[string]string{}
	for _, f := range []string{"docs.css", "docs.js", "docsPanel.js", "doc.css", "docRender.js", "docRender.notices.txt", "docFrame.js", "docMermaid.js", "docMermaid.notices.txt"} {
		if f == "docMermaid.js" || f == "docMermaid.notices.txt" {
			if !docs.mermaid {
				continue
			}
		}
		b, err := viewerFS.ReadFile("viewer/" + f)
		if err != nil {
			return "", err
		}
		files[f] = string(b)
	}
	font, err := geistStyle()
	if err != nil {
		return "", err
	}

	data, err := json.Marshal(struct {
		Docs []exportDoc `json:"docs"`
	}{docs.list})
	if err != nil {
		return "", err
	}

	// Only these scripts run, each allowed by its hash. The CSP meta is in this srcdoc only: a shell CSP would reach the
	// canvas srcdoc (ARCHITECTURE §3 'Page').
	scripts := []string{files["docRender.js"]}
	if docs.mermaid {
		scripts = append(scripts, files["docMermaid.js"])
	}
	scripts = append(scripts, files["docFrame.js"])
	var hashes []string
	for _, s := range scripts {
		sum := sha256.Sum256([]byte(s))
		hashes = append(hashes, "'sha256-"+base64.StdEncoding.EncodeToString(sum[:])+"'")
	}
	var page bytes.Buffer
	page.WriteString("<!doctype html>\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\">\n")
	page.WriteString("<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src " + strings.Join(hashes, " ") + "; style-src 'unsafe-inline'; img-src data:; font-src data:\">\n")
	page.WriteString("<!--\n" + files["docRender.notices.txt"])
	if docs.mermaid {
		page.WriteString("\n" + files["docMermaid.notices.txt"])
	}
	page.WriteString("-->\n<style>\n" + font + files["doc.css"] + "</style>\n")
	page.WriteString("<script type=\"application/json\" id=\"doan-doc-data\">")
	page.Write(data)
	page.WriteString("</script>\n</head>\n<body>\n<main id=\"doc\" hidden></main>\n")
	for _, s := range scripts {
		page.WriteString("<script>" + s + "</script>\n")
	}
	page.WriteString("</body>\n</html>\n")

	type listed struct {
		Title   string `json:"title"`
		Path    string `json:"path"`
		Problem string `json:"problem,omitempty"`
	}
	panel := struct {
		Canvas string   `json:"canvas"`
		Docs   []listed `json:"docs"`
		Style  string   `json:"style"`
		Frame  string   `json:"frame"`
	}{name, []listed{}, files["docs.css"], page.String()}
	for _, d := range docs.list {
		panel.Docs = append(panel.Docs, listed{d.Title, d.Path, d.Problem})
	}
	// json.Marshal writes "<", ">", "&", U+2028 and U+2029 as escapes, so nothing in it can end the script element.
	panelJSON, err := json.Marshal(panel)
	if err != nil {
		return "", err
	}
	return "(function () {\n" + files["docsPanel.js"] + "\n" + files["docs.js"] + "\nstartDocs(" + string(panelJSON) + ");\n})();\n", nil
}
