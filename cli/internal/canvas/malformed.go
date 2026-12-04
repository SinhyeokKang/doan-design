package canvas

import (
	"bytes"

	"golang.org/x/net/html"
)

type MalformedKind string

const (
	// TagInAttributes is a start tag with an attribute key beginning with "<": the tokenizer does not end a
	// key at "<", so an unclosed tag swallows the next one.
	TagInAttributes MalformedKind = "tag_in_attributes"
	// ContentAfterHTML is anything but whitespace, a comment or a </body> or </html> end tag after the
	// first </html>.
	ContentAfterHTML MalformedKind = "content_after_html"
)

// Malformed is one place where the bytes break the markup that html.Parse silently recovers from.
type Malformed struct {
	Line int
	Kind MalformedKind
}

// MalformedMarkup tokenizes the raw bytes once more, since the parse tree cannot show either shape. It
// returns no error: a tokenizer error other than EOF ends the scan with what was found so far.
func MalformedMarkup(data []byte) []Malformed {
	found := []Malformed{}
	z := html.NewTokenizer(bytes.NewReader(data))
	line := 1
	afterHTML, reportedAfter := false, false
	for {
		tt := z.Next()
		if tt == html.ErrorToken {
			return found
		}
		raw := z.Raw()
		start := line
		line += bytes.Count(raw, []byte{'\n'})
		switch tt {
		case html.StartTagToken, html.SelfClosingTagToken:
			_, hasAttr := z.TagName()
			for hasAttr {
				var key []byte
				key, _, hasAttr = z.TagAttr()
				if len(key) > 0 && key[0] == '<' {
					found = append(found, Malformed{Line: start, Kind: TagInAttributes})
					break
				}
			}
		case html.EndTagToken:
			name, _ := z.TagName()
			if string(name) == "html" || string(name) == "body" {
				afterHTML = afterHTML || string(name) == "html"
				continue
			}
		case html.CommentToken:
			continue
		case html.TextToken:
			rest := bytes.TrimLeft(raw, " \t\n\f\r")
			if len(rest) == 0 {
				continue
			}
			start += bytes.Count(raw[:len(raw)-len(rest)], []byte{'\n'})
		}
		if afterHTML && !reportedAfter {
			found = append(found, Malformed{Line: start, Kind: ContentAfterHTML})
			reportedAfter = true
		}
	}
}
