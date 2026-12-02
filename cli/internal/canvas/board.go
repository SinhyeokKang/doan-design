package canvas

import (
	"regexp"
	"sort"
	"strings"
)

// ClickHandler is one watched inline handler attribute outside <template>.
type ClickHandler struct {
	Attr string
	// Frames holds the ids of the frames enclosing the element, outermost first, including the element itself
	// when it is a frame.
	Frames []string
}

// clickEvents are the events a board click would fire; key and input events still reach the board.
var clickEvents = []string{"click", "pointerdown", "pointerup", "mousedown", "mouseup"}

// isBoardControl names the element a user would try to click: a control, a role=button or an editable element.
func isBoardControl(tag string, attrs map[string]string) (string, bool) {
	a := map[string]string{}
	for k, v := range attrs {
		a[lower(k)] = v
	}
	switch t := lower(tag); t {
	case "input":
		if lower(trimASCII(a["type"])) == "hidden" {
			return "", false
		}
		return "<input>", true
	case "button", "select", "textarea", "summary":
		return "<" + t + ">", true
	}
	if role := words(a["role"]); len(role) > 0 && lower(role[0]) == "button" {
		return "[role=button]", true
	}
	if v, ok := a["contenteditable"]; ok && lower(trimASCII(v)) != "false" {
		return "[contenteditable]", true
	}
	return "", false
}

// clickHandlerAttrs returns the watched handler attribute names, lowercased and sorted.
func clickHandlerAttrs(attrs map[string]string) []string {
	var out []string
	for k := range attrs {
		k = lower(k)
		for _, e := range clickEvents {
			if k == "on"+e {
				out = append(out, k)
			}
		}
	}
	sort.Strings(out)
	return out
}

var (
	listenerCall   = regexp.MustCompile("addEventListener\\s*\\(\\s*([\"'`])(click|pointerdown|pointerup|mousedown|mouseup)([\"'`])")
	listenerAssign = regexp.MustCompile(`\.on(click|pointerdown|pointerup|mousedown|mouseup)\s*=([^=]|$)`)
)

// ScriptListeners returns, sorted, the watched events a script registers with a string literal or an
// on-property assignment. It reads text, not meaning: an event name held in a variable is not found.
func ScriptListeners(src string) []string {
	src = stripJSComments(src)
	found := map[string]bool{}
	for _, m := range listenerCall.FindAllStringSubmatch(src, -1) {
		if m[1] == m[3] {
			found[m[2]] = true
		}
	}
	for _, m := range listenerAssign.FindAllStringSubmatch(src, -1) {
		found[m[1]] = true
	}
	var out []string
	for e := range found {
		out = append(out, e)
	}
	sort.Strings(out)
	return out
}

// stripJSComments blanks // and /* */ comments outside string literals; a regex literal holding a quote can
// still confuse it.
func stripJSComments(s string) string {
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		c := s[i]
		switch {
		case c == '"' || c == '\'' || c == '`':
			j := i + 1
			for j < len(s) && s[j] != c {
				if s[j] == '\\' {
					j++
				} else if s[j] == '\n' && c != '`' {
					break
				}
				j++
			}
			if j >= len(s) {
				j = len(s) - 1
			}
			b.WriteString(s[i : j+1])
			i = j
		case c == '/' && i+1 < len(s) && s[i+1] == '/':
			for i < len(s) && s[i] != '\n' {
				i++
			}
			b.WriteByte('\n')
		case c == '/' && i+1 < len(s) && s[i+1] == '*':
			end := strings.Index(s[i+2:], "*/")
			if end < 0 {
				return b.String()
			}
			i += end + 3
			b.WriteByte(' ')
		default:
			b.WriteByte(c)
		}
	}
	return b.String()
}

var jsTypes = map[string]bool{
	"": true, "module": true,
	"application/ecmascript": true, "application/javascript": true, "application/x-ecmascript": true,
	"application/x-javascript": true, "text/ecmascript": true, "text/javascript": true,
	"text/javascript1.0": true, "text/javascript1.1": true, "text/javascript1.2": true, "text/javascript1.3": true,
	"text/javascript1.4": true, "text/javascript1.5": true, "text/jscript": true, "text/livescript": true,
	"text/x-ecmascript": true, "text/x-javascript": true,
}

// isScriptType reports whether a <script type> value is one the browser runs as JavaScript.
func isScriptType(v string) bool { return jsTypes[lower(trimASCII(v))] }
