package canvas

import (
	"reflect"
	"testing"
)

// fullCanvas wraps head and body in a complete canvas document, one line each.
func fullCanvas(head, body string) string {
	return "<!doctype html>\n<html>\n<head>\n" + head + "\n</head>\n<body>\n" + body + "\n</body>\n</html>\n"
}

// r10Head is reconstructed from the U-072 quote: a replace swallowed the viewport meta into the doan:width tag.
const r10Head = `<meta charset="utf-8">
<meta name="doan:canvas" content="mobile-home">
<meta name="doan:width" content="390"
  <meta name="viewport" content="width=device-width, initial-scale=1">>
<title>Home</title>`

func TestMalformedMarkupFinds(t *testing.T) {
	tests := []struct {
		name string
		html string
		want []Malformed
	}{
		{"R10 swallowed meta", fullCanvas(r10Head, `<div data-doan-frame="home"></div>`), []Malformed{{Line: 6, Kind: TagInAttributes}}},
		// Reconstructed from the U-072 quote: a heredoc terminator written after </html>.
		{"W12 heredoc terminator", "<!doctype html>\n<html>\n<head>\n<meta name=\"doan:canvas\" content=\"w\">\n</head>\n<body>\n<p>hi</p>\n</body>\n</html>DOAN_HTML\n", []Malformed{{Line: 9, Kind: ContentAfterHTML}}},
		{"php in attribute position", "<div <?php ?>>x</div>", []Malformed{{Line: 1, Kind: TagInAttributes}}},
		{"text after uppercase end tag", "<html><body></body></HTML>\n\ntrailing", []Malformed{{Line: 3, Kind: ContentAfterHTML}}},
		{"tag after first end tag", "<html><body></body></html>\n<div>late</div>\n</html>", []Malformed{{Line: 2, Kind: ContentAfterHTML}}},
		{"two places", fullCanvas(r10Head, "<p>ok</p>") + "<p>after</p>\n", []Malformed{{Line: 6, Kind: TagInAttributes}, {Line: 14, Kind: ContentAfterHTML}}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := MalformedMarkup([]byte(tt.html)); !reflect.DeepEqual(got, tt.want) {
				t.Fatalf("got %+v, want %+v", got, tt.want)
			}
		})
	}
}

func TestMalformedMarkupPasses(t *testing.T) {
	tests := []struct{ name, html string }{
		{"empty", ""},
		{"normal", fullCanvas(`<meta name="doan:canvas" content="a"><meta name="doan:width" content="390">`, `<div data-doan-frame="a">x</div>`)},
		{"bom", "\xef\xbb\xbf" + fullCanvas("<title>t</title>", "<p>x</p>")},
		{"whitespace comment and end tags after html", "<html><body></body></html>\n \t\r\n<!-- note --></body></html>\n"},
		{"lt in quoted and unquoted values", `<a title="a<b" data-x='<c>' data-y=d<e href=#>x</a>`},
		{"script and style raw text", fullCanvas(`<style>a::after{content:"</html><b"}</style>`, `<script>if (a <b) { s = "</html>x" }</script>`)},
		{"comment with end tag", fullCanvas("", "<!-- </html> trailing -->")},
		{"template content", fullCanvas("", `<template><p title="1<2">a < b</p></template>`)},
		{"svg cdata", fullCanvas("", `<svg><style><![CDATA[ a < b ]]></style><text><![CDATA[x < y]]></text></svg>`)},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := MalformedMarkup([]byte(tt.html)); len(got) != 0 {
				t.Fatalf("got %+v", got)
			}
		})
	}
}

func TestParseStoresMalformed(t *testing.T) {
	c, err := Parse("a.html", []byte(fullCanvas(r10Head, "")))
	if err != nil {
		t.Fatal(err)
	}
	if want := []Malformed{{Line: 6, Kind: TagInAttributes}}; !reflect.DeepEqual(c.Malformed, want) {
		t.Fatalf("got %+v", c.Malformed)
	}
}
