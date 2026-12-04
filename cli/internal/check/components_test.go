package check

import (
	"reflect"
	"testing"

	"github.com/SinhyeokKang/doan-design/cli/internal/canvas"
)

const (
	screenPath = ".doan/canvases/checkout.html"
	dsPath     = ".doan/ds/controls.html"
)

func identity(id string) string {
	return `<meta name="doan:canvas" content="` + id + `"><meta name="doan:width" content="800">`
}

func frameDiv(id, inner string) string {
	return `<div data-doan-frame="` + id + `">` + inner + `</div>`
}

func marker(value string) string { return `<button data-doan-component="` + value + `"></button>` }

// componentInput is one screen holding body and a design system canvas "controls" with a "button" frame.
func componentInput(body string, others ...canvas.Canvas) Input {
	in := base()
	in.Canvases = append([]canvas.Canvas{
		parse(screenPath, identity("checkout"), body),
		parse(dsPath, identity("controls"), frameDiv("button", "")),
	}, others...)
	return in
}

func componentFindings(in Input) []Finding {
	got := []Finding{}
	for _, f := range Run(in) {
		if f.Code == "component_not_found" || f.Code == "component_shared" {
			got = append(got, f)
		}
	}
	return got
}

func componentMessage(value, reason string) string {
	return `data-doan-component="` + value + `" ` + reason
}

const (
	badForm       = `is not <canvas id>/<frame id>; write the design system canvas id, a slash and the frame id, such as "controls/button".`
	noCanvas      = `names a canvas id that no listed canvas has, or that canvas cannot be parsed or its canvas id is invalid; use the doan:canvas id of a canvas under .doan/ds/.`
	sharedCanvas  = `names a canvas id that two or more canvases share; give each canvas its own id.`
	notDesign     = `names a canvas outside .doan/ds/; point it at a frame of a design system canvas under .doan/ds/.`
	noFrame       = `names no frame of that canvas; use the data-doan-frame id of one of its frames.`
	sharedFrameID = `names a frame id that two or more frames of that canvas share; give each frame its own id.`
)

func TestComponentTargetsThatResolve(t *testing.T) {
	for _, tt := range []struct {
		name string
		in   Input
	}{
		{"a screen element", componentInput(frameDiv("a", marker("controls/button")))},
		{"outside every frame", componentInput(marker("controls/button"))},
		{"on a frame element", componentInput(`<div data-doan-frame="a" data-doan-component="controls/button"></div>`)},
		{"a design system canvas in a subfolder", componentInput(marker("web/button"),
			parse(".doan/ds/web/inputs.html", identity("web"), frameDiv("button", "")))},
		{"from a design system canvas to another", componentInput("",
			parse(".doan/ds/forms.html", identity("forms"), frameDiv("field", marker("controls/button"))))},
		{"from a design system canvas to its own frame", componentInput("",
			parse(".doan/ds/forms.html", identity("forms"), frameDiv("field", "")+frameDiv("row", marker("forms/field"))))},
		{"a frame id holding a slash, split at the first one", componentInput(marker("web/forms/field"),
			parse(".doan/ds/web.html", identity("web"), frameDiv("forms/field", "")))},
		{"a target canvas with other errors", componentInput(marker("web/button"),
			parse(".doan/ds/web.html", `<meta name="doan:canvas" content="web">`, frameDiv("button", "")))},
		{"inside template", componentInput(`<template>` + marker("nope/nope") + `</template>`)},
		{"after a nested self-closing template", componentInput(`<div><template/>` + marker("nope/nope") + `</template></div>`)},
		{"an implements attribute on an element that is not a frame", componentInput(`<button data-doan-implements="nope.tsx" data-doan-component="controls/button"></button>`)},
	} {
		t.Run(tt.name, func(t *testing.T) {
			for _, f := range Run(tt.in) {
				if f.Code != "missing_width" {
					t.Fatalf("%+v", f)
				}
			}
		})
	}
}

func TestComponentFindings(t *testing.T) {
	ds := func(path, id, body string) canvas.Canvas { return parse(path, identity(id), body) }
	for _, tt := range []struct {
		name, value, code, reason string
		others                    []canvas.Canvas
	}{
		{"empty value", "", "component_not_found", badForm, nil},
		{"no slash", "controls", "component_not_found", badForm, nil},
		{"nothing after the slash", "controls/", "component_not_found", badForm, nil},
		{"nothing before the slash", "/button", "component_not_found", noCanvas, nil},
		{"missing canvas", "nope/button", "component_not_found", noCanvas, nil},
		{"leading space", " controls/button", "component_not_found", noCanvas, nil},
		{"canvas case", "Controls/button", "component_not_found", noCanvas, nil},
		{"trailing space", "controls/button ", "component_not_found", noFrame, nil},
		{"blank frame", "controls/ ", "component_not_found", noFrame, nil},
		{"trailing NBSP", "controls/button ", "component_not_found", noFrame, nil},
		{"frame case", "controls/Button", "component_not_found", noFrame, nil},
		{"NFD value for an NFC frame", "web/café", "component_not_found", noFrame,
			[]canvas.Canvas{ds(".doan/ds/web.html", "web", frameDiv("café", ""))}},
		{"NFC value for an NFD frame", "web/café", "component_not_found", noFrame,
			[]canvas.Canvas{ds(".doan/ds/web.html", "web", frameDiv("café", ""))}},
		{"missing frame", "controls/nope", "component_not_found", noFrame, nil},
		{"frame inside template", "web/button", "component_not_found", noFrame,
			[]canvas.Canvas{ds(".doan/ds/web.html", "web", `<template>`+frameDiv("button", "")+`</template>`)}},
		{"frame after a nested self-closing template", "web/button", "component_not_found", noFrame,
			[]canvas.Canvas{ds(".doan/ds/web.html", "web", `<div><template/>`+frameDiv("button", "")+`</template></div>`)}},
		{"canvas without an id", "web/button", "component_not_found", noCanvas,
			[]canvas.Canvas{parse(".doan/ds/web.html", `<meta name="doan:width" content="1">`, frameDiv("button", ""))}},
		{"canvas with an invalid id", "Web/button", "component_not_found", noCanvas,
			[]canvas.Canvas{ds(".doan/ds/web.html", "Web", frameDiv("button", ""))}},
		{"canvas with two id metas", "web/button", "component_not_found", noCanvas,
			[]canvas.Canvas{parse(".doan/ds/web.html", identity("web")+identity("web"), frameDiv("button", ""))}},
		{"shared canvas id", "controls/button", "component_shared", sharedCanvas,
			[]canvas.Canvas{ds(".doan/ds/other.html", "controls", frameDiv("button", ""))}},
		{"canvas id shared with a canvas outside the design system", "controls/button", "component_shared", sharedCanvas,
			[]canvas.Canvas{ds(".doan/canvases/other.html", "controls", "")}},
		{"shared canvas id, none in the design system", "web/button", "component_shared", sharedCanvas,
			[]canvas.Canvas{ds(".doan/canvases/w1.html", "web", ""), ds(".doan/canvases/w2.html", "web", "")}},
		{"canvas under .doan/canvases", "web/button", "component_not_found", notDesign,
			[]canvas.Canvas{ds(".doan/canvases/web.html", "web", frameDiv("button", ""))}},
		{"canvas outside the design system is judged before its frames", "web/nope", "component_not_found", notDesign,
			[]canvas.Canvas{ds(".doan/canvases/web.html", "web", "")}},
		{"a folder that only starts like the design system", "web/button", "component_not_found", notDesign,
			[]canvas.Canvas{ds(".doan/canvases/ds/web.html", "web", frameDiv("button", ""))}},
		{"repeated frame id", "web/button", "component_shared", sharedFrameID,
			[]canvas.Canvas{ds(".doan/ds/web.html", "web", frameDiv("button", "")+frameDiv("button", ""))}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			in := componentInput(frameDiv("a", `<button data-doan-id="save" data-doan-component="`+tt.value+`"></button>`), tt.others...)
			want := []Finding{{Severity: "error", Code: tt.code, Message: componentMessage(tt.value, tt.reason), Path: screenPath, Canvas: "checkout", Frame: "a", Element: "save", Value: tt.value}}
			if got := componentFindings(in); !reflect.DeepEqual(got, want) {
				t.Fatalf("got %+v\nwant %+v", got, want)
			}
		})
	}
}

func TestComponentFindingFields(t *testing.T) {
	in := componentInput(marker("controls/nope") + frameDiv("a", frameDiv("b", marker("controls/nope")+marker("controls/nope"))) + frameDiv("c", marker("controls/nope")))
	type place struct{ frame, element string }
	got := []place{}
	for _, f := range componentFindings(in) {
		got = append(got, place{f.Frame, f.Element})
	}
	// The same broken marker repeated in one frame without data-doan-id is one finding.
	if want := []place{{"", ""}, {"b", ""}, {"c", ""}}; !reflect.DeepEqual(got, want) {
		t.Fatalf("got %+v want %+v", got, want)
	}
}

func TestComponentFindingsComeWithTheDuplicateCodes(t *testing.T) {
	in := componentInput(marker("controls/button"), parse(".doan/ds/other.html", identity("controls"), ""))
	if got := len(codes(Run(in), "duplicate_canvas_id")); got != 2 {
		t.Fatal(Run(in))
	}
	in = componentInput(marker("web/button"), parse(".doan/ds/web.html", identity("web"), frameDiv("button", "")+frameDiv("button", "")))
	if got := len(codes(Run(in), "duplicate_frame_id")); got != 1 {
		t.Fatal(Run(in))
	}
}

func TestComponentTargetsMissingFromTheList(t *testing.T) {
	in := componentInput(marker("broken/button"))
	in.Unparsable = map[string]string{".doan/ds/broken.html": "x"}
	got := componentFindings(in)
	if len(got) != 1 || got[0].Message != componentMessage("broken/button", noCanvas) {
		t.Fatalf("%+v", got)
	}
}

func TestRunComponentTargets(t *testing.T) {
	// The screen also has an error of its own and a marker for another design system.
	screen := `<div data-doan-frame="a" data-doan-prototype="x">` + marker("controls/nope") + marker("controls/button") + marker("forms/nope") + marker("controls") + `</div>`
	forms := parse(".doan/ds/forms.html", identity("forms"), frameDiv("field", ""))
	unrelated := parse(".doan/canvases/other.html", identity("other"), marker("nope/nope")+frameDiv("", ""))
	values := func(in Input) []string {
		out := []string{}
		for _, f := range Run(in) {
			out = append(out, f.Path+" "+f.Code+" "+f.Value)
		}
		return out
	}
	t.Run("markers outside the scope that name a target canvas, and nothing else of their canvas", func(t *testing.T) {
		in := componentInput(screen, forms, unrelated)
		in.Scope = scoped(dsPath)
		in.ComponentTargets = map[string]bool{"controls": true}
		// A value without a slash is all canvas part, so it belongs to the canvas it spells.
		want := []string{screenPath + " component_not_found controls", screenPath + " component_not_found controls/nope"}
		if got := values(in); !reflect.DeepEqual(got, want) {
			t.Fatalf("got %q want %q", got, want)
		}
	})
	t.Run("a target outside the design system", func(t *testing.T) {
		in := componentInput(marker("moved/button"), parse(".doan/canvases/moved.html", identity("moved"), frameDiv("button", "")))
		in.Scope = scoped(".doan/canvases/moved.html")
		in.ComponentTargets = map[string]bool{"moved": true}
		want := []string{screenPath + " component_not_found moved/button"}
		if got := values(in); !reflect.DeepEqual(got, want) {
			t.Fatalf("got %q want %q", got, want)
		}
	})
	t.Run("without targets nothing outside the scope is judged", func(t *testing.T) {
		in := componentInput(screen, forms, unrelated)
		in.Scope = scoped(dsPath)
		if got := values(in); len(got) != 0 {
			t.Fatalf("%q", got)
		}
	})
	t.Run("a canvas in scope and targeted comes once", func(t *testing.T) {
		in := componentInput(screen, forms)
		in.Scope = scoped(dsPath, screenPath)
		in.ComponentTargets = map[string]bool{"controls": true, "checkout": true}
		want := []string{
			screenPath + " component_not_found controls",
			screenPath + " component_not_found controls/nope",
			screenPath + " component_not_found forms/nope",
			screenPath + " invalid_prototype_size x",
		}
		if got := values(in); !reflect.DeepEqual(got, want) {
			t.Fatalf("got %q want %q", got, want)
		}
	})
}
