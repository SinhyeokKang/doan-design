package check

import (
	"encoding/json"
	"html"
	"os"
	"reflect"
	"strings"
	"testing"

	"github.com/SinhyeokKang/doan-design/cli/internal/canvas"
)

func parse(path, head, body string) canvas.Canvas {
	c, err := canvas.Parse(path, []byte(`<head>`+head+`</head><body>`+body+`</body>`))
	if err != nil {
		panic(err)
	}
	return c
}

const metadata = `<meta name="doan:canvas" content="one"><meta name="doan:width" content="2400">`

func base() Input {
	return Input{Canvases: []canvas.Canvas{parse(".doan/canvases/a.html", metadata, "")}, Reach: map[string][]CSSRef{}, CSS: map[string]canvas.Scan{}, Implements: map[string]State{}, Served: func(string) bool { return true }}
}
func codes(fs []Finding, code string) []Finding {
	out := []Finding{}
	for _, f := range fs {
		if f.Code == code {
			out = append(out, f)
		}
	}
	return out
}
func TestRules(t *testing.T) {
	tests := []struct {
		code   string
		change func(*Input)
	}{
		{"missing_canvas_id", func(i *Input) {
			i.Canvases[0] = parse(".doan/canvases/a.html", `<meta name="doan:width" content="1">`, "")
		}},
		{"invalid_canvas_id", func(i *Input) { i.Canvases[0].ID = "Bad" }},
		{"duplicate_canvas_id", func(i *Input) { i.Canvases = append(i.Canvases, parse(".doan/canvases/b.html", metadata, "")) }},
		{"missing_width", func(i *Input) { i.Canvases[0].HasWidth = false }},
		{"invalid_width", func(i *Input) { i.Canvases[0].Width = 0 }},
		{"duplicate_frame_id", func(i *Input) { i.Canvases[0].Frames = []canvas.Frame{{ID: "a"}, {ID: "a"}} }},
		{"empty_frame_id", func(i *Input) { i.Canvases[0].Frames = []canvas.Frame{{ID: ""}} }},
		{"duplicate_doan_id", func(i *Input) { i.Canvases[0].DoanIDs = []string{"a", "a"} }},
		{"empty_doan_id", func(i *Input) { i.Canvases[0].DoanIDs = []string{""} }},
		{"undefined_token", func(i *Input) { i.Canvases[0].Styles = canvas.ScanCSS(`a{color:var(--x,#fff)}`, canvas.Stylesheet) }},
		{"implements_not_found", func(i *Input) { s := ""; i.Canvases[0].Frames = []canvas.Frame{{ID: "a", Implements: &s}} }},
		{"path_outside_repo", func(i *Input) {
			s := "/outside"
			i.Canvases[0].Frames = []canvas.Frame{{ID: "a", Implements: &s}}
			i.Implements[s] = Outside
		}},
		{"local_css_not_found", func(i *Input) {
			i.Reach[".doan/canvases/a.html"] = []CSSRef{{Href: "absent.css", State: Missing, Direct: true}}
		}},
		{"css_not_served", func(i *Input) {
			i.Reach[".doan/canvases/a.html"] = []CSSRef{{Href: "../a.css", RealPath: "a.css", State: In, Direct: true}}
			i.Served = func(string) bool { return false }
		}},
		{"token_css_not_found", func(i *Input) { i.TokenCSS = TokenCSS{Configured: true, Path: "tokens.css", State: Missing} }},
		{"external_url", func(i *Input) { i.Canvases[0].ExternalURLs = []string{"https://cdn/a"} }},
		{"hardcoded_color", func(i *Input) {
			i.TokenCSS = TokenCSS{Configured: true, State: In, RealPath: "tokens.css"}
			i.Canvases[0].Styles = canvas.ScanCSS(`a{--local:#fff}`, canvas.Stylesheet)
		}},
		{"viewport_height_unit", func(i *Input) {
			i.Canvases[0].Styles = canvas.ScanCSS(`a{height:calc(100dvh - 8px)}`, canvas.Stylesheet)
		}},
		{"viewport_height_no_fallback", func(i *Input) {
			i.Canvases[0].Styles = canvas.ScanCSS(`a{height:var(--doan-viewport-height)}`, canvas.Stylesheet)
		}},
		{"invalid_prototype_size", func(i *Input) {
			v := "390"
			i.Canvases[0].Frames = []canvas.Frame{{ID: "a", Prototype: &v}}
		}},
		{"prototype_not_frame", func(i *Input) { i.Canvases[0].StrayPrototypes = []string{"390x844"} }},
		{"svg_use_not_inline", func(i *Input) { i.Canvases[0].UseRefs = []string{"../assets/sprite.svg#icon"} }},
		{"ambiguous_custom_url", func(i *Input) {
			i.Canvases[0].Custom = canvas.CustomText{Uses: canvas.CustomUses(`.x{mask:var(--i)}`, canvas.Stylesheet), URLs: []canvas.CSSRef{{Value: "icons/i.svg", Custom: "--i"}}}
			i.Canvases[0].Elements = canvas.ElementsOf([]byte(`<div class="x y"></div>`))
			i.Reach[".doan/canvases/a.html"] = []CSSRef{{From: ".doan/canvases/a.html", Href: "../ds/x.css", RealPath: ".doan/ds/x.css", State: In, Direct: true}}
			i.CustomCSS = map[string]canvas.CustomText{".doan/ds/x.css": {Uses: canvas.CustomUses(`.y{mask:var(--i)}`, canvas.Stylesheet)}}
		}},
	}
	for _, tt := range tests {
		t.Run(tt.code, func(t *testing.T) {
			in := base()
			if len(codes(Run(in), tt.code)) != 0 {
				t.Fatal("valid input has finding")
			}
			tt.change(&in)
			fs := codes(Run(in), tt.code)
			want := 1
			if tt.code == "duplicate_canvas_id" {
				want = 2
			}
			if len(fs) != want {
				t.Fatalf("got %+v", Run(in))
			}
			severity := "error"
			if tt.code == "external_url" || tt.code == "hardcoded_color" || tt.code == "viewport_height_unit" || tt.code == "viewport_height_no_fallback" || tt.code == "ambiguous_custom_url" {
				severity = "warning"
			}
			for _, f := range fs {
				if f.Severity != severity || f.Path == "" || f.Message == "" {
					t.Fatalf("%+v", f)
				}
			}
		})
	}
	if fs := Run(base()); len(fs) != 0 {
		t.Fatal(fs)
	}
	if fs := Run(Input{}); len(fs) != 1 || fs[0].Code != "no_canvases" {
		t.Fatal(fs)
	}
}
func TestIdentityEdges(t *testing.T) {
	for _, head := range []string{`<meta name="doan:width" content="1">`, metadata + `<meta name="doan:canvas" content="one">`} {
		in := base()
		in.Canvases = []canvas.Canvas{parse("a", head, ""), parse("b", head, "")}
		if strings.Contains(head, `content="one"`) && len(codes(Run(in), "invalid_canvas_id")) != 2 {
			t.Fatal(Run(in))
		}
		if len(codes(Run(in), "duplicate_canvas_id")) != 0 {
			t.Fatal(Run(in))
		}
	}
	in := base()
	in.Canvases[0] = parse("a", metadata, `<div data-doan-frame="same" data-doan-id="same"></div>`)
	if fs := Run(in); len(fs) != 0 {
		t.Fatal(fs)
	}
	in.Canvases[0] = parse("a", metadata+`<meta name="doan:width" content="4">`, "")
	if len(codes(Run(in), "invalid_width")) != 1 {
		t.Fatal(Run(in))
	}
}
func TestReachAndAttribution(t *testing.T) {
	in := base()
	in.Canvases = append(in.Canvases, parse(".doan/canvases/b.html", `<meta name="doan:canvas" content="two"><meta name="doan:width" content="1">`, ""))
	in.TokenCSS = TokenCSS{Configured: true, Path: "./tokens.css", RealPath: "tokens.css", State: In}
	in.CSS["tokens.css"] = canvas.ScanCSS(`:root{--x:#fff;color:var(--ignored)}`, canvas.Stylesheet)
	for j := range in.Canvases {
		in.Canvases[j].Styles = canvas.ScanCSS(`a{color:var(--x)}`, canvas.Stylesheet)
	}
	if len(codes(Run(in), "undefined_token")) != 2 {
		t.Fatal(Run(in))
	}
	for _, c := range in.Canvases {
		in.Reach[c.Path] = []CSSRef{{From: c.Path, Href: "../tokens.css", RealPath: "tokens.css", State: In, Direct: true}}
	}
	if fs := Run(in); len(fs) != 0 {
		t.Fatal(fs)
	}
	in.CSS["shared.css"] = canvas.ScanCSS(`a{color:var(--missing,#abc);background:url(https://cdn/x)}`, canvas.Stylesheet)
	for _, c := range in.Canvases {
		in.Reach[c.Path] = append(in.Reach[c.Path], CSSRef{From: "tokens.css", Href: "shared.css", RealPath: "shared.css", State: In})
	}
	fs := Run(in)
	if len(fs) != 3 {
		t.Fatal(fs)
	}
	for _, f := range fs {
		if f.Path != "shared.css" {
			t.Fatal(f)
		}
		if f.Code == "undefined_token" && f.Canvas != "one" {
			t.Fatal(f)
		}
	}
	in.Canvases[0], in.Canvases[1] = in.Canvases[1], in.Canvases[0]
	if !reflect.DeepEqual(fs, Run(in)) {
		t.Fatal("input order changed output")
	}
}
func TestPathEdges(t *testing.T) {
	in := base()
	in.TokenCSS = TokenCSS{Configured: true, Path: "tokens.css", State: Missing}
	in.Reach[".doan/canvases/a.html"] = []CSSRef{{Href: "../tokens.css", State: Missing, Direct: true}, {Href: "package-name", State: Missing}, {Href: "/outside", State: Outside, Direct: true}}
	fs := Run(in)
	for _, code := range []string{"token_css_not_found", "local_css_not_found", "path_outside_repo"} {
		if len(codes(fs, code)) != 1 {
			t.Fatal(fs)
		}
	}
	for _, f := range fs {
		if f.Code == "token_css_not_found" {
			if f.Path != ".doan/config.json" || f.Target != "tokens.css" {
				t.Fatal(f)
			}
		} else if f.Path != ".doan/canvases/a.html" {
			t.Fatal(f)
		}
	}
	in = base()
	s := "src/a.go"
	in.Canvases[0].Frames = []canvas.Frame{{ID: "a", Implements: &s}}
	in.Implements[s] = In
	if len(Run(in)) != 0 {
		t.Fatal(Run(in))
	}
	in.Canvases[0].Styles = canvas.ScanCSS(`a{color:#fff}`, canvas.Stylesheet)
	if len(Run(in)) != 0 {
		t.Fatal(Run(in))
	}
	in.TokenCSS = TokenCSS{Configured: true, State: Outside}
	if len(codes(Run(in), "token_css_not_found")) != 1 {
		t.Fatal(Run(in))
	}
}
func TestSortAndSummary(t *testing.T) {
	in := base()
	in.Canvases[0].Styles = canvas.ScanCSS(`a{color:var(--z);background:var(--a)}`, canvas.Stylesheet)
	in.Canvases[0].ExternalURLs = []string{"https://z", "https://a"}
	fs := Run(in)
	want := []string{"undefined_token", "undefined_token", "external_url", "external_url"}
	got := []string{}
	for _, f := range fs {
		got = append(got, f.Code)
	}
	if !reflect.DeepEqual(got, want) || fs[0].Token != "--a" || fs[2].URL != "https://a" {
		t.Fatal(fs)
	}
	if s := Summarize(fs, len(in.Canvases)+len(in.Unparsable)); s.Errors != 2 || s.Warnings != 2 {
		t.Fatal(s)
	}
}

func TestUnparsableCanvas(t *testing.T) {
	in := base()
	in.Unparsable = map[string]string{
		".doan/canvases/z.html": "parse .doan/canvases/z.html: open stack exceeds 512 nodes",
		".doan/canvases/b.html": "parse .doan/canvases/b.html: parser failure",
	}
	fs := Run(in)
	if len(fs) != 2 {
		t.Fatalf("expected only two parse findings: %+v", fs)
	}
	for j, path := range []string{".doan/canvases/b.html", ".doan/canvases/z.html"} {
		f := fs[j]
		if f.Path != path || f.Code != "unparsable_canvas" || f.Severity != "error" || f.Canvas != "" || !strings.Contains(f.Message, in.Unparsable[path]) {
			t.Fatalf("parse finding: %+v", f)
		}
	}
	if s := Summarize(fs, len(in.Canvases)+len(in.Unparsable)); s.Errors != 2 || s.Warnings != 0 {
		t.Fatalf("summary: %+v", s)
	}
	in.Unparsable = map[string]string{}
	if got := codes(Run(in), "unparsable_canvas"); len(got) != 0 {
		t.Fatal(got)
	}
}

func TestIndirectImportDefinesToken(t *testing.T) {
	in := base()
	in.Canvases[0].Styles = canvas.ScanCSS(`a{color:var(--x)}`, canvas.Stylesheet)
	in.CSS[".doan/canvases/m.css"] = canvas.ScanCSS(`@import "t.css";`, canvas.Stylesheet)
	in.CSS[".doan/canvases/t.css"] = canvas.ScanCSS(`:root{--x:1}`, canvas.Stylesheet)
	in.Reach[".doan/canvases/a.html"] = []CSSRef{
		{From: ".doan/canvases/a.html", Href: "m.css", RealPath: ".doan/canvases/m.css", State: In, Direct: true},
		{From: ".doan/canvases/m.css", Href: "t.css", RealPath: ".doan/canvases/t.css", State: In},
	}
	if fs := Run(in); len(fs) != 0 {
		t.Fatal(fs)
	}
}
func TestIndirectCSSPathFindingsBelongToImporter(t *testing.T) {
	for _, tt := range []struct {
		state State
		code  string
	}{{Outside, "path_outside_repo"}, {In, "css_not_served"}} {
		t.Run(tt.code, func(t *testing.T) {
			in := base()
			in.Canvases = append(in.Canvases, parse(".doan/canvases/b.html", strings.Replace(metadata, "one", "two", 1), ""))
			in.Served = func(p string) bool { return p == ".doan/canvases/shared.css" }
			for _, c := range in.Canvases {
				in.Reach[c.Path] = []CSSRef{
					{From: c.Path, Href: "shared.css", RealPath: ".doan/canvases/shared.css", State: In, Direct: true},
					{From: ".doan/canvases/shared.css", Href: "../../out.css", RealPath: "out.css", State: tt.state},
				}
			}
			fs := Run(in)
			if len(fs) != 1 || fs[0].Code != tt.code || fs[0].Path != ".doan/canvases/shared.css" || fs[0].Target != "../../out.css" || fs[0].Canvas != "" {
				t.Fatalf("indirect: %+v", fs)
			}
			for _, c := range in.Canvases {
				in.Reach[c.Path] = []CSSRef{{From: c.Path, Href: "../../out.css", RealPath: "out.css", State: tt.state, Direct: true}}
			}
			fs = Run(in)
			if len(fs) != 2 {
				t.Fatal(fs)
			}
			for j, f := range fs {
				if f.Path != in.Canvases[j].Path || f.Canvas != in.Canvases[j].ID || f.Code != tt.code {
					t.Fatalf("direct: %+v", f)
				}
			}
		})
	}
}

func TestNoCanvasesWarning(t *testing.T) {
	for _, tt := range []struct {
		name string
		in   Input
		want int
	}{
		{"empty", Input{}, 1},
		{"present", base(), 0},
		{"unparsable", Input{Unparsable: map[string]string{".doan/canvases/deep.html": "too deep"}}, 0},
	} {
		t.Run(tt.name, func(t *testing.T) {
			fs := codes(Run(tt.in), "no_canvases")
			if len(fs) != tt.want {
				t.Fatalf("findings: %+v", fs)
			}
			if len(fs) > 0 && (fs[0].Severity != "warning" || fs[0].Path != ".doan/canvases/" || fs[0].Message != "No canvases found under .doan/canvases/ or .doan/ds/. Write a canvas, then run doan check again.") {
				t.Fatal(fs)
			}
		})
	}
}
func TestViewportHeightUnit(t *testing.T) {
	in := base()
	in.Canvases[0].Styles = canvas.ScanCSS(`a{height:100dvh;min-height:50dvh;max-height:100dvh}`, canvas.Stylesheet)
	fs := codes(Run(in), "viewport_height_unit")
	if len(fs) != 2 || fs[0].Value != "100dvh" || fs[0].Canvas != "one" || fs[0].Severity != "warning" || !strings.Contains(fs[0].Message, `Viewport height unit "100dvh" resolves against the whole board in the app, so the canvas height chases itself. Use a pixel value instead. In a data-doan-prototype frame, use var(--doan-viewport-height, <H>px).`) {
		t.Fatalf("%+v", fs)
	}
	// No tokenCss configured: the rule does not depend on it.
	if in.TokenCSS.Configured {
		t.Fatal("token css configured")
	}
}

func TestViewportHeightUnitSkipsLinkedStylesheets(t *testing.T) {
	in := base()
	b := parse(".doan/canvases/b.html", `<meta name="doan:canvas" content="two"><meta name="doan:width" content="1">`, "")
	in.Canvases = append(in.Canvases, b)
	in.CSS["shared.css"] = canvas.ScanCSS(`a{height:100dvh}b{min-height:100vh}`, canvas.Stylesheet)
	for _, c := range in.Canvases {
		in.Reach[c.Path] = []CSSRef{{Href: "shared.css", RealPath: "shared.css", State: In, Direct: true}}
	}
	if fs := codes(Run(in), "viewport_height_unit"); len(fs) != 0 {
		t.Fatalf("linked stylesheet warned: %+v", fs)
	}
	// The canvas's own <style> still warns while the linked stylesheet stays silent.
	in.Canvases[0].Styles = canvas.ScanCSS(`a{height:100dvh}`, canvas.Stylesheet)
	fs := codes(Run(in), "viewport_height_unit")
	if len(fs) != 1 || fs[0].Path != in.Canvases[0].Path || fs[0].Canvas != "one" || fs[0].Value != "100dvh" {
		t.Fatalf("%+v", fs)
	}
}

func TestViewportHeightUnitSkipsTokenCSS(t *testing.T) {
	in := base()
	in.TokenCSS = TokenCSS{Configured: true, State: In, RealPath: "tokens.css"}
	in.CSS["tokens.css"] = canvas.ScanCSS(`:root{--h:100vh}`, canvas.Stylesheet)
	in.Reach[in.Canvases[0].Path] = []CSSRef{{Href: "tokens.css", RealPath: "tokens.css", State: In, Direct: true}}
	if fs := codes(Run(in), "viewport_height_unit"); len(fs) != 0 {
		t.Fatalf("%+v", fs)
	}
}

func TestViewportHeightUnitKeepsRawToken(t *testing.T) {
	in := base()
	in.Canvases[0].Styles = canvas.ScanCSS(`a{a:+5vh;b:1e+2vh;c:100v\68}`, canvas.Stylesheet)
	fs := codes(Run(in), "viewport_height_unit")
	if len(fs) != 3 || fs[0].Value != "+5vh" || fs[1].Value != `100v\68` || fs[2].Value != "1e+2vh" || !strings.Contains(fs[2].Message, `"1e+2vh"`) {
		t.Fatalf("%+v", fs)
	}
}

type prototypeFixtures struct {
	Values []struct {
		Name, Value string
		Valid       bool
	}
	Placements []struct {
		Name, HTML string
		Codes      []string
	}
}

func readPrototypeFixtures(t *testing.T) prototypeFixtures {
	t.Helper()
	var fx prototypeFixtures
	data, err := os.ReadFile("../../../schema/fixtures/prototype-mark/cases.json")
	if err != nil {
		t.Fatal(err)
	}
	if err = json.Unmarshal(data, &fx); err != nil {
		t.Fatal(err)
	}
	if len(fx.Values) == 0 || len(fx.Placements) == 0 {
		t.Fatal("no fixtures")
	}
	return fx
}

func prototypeCodes(in Input) []string {
	got := []string{}
	for _, f := range Run(in) {
		if f.Code == "invalid_prototype_size" || f.Code == "prototype_not_frame" {
			got = append(got, f.Code)
		}
	}
	return got
}

func TestPrototypeMarkValuesFixture(t *testing.T) {
	for _, tt := range readPrototypeFixtures(t).Values {
		t.Run(tt.Name, func(t *testing.T) {
			in := base()
			in.Canvases[0] = parse(".doan/canvases/a.html", metadata, `<div data-doan-frame="a" data-doan-prototype="`+html.EscapeString(tt.Value)+`"></div>`)
			want := []string{"invalid_prototype_size"}
			if tt.Valid {
				want = []string{}
			}
			if got := prototypeCodes(in); !reflect.DeepEqual(got, want) {
				t.Fatalf("%q: got %v want %v", tt.Value, got, want)
			}
		})
	}
}

func TestPrototypeMarkPlacementsFixture(t *testing.T) {
	for _, tt := range readPrototypeFixtures(t).Placements {
		t.Run(tt.Name, func(t *testing.T) {
			in := base()
			in.Canvases[0] = parse(".doan/canvases/a.html", metadata, tt.HTML)
			want := tt.Codes
			if want == nil {
				want = []string{}
			}
			if got := prototypeCodes(in); !reflect.DeepEqual(got, want) {
				t.Fatalf("got %v want %v", got, want)
			}
		})
	}
}

func TestPrototypeFindingsNameTheMark(t *testing.T) {
	in := base()
	in.Canvases[0] = parse(".doan/canvases/a.html", metadata, `<div data-doan-frame="home" data-doan-prototype="390"></div><p data-doan-prototype="1x1"></p>`)
	size := codes(Run(in), "invalid_prototype_size")
	if len(size) != 1 || size[0].Frame != "home" || size[0].Value != "390" || size[0].Canvas != "one" || !strings.Contains(size[0].Message, `"390"`) {
		t.Fatalf("%+v", size)
	}
	stray := codes(Run(in), "prototype_not_frame")
	if len(stray) != 1 || stray[0].Value != "1x1" || stray[0].Severity != "error" || !strings.Contains(stray[0].Message, "data-doan-frame") {
		t.Fatalf("%+v", stray)
	}
}

type linkFixtures struct {
	Placements []struct {
		Name, HTML string
		Codes      []string
	}
}

func readLinkFixtures(t *testing.T) linkFixtures {
	t.Helper()
	var fx linkFixtures
	data, err := os.ReadFile("../../../schema/fixtures/prototype-links/cases.json")
	if err != nil {
		t.Fatal(err)
	}
	if err = json.Unmarshal(data, &fx); err != nil {
		t.Fatal(err)
	}
	if len(fx.Placements) == 0 {
		t.Fatal("no fixtures")
	}
	return fx
}

func isGotoCode(code string) bool {
	switch code {
	case "goto_target_not_found", "goto_target_shared", "goto_target_not_prototype", "goto_outside_prototype":
		return true
	}
	return false
}

func gotoFindings(in Input) []Finding {
	got := []Finding{}
	for _, f := range Run(in) {
		if isGotoCode(f.Code) {
			got = append(got, f)
		}
	}
	return got
}

func TestGotoPlacementsFixture(t *testing.T) {
	for _, tt := range readLinkFixtures(t).Placements {
		t.Run(tt.Name, func(t *testing.T) {
			in := base()
			in.Canvases[0] = parse(".doan/canvases/a.html", metadata, tt.HTML)
			got := []string{}
			for _, f := range gotoFindings(in) {
				got = append(got, f.Code)
			}
			want := tt.Codes
			if want == nil {
				want = []string{}
			}
			if !reflect.DeepEqual(got, want) {
				t.Fatalf("got %v want %v", got, want)
			}
		})
	}
}

func TestGotoFindings(t *testing.T) {
	marked := func(id, inner string) string {
		return `<div data-doan-frame="` + id + `" data-doan-prototype="390x844">` + inner + `</div>`
	}
	goto_ := func(v string) string { return `<a data-doan-goto="` + v + `"></a>` }
	long := strings.Repeat("a", 201)
	notFound := func(v string) string {
		return `data-doan-goto="` + v + `" names no frame in this canvas; use the data-doan-frame id of a marked frame.`
	}
	shared := func(v string) string {
		return `data-doan-goto="` + v + `" names a frame id that two or more frames share; give each frame its own id.`
	}
	tooLong := func(v string) string {
		return `data-doan-goto="` + v + `" names a frame whose id is longer than 200 characters; shorten the id.`
	}
	notMarked := func(v string) string {
		return `data-doan-goto="` + v + `" names a frame that is not marked for prototyping; add data-doan-prototype to that frame.`
	}
	outside := func(v string) string {
		return `data-doan-goto="` + v + `" is not inside a frame that can play; put it inside a frame marked with data-doan-prototype.`
	}
	type want struct{ code, frame, value, message string }
	for _, tt := range []struct {
		name, body string
		want       []want
	}{
		{"no target", marked("a", goto_("nope")), []want{{"goto_target_not_found", "a", "nope", notFound("nope")}}},
		{"empty value", marked("a", goto_("")), []want{{"goto_target_not_found", "a", "", notFound("")}}},
		{"empty value with a marked empty-id frame", marked("", "") + marked("a", goto_("")), []want{{"goto_target_not_found", "a", "", notFound("")}}},
		{"shared target", marked("a", goto_("b")) + marked("b", "") + marked("b", ""), []want{{"goto_target_shared", "a", "b", shared("b")}}},
		{"unmarked target", marked("a", goto_("b")) + `<div data-doan-frame="b"></div>`, []want{{"goto_target_not_prototype", "a", "b", notMarked("b")}}},
		{"invalid mark on target", marked("a", goto_("b")) + `<div data-doan-frame="b" data-doan-prototype="390X844"></div>`, []want{{"goto_target_not_prototype", "a", "b", notMarked("b")}}},
		{"marked target with a long id", marked("a", goto_(long)) + marked(long, ""), []want{{"goto_target_not_prototype", "a", long, tooLong(long)}}},
		{"unmarked target with a long id", marked("a", goto_(long)) + `<div data-doan-frame="` + long + `"></div>`, []want{{"goto_target_not_prototype", "a", long, tooLong(long)}}},
		{"long value with no target", marked("a", goto_(long)), []want{{"goto_target_not_found", "a", long, notFound(long)}}},
		{"outside frames names no frame", goto_("home"), []want{
			{"goto_outside_prototype", "", "home", outside("home")},
			{"goto_target_not_found", "", "home", notFound("home")},
		}},
		{"innermost frame is reported", marked("a", `<div data-doan-frame="b">`+marked("c", goto_("nope"))+`</div>`), []want{{"goto_target_not_found", "c", "nope", notFound("nope")}}},
		{"unmarked innermost frame inside playable frames", marked("a", marked("c", `<div data-doan-frame="b">`+goto_("nope")+`</div>`)), []want{{"goto_target_not_found", "b", "nope", notFound("nope")}}},
		{"unmarked frame only", `<div data-doan-frame="b">` + goto_("a") + `</div>` + marked("a", ""), []want{{"goto_outside_prototype", "b", "a", outside("a")}}},
		{"link to its own frame", marked("home", goto_("home")), nil},
		{"same bad value twice in one frame", marked("a", goto_("nope")+goto_("nope")), []want{{"goto_target_not_found", "a", "nope", notFound("nope")}}},
		{"same bad value in two frames", marked("a", goto_("nope")) + marked("b", goto_("nope")), []want{
			{"goto_target_not_found", "a", "nope", notFound("nope")},
			{"goto_target_not_found", "b", "nope", notFound("nope")},
		}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			in := base()
			in.Canvases[0] = parse(".doan/canvases/a.html", metadata, tt.body)
			got := []want{}
			for _, f := range gotoFindings(in) {
				if f.Severity != "error" || f.Path != ".doan/canvases/a.html" || f.Canvas != "one" {
					t.Fatalf("%+v", f)
				}
				got = append(got, want{f.Code, f.Frame, f.Value, f.Message})
			}
			w := tt.want
			if w == nil {
				w = []want{}
			}
			if !reflect.DeepEqual(got, w) {
				t.Fatalf("got %+v\nwant %+v", got, w)
			}
		})
	}
}

func TestGotoSharedTargetAlsoReportsDuplicateFrameID(t *testing.T) {
	in := base()
	in.Canvases[0] = parse(".doan/canvases/a.html", metadata, `<div data-doan-frame="a" data-doan-prototype="390x844"><a data-doan-goto="b"></a></div><div data-doan-frame="b" data-doan-prototype="390x844"></div><div data-doan-frame="b"></div>`)
	fs := Run(in)
	if dup := codes(fs, "duplicate_frame_id"); len(dup) != 1 || dup[0].Frame != "b" {
		t.Fatalf("%+v", fs)
	}
	if sh := codes(fs, "goto_target_shared"); len(sh) != 1 || sh[0].Frame != "a" || sh[0].Value != "b" {
		t.Fatalf("%+v", fs)
	}
}

// A body fragment cannot put the attribute on <head> or <body>, so this case is pinned here only.
func TestGotoOnHeadAndBodyIsOutside(t *testing.T) {
	c, err := canvas.Parse(".doan/canvases/a.html", []byte(`<html><head data-doan-goto="a">`+metadata+`</head><body data-doan-goto="b"><div data-doan-frame="a" data-doan-prototype="390x844"></div><div data-doan-frame="b" data-doan-prototype="390x844"></div></body></html>`))
	if err != nil {
		t.Fatal(err)
	}
	in := base()
	in.Canvases[0] = c
	fs := gotoFindings(in)
	if len(fs) != 2 || fs[0].Code != "goto_outside_prototype" || fs[0].Frame != "" || fs[0].Value != "a" ||
		fs[1].Code != "goto_outside_prototype" || fs[1].Frame != "" || fs[1].Value != "b" {
		t.Fatalf("%+v", fs)
	}
}

// A file whose .html is in another case is not a canvas (every path grammar is lower-case), so check says why
// it is missing from the list instead of passing over it.
func TestCanvasExtensionCaseWarning(t *testing.T) {
	in := base()
	in.MiscasedCanvases = []string{".doan/ds/Tokens.HTML", ".doan/canvases/b.Html"}
	fs := codes(Run(in), "canvas_extension_case")
	if len(fs) != 2 {
		t.Fatalf("findings: %+v", fs)
	}
	for _, f := range fs {
		if f.Severity != "warning" || f.Message != "Only a lower-case .html file is a canvas, so Doan does not list this file. Rename it to end in .html." {
			t.Fatal(f)
		}
	}
	if fs[0].Path != ".doan/canvases/b.Html" || fs[1].Path != ".doan/ds/Tokens.HTML" {
		t.Fatalf("not in path order: %+v", fs)
	}
	if fs := codes(Run(base()), "canvas_extension_case"); len(fs) != 0 {
		t.Fatal(fs)
	}
	only := Input{MiscasedCanvases: []string{".doan/canvases/a.HTML"}}
	if len(codes(Run(only), "no_canvases")) != 1 || len(codes(Run(only), "canvas_extension_case")) != 1 {
		t.Fatal(Run(only))
	}
}

func TestDoanViewportHeightVariable(t *testing.T) {
	run := func(css string) []Finding {
		in := base()
		in.Canvases[0].Styles = canvas.ScanCSS(css, canvas.Stylesheet)
		return Run(in)
	}
	t.Run("with a fallback it is defined and silent", func(t *testing.T) {
		for _, css := range []string{
			`main{height:var(--doan-viewport-height, 900px)}`,
			`main{height:calc(var(--doan-viewport-height, 900px) - 64px)}`,
		} {
			if fs := run(css); len(fs) != 0 {
				t.Fatalf("%s: %+v", css, fs)
			}
		}
	})
	t.Run("without a fallback it warns once", func(t *testing.T) {
		fs := run(`main{height:var(--doan-viewport-height)}`)
		if len(codes(fs, "undefined_token")) != 0 {
			t.Fatalf("%+v", fs)
		}
		w := codes(fs, "viewport_height_no_fallback")
		if len(w) != 1 || len(fs) != 1 || w[0].Severity != "warning" || w[0].Canvas != "one" || w[0].Token != "--doan-viewport-height" || !strings.Contains(w[0].Message, "var(--doan-viewport-height, <H>px)") {
			t.Fatalf("%+v", fs)
		}
	})
	t.Run("a style attribute without a fallback warns", func(t *testing.T) {
		in := base()
		in.Canvases[0] = parse(".doan/canvases/a.html", metadata, `<div data-doan-frame="a" data-doan-prototype="1440x900" style="height: var(--doan-viewport-height)"></div>`)
		fs := Run(in)
		if w := codes(fs, "viewport_height_no_fallback"); len(w) != 1 || len(fs) != 1 {
			t.Fatalf("%+v", fs)
		}
	})
	t.Run("a var in the fallback is checked as before", func(t *testing.T) {
		fs := run(`main{height:var(--doan-viewport-height, var(--screen-h))}`)
		if len(codes(fs, "viewport_height_no_fallback")) != 0 {
			t.Fatalf("%+v", fs)
		}
		u := codes(fs, "undefined_token")
		if len(u) != 1 || u[0].Token != "--screen-h" {
			t.Fatalf("%+v", fs)
		}
	})
	t.Run("a vh fallback warns as a viewport height unit", func(t *testing.T) {
		fs := run(`main{height:var(--doan-viewport-height, 100vh)}`)
		if len(fs) != 1 || fs[0].Code != "viewport_height_unit" || fs[0].Value != "100vh" {
			t.Fatalf("%+v", fs)
		}
	})
	t.Run("other names stay undefined", func(t *testing.T) {
		for _, name := range []string{"--doan-x", "--Doan-Viewport-Height", "--doan-viewport-height-x"} {
			fs := run(`main{height:var(` + name + `, 900px)}`)
			if u := codes(fs, "undefined_token"); len(u) != 1 || u[0].Token != name || len(fs) != 1 {
				t.Fatalf("%s: %+v", name, fs)
			}
		}
	})
	t.Run("a linked stylesheet neither reports it undefined nor warns", func(t *testing.T) {
		in := base()
		in.CSS["shared.css"] = canvas.ScanCSS(`main{height:var(--doan-viewport-height)}aside{height:var(--doan-viewport-height, 900px)}`, canvas.Stylesheet)
		in.Reach[in.Canvases[0].Path] = []CSSRef{{Href: "shared.css", RealPath: "shared.css", State: In, Direct: true}}
		if fs := Run(in); len(fs) != 0 {
			t.Fatalf("%+v", fs)
		}
	})
	t.Run("outside a frame and in an unmarked frame the rules are the same", func(t *testing.T) {
		for _, body := range []string{
			`<div style="height: var(--doan-viewport-height)"></div>`,
			`<div data-doan-frame="a" style="height: var(--doan-viewport-height)"></div>`,
		} {
			in := base()
			in.Canvases[0] = parse(".doan/canvases/a.html", metadata, body)
			fs := Run(in)
			if w := codes(fs, "viewport_height_no_fallback"); len(w) != 1 || len(fs) != 1 {
				t.Fatalf("%s: %+v", body, fs)
			}
		}
	})
}

func TestServeWithheld(t *testing.T) {
	in := base()
	in.WithheldServe = []string{"web/.env", ".git"}
	fs := codes(Run(in), "serve_withheld")
	if len(fs) != 2 {
		t.Fatalf("findings: %+v", fs)
	}
	for i, target := range []string{".git", "web/.env"} {
		f := fs[i]
		if f.Severity != "warning" || f.Path != ".doan/config.json" || f.Target != target || !strings.Contains(f.Message, ".git") || !strings.Contains(f.Message, ".env") {
			t.Fatalf("finding %d: %+v", i, f)
		}
	}
	if fs := codes(Run(base()), "serve_withheld"); len(fs) != 0 {
		t.Fatalf("no entry: %+v", fs)
	}
}

func TestImageSetStringExternalURL(t *testing.T) {
	in := base()
	in.CSS["shared.css"] = canvas.ScanCSS(`a{background:image-set("https://cdn/x.png" 1x, url(local.png) 2x)}`, canvas.Stylesheet)
	in.Reach[in.Canvases[0].Path] = []CSSRef{{Href: "shared.css", RealPath: "shared.css", State: In, Direct: true}}
	fs := codes(Run(in), "external_url")
	if len(fs) != 1 || fs[0].Path != "shared.css" || fs[0].URL != "https://cdn/x.png" {
		t.Fatalf("%+v", fs)
	}
}

func TestMalformedMarkup(t *testing.T) {
	broken := func(path string) canvas.Canvas {
		c, err := canvas.Parse(path, []byte("<head>"+metadata+"\n<meta name=\"x\" content=\"1\"\n  <meta name=\"y\">>\n</head><body></body></html>DOAN_HTML\n"))
		if err != nil {
			t.Fatal(err)
		}
		return c
	}
	in := base()
	in.Canvases = []canvas.Canvas{broken(".doan/canvases/a.html"), broken(".doan/ds/button.html")}
	in.Canvases[1].ID = "button"
	got := codes(Run(in), "malformed_markup")
	type place struct{ path, start string }
	want := []place{
		{".doan/canvases/a.html", "Line 2: a tag starts inside another tag's attributes."},
		{".doan/canvases/a.html", "Line 4: content after </html>."},
		{".doan/ds/button.html", "Line 2: a tag starts inside another tag's attributes."},
		{".doan/ds/button.html", "Line 4: content after </html>."},
	}
	if len(got) != len(want) {
		t.Fatalf("findings: %+v", got)
	}
	for i, f := range got {
		if f.Path != want[i].path || f.Severity != "error" || !strings.HasPrefix(f.Message, want[i].start) || len(f.Message) == len(want[i].start) {
			t.Fatalf("finding %d: %+v", i, f)
		}
	}
	if !strings.Contains(got[0].Message, "Close") || !strings.Contains(got[1].Message, "Remove") {
		t.Fatalf("messages say how to fix: %+v", got)
	}

	in.Scope = map[string]bool{".doan/ds/button.html": true}
	for _, f := range codes(Run(in), "malformed_markup") {
		if f.Path != ".doan/ds/button.html" {
			t.Fatalf("out of scope: %+v", f)
		}
	}
	if n := len(codes(Run(in), "malformed_markup")); n != 2 {
		t.Fatalf("scoped findings: %d", n)
	}
}

func TestMalformedMarkupSkipsUnparsableCanvas(t *testing.T) {
	path := ".doan/canvases/deep.html"
	_, err := canvas.Parse(path, []byte(strings.Repeat("<div>", 600)+"</html>DOAN_HTML"))
	if err == nil {
		t.Fatal("expected a parse error")
	}
	in := base()
	in.Unparsable = map[string]string{path: err.Error()}
	fs := Run(in)
	if len(codes(fs, "unparsable_canvas")) != 1 || len(codes(fs, "malformed_markup")) != 0 {
		t.Fatalf("findings: %+v", fs)
	}
}
