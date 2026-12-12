package export

import (
	"html"
	"regexp"
	"strconv"
	"strings"
	"unicode/utf16"
	"unicode/utf8"
)

// What an exported file needs from a document's markdown without rendering it: the image sources the app's renderer
// (app/src/main/docMarkdown.ts) asks for, its external link candidates and whether it has a mermaid block.
// schema/fixtures/doc-export/cases.json holds what both sides must read alike. The readers are linear and lenient: an
// image they miss shows as a broken image, and one they list that the renderer never asks for only costs bytes.

// docImageRefs returns the relative image sources, in first-appearance order and once each, as the renderer passes
// them to its image callback: unescaped, then percent-encoded like markdown-it's normalizeLink.
func docImageRefs(markdown string) []string {
	text, _ := docBlocks(markdown)
	refs := docReferenceDefs(text)
	// Nested scans (labels, destinations, code spans) share one budget proportional to the text, so crafted input stays
	// linear (POSTMORTEM 2026-11-30); past it the remaining images are not listed and show broken.
	sc := &mdScan{text: text, budget: 64*len(text) + 4096}
	var out []string
	seen := map[string]bool{}
	add := func(dest string) {
		src := mdurlEncode(strings.TrimSpace(unescapeAll(dest)))
		if isRelativeRef(src) && !seen[src] {
			seen[src] = true
			out = append(out, src)
		}
	}
	for i := 0; i < len(text) && sc.budget > 0; {
		switch c := text[i]; {
		case c == '\\' && i+1 < len(text) && isASCIIPunct(text[i+1]):
			i += 2
		case c == '`':
			i = sc.skipCodeSpan(i)
		case c == '!' && i+1 < len(text) && text[i+1] == '[':
			end, dest, ok := sc.image(i, refs)
			if !ok {
				i += 2
				continue
			}
			add(dest)
			i = end
		default:
			i++
		}
	}
	return out
}

// docHasMermaid reports a fenced block whose info string's first word is "mermaid" in any case, the block the
// renderer draws as a diagram.
func docHasMermaid(markdown string) bool {
	_, mermaid := docBlocks(markdown)
	return mermaid
}

// docBlocks blanks fenced code, where nothing is an image, and reports a mermaid fence. Container markers (> and list
// indentation) are skipped to find a fence; an indented code block is read as text.
func docBlocks(markdown string) (string, bool) {
	markdown = strings.ReplaceAll(strings.ReplaceAll(markdown, "\r\n", "\n"), "\r", "\n")
	markdown = strings.ReplaceAll(markdown, "\x00", "�")
	lines := strings.Split(markdown, "\n")
	var fence byte
	fenceLen, mermaid := 0, false
	for n, line := range lines {
		body := strings.TrimLeft(line, " \t>")
		run := 0
		for run < len(body) && (body[run] == '`' || body[run] == '~') && body[run] == body[0] {
			run++
		}
		if fence != 0 {
			if run >= fenceLen && body[0] == fence && strings.TrimSpace(body[run:]) == "" {
				fence = 0
			}
			lines[n] = ""
			continue
		}
		if run < 3 {
			continue
		}
		info := body[run:]
		if body[0] == '`' && strings.Contains(info, "`") {
			continue
		}
		fence, fenceLen = body[0], run
		if word := strings.Fields(unescapeAll(info)); len(word) > 0 && strings.EqualFold(word[0], "mermaid") {
			mermaid = true
		}
		lines[n] = ""
	}
	return strings.Join(lines, "\n"), mermaid
}

var referenceDef = regexp.MustCompile(`(?m)^[ \t>]*\[((?:[^\[\]\\]|\\.){1,999})\]:[ \t]*(?:\n[ \t>]*)?(<(?:[^<>\n\\]|\\.)*>|\S+)`)

// docReferenceDefs maps each normalized label to its first definition's destination, as written.
func docReferenceDefs(text string) map[string]string {
	refs := map[string]string{}
	for _, m := range referenceDef.FindAllStringSubmatch(text, -1) {
		label := normalizeLabel(m[1])
		if _, ok := refs[label]; ok || label == "" {
			continue
		}
		dest := m[2]
		if strings.HasPrefix(dest, "<") {
			dest = dest[1 : len(dest)-1]
		}
		refs[label] = dest
	}
	return refs
}

// normalizeLabel is markdown-it's normalizeReference: whitespace runs as one space, then a case fold.
func normalizeLabel(label string) string {
	return strings.ToUpper(strings.ToLower(strings.Join(strings.Fields(label), " ")))
}

type mdScan struct {
	text   string
	budget int
}

// image reads the image starting at text[at] ("!["): its end and destination as written.
func (sc *mdScan) image(at int, refs map[string]string) (int, string, bool) {
	text := sc.text
	labelEnd := sc.labelEnd(at + 2)
	if labelEnd < 0 {
		return 0, "", false
	}
	pos := labelEnd + 1
	if pos < len(text) && text[pos] == '(' {
		if end, dest, ok := sc.destination(pos + 1); ok {
			return end, dest, true
		}
	}
	label := text[at+2 : labelEnd]
	if pos < len(text) && text[pos] == '[' {
		if end := sc.labelEnd(pos + 1); end >= 0 {
			if end > pos+1 {
				label = text[pos+1 : end]
			}
			pos = end + 1
		}
	}
	dest, ok := refs[normalizeLabel(label)]
	return pos, dest, ok
}

// labelEnd finds the "]" closing a label that starts at from, across nested brackets, escapes and code spans.
func (sc *mdScan) labelEnd(from int) int {
	text, depth := sc.text, 1
	for i := from; i < len(text); {
		if sc.budget--; sc.budget < 0 {
			return -1
		}
		switch text[i] {
		case '\\':
			i += 2
			continue
		case '`':
			i = sc.skipCodeSpan(i)
			continue
		case '[':
			depth++
		case ']':
			if depth--; depth == 0 {
				return i
			}
		}
		i++
	}
	return -1
}

// destination reads `dest "title")` from inside the parentheses; the end is just past ")".
func (sc *mdScan) destination(pos int) (int, string, bool) {
	text := sc.text
	pos = skipSpace(text, pos)
	var dest string
	if pos < len(text) && text[pos] == '<' {
		i := pos + 1
		for ; i < len(text) && text[i] != '>'; i++ {
			if sc.budget--; sc.budget < 0 {
				return 0, "", false
			}
			if text[i] == '\n' || text[i] == '<' {
				return 0, "", false
			}
			if text[i] == '\\' && i+1 < len(text) {
				i++
			}
		}
		if i >= len(text) {
			return 0, "", false
		}
		dest, pos = text[pos+1:i], i+1
	} else {
		i, level := pos, 0
		for ; i < len(text); i++ {
			if sc.budget--; sc.budget < 0 {
				return 0, "", false
			}
			c := text[i]
			if c == ' ' || c < 0x20 || c == 0x7f {
				break
			}
			if c == '\\' && i+1 < len(text) && isASCIIPunct(text[i+1]) {
				i++
				continue
			}
			if c == '(' {
				if level++; level > 32 {
					return 0, "", false
				}
			}
			if c == ')' {
				if level == 0 {
					break
				}
				level--
			}
		}
		if level != 0 {
			return 0, "", false
		}
		dest, pos = text[pos:i], i
	}
	after := skipSpace(text, pos)
	if after < len(text) && after > pos && (text[after] == '"' || text[after] == '\'' || text[after] == '(') {
		closer := text[after]
		if closer == '(' {
			closer = ')'
		}
		i := after + 1
		for ; i < len(text) && text[i] != closer; i++ {
			if sc.budget--; sc.budget < 0 {
				return 0, "", false
			}
			if text[i] == '\\' {
				i++
			}
		}
		if i < len(text) {
			after = skipSpace(text, i+1)
		}
	}
	if after >= len(text) || text[after] != ')' {
		return 0, "", false
	}
	return after + 1, dest, true
}

func skipSpace(text string, i int) int {
	for i < len(text) && (text[i] == ' ' || text[i] == '\n' || text[i] == '\t') {
		i++
	}
	return i
}

// skipCodeSpan passes a backtick run and, when a run of the same length closes it, the span; a lone run is text.
func (sc *mdScan) skipCodeSpan(at int) int {
	text, n := sc.text, 0
	for at+n < len(text) && text[at+n] == '`' {
		n++
	}
	for i := at + n; i < len(text); {
		if sc.budget--; sc.budget < 0 {
			return len(text)
		}
		if text[i] != '`' {
			i++
			continue
		}
		m := 0
		for i+m < len(text) && text[i+m] == '`' {
			m++
		}
		if m == n {
			return i + m
		}
		i += m
	}
	return at + n
}

func isASCIIPunct(c byte) bool {
	return strings.IndexByte("!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~", c) >= 0
}

var unescapePattern = regexp.MustCompile("\\\\([!\"#$%&'()*+,\\-./:;<=>?@\\[\\\\\\]^_`{|}~])|&([A-Za-z#][A-Za-z0-9]{1,31});")

// unescapeAll is markdown-it's: backslash escapes of ASCII punctuation and character references.
func unescapeAll(s string) string {
	if !strings.ContainsAny(s, `\&`) {
		return s
	}
	return unescapePattern.ReplaceAllStringFunc(s, func(m string) string {
		if m[0] == '\\' {
			return m[1:]
		}
		name := m[1 : len(m)-1]
		if name[0] != '#' {
			if r := html.UnescapeString(m); r != m {
				return r
			}
			return m
		}
		var code uint64
		var err error
		if len(name) > 1 && (name[1] == 'x' || name[1] == 'X') {
			code, err = strconv.ParseUint(name[2:], 16, 32)
		} else {
			code, err = strconv.ParseUint(name[1:], 10, 32)
		}
		if err != nil || !validEntityCode(code) {
			return m
		}
		return string(rune(code))
	})
}

func validEntityCode(c uint64) bool {
	switch {
	case c >= 0xD800 && c <= 0xDFFF, c >= 0xFDD0 && c <= 0xFDEF, c&0xFFFF == 0xFFFF || c&0xFFFF == 0xFFFE,
		c <= 0x08, c == 0x0B, c >= 0x0E && c <= 0x1F, c >= 0x7F && c <= 0x9F, c > 0x10FFFF:
		return false
	}
	return true
}

const mdurlKeep = ";/?:@&=+$,-_.!~*'()#"

// mdurlEncode is mdurl's encode with its defaults: ASCII letters, digits and mdurlKeep stay, a valid %XX stays, and
// anything else is percent-encoded as UTF-8.
func mdurlEncode(s string) string {
	var b strings.Builder
	for i := 0; i < len(s); {
		c := s[i]
		switch {
		case c == '%' && i+2 < len(s) && isHex(s[i+1]) && isHex(s[i+2]):
			b.WriteString(s[i : i+3])
			i += 3
			continue
		case c < 0x80 && (c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || strings.IndexByte(mdurlKeep, c) >= 0):
			b.WriteByte(c)
			i++
			continue
		}
		r, size := utf8.DecodeRuneInString(s[i:])
		for _, e := range []byte(string(r)) {
			b.WriteString("%" + strings.ToUpper(strconv.FormatUint(uint64(e)|0x100, 16)[1:]))
		}
		i += size
	}
	return b.String()
}

func isHex(c byte) bool {
	return c >= '0' && c <= '9' || c >= 'a' && c <= 'f' || c >= 'A' && c <= 'F'
}

var refScheme = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9+.-]*:`)

// docHrefMax is docLinks.ts DOC_HREF_MAX, in UTF-16 units.
const docHrefMax = 4096

// isRelativeRef is docLinks.ts isRelativeRef.
func isRelativeRef(ref string) bool {
	if ref == "" || len(utf16.Encode([]rune(ref))) > docHrefMax || strings.Contains(ref, `\`) || strings.HasPrefix(ref, "/") || refScheme.MatchString(ref) {
		return false
	}
	for i := 0; i < len(ref); i++ {
		if ref[i] < 0x20 || ref[i] == 0x7f {
			return false
		}
	}
	return true
}

// docExternalRefs is docLinks.ts docExternalLinks without its normalization: every candidate it would pass to
// externalUrl, in order and once each. The viewer normalizes them with the app's own externalUrl.
func docExternalRefs(markdown string) []string {
	var out []string
	seen := map[string]bool{}
	add := func(raw string) {
		if !seen[raw] {
			seen[raw] = true
			out = append(out, raw)
		}
	}
	for i := 0; i < len(markdown); {
		if c := markdown[i]; (c != 'h' && c != 'H') || !hasHTTPPrefix(markdown[i:]) {
			i++
			continue
		}
		end, depth, paren := i, 0, -1
		for end < len(markdown) {
			r, size := utf8.DecodeRuneInString(markdown[end:])
			if strings.ContainsRune(" \t\n\r\f\v<>\"`[]", r) || r < 0x20 || r == 0x7f || jsSpace(r) {
				break
			}
			if r == '(' {
				depth++
			} else if r == ')' {
				if depth--; depth < 0 && paren < 0 {
					paren = end
				}
			}
			end += size
		}
		stops := []int{end}
		if paren >= 0 {
			stops = []int{paren, end}
		}
		for _, stop := range stops {
			trimmed := stop
			for trimmed > i && strings.IndexByte("?!.,:;*_~'\"", markdown[trimmed-1]) >= 0 {
				trimmed--
			}
			add(markdown[i:stop])
			if trimmed < stop {
				add(markdown[i:trimmed])
			}
		}
		i = max(end, i+1)
	}
	return out
}

func hasHTTPPrefix(s string) bool {
	lower := strings.ToLower(s[:min(len(s), 8)])
	return strings.HasPrefix(lower, "http://") || strings.HasPrefix(lower, "https://")
}

// jsSpace is JavaScript's \s beyond ASCII.
func jsSpace(r rune) bool {
	switch r {
	case 0xA0, 0x1680, 0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF:
		return true
	}
	return r >= 0x2000 && r <= 0x200A
}
