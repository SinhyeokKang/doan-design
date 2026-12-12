package cli

import (
	"bytes"
	"io"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/SinhyeokKang/doan-design/cli/internal/canvas"
	"github.com/SinhyeokKang/doan-design/cli/internal/check"
	"github.com/SinhyeokKang/doan-design/cli/internal/repo"
)

// docMaxBytes is the largest document Doan reads; schema/fixtures/doc-ref/cases.json holds the same value for the app.
const docMaxBytes = 1 << 20

// docTitleMax is app-socket.v15's docTitle maxLength, in characters.
const docTitleMax = 200

// docReader resolves the documents of one command's canvases; it reads each document at most once.
type docReader struct {
	root     string
	resolver *repo.Resolver
	served   func(string) bool
	read     map[string]string // real path -> unreadable reason, "" when readable
	// lenient makes a filesystem error resolving a document that document's unreadable problem, for ls, which lists
	// what it can; check fails instead, as it does for a canvas it cannot read.
	lenient bool
}

func newDocReader(root string, resolver *repo.Resolver, served func(string) bool) *docReader {
	return &docReader{root: root, resolver: resolver, served: served, read: map[string]string{}}
}

// A scheme or drive before any slash makes the value a URL, never a file beside the canvas.
var docScheme = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9+.-]*:`)

// resolve reads one doan:doc content, relative to the canvas file. Problem is "" or one of the ls problems; Path is
// the repo-relative path (disk spelling once resolved), or the value as written when it names no repo path.
func (d *docReader) resolve(canvasPath, content string) (check.Doc, error) {
	doc := check.Doc{Written: content, Path: content}
	if content == "" {
		doc.Problem = check.DocMissing
		return doc, nil
	}
	if strings.HasPrefix(content, "/") || strings.Contains(content, `\`) || docScheme.MatchString(content) {
		doc.Problem = check.DocNotServed
		return doc, nil
	}
	lexical := path.Join(path.Dir(canvasPath), content)
	if lexical == ".." || strings.HasPrefix(lexical, "../") {
		doc.Problem = check.DocNotServed
		return doc, nil
	}
	doc.Path = lexical
	if path.Ext(lexical) != ".md" {
		doc.Problem = check.DocNotMarkdown
		return doc, nil
	}
	if repo.Withheld(lexical) {
		doc.Problem = check.DocNotServed
		return doc, nil
	}
	state, real, err := d.resolver.Resolve(filepath.Join(d.root, filepath.FromSlash(path.Dir(canvasPath))), filepath.FromSlash(content))
	if err != nil {
		return doc, err
	}
	switch state {
	case repo.Outside:
		doc.Problem = check.DocNotServed
		return doc, nil
	case repo.Unmapped:
		// The source is not linked on this Mac: source_not_mapped already says so, and nothing can be read.
		doc.Path, doc.Problem, doc.Unmapped = real, check.DocMissing, true
		return doc, nil
	case repo.Missing:
		doc.Problem = check.DocMissing
		return doc, nil
	}
	doc.Path = real
	if path.Ext(real) != ".md" {
		doc.Problem = check.DocNotMarkdown
		return doc, nil
	}
	if !d.served(real) {
		doc.Problem = check.DocNotServed
		return doc, nil
	}
	reason, ok := d.read[real]
	if !ok {
		reason, err = readDoc(d.resolver.FilePath(real))
		if err != nil {
			return doc, err
		}
		d.read[real] = reason
	}
	if reason == "missing" {
		doc.Problem = check.DocMissing
	} else if reason != "" {
		doc.Problem, doc.Reason = check.DocUnreadable, reason
	}
	return doc, nil
}

// readDoc returns why a document cannot be shown, "missing" for one that is not a regular file, or "" when it can be.
// An error opening or reading it is a reason, not a failure: the document is unreadable, not absent.
func readDoc(file string) (string, error) {
	info, err := os.Stat(file)
	if err != nil {
		if repo.IsMissingPath(err) {
			return "missing", nil
		}
		return "Doan cannot read it: " + pathErrorCause(err), nil
	}
	if !info.Mode().IsRegular() {
		return "missing", nil
	}
	if info.Size() > docMaxBytes {
		return "it is over 1 MiB", nil
	}
	f, err := os.Open(file)
	if err != nil {
		return "Doan cannot read it: " + pathErrorCause(err), nil
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, docMaxBytes+1))
	if err != nil {
		return "Doan cannot read it: " + pathErrorCause(err), nil
	}
	switch {
	case len(data) > docMaxBytes:
		return "it is over 1 MiB", nil
	case bytes.IndexByte(data, 0) >= 0:
		return "it is a binary file", nil
	case !utf8.Valid(data):
		return "it is not UTF-8 text", nil
	}
	return "", nil
}

func pathErrorCause(err error) string {
	if e, ok := err.(*os.PathError); ok {
		return e.Err.Error()
	}
	return err.Error()
}

// canvasDocs resolves a canvas's documents in meta order and marks each later one naming an earlier one's path.
func (d *docReader) canvasDocs(c canvas.Canvas) ([]check.Doc, error) {
	docs := make([]check.Doc, 0, len(c.Docs))
	seen := map[string]bool{}
	for _, meta := range c.Docs {
		doc, err := d.resolve(c.Path, meta.Content)
		if err != nil {
			if !d.lenient {
				return nil, err
			}
			doc.Problem, doc.Reason = check.DocUnreadable, "Doan cannot read it: "+pathErrorCause(err)
		}
		doc.Title = docTitle(meta.Title, doc.Path)
		if doc.Written != "" && seen[doc.Path] {
			doc.Duplicate = true
		}
		seen[doc.Path] = true
		docs = append(docs, doc)
	}
	return docs, nil
}

// docTitle is the data-doan-title, else the file name: whitespace runs read as one space, other control and bidi
// override characters are dropped, and the result is cut to docTitleMax characters. Titles reach agent prompts.
func docTitle(title *string, docPath string) string {
	if title != nil {
		if t := cleanDocTitle(*title); t != "" {
			return t
		}
	}
	if t := cleanDocTitle(path.Base(docPath)); t != "" && t != "." && t != "/" {
		return t
	}
	return "Untitled document"
}

func cleanDocTitle(s string) string {
	var b strings.Builder
	space := false
	for _, r := range s {
		switch {
		case r == '\t' || r == '\n' || r == '\v' || r == '\f' || r == '\r' || (unicode.IsSpace(r) && !unicode.IsControl(r)):
			space = true
			continue
		case unicode.IsControl(r), r >= 0x202a && r <= 0x202e, r >= 0x2066 && r <= 0x2069:
			continue
		}
		if space && b.Len() > 0 {
			b.WriteByte(' ')
		}
		space = false
		b.WriteRune(r)
	}
	t := b.String()
	if utf8.RuneCountInString(t) > docTitleMax {
		t = strings.TrimRight(string([]rune(t)[:docTitleMax]), " ")
	}
	return t
}
