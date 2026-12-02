package canvas

import (
	"reflect"
	"testing"
)

func TestIsBoardControl(t *testing.T) {
	cases := []struct {
		tag   string
		attrs map[string]string
		want  string
	}{
		{"button", nil, "<button>"},
		{"BUTTON", nil, "<button>"},
		{"select", nil, "<select>"},
		{"textarea", nil, "<textarea>"},
		{"summary", nil, "<summary>"},
		{"input", nil, "<input>"},
		{"input", map[string]string{"type": "text"}, "<input>"},
		{"input", map[string]string{"type": "hidden"}, ""},
		{"input", map[string]string{"TYPE": " Hidden "}, ""},
		{"div", map[string]string{"role": "button"}, "[role=button]"},
		{"div", map[string]string{"ROLE": "Button"}, "[role=button]"},
		{"div", map[string]string{"role": "link"}, ""},
		{"div", map[string]string{"contenteditable": ""}, "[contenteditable]"},
		{"div", map[string]string{"contenteditable": "true"}, "[contenteditable]"},
		{"div", map[string]string{"CONTENTEDITABLE": "plaintext-only"}, "[contenteditable]"},
		{"div", map[string]string{"contenteditable": "false"}, ""},
		{"div", map[string]string{"contenteditable": "FALSE"}, ""},
		{"div", nil, ""},
		{"a", map[string]string{"href": "#"}, ""},
	}
	for _, c := range cases {
		got, ok := isBoardControl(c.tag, c.attrs)
		if got != c.want || ok != (c.want != "") {
			t.Errorf("isBoardControl(%q, %v) = %q, %v; want %q", c.tag, c.attrs, got, ok, c.want)
		}
	}
}

func TestClickHandlerAttrs(t *testing.T) {
	cases := []struct {
		attrs map[string]string
		want  []string
	}{
		{map[string]string{"onclick": "x()"}, []string{"onclick"}},
		{map[string]string{"ONCLICK": "x()"}, []string{"onclick"}},
		{map[string]string{"onpointerdown": "", "onpointerup": "", "onmousedown": "", "onmouseup": ""}, []string{"onmousedown", "onmouseup", "onpointerdown", "onpointerup"}},
		{map[string]string{"onkeydown": "x()", "oninput": "x()", "onchange": "x()"}, nil},
		{map[string]string{"class": "onclick"}, nil},
		{nil, nil},
	}
	for _, c := range cases {
		if got := clickHandlerAttrs(c.attrs); !reflect.DeepEqual(got, c.want) {
			t.Errorf("clickHandlerAttrs(%v) = %v; want %v", c.attrs, got, c.want)
		}
	}
}

func TestScriptListeners(t *testing.T) {
	cases := []struct {
		name, src string
		want      []string
	}{
		{"double quotes", `document.addEventListener("click", go)`, []string{"click"}},
		{"single quotes", `el.addEventListener('pointerdown', go)`, []string{"pointerdown"}},
		{"template literal", "el.addEventListener(`mouseup`, go)", []string{"mouseup"}},
		{"space before paren", `el.addEventListener ( "click", go)`, []string{"click"}},
		{"every event once, sorted", `a.addEventListener("mousedown",f);b.addEventListener("click",f);c.addEventListener("click",f);d.addEventListener("pointerup",f)`, []string{"click", "mousedown", "pointerup"}},
		{"on-property assignment", `button.onclick = () => go()`, []string{"click"}},
		{"on-property assignment no space", `x.onpointerdown=go`, []string{"pointerdown"}},
		{"on-property comparison is not an assignment", `if (x.onclick == null) {}`, nil},
		{"line comment", "// document.addEventListener('click', go)\nlet a = 1", nil},
		{"block comment", "/* el.addEventListener('click', go) */ let a = 1", nil},
		{"comment marker inside a string", `const u = "https://x"; el.addEventListener("click", go)`, []string{"click"}},
		{"unwatched event", `el.addEventListener("keydown", go)`, nil},
		{"input events", `el.addEventListener("input", go); el.addEventListener("change", go); f.addEventListener("submit", go)`, nil},
		{"variable event name", `const ev = "click"; el.addEventListener(ev, go)`, nil},
		{"event name prefix", `el.addEventListener("clicked", go)`, nil},
		{"case matters in event names", `el.addEventListener("Click", go)`, nil},
		{"empty", ``, nil},
	}
	for _, c := range cases {
		if got := scriptListeners(c.src); !reflect.DeepEqual(got, c.want) {
			t.Errorf("%s: scriptListeners(%q) = %v; want %v", c.name, c.src, got, c.want)
		}
	}
}

func TestIsScriptType(t *testing.T) {
	read := []string{"", "  ", "module", "MODULE", "text/javascript", "Text/JavaScript", "application/javascript", "text/ecmascript"}
	skip := []string{"application/json", "importmap", "application/ld+json", "text/template", "text/x-template", "speculationrules"}
	for _, v := range read {
		if !isScriptType(v) {
			t.Errorf("isScriptType(%q) = false; want true", v)
		}
	}
	for _, v := range skip {
		if isScriptType(v) {
			t.Errorf("isScriptType(%q) = true; want false", v)
		}
	}
}

func TestParseCollectsBoardControls(t *testing.T) {
	src := `<head><meta name="doan:canvas" content="x"><meta name="doan:width" content="800">
<script>document.addEventListener("click", go)</script>
<script type="application/json">{"a":"addEventListener('click'"}</script>
<script type="module" src="../assets/a.js"></script>
<script src="../assets/data.json" type="application/json"></script>
<script src="https://cdn.example/x.js"></script>
</head><body>
<div class="draft-actions"><button data-preview="loading">Loading</button><input type="hidden"><div role="button" onclick="go()"></div></div>
<div data-doan-frame="a"><button>In frame</button><span onclick="x()"></span>
  <div data-doan-frame="b"><i onmousedown="y()"></i></div></div>
<template><button>template</button><b onclick="z()"></b><script>el.addEventListener("click",f)</script></template>
</body>`
	c, err := Parse("a.html", []byte(src))
	if err != nil {
		t.Fatal(err)
	}
	if want := []string{"<button>", "[role=button]"}; !reflect.DeepEqual(c.BoardControls, want) {
		t.Errorf("BoardControls = %v; want %v", c.BoardControls, want)
	}
	wantHandlers := []ClickHandler{
		{Attr: "onclick", Frames: []string{}},
		{Attr: "onclick", Frames: []string{"a"}},
		{Attr: "onmousedown", Frames: []string{"a", "b"}},
	}
	if !reflect.DeepEqual(c.ClickHandlers, wantHandlers) {
		t.Errorf("ClickHandlers = %#v; want %#v", c.ClickHandlers, wantHandlers)
	}
	if want := []string{`document.addEventListener("click", go)`}; !reflect.DeepEqual(c.InlineScripts, want) {
		t.Errorf("InlineScripts = %q; want %q", c.InlineScripts, want)
	}
	if want := []string{"../assets/a.js", "https://cdn.example/x.js"}; !reflect.DeepEqual(c.ScriptSrcs, want) {
		t.Errorf("ScriptSrcs = %q; want %q", c.ScriptSrcs, want)
	}
}

func TestParseEmptyCanvasHasEmptyBoardLists(t *testing.T) {
	c, err := Parse("a.html", nil)
	if err != nil {
		t.Fatal(err)
	}
	if c.BoardControls == nil || c.ClickHandlers == nil || c.InlineScripts == nil || c.ScriptSrcs == nil {
		t.Errorf("board lists are nil: %#v %#v %#v %#v", c.BoardControls, c.ClickHandlers, c.InlineScripts, c.ScriptSrcs)
	}
}
