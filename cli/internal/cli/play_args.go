package cli

import (
	"regexp"
	"slices"
	"strconv"
	"unicode/utf16"
	"unicode/utf8"
)

const (
	playSelectorMax = 1000
	playTextMax     = 2000
	playDeltaMax    = 10000
)

var playKeys = []string{"Enter", "Escape", "Tab", "Shift+Tab", "Backspace", "Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"}
var playSessionID = regexp.MustCompile(`^[A-Za-z0-9_-]{1,128}$`)

func parsePlayArgs(args []string, f Flags) (checkSpec, *Error) {
	var s checkSpec
	if len(args) < 2 {
		return s, usageError("Pass open and a canvas path, or a session and a play action")
	}
	kind := args[1]
	for _, flag := range []string{"frame", "viewport", "render", "dx", "dy"} {
		if !f.Given[flag] {
			continue
		}
		ok := false
		switch flag {
		case "frame", "viewport":
			ok = args[0] == "open"
		case "render":
			ok = args[0] != "open" && kind != "close" && kind != "render"
		case "dx", "dy":
			ok = args[0] != "open" && kind == "scroll"
		}
		if !ok {
			return s, usageError("--" + flag + " is not supported for this play operation")
		}
	}
	if args[0] == "open" {
		return parseRenderArgs(args[1:], f, true)
	}
	if !playSessionID.MatchString(args[0]) {
		return s, usageError("Pass the session id from doan play open")
	}
	s.session, s.op, s.render = args[0], "play-act", f.Render
	values := args[2:]
	action := map[string]any{"kind": kind}
	bad := func() *Error { return usageError("Invalid arguments for play " + kind + ". Run doan play --help") }
	switch kind {
	case "render", "close":
		if len(values) != 0 {
			return s, bad()
		}
		s.op = "play-" + kind
		return s, nil
	case "click", "hover":
		if len(values) != 1 {
			return s, bad()
		}
		action["selector"] = values[0]
	case "type":
		if len(values) != 2 || values[1] == "-" || !playString(values[1], playTextMax) {
			return s, bad()
		}
		action["selector"], action["text"] = values[0], values[1]
	case "key":
		if len(values) != 1 || !slices.Contains(playKeys, values[0]) {
			return s, bad()
		}
		action["key"] = values[0]
	case "viewport":
		if len(values) != 1 {
			return s, bad()
		}
		w, h, e := checkViewport(values[0])
		if e != nil {
			return s, bad()
		}
		action["width"], action["height"] = w, h
	case "scroll":
		if len(values) > 1 || !f.Given["dx"] || !f.Given["dy"] {
			return s, bad()
		}
		for key, str := range map[string]string{"dx": f.DX, "dy": f.DY} {
			n, e := strconv.Atoi(str)
			if e != nil || n < -playDeltaMax || n > playDeltaMax {
				return s, bad()
			}
			action[key] = n
		}
		if len(values) == 1 {
			action["selector"] = values[0]
		}
	default:
		return s, bad()
	}
	if sel, ok := action["selector"].(string); ok && (sel == "" || sel == "-" || !playString(sel, playSelectorMax)) {
		return s, bad()
	}
	s.action = action
	return s, nil
}
func playString(s string, max int) bool {
	return utf8.ValidString(s) && len(utf16.Encode([]rune(s))) <= max
}
