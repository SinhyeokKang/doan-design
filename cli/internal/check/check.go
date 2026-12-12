package check

import (
	"path"
	"sort"
	"strconv"
	"strings"

	"github.com/SinhyeokKang/doan-design/cli/internal/canvas"
)

type State string

const (
	In       State = "in"
	Missing  State = "missing"
	Outside  State = "outside"
	Unmapped State = "unmapped"
)

type CSSRef struct {
	From, Href, RealPath string
	State                State
	Direct               bool
}

// Script is a served local script a canvas runs.
type Script struct{ Path, Text string }
type TokenCSS struct {
	Configured     bool
	Path, RealPath string
	State          State
}

// The problems of an attached document, as doan ls reports them.
const (
	DocMissing     = "missing"
	DocNotServed   = "not_served"
	DocNotMarkdown = "not_markdown"
	DocUnreadable  = "unreadable"
)

// Doc is one doan:doc meta of a canvas, resolved: Written as in the meta, Path repo-relative (or Written when it names
// no repo path), Problem "" when the app can show it. Duplicate marks a later meta naming an earlier one's path.
type Doc struct {
	Written, Path, Title, Problem, Reason string
	Duplicate, Unmapped                   bool
}

type Input struct {
	Canvases   []canvas.Canvas
	Unparsable map[string]string
	Reach      map[string][]CSSRef
	CSS        map[string]canvas.Scan
	// CustomCSS holds, by real path, what each reached stylesheet does with custom properties.
	CustomCSS  map[string]canvas.CustomText
	TokenCSS   TokenCSS
	Served     func(string) bool
	Implements map[string]State
	// UnavailableSources holds the virtual root of each configured source that is not mapped.
	UnavailableSources []string
	UnmappedSources    map[string]bool

	// MiscasedCanvases are files under a canvas directory whose .html is in another case; they are not canvases.
	MiscasedCanvases []string

	// WithheldServe holds the config's serve entries, as written, that name a
	// .git directory or .env file; the serving scope leaves them out.
	WithheldServe []string

	// Scope holds the canvas paths whose findings are reported; nil reports the whole repo.
	Scope map[string]bool

	// ComponentTargets holds canvas ids: a data-doan-component marker naming one is reported even when its own
	// canvas is outside Scope.
	ComponentTargets map[string]bool

	// Scripts holds, by canvas path, the served local scripts of each canvas with no playable frame.
	Scripts map[string][]Script

	// Docs holds each parsed canvas's documents, by canvas path.
	Docs map[string][]Doc
}
type Finding struct {
	Severity string `json:"severity"`
	Code     string `json:"code"`
	Message  string `json:"message"`
	Path     string `json:"path"`
	Canvas   string `json:"canvas,omitempty"`
	Frame    string `json:"frame,omitempty"`
	Element  string `json:"element,omitempty"`
	Token    string `json:"token,omitempty"`
	URL      string `json:"url,omitempty"`
	Target   string `json:"target,omitempty"`
	Value    string `json:"value,omitempty"`
}
type Summary struct {
	Canvases int `json:"canvases"`
	Errors   int `json:"errors"`
	Warnings int `json:"warnings"`
}

func Summarize(findings []Finding, canvases int) Summary {
	s := Summary{Canvases: canvases}
	for _, f := range findings {
		if f.Severity == "error" {
			s.Errors++
		} else if f.Severity == "warning" {
			s.Warnings++
		}
	}
	return s
}

// viewportHeightVar is the custom property the prototype play scripts define on :root, so a
// canvas uses it without defining it; nothing defines it on the board.
const viewportHeightVar = "--doan-viewport-height"

func Run(in Input) []Finding {
	findings := []Finding{}
	seen := map[Finding]bool{}
	add := func(f Finding) {
		if f.Severity == "" {
			f.Severity = "error"
		}
		if f.Message == "" {
			f.Message = strings.ReplaceAll(f.Code, "_", " ")
		}
		if !seen[f] {
			findings = append(findings, f)
			seen[f] = true
		}
	}
	inScope := func(path string) bool { return in.Scope == nil || in.Scope[path] }
	for _, prefix := range in.UnavailableSources {
		add(Finding{Severity: "warning", Code: "source_not_mapped", Path: prefix, Message: "Source files cannot be checked until the source repository is linked on this Mac."})
	}
	if in.Scope == nil && len(in.Canvases)+len(in.Unparsable) == 0 {
		add(Finding{Severity: "warning", Code: "no_canvases", Path: ".doan/canvases/", Message: "No canvases found under .doan/canvases/ or .doan/ds/. Write a canvas, then run doan check again."})
	}
	var miscased []string
	if in.Scope == nil {
		miscased = append(miscased, in.MiscasedCanvases...)
	}
	sort.Strings(miscased)
	for _, path := range miscased {
		add(Finding{Severity: "warning", Code: "canvas_extension_case", Path: path, Message: "Only a lower-case .html file is a canvas, so Doan does not list this file. Rename it to end in .html."})
	}
	for path, message := range in.Unparsable {
		if !inScope(path) {
			continue
		}
		add(Finding{Code: "unparsable_canvas", Path: path, Message: "Cannot parse canvas: " + message})
	}
	canvases := append([]canvas.Canvas(nil), in.Canvases...)
	sort.Slice(canvases, func(i, j int) bool { return canvases[i].Path < canvases[j].Path })
	counts := map[string]int{}
	scopeIDs := map[string]bool{}
	for _, c := range canvases {
		if c.ValidID() {
			counts[c.ID]++
			if inScope(c.Path) {
				scopeIDs[c.ID] = true
			}
		}
	}
	if in.TokenCSS.Configured && in.TokenCSS.State != In && in.TokenCSS.State != Unmapped {
		add(Finding{Code: "token_css_not_found", Path: ".doan/config.json", Target: in.TokenCSS.Path})
	}
	withheld := append([]string(nil), in.WithheldServe...)
	sort.Strings(withheld)
	for _, entry := range withheld {
		add(Finding{Severity: "warning", Code: "serve_withheld", Path: ".doan/config.json", Target: entry, Message: "Doan never serves a .git directory or .env files, so this serve entry is ignored. Ask the user before removing it with doan config --remove-serve."})
	}
	targets := componentTargets(canvases)
	// CSS findings are shared across canvases; the first unresolved canvas wins.
	cssSeen := map[[3]string]bool{}
	for _, c := range canvases {
		base := Finding{Path: c.Path, Canvas: c.ID}
		emit := func(code string) { f := base; f.Code = code; add(f) }
		for _, m := range c.Components {
			id, frame, slash := strings.Cut(m.Value, "/")
			if !inScope(c.Path) && !in.ComponentTargets[id] {
				continue
			}
			code, reason := ComponentNotFound, "is not <canvas id>/<frame id>; write the design system canvas id, a slash and the frame id, such as \"controls/button\"."
			if slash && frame != "" {
				code, reason = componentRefusal(counts[id], targets[id], frame)
			}
			if code == "" {
				continue
			}
			f := base
			f.Code = code
			f.Value = m.Value
			f.Element = m.Element
			f.Frame = m.Frame
			f.Message = "data-doan-component=\"" + m.Value + "\" " + reason
			add(f)
		}
		// A canvas outside the scope is skipped before it can claim a shared stylesheet's findings; only
		// its share of an id used in the scope is reported.
		if !inScope(c.Path) {
			if c.ValidID() && counts[c.ID] > 1 && scopeIDs[c.ID] {
				emit("duplicate_canvas_id")
			}
			continue
		}
		if !c.HasID {
			f := base
			f.Code = "missing_canvas_id"
			if c.BodyMeta["doan:canvas"] {
				f.Message = "missing canvas id in head (found in body)"
			}
			add(f)
		} else if !c.ValidID() {
			emit("invalid_canvas_id")
		} else if counts[c.ID] > 1 {
			emit("duplicate_canvas_id")
		}
		if !c.HasWidth {
			f := base
			f.Code = "missing_width"
			if c.BodyMeta["doan:width"] {
				f.Message = "missing width in head (found in body)"
			}
			add(f)
		} else if c.Width == 0 || c.WidthDup {
			f := base
			f.Code = "invalid_width"
			f.Value = c.WidthRaw
			add(f)
		}
		docFindings(c, in.Docs[c.Path], base, add)
		for _, m := range c.Malformed {
			f := base
			f.Code = "malformed_markup"
			line := "Line " + strconv.Itoa(m.Line) + ": "
			if m.Kind == canvas.TagInAttributes {
				f.Message = line + "a tag starts inside another tag's attributes. Close the tag on line " + strconv.Itoa(m.Line) + " with > before the next tag starts, and remove any stray >."
			} else {
				f.Message = line + "content after </html>. Remove everything after the closing </html> tag, or move it inside <body>."
			}
			add(f)
		}
		frames := map[string]int{}
		elements := map[string]int{}
		for _, f := range c.Frames {
			frames[f.ID]++
		}
		for _, id := range c.DoanIDs {
			elements[id]++
		}
		for id, n := range frames {
			f := base
			f.Frame = id
			if id == "" {
				f.Code = "empty_frame_id"
				add(f)
			}
			if n > 1 {
				f.Code = "duplicate_frame_id"
				add(f)
			}
		}
		for id, n := range elements {
			f := base
			f.Element = id
			if id == "" {
				f.Code = "empty_doan_id"
				add(f)
			}
			if n > 1 {
				f.Code = "duplicate_doan_id"
				add(f)
			}
		}
		for _, frame := range c.Frames {
			if frame.Prototype != nil && !canvas.PrototypeSizeValid(*frame.Prototype) {
				f := base
				f.Code = "invalid_prototype_size"
				f.Frame = frame.ID
				f.Value = *frame.Prototype
				f.Message = "data-doan-prototype=\"" + *frame.Prototype + "\" is not a size; write <width>x<height> in whole pixels from 1 to 99999 with a lowercase x, such as \"390x844\"."
				add(f)
			}
		}
		for _, v := range c.StrayPrototypes {
			f := base
			f.Code = "prototype_not_frame"
			f.Value = v
			f.Message = "data-doan-prototype=\"" + v + "\" is on an element without data-doan-frame; move it to the frame element or remove it."
			add(f)
		}
		for _, g := range c.Gotos {
			// The message depends only on the code and the value, so add folds the same broken link
			// repeated inside one frame into one finding.
			report := func(code, message string) {
				f := base
				f.Code = code
				f.Value = g.Value
				if len(g.Frames) > 0 {
					f.Frame = g.Frames[len(g.Frames)-1]
				}
				f.Message = "data-doan-goto=\"" + g.Value + "\" " + message
				add(f)
			}
			// Empty and shared ids are judged before PrototypeTarget, which checks the length first and
			// accepts the empty id; with exactly one frame left, its order (length, then mark) is the rule's.
			switch n := frames[g.Value]; {
			case g.Value == "" || n == 0:
				report("goto_target_not_found", "names no frame in this canvas; use the data-doan-frame id of a marked frame.")
			case n > 1:
				report("goto_target_shared", "names a frame id that two or more frames share; give each frame its own id.")
			default:
				switch _, refusal := canvas.PrototypeTarget(c, g.Value); refusal {
				case canvas.PrototypeTooLong:
					report("goto_target_not_prototype", "names a frame whose id is longer than 200 characters; shorten the id.")
				case canvas.PrototypeNotMarked:
					report("goto_target_not_prototype", "names a frame that is not marked for prototyping; add data-doan-prototype to that frame.")
				}
			}
			inside := false
			for _, id := range g.Frames {
				if canvas.Playable(c, id) {
					inside = true
					break
				}
			}
			if !inside {
				report("goto_outside_prototype", "is not inside a frame that can play; put it inside a frame marked with data-doan-prototype.")
			}
		}
		boardClickControls(c, in.Scripts[c.Path], add)
		for _, frame := range c.Frames {
			if frame.Implements == nil {
				continue
			}
			target := *frame.Implements
			state := in.Implements[target]
			f := base
			f.Frame = frame.ID
			f.Target = target
			if state == Outside {
				f.Code = "path_outside_repo"
				add(f)
			} else if target == "" || (state != In && state != Unmapped) {
				f.Code = "implements_not_found"
				add(f)
			}
		}
		defs := map[string]bool{}
		for d := range c.Styles.Defs {
			defs[d] = true
		}
		for _, ref := range in.Reach[c.Path] {
			if ref.State == In {
				for d := range in.CSS[ref.RealPath].Defs {
					defs[d] = true
				}
			}
		}
		scan := func(path string, s canvas.Scan, shared bool) {
			output := func(code, detail string) {
				f := Finding{Path: path, Code: code}
				if !shared || code == "undefined_token" {
					f.Canvas = c.ID
				}
				switch code {
				case "undefined_token":
					f.Token = detail
				case "hardcoded_color":
					f.Value = detail
					f.Severity = "warning"
				case "viewport_height_unit":
					f.Value = detail
					f.Severity = "warning"
					f.Message = "Viewport height unit \"" + detail + "\" resolves against the whole board in the app, so the canvas height chases itself. Use a pixel value instead. In a data-doan-prototype frame, use var(--doan-viewport-height, <H>px)."
				case "viewport_height_no_fallback":
					f.Token = detail
					f.Severity = "warning"
					f.Message = "Doan sets " + detail + " only while a prototype plays, so on the board and in thumbnails this height does not resolve. Add the fallback: var(" + detail + ", <H>px), with H from the frame's data-doan-prototype WxH."
				case "external_url":
					f.URL = detail
					f.Severity = "warning"
				}
				if shared {
					key := [3]string{path, code, detail}
					if cssSeen[key] {
						return
					}
					cssSeen[key] = true
				}
				add(f)
			}
			tokenFile := shared && in.TokenCSS.Configured && in.TokenCSS.State == In && path == in.TokenCSS.RealPath
			if !tokenFile {
				for _, ref := range s.Refs {
					if !defs[ref.Name] && ref.Name != viewportHeightVar && !in.UnmappedSources[c.Path] {
						output("undefined_token", ref.Name)
					}
				}
				if in.TokenCSS.Configured {
					for _, v := range s.Colors {
						output("hardcoded_color", v)
					}
				}
			}
			// Linked stylesheets can be the app's product CSS, which an agent cannot fix, so only the
			// canvas's own <style> and style attributes are reported.
			if !shared {
				for _, v := range s.ViewportHeights {
					output("viewport_height_unit", v)
				}
				for _, ref := range s.Refs {
					if ref.Name == viewportHeightVar && !ref.HasFallback {
						output("viewport_height_no_fallback", ref.Name)
					}
				}
			}
			if shared {
				for _, u := range append(append([]string(nil), s.URLs...), s.Imports...) {
					if canvas.IsExternal(u) {
						output("external_url", canvas.TrimURL(u))
					}
				}
			}
		}
		scan(c.Path, c.Styles, false)
		for _, u := range c.ExternalURLs {
			f := base
			f.Code = "external_url"
			f.Severity = "warning"
			f.URL = u
			add(f)
		}
		for _, ref := range c.UseRefs {
			f := base
			f.Code = "svg_use_not_inline"
			f.Target = ref
			f.Message = "SVG <use> references \"" + ref + "\" outside the canvas, which the app cannot draw; copy the symbol into the canvas and use href=\"#id\"."
			add(f)
		}
		ambiguousURLs(c, in, add, cssSeen)
		for _, ref := range in.Reach[c.Path] {
			f := base
			f.Target = ref.Href
			if !ref.Direct {
				f.Path = ref.From
				f.Canvas = ""
			}
			switch ref.State {
			case Unmapped:
				continue
			case Outside:
				f.Code = "path_outside_repo"
				add(f)
			case In:
				if in.Served != nil && !in.Served(ref.RealPath) {
					f.Code = "css_not_served"
					add(f)
				}
				scan(ref.RealPath, in.CSS[ref.RealPath], true)
			default:
				if ref.Direct {
					f.Code = "local_css_not_found"
					add(f)
				}
			}
		}
	}
	// Stable: findings that tie on every key, such as one canvas's malformed_markup lines, keep document order.
	sort.SliceStable(findings, func(i, j int) bool {
		a, b := findings[i], findings[j]
		ak := []string{a.Path, a.Severity, a.Code, a.Canvas, a.Frame, a.Element, a.Token, a.URL, a.Target, a.Value}
		bk := []string{b.Path, b.Severity, b.Code, b.Canvas, b.Frame, b.Element, b.Token, b.URL, b.Target, b.Value}
		for k := range ak {
			if ak[k] != bk[k] {
				return ak[k] < bk[k]
			}
		}
		return false
	})
	return findings
}

// docFindings reports what keeps a canvas's documents from showing; an unlinked source is source_not_mapped's.
func docFindings(c canvas.Canvas, docs []Doc, base Finding, add func(Finding)) {
	if c.BodyMeta["doan:doc"] {
		f := base
		f.Code = "doc_meta_in_body"
		f.Message = "A doan:doc meta outside <head> (in <body> or a <template>) attaches nothing; move it into <head>."
		add(f)
	}
	if c.DocsOmitted > 0 {
		f := base
		f.Code = "too_many_docs"
		f.Message = "More than " + strconv.Itoa(canvas.MaxDocs) + " doan:doc metas; Doan attaches the first " + strconv.Itoa(canvas.MaxDocs) + ". Merge documents or remove metas."
		add(f)
	}
	for _, d := range docs {
		f := base
		f.Target = d.Written
		quoted := strconv.Quote(d.Written)
		switch {
		case d.Duplicate:
			f.Code = "duplicate_doc"
			f.Message = "doan:doc " + quoted + " attaches " + d.Path + " again; remove the repeated meta."
		case d.Unmapped:
			continue
		case d.Problem == DocMissing && d.Written == "":
			f.Code = "doc_not_found"
			f.Message = "A doan:doc meta has no content; write the document's path relative to the canvas."
		case d.Problem == DocMissing:
			f.Code = "doc_not_found"
			f.Message = "doan:doc " + quoted + " names no file at " + d.Path + "; write the document there or fix the path."
		case d.Problem == DocNotServed:
			f.Code = "doc_not_served"
			f.Message = "doan:doc " + quoted + " is outside the folders Doan shares with canvases (.doan/canvases/, .doan/ds/, .doan/assets/ and config serve paths); move the document under .doan/ beside the canvas."
		case d.Problem == DocNotMarkdown:
			f.Code = "doc_not_markdown"
			f.Message = "doan:doc " + quoted + " is not a .md file (lower-case extension, no # or ?); point it at a .md file."
		case d.Problem == DocUnreadable:
			f.Code = "doc_unreadable"
			f.Message = "doan:doc " + quoted + " cannot be shown: " + d.Reason + ". Doan shows UTF-8 text files up to 1 MiB."
		default:
			continue
		}
		add(f)
	}
}

// The codes of a data-doan-component marker that does not resolve.
const (
	ComponentNotFound = "component_not_found"
	ComponentShared   = "component_shared"
)

type componentTarget struct {
	path   string
	frames map[string]int
}

// componentTargets indexes the canvases a marker can name by id; of canvases sharing an id, only the count matters.
func componentTargets(canvases []canvas.Canvas) map[string]componentTarget {
	targets := map[string]componentTarget{}
	for _, c := range canvases {
		if !c.ValidID() {
			continue
		}
		t := componentTarget{path: c.Path, frames: map[string]int{}}
		for _, f := range c.Frames {
			t.frames[f.ID]++
		}
		targets[c.ID] = t
	}
	return targets
}

// componentRefusal gives the first reason a well-formed marker does not resolve, or "" for both when it does.
// canvases counts the files with the marker's canvas id.
func componentRefusal(canvases int, t componentTarget, frame string) (code, reason string) {
	switch {
	case canvases == 0:
		return ComponentNotFound, "names a canvas id that no listed canvas has, or that canvas cannot be parsed or its canvas id is invalid; use the doan:canvas id of a canvas under .doan/ds/."
	case canvases > 1:
		return ComponentShared, "names a canvas id that two or more canvases share; give each canvas its own id."
	case !strings.HasPrefix(t.path, ".doan/ds/"):
		return ComponentNotFound, "names a canvas outside .doan/ds/; point it at a frame of a design system canvas under .doan/ds/."
	case t.frames[frame] == 0:
		return ComponentNotFound, "names no frame of that canvas; use the data-doan-frame id of one of its frames."
	case t.frames[frame] > 1:
		return ComponentShared, "names a frame id that two or more frames of that canvas share; give each frame its own id."
	}
	return "", ""
}

const boardClickSentence = "board clicks only select, so this click control does nothing on the board; move the click behavior into a frame marked with data-doan-prototype or draw each state as its own frame."

// boardClickControls reports what a user would try to click on the board (PRODUCT §5 item 4).
func boardClickControls(c canvas.Canvas, scripts []Script, add func(Finding)) {
	report := func(frame, value, where string) {
		add(Finding{Severity: "warning", Code: "board_click_control", Path: c.Path, Canvas: c.ID, Frame: frame, Value: value, Message: value + where + ": " + boardClickSentence})
	}
	for _, name := range c.BoardControls {
		report("", name, " outside every frame")
	}
	playable := false
	for _, f := range c.Frames {
		if canvas.Playable(c, f.ID) {
			playable = true
		}
	}
	for _, h := range c.ClickHandlers {
		inside := false
		for _, id := range h.Frames {
			if canvas.Playable(c, id) {
				inside = true
				break
			}
		}
		if !inside {
			frame := ""
			if len(h.Frames) > 0 {
				frame = h.Frames[len(h.Frames)-1]
			}
			report(frame, h.Attr, " outside every playable frame")
		}
	}
	// Scripts are not read for meaning, so a listener may well be scoped to a playable frame.
	if playable {
		return
	}
	for _, text := range c.InlineScripts {
		for _, e := range canvas.ScriptListeners(text) {
			report("", e+" listener in an inline script", ", with no playable frame in the canvas")
		}
	}
	for _, s := range scripts {
		for _, e := range canvas.ScriptListeners(s.Text) {
			report("", e+" listener in "+s.Path, ", with no playable frame in the canvas")
		}
	}
}

// ambiguousURLs reports each custom-property url() its users' folders resolve to different paths. check reaches every stylesheet
// export reads (ARCHITECTURE §3 'Custom property `url()`s resolve from their user'), and export refuses the same url()s.
func ambiguousURLs(c canvas.Canvas, in Input, add func(Finding), cssSeen map[[3]string]bool) {
	users := canvas.CustomUsers{Elements: c.Elements}
	users.Add(path.Dir(c.Path), c.Custom.Uses)
	var sheets []string
	seen := map[string]bool{}
	for _, ref := range in.Reach[c.Path] {
		if ref.State == In && !seen[ref.RealPath] {
			seen[ref.RealPath] = true
			sheets = append(sheets, ref.RealPath)
			users.Add(path.Dir(ref.RealPath), in.CustomCSS[ref.RealPath].Uses)
		}
	}
	report := func(file string, shared bool, urls []canvas.CSSRef) {
		for _, r := range urls {
			// Per property as well as url: each property holding the url needs its own fix.
			key := [3]string{file, "ambiguous_custom_url", r.Custom + "\x00" + r.Value}
			if cssSeen[key] || !users.Ambiguous(r.Custom, r.Value) {
				continue
			}
			cssSeen[key] = true
			f := Finding{Severity: "warning", Code: "ambiguous_custom_url", Path: file, Token: r.Custom, Value: r.Value,
				Message: "Custom property " + r.Custom + " holds the URL " + r.Value + ", which the stylesheets that use it resolve to different paths, so the app shows different files and export refuses it; use the property from stylesheets in one folder only."}
			if !shared {
				f.Canvas = c.ID
			}
			add(f)
		}
	}
	report(c.Path, false, c.Custom.URLs)
	for _, p := range sheets {
		report(p, true, in.CustomCSS[p].URLs)
	}
}
