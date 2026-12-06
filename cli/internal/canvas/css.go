package canvas

import (
	"strings"
	"unicode/utf8"
)

type Mode int

const (
	Stylesheet Mode = iota
	Declarations
)

type Reference struct {
	Name        string
	HasFallback bool
}
type Scan struct {
	Defs                  map[string]bool
	Refs                  []Reference
	Colors, Imports, URLs []string
	// ViewportHeights holds raw dimension tokens (e.g. "100dvh") from declaration values.
	ViewportHeights []string
}
type token struct {
	kind       byte
	text       string
	start, end int
}

func asciiSpace(c byte) bool { return c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == '\f' }
func ident(c byte) bool {
	return c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '-' || c == '_' || c >= 128
}
func lower(s string) string {
	return strings.Map(func(r rune) rune {
		if r >= 'A' && r <= 'Z' {
			return r + 32
		}
		return r
	}, s)
}
func trimASCII(s string) string {
	a, b := 0, len(s)
	for a < b && asciiSpace(s[a]) {
		a++
	}
	for b > a && asciiSpace(s[b-1]) {
		b--
	}
	return s[a:b]
}

// quoted reads the string at i; bad reports one cut by a newline, which CSS makes a bad string.
func quoted(s string, i int) (v string, end int, bad bool) {
	q := s[i]
	i++
	var b strings.Builder
	for i < len(s) {
		if s[i] == q {
			return b.String(), i + 1, false
		}
		if s[i] == '\n' || s[i] == '\r' || s[i] == '\f' {
			return b.String(), i, true
		}
		if s[i] == '\\' && i+1 < len(s) {
			i++
			if s[i] == '\n' {
				i++
				continue
			}
		}
		b.WriteByte(s[i])
		i++
	}
	return b.String(), i, false
}

// lexer yields one token at a time and scanners keep only the current statement's: a slice of every
// token of a minified 24 MiB stylesheet costs half a gigabyte per scan.
type lexer struct {
	s string
	i int
	// A string directly inside image-set() is a <url>, so it is a 'u' token. imageSet is one past the index of
	// the "(" that opens the call, paren the open parentheses, and setParen the call's depth or 0.
	imageSet, paren, setParen int
}

func (l *lexer) next() (token, bool) {
	s := l.s
	for l.i < len(s) {
		i := l.i
		if asciiSpace(s[i]) {
			l.i++
			continue
		}
		if strings.HasPrefix(s[i:], "/*") {
			j := strings.Index(s[i+2:], "*/")
			if j < 0 {
				l.i = len(s)
				return token{}, false
			}
			l.i = i + j + 4
			continue
		}
		start := i
		if s[i] == '\'' || s[i] == '"' {
			v, end, bad := quoted(s, i)
			l.i = end
			if !bad && l.setParen > 0 && l.paren == l.setParen {
				return token{'u', v, start, end}, true
			}
			return token{'s', v, start, end}, true
		}
		if ident(s[i]) {
			i++
			for i < len(s) && ident(s[i]) {
				i++
			}
			name := s[start:i]
			if lower(name) == "url" && i < len(s) && s[i] == '(' {
				i++
				for i < len(s) && asciiSpace(s[i]) {
					i++
				}
				var v string
				unquoted := true
				if i < len(s) && (s[i] == '\'' || s[i] == '"') {
					unquoted = false
					v, i, _ = quoted(s, i)
					for i < len(s) && s[i] != ')' {
						i++
					}
				} else {
					a := i
					for i < len(s) && s[i] != ')' {
						if s[i] == '\\' && i+1 < len(s) {
							i++
						}
						i++
					}
					v = trimASCII(s[a:i])
				}
				if i < len(s) {
					i++
				}
				l.i = i
				if unquoted {
					// The same decoding CSSRefs gives export, so check and export read one path.
					v = refValue(s[start:i])
				}
				return token{'u', v, start, i}, true
			}
			if n := lower(name); n == "image-set" || n == "-webkit-image-set" {
				l.imageSet = i + 1
			}
			l.i = i
			return token{'i', name, start, i}, true
		}
		switch s[i] {
		case '(':
			l.paren++
			if l.imageSet == i+1 {
				l.setParen = l.paren
			}
		case ')':
			if l.paren == l.setParen {
				l.setParen = 0
			}
			if l.paren > 0 {
				l.paren--
			}
		case '{', '}':
			l.paren, l.setParen = 0, 0
		}
		l.i = i + 1
		return token{s[i], s[i : i+1], i, i + 1}, true
	}
	return token{}, false
}

// importTarget reports whether t is the target of an @import written as the
// two tokens before it, p2 and p1.
func importTarget(p2, p1, t token) bool {
	return p2.kind == '@' && p1.start == p2.end && lower(p1.text) == "import" && (t.kind == 's' || t.kind == 'u')
}

var viewportHeightUnits = map[string]bool{"vh": true, "dvh": true, "svh": true, "lvh": true, "vb": true, "dvb": true, "svb": true, "lvb": true}

// The lexer splits numbers and escaped identifiers into fragments ("1.5vh" is "1", ".", "5vh";
// "100v\68" is "100v", "\", "68"), so dimensions are read from the raw text instead.
func validEscape(s string, i int) bool {
	return i+1 < len(s) && s[i] == '\\' && s[i+1] != '\n' && s[i+1] != '\r' && s[i+1] != '\f'
}
func identStart(s string, i int) bool {
	if i >= len(s) {
		return false
	}
	c := s[i]
	return c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c == '_' || c >= 128 || validEscape(s, i)
}
func startsIdent(s string, i int) bool {
	if i < len(s) && s[i] == '-' {
		return i+1 < len(s) && (s[i+1] == '-' || identStart(s, i+1))
	}
	return identStart(s, i)
}
func hexDigit(c byte) bool {
	return c >= '0' && c <= '9' || c >= 'a' && c <= 'f' || c >= 'A' && c <= 'F'
}

// readIdent consumes an identifier from i and returns its end and its escape-decoded text.
func readIdent(s string, i int) (int, string) {
	var b strings.Builder
	for i < len(s) {
		switch {
		case validEscape(s, i):
			i++
			if hexDigit(s[i]) {
				n := 0
				v := 0
				for n < 6 && i < len(s) && hexDigit(s[i]) {
					d := s[i]
					switch {
					case d >= 'a':
						d = d - 'a' + 10
					case d >= 'A':
						d = d - 'A' + 10
					default:
						d -= '0'
					}
					v = v*16 + int(d)
					i++
					n++
				}
				if i < len(s) && asciiSpace(s[i]) {
					i++
				}
				if v == 0 || v > 0x10FFFF || v >= 0xD800 && v <= 0xDFFF {
					v = 0xFFFD
				}
				b.WriteRune(rune(v))
			} else {
				r, n := utf8.DecodeRuneInString(s[i:])
				b.WriteRune(r)
				i += n
			}
		case ident(s[i]):
			b.WriteByte(s[i])
			i++
		default:
			return i, b.String()
		}
	}
	return i, b.String()
}
func digits(s string, i int) int {
	for i < len(s) && s[i] >= '0' && s[i] <= '9' {
		i++
	}
	return i
}

// numberEnd returns the end of a CSS number starting at i, or i when none starts there.
func numberEnd(s string, i int) int {
	j := i
	if j < len(s) && (s[j] == '+' || s[j] == '-') {
		j++
	}
	switch {
	case digits(s, j) > j:
		j = digits(s, j)
		if j+1 < len(s) && s[j] == '.' && digits(s, j+1) > j+1 {
			j = digits(s, j+1)
		}
	case j+1 < len(s) && s[j] == '.' && digits(s, j+1) > j+1:
		j = digits(s, j+1)
	default:
		return i
	}
	k := j
	if k < len(s) && (s[k] == 'e' || s[k] == 'E') {
		k++
		if k < len(s) && (s[k] == '+' || s[k] == '-') {
			k++
		}
		if digits(s, k) > k {
			j = digits(s, k)
		}
	}
	return j
}

// viewportHeights walks the declaration value as CSS tokens and returns the raw text of every
// dimension whose decoded unit is a viewport height unit.
func viewportHeights(text string, ts []token) []string {
	var out []string
	pos := 0
	for _, t := range ts {
		if t.start < pos {
			continue
		}
		if t.kind == 's' || t.kind == 'u' {
			pos = t.end
			continue
		}
		p := t.start
		pos = t.end
		if text[p] == '#' {
			pos, _ = readIdent(text, p+1)
			continue
		}
		if e := numberEnd(text, p); e > p {
			pos = e
			if startsIdent(text, e) {
				end, unit := readIdent(text, e)
				pos = end
				if viewportHeightUnits[lower(unit)] {
					out = append(out, strings.TrimRight(text[p:end], " \t\n\r\f"))
				}
			}
			continue
		}
		if startsIdent(text, p) {
			pos, _ = readIdent(text, p)
		}
	}
	return out
}
func custom(s string) bool { return strings.HasPrefix(s, "--") && len(s) > 2 }
func ScanCSS(text string, mode Mode) Scan {
	s := Scan{Defs: map[string]bool{}}
	l := lexer{s: text}
	depth := 0
	if mode == Declarations {
		depth = 1
	}
	paren := 0
	// decl holds the tokens since the last statement boundary; p2 and p1 are
	// the two tokens before t.
	var decl []token
	var p2, p1 token
	for {
		t, ok := l.next()
		if !ok {
			break
		}
		if t.kind == 'u' {
			s.URLs = append(s.URLs, t.text)
		}
		if depth == 0 && importTarget(p2, p1, t) {
			s.Imports = append(s.Imports, t.text)
		}
		p2, p1 = p1, t
		if t.kind == '(' {
			paren++
		}
		if t.kind == ')' && paren > 0 {
			paren--
		}
		if t.kind == '{' {
			depth++
			decl = decl[:0]
			paren = 0
			continue
		}
		if t.kind == '}' || t.kind == ';' && paren == 0 {
			if depth > 0 {
				s.declaration(text, decl)
			}
			if t.kind == '}' {
				depth--
				if depth < 0 {
					depth = 0
				}
			}
			decl = decl[:0]
			paren = 0
			continue
		}
		decl = append(decl, t)
	}
	if depth > 0 && len(decl) > 0 {
		s.declaration(text, decl)
	}
	return s
}
func (s *Scan) declaration(text string, ts []token) {
	if len(ts) < 2 || ts[0].kind != 'i' || ts[1].kind != ':' {
		return
	}
	s.ViewportHeights = append(s.ViewportHeights, viewportHeights(text, ts[2:])...)
	if custom(ts[0].text) {
		s.Defs[ts[0].text] = true
	}
	for i := 2; i < len(ts); i++ {
		t := ts[i]
		if t.kind == 'i' && lower(t.text) == "var" && i+2 < len(ts) && ts[i+1].kind == '(' && ts[i+1].start == t.end && ts[i+2].kind == 'i' && custom(ts[i+2].text) {
			fallback := i+3 < len(ts) && ts[i+3].kind == ','
			s.Refs = append(s.Refs, Reference{ts[i+2].text, fallback})
		}
		if t.kind == '#' && i+1 < len(ts) && ts[i+1].start == t.end && ts[i+1].kind == 'i' {
			v := ts[i+1].text
			n := len(v)
			valid := n == 3 || n == 4 || n == 6 || n == 8
			for j := 0; j < n; j++ {
				if !(v[j] >= '0' && v[j] <= '9' || v[j] >= 'a' && v[j] <= 'f' || v[j] >= 'A' && v[j] <= 'F') {
					valid = false
				}
			}
			if valid {
				s.Colors = append(s.Colors, "#"+v)
			}
		}
		if t.kind == 'i' && (lower(t.text) == "rgb" || lower(t.text) == "rgba") && i+1 < len(ts) && ts[i+1].kind == '(' && ts[i+1].start == t.end {
			end := ts[len(ts)-1].end
			d := 0
			for j := i + 1; j < len(ts); j++ {
				if ts[j].kind == '(' {
					d++
				}
				if ts[j].kind == ')' {
					d--
					if d == 0 {
						end = ts[j].end
						break
					}
				}
			}
			s.Colors = append(s.Colors, text[t.start:end])
		}
	}
}
func (s *Scan) merge(other Scan) {
	if s.Defs == nil {
		s.Defs = map[string]bool{}
	}
	for d := range other.Defs {
		s.Defs[d] = true
	}
	s.Refs = append(s.Refs, other.Refs...)
	s.Colors = append(s.Colors, other.Colors...)
	s.ViewportHeights = append(s.ViewportHeights, other.ViewportHeights...)
	s.Imports = append(s.Imports, other.Imports...)
	s.URLs = append(s.URLs, other.URLs...)
}

// CSSRef is a url() token or top-level @import target ScanCSS reports, with its token's byte span for
// rewriting in place. Value is fully escape-decoded, unlike ScanCSS's text.
type CSSRef struct {
	Value      string
	Import     bool
	Start, End int
	// Custom is the custom property whose value holds this url(), or "". The browser resolves such a url()
	// only where a var() puts it into a real property, so its base is the consumer's.
	Custom string
}

// CSSRefs walks the same tokens and @import rule as ScanCSS, so export
// rewrites exactly what check reaches.
func CSSRefs(text string, mode Mode) []CSSRef {
	l := lexer{s: text}
	depth := 0
	if mode == Declarations {
		depth = 1
	}
	var out []CSSRef
	var decl []token
	var p2, p1 token
	paren := 0
	for {
		t, ok := l.next()
		if !ok {
			break
		}
		target := depth == 0 && importTarget(p2, p1, t)
		p2, p1 = p1, t
		if t.kind == 'u' || target {
			r := CSSRef{Value: refValue(text[t.start:t.end]), Import: target, Start: t.start, End: t.end}
			if depth > 0 && t.kind == 'u' {
				r.Custom = customName(decl)
			}
			out = append(out, r)
		}
		// Declaration boundaries as ScanCSS finds them.
		switch {
		case t.kind == '(':
			paren++
		case t.kind == ')' && paren > 0:
			paren--
		case t.kind == '{':
			depth++
			decl, paren = decl[:0], 0
			continue
		case t.kind == '}':
			if depth > 0 {
				depth--
			}
			decl, paren = decl[:0], 0
			continue
		case t.kind == ';' && paren == 0:
			decl = decl[:0]
			continue
		}
		decl = append(decl, t)
	}
	return out
}

// customName returns the custom property a declaration's tokens declare, or "".
func customName(ts []token) string {
	if len(ts) >= 2 && ts[0].kind == 'i' && custom(ts[0].text) && ts[1].kind == ':' {
		return ts[0].text
	}
	return ""
}

// CustomUse is what one style text does with custom properties.
type CustomUse struct {
	// Used holds the custom properties a var() puts into a real property.
	Used map[string]bool
	// Hops maps a custom property to those its own value names with var():
	// whatever uses it uses them too.
	Hops map[string]map[string]bool
	// URLSyntax holds the @property registrations whose syntax accepts
	// <url>; the browser resolves their url()s where they are declared.
	URLSyntax map[string]bool
	// Needs holds, for each property in Used, what an element must have for a rule using it to apply
	// (Elements.Match); HopNeeds the same for each hop in Hops.
	Needs    map[string][][]string
	HopNeeds map[string]map[string][][]string
	// Editable reports a user-modify declaration (Chromium's -webkit-user-modify), which makes elements
	// editable like contenteditable, whatever its value.
	Editable bool
}

// CustomUses walks the declarations ScanCSS walks.
func CustomUses(text string, mode Mode) CustomUse {
	u := newCustomUse()
	l := lexer{s: text}
	depth := 0
	if mode == Declarations {
		depth = 1
	}
	paren := 0
	var decl []token
	// blocks holds what each open block asks of an element; a style
	// attribute has none, so its uses always count.
	var blocks []block
	seenNeed := map[string]bool{}
	need := func(from, name string) {
		for _, c := range currentNeeds(text, blocks) {
			key := from + "\x00" + name + "\x00" + strings.Join(c, "\x00")
			if seenNeed[key] {
				continue
			}
			seenNeed[key] = true
			if from == "" {
				u.Needs[name] = append(u.Needs[name], c)
				continue
			}
			if u.HopNeeds[from] == nil {
				u.HopNeeds[from] = map[string][][]string{}
			}
			u.HopNeeds[from][name] = append(u.HopNeeds[from][name], c)
		}
	}
	// registering is the @property block being read, or ""; seen has "url" (syntax accepts <url>), "inherits" and "initial-value".
	// The browser drops a rule without inherits, or without initial-value unless syntax is "*".
	registering := ""
	seen := map[string]bool{}
	register := func() {
		if registering != "" && seen["url"] && seen["inherits"] && seen["initial-value"] {
			u.URLSyntax[registering] = true
		}
	}
	declaration := func(d []token) {
		// An escape can spell any property name (-webkit-user-modif\79), and
		// the lexer splits it, so an escaped name counts as user-modify.
		for _, t := range d {
			if t.kind == ':' {
				break
			}
			if t.kind == '\\' {
				u.Editable = true
				break
			}
		}
		if len(d) < 2 || d[0].kind != 'i' || d[1].kind != ':' {
			return
		}
		name := d[0].text
		if strings.HasSuffix(lower(name), "user-modify") {
			u.Editable = true
		}
		if registering != "" {
			switch n := lower(name); {
			case n == "syntax":
				seen["url"] = len(d) > 2 && d[2].kind == 's' && strings.Contains(lower(d[2].text), "<url>")
			case n == "inherits" || n == "initial-value":
				seen[n] = true
			}
		}
		for i := 2; i+2 < len(d); i++ {
			if d[i].kind == 'i' && lower(d[i].text) == "var" && d[i+1].kind == '(' && d[i+1].start == d[i].end && d[i+2].kind == 'i' && custom(d[i+2].text) {
				if !custom(name) {
					u.Used[d[i+2].text] = true
					need("", d[i+2].text)
					continue
				}
				if u.Hops[name] == nil {
					u.Hops[name] = map[string]bool{}
				}
				u.Hops[name][d[i+2].text] = true
				need(name, d[i+2].text)
			}
		}
	}
	for {
		t, ok := l.next()
		if !ok {
			break
		}
		switch {
		case t.kind == '(':
			paren++
		case t.kind == ')' && paren > 0:
			paren--
		case t.kind == '{':
			p := decl
			if len(p) == 3 && p[0].kind == '@' && p[1].start == p[0].end && lower(p[1].text) == "property" && p[2].kind == 'i' && custom(p[2].text) {
				registering = p[2].text
				seen = map[string]bool{}
			}
			blocks = append(blocks, blockOf(p))
			if len(p) > 0 {
				b := &blocks[len(blocks)-1]
				b.start, b.end = p[0].start, p[len(p)-1].end
			}
			depth++
			decl, paren = decl[:0], 0
			continue
		case t.kind == '}' || t.kind == ';' && paren == 0:
			if depth > 0 {
				declaration(decl)
			}
			if t.kind == '}' {
				if depth > 0 {
					depth--
				}
				if len(blocks) > 0 {
					blocks = blocks[:len(blocks)-1]
				}
				register()
				registering = ""
			}
			decl, paren = decl[:0], 0
			continue
		}
		decl = append(decl, t)
	}
	if depth > 0 && len(decl) > 0 {
		declaration(decl)
	}
	// The end of the text closes an unclosed block.
	register()
	return u
}

func newCustomUse() CustomUse {
	return CustomUse{Used: map[string]bool{}, Hops: map[string]map[string]bool{}, URLSyntax: map[string]bool{},
		Needs: map[string][][]string{}, HopNeeds: map[string]map[string][][]string{}}
}

// block is one open {} block: a style rule, a conditional at-rule, or another at-rule inside which nothing is
// judged. A rule's prelude is read only once a declaration uses a custom property, to spare large stylesheets.
type block struct {
	start, end  int
	needs       [][]string
	style, open bool
	parsed      bool
}

// anyElement is a need every element meets.
var anyElement = [][]string{{}}

func blockOf(prelude []token) block {
	if len(prelude) > 0 && prelude[0].kind == '@' {
		if len(prelude) > 1 && prelude[1].kind == 'i' && prelude[1].start == prelude[0].end {
			switch lower(prelude[1].text) {
			case "media", "supports", "layer", "container", "scope", "starting-style":
				return block{open: true}
			}
		}
		return block{}
	}
	return block{style: true, open: true}
}

// currentNeeds is what the innermost style rule asks of an element. A nested
// rule's own rightmost compound is enough: it names the element itself.
func currentNeeds(text string, blocks []block) [][]string {
	for i := len(blocks) - 1; i >= 0; i-- {
		if !blocks[i].open {
			return anyElement
		}
		if blocks[i].style {
			for j := i - 1; j >= 0; j-- {
				if !blocks[j].open {
					return anyElement
				}
			}
			b := &blocks[i]
			if !b.parsed {
				b.needs, b.parsed = anyElement, true
				// The browser drops a comment without whitespace (":/**/root" is ":root"), but the lexer's positions
				// would read a combinator, so such a selector is not judged.
				if prelude := text[b.start:b.end]; !strings.Contains(prelude, "/*") {
					b.needs = selectorNeeds(tokens(prelude))
				}
			}
			return b.needs
		}
	}
	return anyElement
}

func tokens(text string) []token {
	var out []token
	l := lexer{s: text}
	for {
		t, ok := l.next()
		if !ok {
			return out
		}
		out = append(out, t)
	}
}

// selectorNeeds returns the class, id and type keys each selector's rightmost compound requires. Pseudos,
// attributes and & only narrow it and are skipped; a selector this cannot read needs nothing.
func selectorNeeds(prelude []token) [][]string {
	var out [][]string
	start, depth := 0, 0
	for i := 0; i <= len(prelude); i++ {
		if i == len(prelude) || prelude[i].kind == ',' && depth == 0 {
			c, ok := rightmostCompound(prelude[start:i])
			if !ok || len(c) == 0 {
				return anyElement
			}
			out = append(out, c)
			start = i + 1
			continue
		}
		switch prelude[i].kind {
		case '(', '[':
			depth++
		case ')', ']':
			if depth > 0 {
				depth--
			}
		}
	}
	return out
}

func rightmostCompound(ts []token) ([]string, bool) {
	begin, depth := 0, 0
	for i, t := range ts {
		// A gap at the top level is whitespace: a descendant combinator.
		if depth == 0 && i > 0 && t.start > ts[i-1].end {
			begin = i
		}
		switch t.kind {
		case '(', '[':
			depth++
		case ')', ']':
			if depth > 0 {
				depth--
			}
		case '>', '+', '~':
			if depth == 0 {
				begin = i + 1
			}
		case '\\', '|':
			return nil, false
		}
	}
	c := ts[begin:]
	adjacent := func(j int, kind byte) bool { return j < len(c) && c[j].kind == kind && c[j].start == c[j-1].end }
	// skip returns the index after the bracket group opening at j.
	skip := func(j int) int {
		n := 0
		for ; j < len(c); j++ {
			switch c[j].kind {
			case '(', '[':
				n++
			case ')', ']':
				n--
				if n == 0 {
					return j + 1
				}
			}
		}
		return j
	}
	var keys []string
	for i := 0; i < len(c); {
		t := c[i]
		switch {
		case (t.kind == '.' || t.kind == '#') && adjacent(i+1, 'i'):
			keys = append(keys, t.text+lower(c[i+1].text))
			i += 2
		case t.kind == 'i' && i == 0:
			keys = append(keys, lower(t.text))
			i++
		case t.kind == '*' || t.kind == '&':
			i++
		case t.kind == '[':
			i = skip(i)
		case t.kind == ':':
			i++
			if adjacent(i, ':') {
				i++
			}
			if adjacent(i, 'i') {
				i++
			}
			if adjacent(i, '(') {
				i = skip(i)
			}
		default:
			return nil, false
		}
	}
	return keys, true
}

// refValue decodes a string token or a url() token's raw text.
func refValue(raw string) string {
	if raw[0] == '"' || raw[0] == '\'' {
		v, _ := decodeString(raw, 0)
		return v
	}
	i := strings.IndexByte(raw, '(') + 1
	for i < len(raw) && asciiSpace(raw[i]) {
		i++
	}
	if i < len(raw) && (raw[i] == '"' || raw[i] == '\'') {
		v, _ := decodeString(raw, i)
		return v
	}
	end := len(raw)
	if strings.HasSuffix(raw, ")") {
		end--
	}
	var b strings.Builder
	for j := i; j < end; {
		if validEscape(raw, j) {
			r, next := decodeEscape(raw, j+1)
			b.WriteRune(r)
			j = next
			continue
		}
		b.WriteByte(raw[j])
		j++
	}
	return trimASCII(b.String())
}

// decodeString reads the quoted string starting at i, per CSS Syntax §4.3.5.
func decodeString(s string, i int) (string, int) {
	q := s[i]
	i++
	var b strings.Builder
	for i < len(s) {
		c := s[i]
		switch {
		case c == q:
			return b.String(), i + 1
		case c == '\n' || c == '\r' || c == '\f':
			return b.String(), i
		case c == '\\':
			if i+1 >= len(s) {
				return b.String(), i + 1
			}
			if n := s[i+1]; n == '\n' || n == '\f' {
				i += 2
				continue
			}
			if s[i+1] == '\r' {
				i += 2
				if i < len(s) && s[i] == '\n' {
					i++
				}
				continue
			}
			r, next := decodeEscape(s, i+1)
			b.WriteRune(r)
			i = next
		default:
			b.WriteByte(c)
			i++
		}
	}
	return b.String(), i
}

// decodeEscape decodes the escape whose body starts at i (after the backslash).
func decodeEscape(s string, i int) (rune, int) {
	if !hexDigit(s[i]) {
		r, n := utf8.DecodeRuneInString(s[i:])
		return r, i + n
	}
	v := 0
	for n := 0; n < 6 && i < len(s) && hexDigit(s[i]); n++ {
		d := s[i]
		switch {
		case d >= 'a':
			d = d - 'a' + 10
		case d >= 'A':
			d = d - 'A' + 10
		default:
			d -= '0'
		}
		v = v*16 + int(d)
		i++
	}
	if i+1 < len(s) && s[i] == '\r' && s[i+1] == '\n' {
		i += 2
	} else if i < len(s) && asciiSpace(s[i]) {
		i++
	}
	if v == 0 || v > 0x10FFFF || v >= 0xD800 && v <= 0xDFFF {
		v = 0xFFFD
	}
	return rune(v), i
}
