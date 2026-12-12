package canvas

import (
	"fmt"
	"reflect"
	"strings"
	"testing"
)

func docsOf(t *testing.T, html string) Canvas {
	t.Helper()
	full := mustParse(t, ".doan/canvases/a.html", []byte(html))
	listing, err := ParseListing(".doan/canvases/a.html", []byte(html))
	if err != nil {
		t.Fatal(err)
	}
	// ls and check read the same documents.
	if !reflect.DeepEqual(full.Docs, listing.Docs) || full.DocsOmitted != listing.DocsOmitted || full.BodyMeta["doan:doc"] != listing.BodyMeta["doan:doc"] {
		t.Fatalf("Parse %+v and ParseListing %+v disagree", full.Docs, listing.Docs)
	}
	return full
}

func ptr(s string) *string { return &s }

func TestParseDocMetas(t *testing.T) {
	c := docsOf(t, `<!doctype html><html><head><meta name="doan:canvas" content="a"><meta name="doan:width" content="1200">
<meta name="doan:doc" content="a.spec.md" data-doan-title="Spec">
<meta NAME="DOAN:DOC" content="../assets/brief.md">
<meta name="doan:doc">
<meta name="doan:doc" content="a.spec.md" data-doan-title="">
</head><body></body></html>`)
	want := []DocMeta{
		{Content: "a.spec.md", HasContent: true, Title: ptr("Spec")},
		{Content: "../assets/brief.md", HasContent: true},
		{},
		{Content: "a.spec.md", HasContent: true, Title: ptr("")},
	}
	if !reflect.DeepEqual(c.Docs, want) {
		t.Fatalf("docs = %#v", c.Docs)
	}
	if c.BodyMeta["doan:doc"] || c.DocsOmitted != 0 {
		t.Fatalf("body meta %v, omitted %d", c.BodyMeta, c.DocsOmitted)
	}
}

func TestParseDocMetasOutsideHead(t *testing.T) {
	for name, html := range map[string]string{
		"body":             `<head><meta name="doan:canvas" content="a"></head><body><meta name="doan:doc" content="a.md"></body>`,
		"template in head": `<head><template><meta name="doan:doc" content="a.md"></template></head><body></body>`,
		"template in body": `<head></head><body><template><div><meta name="doan:doc" content="a.md"></div></template></body>`,
		"after body text":  `<p>text</p><meta name="doan:doc" content="a.md">`,
	} {
		t.Run(name, func(t *testing.T) {
			c := docsOf(t, html)
			if len(c.Docs) != 0 || !c.BodyMeta["doan:doc"] {
				t.Fatalf("docs %#v, body meta %v", c.Docs, c.BodyMeta)
			}
		})
	}
}

func TestParseDocMetasEdges(t *testing.T) {
	t.Run("no head element", func(t *testing.T) {
		// The parser puts a meta before any body content in the implied <head>.
		c := docsOf(t, `<meta name="doan:canvas" content="a"><meta name="doan:doc" content="a.md"><div data-doan-frame="f"></div>`)
		if len(c.Docs) != 1 || c.Docs[0].Content != "a.md" || c.BodyMeta["doan:doc"] {
			t.Fatalf("%#v", c.Docs)
		}
	})
	t.Run("empty canvas", func(t *testing.T) {
		c := docsOf(t, ``)
		if c.Docs == nil || len(c.Docs) != 0 {
			t.Fatalf("docs = %#v, want an empty list", c.Docs)
		}
	})
	t.Run("no width", func(t *testing.T) {
		c := docsOf(t, `<head><meta name="doan:canvas" content="a"><meta name="doan:doc" content="a.md"></head>`)
		if len(c.Docs) != 1 || c.HasWidth {
			t.Fatalf("%+v", c)
		}
	})
	t.Run("cap", func(t *testing.T) {
		var b strings.Builder
		b.WriteString("<head>")
		for i := 0; i < MaxDocs+5; i++ {
			fmt.Fprintf(&b, `<meta name="doan:doc" content="d%d.md">`, i)
		}
		b.WriteString("</head>")
		c := docsOf(t, b.String())
		if len(c.Docs) != MaxDocs || c.DocsOmitted != 5 || c.Docs[MaxDocs-1].Content != fmt.Sprintf("d%d.md", MaxDocs-1) {
			t.Fatalf("kept %d, omitted %d", len(c.Docs), c.DocsOmitted)
		}
	})
	t.Run("many metas stay linear", func(t *testing.T) {
		html := "<head>" + strings.Repeat(`<meta name="doan:doc" content="x.md">`, 200000) + "</head>"
		c := docsOf(t, html)
		if len(c.Docs) != MaxDocs || c.DocsOmitted != 200000-MaxDocs {
			t.Fatalf("kept %d, omitted %d", len(c.Docs), c.DocsOmitted)
		}
	})
}
